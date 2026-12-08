"""The fixture-v1 contract is explicit; no inferred AMFI field mappings."""
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
import hashlib
import html
from html.parser import HTMLParser
import ipaddress
import json
import re
from urllib.parse import urljoin, urlsplit, urlunsplit
from .models import (FIELDS, DATE_FIELDS, AMOUNT_FIELDS, URL_FIELDS,
                     NfoValidationError, NormalizedNfoRecord, SourceSnapshot)

class _Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.hidden = [], 0
    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'iframe', 'object'): self.hidden += 1
        if not self.hidden and tag in ('br','p','div','li','h1','h2','h3'): self.parts.append('\n')
    def handle_endtag(self, tag):
        if tag in ('script','style','iframe','object') and self.hidden: self.hidden -= 1
        if not self.hidden and tag in ('p','div','li','h1','h2','h3'): self.parts.append('\n')
    def handle_data(self, data):
        if not self.hidden: self.parts.append(data)

def text_value(value):
    if value is None: return None
    if not isinstance(value, str): raise NfoValidationError('INVALID_TEXT')
    parser = _Text(); parser.feed(value); parser.close()
    value = ''.join(parser.parts).replace('\r\n','\n').replace('\r','\n').replace('\xa0',' ')
    value = '\n'.join(re.sub(r'[^\S\n]+', ' ', line).strip() for line in value.split('\n'))
    value = re.sub(r'\n{3,}', '\n\n', value).strip()
    if not value or '\x00' in value: raise NfoValidationError('EMPTY_OR_INVALID_TEXT')
    return value

def date_value(value):
    if value is None: return None
    if not isinstance(value, str): raise NfoValidationError('INVALID_DATE')
    value = value.strip()
    # Documented local fixture formats only. English month abbreviations are fixed.
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        try: return date.fromisoformat(value)
        except ValueError: pass
    for pattern, fmt in [(r'\d{2}/\d{2}/\d{4}','%d/%m/%Y'), (r'\d{2}-\d{2}-\d{4}','%d-%m-%Y')]:
        if re.fullmatch(pattern, value):
            try: return datetime.strptime(value, fmt).date()
            except ValueError: pass
    match = re.fullmatch(r'(\d{2}) ([A-Za-z]{3}) (\d{4})', value)
    if match:
        try: return date(int(match[3]), ('jan feb mar apr may jun jul aug sep oct nov dec'.split()).index(match[2].lower())+1, int(match[1]))
        except ValueError: pass
    raise NfoValidationError('INVALID_DATE')

def amount_value(value):
    if value is None: return None
    if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)): raise NfoValidationError('INVALID_AMOUNT')
    raw = str(value).strip()
    raw = re.sub(r'^(?:₹|INR\s*|Rs\.?\s*)', '', raw).strip()
    if not re.fullmatch(r'(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,6})?',raw):
        raise NfoValidationError('INVALID_AMOUNT')
    try: result = Decimal(raw.replace(',',''))
    except InvalidOperation: raise NfoValidationError('INVALID_AMOUNT')
    if not result.is_finite() or result < 0 or result >= Decimal('1e18'): raise NfoValidationError('INVALID_AMOUNT')
    return result.quantize(Decimal('0.000001'))

def safe_url(value, base_url):
    if value is None: return None
    # Actual anchor destinations can be supplied explicitly, never visible anchor labels.
    if isinstance(value, dict) and set(value) == {'href'}: value = value['href']
    if not isinstance(value, str) or not value.strip(): raise NfoValidationError('INVALID_URL')
    value = html.unescape(value).strip()
    if re.search(r'[\x00-\x20\x7f\\]', value): raise NfoValidationError('UNSAFE_URL')
    try:
        url = urlsplit(urljoin(base_url, value))
        host = (url.hostname or '').encode('idna').decode('ascii').lower().rstrip('.')
        port = url.port
    except (ValueError, UnicodeError): raise NfoValidationError('UNSAFE_URL')
    if url.scheme not in ('http','https') or url.username is not None or url.password is not None or not host or port == 0:
        raise NfoValidationError('UNSAFE_URL')
    try:
        address = ipaddress.ip_address(host)
        if not address.is_global or address.is_multicast or address.is_reserved: raise NfoValidationError('UNSAFE_URL')
    except ValueError:
        if ('.' not in host or host.endswith(('.localhost','.local','.internal','.test','.invalid'))
            or host == 'localhost' or not re.fullmatch(r'[a-z0-9.-]+',host)
            or any(not part or len(part)>63 or part.startswith('-') or part.endswith('-') for part in host.split('.'))
            or re.fullmatch(r'(?:0x[0-9a-f]+|[0-9.]+)',host)
            or re.fullmatch(r'[0-9a-fx.]+',host) and host.split('.')[-1].isdigit()):
            raise NfoValidationError('UNSAFE_URL')
    return urlunsplit((url.scheme, url.netloc, url.path, url.query, url.fragment))

def normalize_record(record, base_url, contract='fixture-offer-v1'):
    identity = record.identity
    if not isinstance(identity.offer_key,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]{0,199}',identity.offer_key):
        raise NfoValidationError('INVALID_OFFER_IDENTITY')
    for identifier in (identity.scheme_id,identity.sif_id):
        if identifier is not None and (not isinstance(identifier,str) or not re.fullmatch(r'[A-Za-z0-9._:-]{1,100}',identifier)):
            raise NfoValidationError('INVALID_SOURCE_IDENTITY', offer_key=identity.offer_key)
    if not isinstance(record.fields,dict) or set(record.fields) != set(FIELDS):
        raise NfoValidationError('FIELD_CONTRACT_MISMATCH', offer_key=identity.offer_key)
    fields, presence, terms = {}, {}, {}
    for name in FIELDS:
        raw = record.fields[name]
        presence[name] = 'unavailable' if raw is None else 'present'
        try:
            value=raw
            if contract=='amfi-scheme-launch-v1' and isinstance(raw,str):
                if name in DATE_FIELDS and re.fullmatch(r'\d{4}-\d{2}-\d{2}T00:00:00\.000Z',raw): value=raw[:10]
                if name in AMOUNT_FIELDS:
                    unit=re.fullmatch(r'(Rs\.?\s*[\d,.]+)\s+per Unit',raw,re.I)
                    multiple=re.fullmatch(r'(Rs\.?\s*[\d,.]+)\s+and in multiples of Re\.\s*([\d,.]+)/- thereafter\.',raw,re.I)
                    if unit or multiple:
                        value=(unit or multiple)[1]
                        if multiple and amount_value(multiple[2])<=0: raise NfoValidationError('INVALID_AMOUNT_INCREMENT')
                        terms[name]=raw;presence[name]='present_with_terms'
            fields[name] = (date_value(value) if name in DATE_FIELDS else amount_value(value) if name in AMOUNT_FIELDS
                            else safe_url(raw,base_url) if name in URL_FIELDS else text_value(raw))
        except NfoValidationError as error:
            raise NfoValidationError(error.issue.code,name,identity.offer_key) from None
    if any(fields[x] is None for x in ('investment_strategy','sif_name')): raise NfoValidationError('REQUIRED_NAME_UNAVAILABLE', offer_key=identity.offer_key)
    for before, after in [('launch_date','earliest_closure_date'),('launch_date','offer_closure_date'),('earliest_closure_date','offer_closure_date')]:
        if fields[before] and fields[after] and fields[before]>fields[after]: raise NfoValidationError('INVALID_DATE_ORDER',after,identity.offer_key)
    canonical = json.dumps({**fields,**({'_amount_terms':terms} if terms else {})},sort_keys=True,ensure_ascii=False,default=str,separators=(',',':'))
    return NormalizedNfoRecord(identity,fields,record.fields,presence,hashlib.sha256(canonical.encode()).hexdigest())

def normalize_snapshot(snapshot: SourceSnapshot, check_deadline=lambda: None):
    if (snapshot.complete is not True or type(snapshot.expected_count) is not int or snapshot.expected_count != len(snapshot.records)
        or snapshot.identity_contract not in ('fixture-offer-v1','amfi-scheme-launch-v1')):
        raise NfoValidationError('INCOMPLETE_SOURCE_SNAPSHOT')
    if not snapshot.records and snapshot.verified_empty is not True: raise NfoValidationError('UNVERIFIED_EMPTY_SNAPSHOT')
    if snapshot.records and snapshot.verified_empty: raise NfoValidationError('CONTRADICTORY_EMPTY_SNAPSHOT')
    seen, records = set(), []
    for raw in snapshot.records:
        check_deadline()
        record = normalize_record(raw, snapshot.base_url, snapshot.identity_contract)
        if record.identity.offer_key in seen: raise NfoValidationError('DUPLICATE_OFFER_KEY',offer_key=record.identity.offer_key)
        seen.add(record.identity.offer_key); records.append(record)
    return records
