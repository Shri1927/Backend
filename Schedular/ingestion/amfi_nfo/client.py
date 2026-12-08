"""Source adapters do not publish. A complete snapshot is independently validated."""
import json
import re
import time
from datetime import date
from pathlib import Path
from typing import Protocol
from .models import SourceSnapshot, RawNfoRecord, SourceIdentity, NfoValidationError

class NfoSource(Protocol):
    source_code: str
    mode: str
    def retrieve(self, *, timeout_seconds: float) -> SourceSnapshot: ...

class SourceUnavailable(RuntimeError): pass

class RequestPolicy:
    """Bounded transport policy for a future permission-cleared live contract.

    Adapters must respect the remaining worker deadline, validate redirect targets,
    retry only transient errors, and bound Retry-After within that deadline.
    No requests are issued by the unverified live adapter.
    """
    max_attempts = 3
    @staticmethod
    def retry_delay(attempt: int, retry_after: str | None, remaining: float) -> float:
        if not 1 <= attempt < RequestPolicy.max_attempts: raise SourceUnavailable('RETRIES_EXHAUSTED')
        seconds = float(retry_after) if retry_after and retry_after.isdecimal() else min(2 ** (attempt-1), 10)
        if seconds >= remaining: raise TimeoutError('SOURCE_TIMEOUT')
        return seconds

class FixtureNfoSource:
    source_code, mode = 'LOCAL_NFO_FIXTURE', 'fixture'
    identity_contract = 'fixture-offer-v1'
    def __init__(self, path: Path | str): self.path = Path(path)
    def retrieve(self, *, timeout_seconds: float):
        if timeout_seconds <= 0: raise TimeoutError('SOURCE_TIMEOUT')
        if self.path.stat().st_size > 5_000_000: raise NfoValidationError('FIXTURE_TOO_LARGE')
        try:
            def unique_object(pairs):
                result = {}
                for key,value in pairs:
                    if key in result: raise ValueError('Duplicate JSON key')
                    result[key] = value
                return result
            data = json.loads(self.path.read_text(encoding='utf-8'), object_pairs_hook=unique_object,
                              parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
            if not isinstance(data,dict): raise ValueError()
            if data.get('simulate_network_failure'): raise SourceUnavailable('SOURCE_NETWORK_FAILURE')
            if data.get('schema_version') != 1 or not isinstance(data.get('records'),list): raise ValueError()
            records = []
            for item in data['records']:
                if not isinstance(item,dict) or set(item) - {'offer_key','scheme_id','sif_id','fields'}: raise ValueError()
                records.append(RawNfoRecord(SourceIdentity(item['offer_key'],item.get('scheme_id'),item.get('sif_id')),item['fields']))
            return SourceSnapshot(tuple(records),data.get('complete'),data.get('verified_empty'),data.get('expected_count'),
                                  data.get('identity_contract'),'https://example.com/nfos/')
        except (KeyError, ValueError, TypeError): raise NfoValidationError('MALFORMED_SOURCE_RESPONSE') from None

class AmfiNfoSource:
    source_code, mode = 'AMFI_SIF_NFO', 'amfi'
    identity_contract = 'amfi-scheme-launch-v1'
    FIELD_MAP = {
        'investment_strategy':'Investment_Strategy', 'sif_name':'Specialized_Investment_Fund',
        'investment_objective':'Objective_of_Investment_Strategy', 'investment_strategy_type':'Type',
        'investment_strategy_category':'Category', 'launch_date':'New_Fund_Launch_Date',
        'earliest_closure_date':'New_Fund_Earliest_Closure_Date', 'offer_closure_date':'New_Fund_Offer_Closure_Date',
        'load_details':'Indicate_Load_Separately', 'offer_price':'Offer_Price_Rs',
        'minimum_subscription_amount':'Minimum_Subscription_Amount',
        'website_url':'For_Further_Details_Please_Visit_Website', 'scheme_information_document_url':'infoDocumentUrl',
    }
    def __init__(self, source_url='https://www.amfiindia.com/sif/new-fund-offer', *, allow_public_read=False, session=None, clock=time.monotonic, sleep=time.sleep):
        self.source_url = source_url
        self.allow_public_read, self.session, self.clock, self.sleep = allow_public_read, session, clock, sleep
    @staticmethod
    def listing(html):
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(html,'html.parser')
        candidates = []
        for script in soup.find_all('script'):
            text = script.string or ''
            if not text.startswith('self.__next_f.push(') or not text.endswith(')'): continue
            try: frame=json.loads(text[len('self.__next_f.push('):-1])
            except (ValueError,TypeError): continue
            if not isinstance(frame,list) or len(frame)!=2 or frame[0]!=1 or not isinstance(frame[1],str): continue
            for line in frame[1].splitlines():
                if not re.match(r'^[0-9a-f]+:\[',line): continue
                try: node=json.loads(line.split(':',1)[1])
                except ValueError: continue
                if isinstance(node,list) and len(node)==4 and isinstance(node[3],dict) and isinstance(node[3].get('data'),list):
                    data=node[3]['data']
                    if data and all(isinstance(group,dict) and 'MutualFund' in group and 'items' in group for group in data): candidates.append(data)
        if len(candidates)!=1: raise NfoValidationError('AMFI_LISTING_CONTRACT_CHANGED')
        records=[];seen=set()
        for group in candidates[0]:
            if not isinstance(group['items'],list) or not group['items']: raise NfoValidationError('AMFI_INCOMPLETE_LISTING')
            for item in group['items']:
                if not isinstance(item,dict) or any(not isinstance(item.get(k),str) or not item[k].strip() for k in ('Scheme_Id','sifId','Investment_Strategy','Specialized_Investment_Fund')):
                    raise NfoValidationError('AMFI_INVALID_LISTING_IDENTITY')
                identity=(item['sifId'],item['Scheme_Id'])
                if identity in seen: raise NfoValidationError('AMFI_DUPLICATE_LISTING_IDENTITY')
                seen.add(identity);records.append(item)
        return records
    def retrieve(self, *, timeout_seconds: float):
        if not self.allow_public_read: raise SourceUnavailable('LIVE_SOURCE_CONTRACT_AND_AUTHORIZATION_REQUIRED')
        if self.source_url!='https://www.amfiindia.com/sif/new-fund-offer': raise SourceUnavailable('UNVERIFIED_SOURCE_URL')
        import requests
        deadline=self.clock()+timeout_seconds
        owned=self.session is None
        session=self.session or requests.Session()
        if owned: session.trust_env=False
        def remaining():
            value=deadline-self.clock()
            if value<=0: raise TimeoutError('SOURCE_TIMEOUT')
            return value
        def get(url,params=None):
            for attempt in range(1,RequestPolicy.max_attempts+1):
                try:
                    response=session.get(url,params=params,timeout=(min(10,remaining()),min(30,remaining())),allow_redirects=False,stream=True)
                except requests.RequestException: raise SourceUnavailable('SOURCE_NETWORK_FAILURE') from None
                try:
                    if response.status_code==429 or 500<=response.status_code<=599:
                        delay=RequestPolicy.retry_delay(attempt,response.headers.get('Retry-After'),remaining())
                        self.sleep(delay);continue
                    if response.status_code!=200: raise SourceUnavailable('SOURCE_HTTP_FAILURE')
                    chunks=[];size=0
                    for chunk in response.iter_content(65536):
                        remaining();size+=len(chunk)
                        if size>3000000: raise NfoValidationError('SOURCE_RESPONSE_TOO_LARGE')
                        chunks.append(chunk)
                    return b''.join(chunks).decode('utf-8-sig')
                finally: response.close()
            raise SourceUnavailable('RETRIES_EXHAUSTED')
        try:
            listing=self.listing(get(self.source_url));records=[]
            for item in listing:
                remaining();self.sleep(min(1,remaining()))
                raw=json.loads(get('https://www.amfiindia.com/api/sif-nfo',{'Scheme_Id':item['Scheme_Id']}))
                groups=raw.get('NewFundOffer') if isinstance(raw,dict) else None
                if not isinstance(raw,dict) or raw.get('type')!='detailed' or not isinstance(groups,list) or not groups: raise NfoValidationError('AMFI_DETAIL_CONTRACT_CHANGED')
                details=[record for group in groups if isinstance(group,dict) and isinstance(group.get('items'),list) for record in group['items']]
                if len(details)!=1: raise NfoValidationError('AMFI_DETAIL_CARDINALITY_CHANGED')
                detail=details[0]
                if not isinstance(detail,dict) or any(detail.get(k)!=item[k] for k in ('Scheme_Id','sifId','Investment_Strategy','Specialized_Investment_Fund')):
                    raise NfoValidationError('AMFI_DETAIL_IDENTITY_MISMATCH')
                if any(k not in detail for k in self.FIELD_MAP.values()): raise NfoValidationError('AMFI_DETAIL_FIELD_MISSING')
                launch=detail['New_Fund_Launch_Date']
                if not isinstance(launch,str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T00:00:00\.000Z',launch): raise NfoValidationError('AMFI_INVALID_LAUNCH_IDENTITY')
                date.fromisoformat(launch[:10])
                # A conservative episode key: same strategy with another launch
                # date is retained as another offer, never merged by scheme alone.
                key=f"amfi:{item['sifId']}:{item['Scheme_Id']}:{launch[:10]}"
                fields={name:detail[key] for name,key in self.FIELD_MAP.items()}
                if detail.get('NewFundOfferClosureDate') is not None and detail['NewFundOfferClosureDate']!=fields['offer_closure_date']:
                    raise NfoValidationError('AMFI_CONFLICTING_CLOSURE_FIELDS')
                records.append(RawNfoRecord(SourceIdentity(key,item['Scheme_Id'],item['sifId']),fields))
            if self.listing(get(self.source_url))!=listing: raise NfoValidationError('AMFI_LISTING_CHANGED_DURING_FETCH')
            return SourceSnapshot(tuple(records),True,False,len(records),self.identity_contract,self.source_url)
        finally:
            if owned: session.close()
