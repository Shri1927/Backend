"""Verified public AMFI contract, with synthetic responses for offline tests."""
from dataclasses import replace
import copy
import json
import os
import unittest
from unittest.mock import patch, MagicMock
import psycopg
from ingestion.amfi_nfo.client import AmfiNfoSource,SourceUnavailable
from ingestion.amfi_nfo.models import NfoValidationError
from ingestion.amfi_nfo.parser import normalize_snapshot
from ingestion.amfi_nfo.worker import NfoSettings,execute
from ingestion.tigzig.config import DatabaseConfig

def data():
    item={'Scheme_Id':'S-T1','sifId':'991','Investment_Strategy':'Synthetic contract strategy','Specialized_Investment_Fund':'Synthetic contract SIF'}
    details={**item,'Type':'Interval Fund','Category':'Hybrid','Objective_of_Investment_Strategy':'Complete objective.\nSecond paragraph.',
       'New_Fund_Launch_Date':'2026-12-04T00:00:00.000Z','New_Fund_Earliest_Closure_Date':None,
       'New_Fund_Offer_Closure_Date':'2026-12-18T00:00:00.000Z','Indicate_Load_Separately':'Complete published load conditions.',
       'Offer_Price_Rs':'Rs. 10 per Unit','Minimum_Subscription_Amount':'Rs.1000000 and in multiples of Re. 1/- thereafter.',
       'For_Further_Details_Please_Visit_Website':'https://example.com/fund','infoDocumentUrl':'https://example.com/sid.pdf'}
    return [dict(MutualFund=item['Specialized_Investment_Fund'],items=[item])],dict(NewFundOffer=[dict(MutualFund=item['Specialized_Investment_Fund'],items=[details])],type='detailed')
def html(groups):
    payload='5:'+json.dumps(['$','$L19',None,{'data':groups}])+'\n'
    return '<h1>New Fund Offer</h1><script>self.__next_f.push('+json.dumps([1,payload])+')</script>'
class Response:
    def __init__(self,body,status=200,headers=None):self.body=body.encode();self.status_code=status;self.headers=headers or {}
    def iter_content(self,size):yield self.body
    def close(self):pass
class Session:
    def __init__(self,groups=None,detail=None):
        default_groups,default_detail=data();self.groups=groups if groups is not None else default_groups;self.detail=detail if detail is not None else default_detail;self.calls=[];self.statuses=[]
    def get(self,url,**kwargs):
        self.calls.append((url,kwargs))
        if self.statuses:return self.statuses.pop(0)
        return Response(json.dumps(self.detail) if '/api/' in url else html(self.groups))
def adapter(session=None):return AmfiNfoSource(allow_public_read=True,session=session or Session(),sleep=lambda _:None)

class PublicAmfiTests(unittest.TestCase):
    def test_production_import_requires_explicit_opt_in_verified_tls_and_no_fixtures(self):
        config=DatabaseConfig('research-db',5432,'sif_research','sif_worker','test-only','verify-full',10,15000)
        settings=NfoSettings(enabled=True,mode='amfi',environment='production')
        for cfg, opts in [
            (config,settings),
            (replace(config,sslmode='disable'),replace(settings,allow_public_import=True)),
            (config,replace(settings,allow_public_import=True,allow_local_fixtures=True)),
            (config,replace(settings,allow_public_import=True,allow_public_local_import=True)),
        ]:
            with self.subTest(opts=opts),patch('psycopg.connect',side_effect=AssertionError('Must reject before connecting')):
                self.assertEqual(execute(cfg,opts).error_code,'PRODUCTION_PUBLIC_IMPORT_OPT_IN_AND_TLS_REQUIRED')

    def test_production_worker_uses_real_adapter_and_checks_actual_database_identity(self):
        config=DatabaseConfig('research-db',5432,'sif_research','sif_worker','test-only','verify-full',10,15000)
        settings=NfoSettings(enabled=True,mode='amfi',environment='production',allow_public_import=True)
        connection=MagicMock();connection.execute.return_value.fetchone.return_value=(config.dbname,config.user)
        repository=MagicMock();repository.acquire.return_value=True;repository.begin_run.return_value=42;repository.publish.return_value={}
        with patch('psycopg.connect') as connect,patch('ingestion.amfi_nfo.worker.NfoRepository',return_value=repository),patch('ingestion.amfi_nfo.worker.verify_fixture_isolation',side_effect=AssertionError('Production is not a local fixture')):
            connect.return_value.__enter__.return_value=connection
            result=execute(config,settings,adapter())
            self.assertEqual(result.status,'succeeded');repository.publish.assert_called_once()
            self.assertEqual(connect.call_args.kwargs['sslmode'],'verify-full')
            connection.execute.return_value.fetchone.return_value=('wrong_database',config.user)
            self.assertEqual(execute(config,settings,adapter()).error_code,'DATABASE_OR_CONFIGURATION_UNAVAILABLE')

    def test_actual_request_contract_and_complete_listing(self):
        session=Session();snapshot=adapter(session).retrieve(timeout_seconds=30)
        self.assertTrue(snapshot.complete);self.assertEqual(snapshot.identity_contract,'amfi-scheme-launch-v1')
        self.assertEqual(session.calls[1][0],'https://www.amfiindia.com/api/sif-nfo')
        self.assertEqual(session.calls[1][1]['params'],{'Scheme_Id':'S-T1'})
        self.assertEqual(len(session.calls),3);self.assertTrue(all(not kwargs['allow_redirects'] for _,kwargs in session.calls))
    def test_all_thirteen_fields_dates_and_exact_published_terms(self):
        record=normalize_snapshot(adapter().retrieve(timeout_seconds=30))[0]
        self.assertEqual(len(record.fields),13);self.assertEqual(str(record.fields['launch_date']),'2026-12-04')
        self.assertIsNone(record.fields['earliest_closure_date']);self.assertEqual(str(record.fields['offer_closure_date']),'2026-12-18')
        self.assertEqual(str(record.fields['minimum_subscription_amount']),'1000000.000000')
        self.assertEqual(record.field_presence['minimum_subscription_amount'],'present_with_terms')
        self.assertIn('multiples of Re. 1/-',record.raw_fields['minimum_subscription_amount'])
        self.assertEqual(record.fields['scheme_information_document_url'],'https://example.com/sid.pdf')
    def test_identity_includes_source_scheme_sif_and_offer_launch(self):
        a=adapter().retrieve(timeout_seconds=30).records[0].identity
        self.assertEqual(a.offer_key,'amfi:991:S-T1:2026-12-04')
        session=Session();session.detail['NewFundOffer'][0]['items'][0]['New_Fund_Launch_Date']='2027-01-04T00:00:00.000Z'
        self.assertNotEqual(a.offer_key,adapter(session).retrieve(timeout_seconds=30).records[0].identity.offer_key)
    def test_unknown_amount_conditions_fail_instead_of_losing_terms(self):
        session=Session();session.detail['NewFundOffer'][0]['items'][0]['Minimum_Subscription_Amount']='1000000 or subject to approval'
        with self.assertRaises(NfoValidationError):normalize_snapshot(adapter(session).retrieve(timeout_seconds=30))
    def test_amount_term_change_changes_content_hash(self):
        first=normalize_snapshot(adapter().retrieve(timeout_seconds=30))[0]
        session=Session();session.detail['NewFundOffer'][0]['items'][0]['Minimum_Subscription_Amount']='Rs.1000000 and in multiples of Re. 2/- thereafter.'
        second=normalize_snapshot(adapter(session).retrieve(timeout_seconds=30))[0]
        self.assertNotEqual(first.content_sha256,second.content_sha256)
    def test_missing_field_is_not_null(self):
        session=Session();del session.detail['NewFundOffer'][0]['items'][0]['infoDocumentUrl']
        with self.assertRaisesRegex(NfoValidationError,'FIELD_MISSING'):adapter(session).retrieve(timeout_seconds=30)
    def test_detail_identity_conflict_rejected(self):
        session=Session();session.detail['NewFundOffer'][0]['items'][0]['sifId']='992'
        with self.assertRaisesRegex(NfoValidationError,'IDENTITY_MISMATCH'):adapter(session).retrieve(timeout_seconds=30)
    def test_duplicate_listing_and_unverified_empty_rejected(self):
        groups,_=data()
        for value in [groups+groups,[]]:
            with self.subTest(value=value),self.assertRaises(NfoValidationError):AmfiNfoSource.listing(html(value))
    def test_conflicting_closure_alias_rejected(self):
        session=Session();session.detail['NewFundOffer'][0]['items'][0]['NewFundOfferClosureDate']='2026-12-19T00:00:00.000Z'
        with self.assertRaisesRegex(NfoValidationError,'CONFLICTING_CLOSURE'):adapter(session).retrieve(timeout_seconds=30)
    def test_http_failure_and_redirect_are_not_followed(self):
        for status in [301,403,404]:
            session=Session();session.statuses=[Response('',status)]
            with self.subTest(status=status),self.assertRaises(SourceUnavailable):adapter(session).retrieve(timeout_seconds=30)
            self.assertEqual(len(session.calls),1)
    def test_rate_limit_retry_is_bounded(self):
        session=Session();session.statuses=[Response('',429,{'Retry-After':'1'})]
        self.assertEqual(len(adapter(session).retrieve(timeout_seconds=30).records),1)
        session=Session();session.statuses=[Response('',429,{'Retry-After':'300'})]
        with self.assertRaises(TimeoutError):adapter(session).retrieve(timeout_seconds=30)
    def test_unknown_source_host_remains_guarded(self):
        with self.assertRaises(SourceUnavailable):AmfiNfoSource('https://example.com/',allow_public_read=True).retrieve(timeout_seconds=30)
    def test_worker_public_import_rejects_shared_database_before_connect(self):
        config=DatabaseConfig('remote.example.com',5432,'shared','user','secret','disable',10,15000)
        settings=NfoSettings(enabled=True,mode='amfi',environment='development',allow_public_local_import=True)
        with patch('psycopg.connect',side_effect=AssertionError('Must not connect')):
            self.assertEqual(execute(config,settings).error_code,'LOCAL_PUBLIC_IMPORT_OPT_IN_REQUIRED')

@unittest.skipUnless(os.environ.get('NFO_TEST_DATABASE')=='sif_nfo_test','Isolated local integration database required')
class PublicAmfiDatabaseTests(unittest.TestCase):
    def test_shared_worker_stores_real_contract_and_preserves_amount_conditions(self):
        config=DatabaseConfig.from_env()
        self.assertEqual(config.host,'127.0.0.1');self.assertEqual(config.dbname,'sif_nfo_test')
        with psycopg.connect(**config.connection_kwargs(),autocommit=True) as connection:
            marker=connection.execute("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()").fetchone()[0]
            self.assertEqual(marker,'SIFGURU_ISOLATED_LOCAL_TEST')
            connection.execute('TRUNCATE public.sif_nfo_offers')
            settings=NfoSettings(enabled=True,mode='amfi',environment='test',allow_public_local_import=True)
            result=execute(config,settings,adapter());self.assertEqual(result.status,'succeeded')
            row=connection.execute("SELECT source_code,raw_fields->>'minimum_subscription_amount',field_presence->>'minimum_subscription_amount' FROM public.sif_nfo_offers").fetchone()
            self.assertEqual(row[0],'AMFI_SIF_NFO');self.assertEqual(row[2],'present_with_terms');self.assertIn('multiples',row[1])
            self.assertEqual(execute(config,settings,adapter()).unchanged,1)
