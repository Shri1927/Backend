"""Offline contract tests plus opt-in real, isolated PostgreSQL integration tests."""
from dataclasses import replace
from datetime import date
from decimal import Decimal
import copy
import json
import os
from pathlib import Path
import threading
import unittest
from unittest.mock import patch
import psycopg
from ingestion.tigzig.config import DatabaseConfig
from ingestion.amfi_nfo.client import FixtureNfoSource, AmfiNfoSource, SourceUnavailable, RequestPolicy
from ingestion.amfi_nfo.models import FIELDS, NfoValidationError
from ingestion.amfi_nfo.parser import normalize_snapshot, normalize_record, amount_value, date_value, safe_url, text_value
from ingestion.amfi_nfo.repository import NfoRepository
from ingestion.amfi_nfo.worker import NfoSettings, execute

FIXTURES = Path(__file__).parents[1]/'amfi_nfo/fixtures'
def source(name='complete'): return FixtureNfoSource(FIXTURES/(name+'.json'))
def snapshot(name='complete'): return source(name).retrieve(timeout_seconds=300)

class NfoParserTests(unittest.TestCase):
    def test_all_thirteen_fields_and_stable_identity(self):
        records = normalize_snapshot(snapshot())
        self.assertEqual(set(records[0].fields),set(FIELDS))
        self.assertEqual(records[0].identity.offer_key,'fixture-aurora-equity-2026-12')
        self.assertEqual(len(records),4)
        self.assertEqual(len({r.identity.sif_id for r in records}),1)
    def test_documented_date_formats(self):
        for value in ['2026-12-15','15/12/2026','15-12-2026','15 Dec 2026']:
            self.assertEqual(date_value(value),date(2026,12,15))
        self.assertIsNone(date_value(None))
    def test_invalid_dates_not_repaired(self):
        for value in ['2026-02-30','2026-2-01','31/04/2026','','N/A',20261215]:
            with self.subTest(value=value),self.assertRaises(NfoValidationError): date_value(value)
    def test_decimal_indian_and_currency_formats(self):
        for value in ['10,00,000.00','₹10,00,000','INR 1,000,000','Rs. 1000000',Decimal('1000000')]:
            self.assertEqual(amount_value(value),Decimal('1000000.000000'))
        self.assertEqual(amount_value('10.000001'),Decimal('10.000001'))
    def test_conditional_amount_precision_and_float_rejected(self):
        for value in [10.5,True,'10 per unit','10 or more','-1','1,00','NaN','Infinity','1.0000001','1000000000000000000']:
            with self.subTest(value=value),self.assertRaises(NfoValidationError): amount_value(value)
    def test_complete_text_and_meaningful_newlines(self):
        r=normalize_snapshot(snapshot())[0]
        self.assertGreater(len(r.fields['investment_objective']),2000)
        self.assertGreater(len(r.fields['load_details']),1900)
        self.assertIn('\n',r.fields['investment_objective'])
        self.assertIn('& limitations.',r.fields['investment_objective'])
        self.assertEqual(text_value('<p>A &amp; B</p><script>secret()</script><p>C<br>D</p>'),'A & B\n\nC\nD')
    def test_actual_href_and_relative_resolution(self):
        self.assertEqual(safe_url({'href':'../documents/sid.pdf'},'https://example.com/nfos/'),'https://example.com/documents/sid.pdf')
        self.assertEqual(safe_url('http://example.com/a?x=1&amp;y=2','https://example.com/'),'http://example.com/a?x=1&y=2')
    def test_unsafe_urls(self):
        for value in ['javascript:x','data:x','file:///a','https://user:pass@example.com','http://localhost/a','http://127.0.0.1','http://10.1.2.3','http://169.254.169.254','http://[::1]','http://127.1','http://2130706433','http://0x7f000001','https://server.local/a','https://example.com/\nunsafe','https://example.com:bad/a']:
            with self.subTest(value=value),self.assertRaises((NfoValidationError,ValueError)): safe_url(value,'https://example.com/')
    def test_explicit_null_is_unavailable(self):
        for name,field in [('NF-T02','offer_closure_date'),('NF-T03','website_url'),('NF-T04','scheme_information_document_url')]:
            r=normalize_snapshot(snapshot(name))[0]
            self.assertIsNone(r.fields[field]);self.assertEqual(r.field_presence[field],'unavailable')
    def test_missing_and_extra_field_is_extraction_failure(self):
        r=snapshot().records[0]
        for fields in [{k:v for k,v in r.fields.items() if k!='load_details'},{**r.fields,'benchmark':'not allowed'}]:
            with self.assertRaises(NfoValidationError):normalize_record(replace(r,fields=fields),'https://example.com/')
    def test_malformed_text_does_not_become_null(self):
        with self.assertRaises(NfoValidationError):text_value({'bad':'response'})
        with self.assertRaises(NfoValidationError):text_value('   ')
    def test_content_hash_stable_but_changes_with_business_data(self):
        a=normalize_snapshot(snapshot())[0];b=normalize_snapshot(snapshot())[0]
        self.assertEqual(a.content_sha256,b.content_sha256)
        self.assertNotEqual(a.content_sha256,normalize_snapshot(snapshot('NF-T10'))[0].content_sha256)
    def test_invalid_and_partial_scenarios(self):
        for name in ['NF-T09','NF-T13','NF-T14','NF-T15','NF-T16','NF-T18']:
            with self.subTest(name=name),self.assertRaises(NfoValidationError):normalize_snapshot(snapshot(name))
    def test_verified_empty(self):self.assertEqual(normalize_snapshot(snapshot('NF-T17')),[])
    def test_wrong_enumeration_count_and_identity_contract(self):
        for s in [replace(snapshot(),expected_count=5),replace(snapshot(),identity_contract='unverified-scheme-id')]:
            with self.assertRaises(NfoValidationError):normalize_snapshot(s)
    def test_live_adapter_always_unavailable_and_no_network(self):
        with patch('requests.sessions.Session.request',side_effect=AssertionError('Network prohibited')):
            with self.assertRaisesRegex(SourceUnavailable,'AUTHORIZATION_REQUIRED'):AmfiNfoSource().retrieve(timeout_seconds=10)
    def test_simulated_network_failure(self):
        with self.assertRaises(SourceUnavailable):snapshot('NF-T20')
    def test_bounded_retry_policy(self):
        self.assertEqual(RequestPolicy.retry_delay(1,'2',10),2)
        with self.assertRaises(TimeoutError):RequestPolicy.retry_delay(1,'300',10)
        with self.assertRaises(SourceUnavailable):RequestPolicy.retry_delay(3,None,10)
    def test_disabled_worker_does_not_connect(self):
        with patch('psycopg.connect',side_effect=AssertionError('Must not connect')):
            self.assertEqual(execute(settings=NfoSettings()).status,'disabled')
    def test_fixture_shared_or_remote_guard_prevents_connection(self):
        config=DatabaseConfig('remote.example.com',5432,'shared','worker','secret','disable',10,15000)
        with patch('psycopg.connect',side_effect=AssertionError('Must not connect')):
            result=execute(config,NfoSettings(enabled=True,allow_local_fixtures=True,environment='development'))
            self.assertEqual(result.error_code,'FIXTURE_DATABASE_ISOLATION_REQUIRED')

@unittest.skipUnless(os.environ.get('NFO_TEST_DATABASE')=='sif_nfo_test','Opt-in isolated local NFO database required')
class NfoDatabaseTests(unittest.TestCase):
    def setUp(self):
        self.config=DatabaseConfig.from_env()
        if self.config.host!='127.0.0.1' or self.config.dbname!='sif_nfo_test': raise RuntimeError('Unsafe test target')
        self.connection=psycopg.connect(**self.config.connection_kwargs(),autocommit=True)
        marker=self.connection.execute("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()").fetchone()[0]
        if marker!='SIFGURU_ISOLATED_LOCAL_TEST':raise RuntimeError('Unsafe test database marker')
        self.connection.execute('TRUNCATE public.sif_nfo_offers RESTART IDENTITY')
        self.settings=NfoSettings(enabled=True,allow_local_fixtures=True,environment='test')
    def tearDown(self):self.connection.close()
    def run_fixture(self,name='complete',**kw):return execute(self.config,self.settings,source(name),**kw)
    def rows(self):return self.connection.execute('SELECT nfo_id,source_offer_key,content_sha256,is_listed,offer_closure_date,minimum_subscription_amount FROM public.sif_nfo_offers ORDER BY nfo_id').fetchall()
    def test_initial_insert_and_success_audit(self):
        result=self.run_fixture();self.assertEqual(result.inserted,4);self.assertEqual(result.status,'succeeded')
        row=self.connection.execute('SELECT status,fetched_count,metadata FROM public.sif_ingestion_runs WHERE run_id=%s',(result.run_id,)).fetchone()
        self.assertEqual(row[0:2],('SUCCEEDED',4));self.assertTrue(row[2]['complete'])
        fields=self.connection.execute('SELECT offer_price,launch_date,field_presence FROM public.sif_nfo_offers WHERE nfo_id=1').fetchone()
        self.assertEqual(fields[:2],(Decimal('10'),date(2026,12,15)));self.assertEqual(len(fields[2]),13)
    def test_repeat_unchanged_keeps_count_identity_changed_timestamp(self):
        self.run_fixture();first=self.rows()
        changed=self.connection.execute('SELECT last_changed_at FROM public.sif_nfo_offers ORDER BY nfo_id').fetchall()
        second=self.run_fixture();self.assertEqual(second.unchanged,4);self.assertEqual(first,self.rows())
        self.assertEqual(changed,self.connection.execute('SELECT last_changed_at FROM public.sif_nfo_offers ORDER BY nfo_id').fetchall())
    def test_closure_update_same_id(self):
        self.run_fixture();result=self.run_fixture('NF-T10');self.assertEqual(result.updated,1)
        self.assertEqual(self.rows()[0][0],1);self.assertEqual(self.rows()[0][4],date(2026,12,28));self.assertEqual(len(self.rows()),4)
    def test_minimum_update_decimal(self):
        self.run_fixture();self.assertEqual(self.run_fixture('NF-T11').updated,1);self.assertEqual(self.rows()[0][5],Decimal('1250000'))
    def test_disappearance_retained_and_reappearance_same_id(self):
        self.run_fixture();self.assertEqual(self.run_fixture('NF-T12').unlisted,1)
        self.assertEqual(len(self.rows()),4);self.assertFalse(self.rows()[-1][3]);self.run_fixture();self.assertTrue(self.rows()[-1][3]);self.assertEqual(self.rows()[-1][0],4)
    def test_partial_malformed_duplicate_network_preserve_snapshot(self):
        self.run_fixture();first=self.rows()
        for name in ['NF-T09','NF-T13','NF-T14','NF-T15','NF-T16','NF-T18','NF-T20']:
            with self.subTest(name=name):
                result=self.run_fixture(name);self.assertEqual(result.status,'failed');self.assertEqual(self.rows(),first)
                self.assertEqual(self.connection.execute('SELECT status FROM public.sif_ingestion_runs WHERE run_id=%s',(result.run_id,)).fetchone()[0],'FAILED')
    def test_conflicting_identity_preserves_offer(self):
        self.run_fixture();first=self.rows();result=self.run_fixture('NF-T19')
        self.assertEqual(result.error_code,'CONFLICTING_SOURCE_IDENTITY');self.assertEqual(self.rows(),first)
    def test_verified_empty_unlists_without_deleting(self):
        self.run_fixture();result=self.run_fixture('NF-T17');self.assertEqual(result.unlisted,4)
        self.assertEqual(len(self.rows()),4);self.assertFalse(any(r[3] for r in self.rows()))
    def test_publication_exception_rolls_back_rows_and_success_audit(self):
        self.run_fixture();first=self.rows()
        def fail():raise RuntimeError('secret must not reach logs')
        result=self.run_fixture('NF-T10',before_commit=fail);self.assertEqual(result.status,'failed');self.assertEqual(first,self.rows())
        row=self.connection.execute('SELECT status,error_summary FROM public.sif_ingestion_runs WHERE run_id=%s',(result.run_id,)).fetchone()
        self.assertEqual(row,('FAILED','INGESTION_FAILED'))
    def test_advisory_lock_across_manual_scopes(self):
        repository=NfoRepository(self.connection);self.assertTrue(repository.acquire())
        try:self.assertEqual(self.run_fixture().error_code,'SOURCE_LOCK_BUSY')
        finally:repository.release()
        self.assertEqual(self.run_fixture().status,'succeeded')
    def test_concurrent_executions_only_one_publishes(self):
        started,release=threading.Event(),threading.Event();results=[]
        class SlowSource(FixtureNfoSource):
            def retrieve(self,*,timeout_seconds):
                started.set();release.wait(5);return super().retrieve(timeout_seconds=timeout_seconds)
        thread=threading.Thread(target=lambda:results.append(execute(self.config,self.settings,SlowSource(FIXTURES/'complete.json'))))
        thread.start();self.assertTrue(started.wait(5))
        try:self.assertEqual(self.run_fixture().exit_code,75)
        finally:release.set();thread.join(5)
        self.assertEqual(results[0].inserted,4);self.assertEqual(len(self.rows()),4)
    def test_timeout_rolls_back(self):
        self.run_fixture();first=self.rows();ticks=[0]
        def clock():return ticks[0]
        def expire():ticks[0]=301
        result=self.run_fixture('NF-T10',clock=clock,before_commit=expire)
        self.assertEqual(result.error_code,'SOURCE_TIMEOUT');self.assertEqual(first,self.rows())
    def test_lost_session_crash_recovered_under_source_lock(self):
        crashed=psycopg.connect(**self.config.connection_kwargs(),autocommit=True);repo=NfoRepository(crashed)
        self.assertTrue(repo.acquire());run=repo.begin_run('LOCAL_NFO_FIXTURE','fixture','crash-test');crashed.close()
        self.assertEqual(self.run_fixture().status,'succeeded')
        self.assertEqual(self.connection.execute('SELECT status FROM public.sif_ingestion_runs WHERE run_id=%s',(run,)).fetchone()[0],'CANCELLED')
    def test_wrong_actual_database_marker_refused(self):
        from ingestion.amfi_nfo.worker import verify_fixture_isolation
        with patch.object(type(self.connection),'execute') as query:
            query.return_value.fetchone.return_value=('sif_nfo_test','127.0.0.1','SHARED')
            with self.assertRaises(ValueError):verify_fixture_isolation(self.config,self.settings,self.connection)
    def test_rls_grants_and_indexes(self):
        row=self.connection.execute("SELECT relrowsecurity FROM pg_class WHERE oid='public.sif_nfo_offers'::regclass").fetchone();self.assertTrue(row[0])
        for role,permission,expected in [('sif_backend','SELECT',True),('sif_backend','INSERT',False),('sif_backend','UPDATE',False),('sif_ingestion','INSERT',True),('sif_ingestion','DELETE',False),('sif_ingestion','TRUNCATE',False)]:
            self.assertEqual(self.connection.execute('SELECT has_table_privilege(%s,%s,%s)',(role,'public.sif_nfo_offers',permission)).fetchone()[0],expected)
        self.assertGreaterEqual(self.connection.execute("SELECT count(*) FROM pg_indexes WHERE tablename='sif_nfo_offers'").fetchone()[0],8)
    def test_failed_validation_rejection_is_sanitized(self):
        result=self.run_fixture('NF-T15');row=self.connection.execute('SELECT error_code,error_message,raw_row FROM public.sif_ingestion_rejections WHERE run_id=%s',(result.run_id,)).fetchone()
        self.assertEqual(row[0],'UNSAFE_URL');self.assertNotIn('javascript',json.dumps(row));self.assertEqual(row[2],{'field':'website_url'})
        self.assertEqual(self.connection.execute('SELECT fetched_count FROM public.sif_ingestion_runs WHERE run_id=%s',(result.run_id,)).fetchone()[0],4)
