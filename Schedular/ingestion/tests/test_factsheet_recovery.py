"""Factsheet recovery: partial caches, dates, exact cached bytes and real layouts."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import pymupdf

from factsheetDataIngestion.automation import reporting_period
from factsheetDataIngestion.monitor import cached_official_pdf, coverage, fund_period, load_profiles, refresh_house, run_once, save_house_pdfs
from factsheetDataIngestion.loader import FactsheetIngester, pdf_scheme_identities
from factsheetDataIngestion.app import extract_portfolio
from factsheetDataIngestion.new_layouts import extract_new_layouts
from factsheetDataIngestion.extended_adapters import extract_extended, row_holdings

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ROOT / 'tmp/factsheet-investigation'
ICICI_FIXTURE = next((ROOT/'data/factsheets/archive').glob('d3148818*.pdf'),
                    next((ROOT/'data/factsheets/latest').glob('ICICI*2026-10*.pdf'), None))


class FactsheetRecoveryTests(unittest.TestCase):
    def test_document_identity_is_read_from_pdf_not_renamed_json(self):
        with TemporaryDirectory() as folder, pymupdf.open() as doc:
            page=doc.new_page()
            page.insert_text((20,30),'Summit Equity Long-Short Fund',fontsize=10)
            path=Path(folder)/'report.pdf'
            doc.save(path)
            identities=pdf_scheme_identities(path)
        self.assertIn('summit equity long short fund',identities)
        self.assertNotIn('altiva equity long short fund',identities)

    def test_renamed_foreign_fund_is_rejected_before_database_writes(self):
        name='Altiva Equity Long-Short Fund'
        with TemporaryDirectory() as folder, pymupdf.open() as doc:
            page=doc.new_page()
            page.insert_text((20,30),'Summit Equity Long-Short Fund',fontsize=10)
            pdf=Path(folder)/'source.pdf'
            doc.save(pdf)
            data={'AMC / Fund House':'Edelweiss Mutual Fund', 'Portfolio Date':'30 September 2026',
                  'Extraction Validation':{'Status':'passed'}, 'Factsheet Source':{
                      'SHA256':hashlib.sha256(pdf.read_bytes()).hexdigest(),
                      'Local PDF':str(pdf),'Reporting Month':'2026-09'}}
            loader=FactsheetIngester.__new__(FactsheetIngester)
            loader.connection=Mock()
            loader._document_identities={}
            with self.assertRaisesRegex(ValueError,'matching registered scheme'):
                loader._load_scheme(1,name,data,{'Edelweiss Mutual Fund':2},{name:3},{},Path(folder),{})
            loader.connection.execute.assert_not_called()

    def test_existing_document_cannot_be_reassigned_to_a_different_amc(self):
        loader=FactsheetIngester.__new__(FactsheetIngester)
        loader.connection=Mock()
        loader.connection.execute.return_value.fetchone.return_value=(10,)
        with self.assertRaisesRegex(ValueError,'different AMC'):
            loader._upsert_document(1,20,{'sha256':'a'*64})
        self.assertEqual(loader.connection.execute.call_count,1)

    def test_targeted_refresh_keeps_other_publishers_cached_schemes(self):
        profiles=[{'id':'old','fund_house':'360 ONE Asset'}, {'id':'new','fund_house':'Tata Mutual Fund'}]
        previous={'fund_house':'360 ONE Asset','status':'unchanged','fund_count':1}
        with TemporaryDirectory() as folder:
            Path(folder,'monitor_state.json').write_text(json.dumps({'sources':{'old':previous}}),encoding='utf-8')
            with patch('factsheetDataIngestion.monitor.load_saved_schemes',return_value={'old fund':{}}), \
                 patch('factsheetDataIngestion.monitor.refresh_house',return_value=(
                     {'fund_house':'Tata Mutual Fund','status':'updated','fund_count':1},{'new fund':{}})) as refreshed, \
                 patch('factsheetDataIngestion.monitor.coverage',return_value={'Extracted Schemes':2,'Registered Schemes':2}) as covered, \
                 patch('factsheetDataIngestion.monitor.publish_latest_pdfs'):
                run_once(profiles,folder,refresh_ids={'new'})
        refreshed.assert_called_once()
        self.assertEqual(set(covered.call_args.args[2]),{'old fund','new fund'})

    def test_dynasif_invits_have_their_own_subtotal(self):
        rows=[['Portfolio as on September 30, 2026'],['Company','Sector','Weight'],
              ['Equity & Equity Related Total','',''],['Example Equity','Services','36.14'],
              ['Sub Total','','36.14'],['INVIT National Highways Infra Trust','Services','3.73'],
              ['Sub Total','','3.73']]
        table=Mock()
        table.extract.return_value=rows
        table.bbox=(0,0,100,100)
        page=Mock()
        page.find_tables.return_value.tables=[table]
        with patch('factsheetDataIngestion.app.expand_table_row',side_effect=lambda p,t,i,row:[row]):
            holdings,totals,_,_=extract_portfolio(page)
        self.assertEqual(holdings[-1]['Instrument'],'National Highways Infra Trust')
        self.assertEqual(holdings[-1]['Category'],'INVIT')
        self.assertEqual(totals,{'Equity & Equity Related':36.14,'INVIT':3.73})
    def test_reporting_month_uses_first_dated_phrase_not_calendar_order(self):
        self.assertEqual(reporting_period('30 October 2026. Inception: 15 May 2026.'), '2026-10')
        self.assertEqual(reporting_period('factsheet_October_2026_07112026123456.pdf'), '2026-10')

    def test_date_fallback_uses_this_scheme_pages(self):
        data = {'Portfolio Date': 'month end, we are overweight',
                'Published Pages': [{'Text': 'As on October 31, 2026'}]}
        self.assertEqual(fund_period(data, 'Portfolio as on September 30, 2026'), '2026-10')

    def refresh(self, complete=False, bad_month=False):
        names = ['DynaSIF Equity Long-Short Fund', 'DynaSIF Active Asset Allocator Long-Short Fund']
        with pymupdf.open() as doc:
            page = doc.new_page()
            for i, name in enumerate(names):
                page.insert_text((10, 30 + 20*i), name, fontsize=7)
            content = doc.tobytes()
        digest = hashlib.sha256(content).hexdigest()
        funds = {name: {'Portfolio Date': '30 September 2026',
                       'Extraction Validation': {'Status': 'passed'},
                       'Factsheet Source': {'SHA256': digest, 'Reporting Month': '2026-09',
                                           'PDF URL': 'https://example.invalid/factsheet.pdf'}}
                 for name in names}
        saved = deepcopy(funds if complete else {names[0]: funds[names[0]]})
        publisher = Mock()
        publisher.discover.return_value = [{'url': 'https://example.invalid/factsheet.pdf', 'page_url': 'https://example.invalid/'}]
        publisher.request.return_value = content
        profile = {'id': 'test', 'fund_house': '360 ONE Asset', 'known_documents': []}
        with TemporaryDirectory() as folder, \
             patch('factsheetDataIngestion.monitor.Publisher', return_value=publisher), \
             patch('factsheetDataIngestion.monitor.load_saved_schemes', return_value=saved), \
             patch('factsheetDataIngestion.monitor.extractor_version', return_value='test'), \
             patch('factsheetDataIngestion.monitor.extract_factsheet', return_value=deepcopy(funds)) as extract, \
             patch('factsheetDataIngestion.monitor.save_house_pdfs', return_value={}), \
             patch('factsheetDataIngestion.monitor.save_scheme_files', return_value={}):
            if bad_month:
                with patch('factsheetDataIngestion.monitor.fund_period', side_effect=[ValueError('unverified month'), '2026-09']):
                    result, loaded = refresh_house(profile, Path(folder), {'extractor_version': 'test'})
            else:
                result, loaded = refresh_house(profile, Path(folder), {'extractor_version': 'test'})
        return extract, result, loaded

    def test_partial_cache_is_reextracted(self):
        extract, result, funds = self.refresh()
        extract.assert_called_once()
        self.assertEqual(len(funds), 2)

    def test_complete_unchanged_cache_is_reused(self):
        extract, result, funds = self.refresh(complete=True)
        extract.assert_not_called()
        self.assertEqual(len(funds), 2)

    def test_one_invalid_month_does_not_discard_other_schemes(self):
        extract, result, funds = self.refresh(bad_month=True)
        self.assertIn('DynaSIF Active Asset Allocator Long-Short Fund', funds)
        self.assertIn('unverified month', result['failed_funds']['DynaSIF Equity Long-Short Fund'])

    def test_cached_download_requires_exact_hash(self):
        content = b'%PDF-1.7\npreviously verified official bytes'
        digest = hashlib.sha256(content).hexdigest()
        with TemporaryDirectory() as folder:
            archive = Path(folder) / 'archive'
            archive.mkdir()
            (archive / (digest + '.pdf')).write_bytes(content)
            item = {'url': 'https://example.invalid/factsheet.pdf', 'sha256': digest}
            self.assertEqual(cached_official_pdf(item, Path(folder), {})[0], content)
            (archive / (digest + '.pdf')).write_bytes(b'%PDF-1.7\ncorrupted')
            self.assertIsNone(cached_official_pdf(item, Path(folder), {}))

    def test_cached_legacy_paths_are_resolved_against_the_sif_project(self):
        content = b'%PDF-1.7\nprevious official PDF'
        digest = hashlib.sha256(content).hexdigest()
        with TemporaryDirectory() as folder:
            root=Path(folder)
            legacy=root/'SIF/output/latest'
            legacy.mkdir(parents=True)
            (legacy/'sample.pdf').write_bytes(content)
            with patch('factsheetDataIngestion.monitor.ROOT',root/'factsheetDataIngestion'):
                recovered=cached_official_pdf({'url':'https://example.invalid/sample.pdf',
                    'sha256':digest,'local_path':'output/latest/sample.pdf'},root/'data',{})
            self.assertEqual(recovered[0],content)

    def test_current_pdf_is_also_archived_by_hash(self):
        with TemporaryDirectory() as folder:
            original = Path(folder) / 'sample.pdf'
            original.write_bytes(b'%PDF-1.7\nverified')
            digest = hashlib.sha256(original.read_bytes()).hexdigest()
            funds = {'test': {'Factsheet Source': {'SHA256': digest, 'Local PDF': str(original),
                      'Reporting Month': '2026-10', 'PDF URL': 'https://example.invalid/factsheet.pdf'}}}
            save_house_pdfs(Path(folder), 'Test AMC', funds)
            self.assertEqual((Path(folder)/'archive'/f'{digest}.pdf').read_bytes(), original.read_bytes())

    def test_all_registered_publishers_have_official_profiles(self):
        profiles = load_profiles(ROOT / 'factsheetDataIngestion/official_sources.json')
        self.assertEqual(len(profiles), 20)
        from factsheetDataIngestion.fund_registry import FUND_HOUSES
        self.assertEqual({p['fund_house'] for p in profiles}, set(FUND_HOUSES.values()))

    def test_sector_and_securitization_headings_are_not_securities(self):
        rows = [{'cells': ['Telecom - Equipment & Accessories', '', '0.53', ''], 'page': 1},
                {'cells': ['Example Ltd.', '', '0.53', ''], 'page': 1},
                {'cells': ['Pass Through Certificates', '', '0.80', ''], 'page': 1},
                {'cells': ['Example Trust', 'AAA', '0.80', ''], 'page': 1}]
        holdings, totals, raw = row_holdings(rows, 'isif', sectors=True)
        self.assertEqual([h['Instrument'] for h in holdings], ['Example Ltd.', 'Example Trust'])
        self.assertEqual(holdings[0]['Sector'], 'Telecom - Equipment & Accessories')
        self.assertEqual(holdings[1]['Category'], 'Securitized Debt')


class DownloadedLayoutRegressionTests(unittest.TestCase):
    @unittest.skipUnless(list(SAMPLES.glob('arthaya-*.pdf')), 'Optional downloaded official PDF fixture')
    def test_arthaya_october_summary_keeps_nav_and_future_separate(self):
        with pymupdf.open(next(SAMPLES.glob('arthaya-*.pdf'))) as doc:
            data = extract_extended(doc, 'Union Mutual Fund')['Arthaya Equity Long-Short Fund']
        self.assertEqual(data['AUM (INR Cr)']['Month End AUM'], 131.11)
        self.assertEqual(data['NAV']['Direct Plan - Growth Option'], 9.738)
        self.assertEqual({m['Name'] for m in data['Fund Managers']},
                         {'Rajesh Aynor','Abhishek Shetty','Hiten Bhadra'})
        self.assertEqual(len(data['Portfolio']), 9)
        self.assertEqual(len(data['Derivative Portfolio']), 1)
        self.assertEqual(data['Derivative Portfolio'][0]['Percent to Net Assets'], 8.03)
        self.assertNotEqual(data['Extraction Validation']['Status'], 'failed')

    @unittest.skipUnless((ROOT/'data/factsheets/latest/Tata Mutual Fund.pdf').is_file(), 'Optional official PDF fixture')
    def test_titanium_allocator_preserves_signed_aggregate_exposure(self):
        with pymupdf.open(ROOT/'data/factsheets/latest/Tata Mutual Fund.pdf') as doc:
            data = extract_new_layouts(doc, 'Tata Mutual Fund')['Titanium Active Asset Allocator Long-Short Fund']
        self.assertTrue(all(h['Aggregate'] for h in data['Portfolio']))
        self.assertEqual(len(data['Portfolio']), 6)
        self.assertAlmostEqual(sum(h['Percent to Net Assets'] for h in data['Portfolio']), 100)
        self.assertEqual(len(data['Derivative Portfolio']), 3)
        self.assertEqual({h['Percent to Net Assets'] for h in data['Derivative Portfolio']}, {-11.5, -2.3, -0.3})
        futures=next(h for h in data['Derivative Portfolio'] if h['Percent to Net Assets']==-11.5)
        self.assertEqual(futures['Category'],'Index / Stock Futures')
        self.assertEqual(next(h for h in data['Portfolio'] if h['Percent to Net Assets']==22.6)['Category'],'Repo')
        self.assertNotEqual(data['Extraction Validation']['Status'], 'failed')

    @unittest.skipUnless(ICICI_FIXTURE, 'Optional official PDF fixture')
    def test_all_four_icici_october_reports_reconcile(self):
        with pymupdf.open(ICICI_FIXTURE) as doc:
            funds = extract_new_layouts(doc, 'ICICI Prudential Mutual Fund')
        self.assertEqual(len(funds), 4)
        self.assertTrue(all(data['Extraction Validation']['Status'] != 'failed' for data in funds.values()))
        self.assertTrue(all(fund_period(data, '') == '2026-10' for data in funds.values()))


if __name__ == '__main__':
    unittest.main()
