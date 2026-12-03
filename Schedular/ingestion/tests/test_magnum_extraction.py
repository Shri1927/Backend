"""Regression against SBI's official September 2026 summary factsheet.

Fixture: https://www.sbimf.com/docs/default-source/sif-scheme-facsheets/
magnum-sif-as-on-september-2026.pdf?sfvrsn=31c9d72b_6
"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

from factsheetDataIngestion.app import extract_factsheet
from factsheetDataIngestion.monitor import Publisher, latest_candidates, load_profiles

ROOT = Path(__file__).resolve().parents[2]
PDF = Path(__file__).with_name('fixtures') / 'magnum-september-2026.pdf'
HYBRID = 'Magnum Hybrid Long-Short Fund'
EQUITY = 'Magnum Equity Ex-Top 100 Long-Short Fund'


class MagnumExtractionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if hashlib.sha256(PDF.read_bytes()).hexdigest() != '9b3935143f41a74e9931d3bcb3416a5af0707a8cfb8124d6fefac713a1ea87a6':
            raise AssertionError('Official Magnum fixture checksum changed')
        cls.funds = extract_factsheet(PDF)

    def test_both_schemes_and_reporting_date(self):
        self.assertEqual(set(self.funds), {HYBRID, EQUITY})
        for data in self.funds.values():
            self.assertEqual(data['Portfolio Date'], '2026-09-30')
            self.assertEqual(data['Extraction Validation']['Errors'], [])
            self.assertEqual(data['Extraction Validation']['Status'], 'passed_with_warnings')
            self.assertEqual(len(data['NAV']), 4)
            self.assertEqual(len(data['Portfolio']), 10)
            self.assertIn('Top 10', data['Portfolio Scope'])
        self.assertEqual(self.funds[HYBRID]['AUM (INR Cr)'], {'Month End AUM': 3980.49, 'Monthly Average AUM': 3997.32})
        self.assertEqual(self.funds[EQUITY]['AUM (INR Cr)'], {'Month End AUM': 1611.34, 'Monthly Average AUM': 1426.12})
        self.assertEqual(self.funds[HYBRID]['NAV']['Dir-Plan-Growth'], 10.3772)
        self.assertEqual(self.funds[EQUITY]['NAV']['Dir-Plan-Growth'], 9.8242)

    def test_expenses_and_published_quants(self):
        self.assertEqual(self.funds[HYBRID]['Base Expense Ratio (%)'], {
            'Regular Plan': .92, 'Regular Plan TER': 1.57, 'Direct Plan': .40, 'Direct Plan TER': .96})
        self.assertEqual(self.funds[EQUITY]['Base Expense Ratio (%)'], {
            'Regular Plan': 1.80, 'Regular Plan TER': 5.45, 'Direct Plan': .70, 'Direct Plan TER': 4.16})
        self.assertEqual(self.funds[HYBRID]['Statistical Debt Indicators']['Macaulay Duration'], '1.71 years')
        self.assertEqual(self.funds[EQUITY]['Published Portfolio Quants']['Gross Exposure Turnover (Annualized)'], .43)
        for data in self.funds.values():
            self.assertNotIn('Expense Ratio', data['Fund Details']['Load Structure'])

    def test_current_month_risk_columns_are_not_paired_with_previous_month(self):
        for name, levels in [(HYBRID, ('Level 1', 'Level 2')), (EQUITY, ('Level 5', 'Level 3'))]:
            data = self.funds[name]
            risk = data['Risk Band & Strategy']
            self.assertEqual((risk['Investment Strategy Risk Band'], risk['Benchmark Risk Band']), levels)
            self.assertEqual(risk['Risk Band As Of'], '2026-09-30')
            self.assertEqual(data['Field Availability']['Risk Band & Strategy'], 'PUBLISHED')

    def test_wrapped_chart_legends_and_unmodified_market_cap_denominator(self):
        hybrid = self.funds[HYBRID]
        self.assertEqual(hybrid['Asset Allocation (%)']['Non Convertible Debentures'], 15.30)
        self.assertEqual(hybrid['Asset Allocation (%)']['Real Estate Investment Trust'], .84)
        self.assertAlmostEqual(sum(hybrid['Asset Allocation (%)'].values()), 100)
        self.assertAlmostEqual(sum(hybrid['Rating Profile (%)'].values()), 100)
        self.assertEqual(self.funds[EQUITY]['Market Capitalization (%)'], {'Large Cap': 9.14, 'Mid Cap': 11.16, 'Small Cap': 50.18})
        rows = self.funds[EQUITY]['Published Derivative and Cash Rows']
        self.assertEqual([row['cells'][1] for row in rows], ['19.44', '1.71'])

    def test_sbi_discovery_accepts_new_filename_in_both_configs(self):
        newer = 'https://www.sbimf.com/docs/default-source/sif-scheme-facsheets/magnum-sif-as-on-september-2026.pdf'
        older = newer.replace('september', 'august').replace('.pdf', '-final.pdf')
        response = f'<a href="{older}">August</a><a href="{newer}">September</a>'.encode()
        for folder in ['SIF', 'factsheetDataIngestion']:
            profile = next(p for p in load_profiles(ROOT / folder / 'official_sources.json') if p['id'] == 'magnum')
            client = Publisher(profile, False)
            try:
                with patch.object(client, 'request', return_value=response):
                    found = latest_candidates(client.discover())
                self.assertEqual([item['url'] for item in found], [newer])
            finally:
                client.session.close()

    def test_windows_scheduler_adapter_matches_package_core_values(self):
        result = subprocess.run([sys.executable, '-c',
            'import json,sys;from app import extract_factsheet;print(json.dumps(extract_factsheet(sys.argv[1])))',
            str(PDF)], cwd=ROOT / 'SIF', check=True, capture_output=True, text=True)
        funds = json.loads(result.stdout)
        for name, data in funds.items():
            for field in ['AUM (INR Cr)', 'NAV', 'Portfolio', 'Market Capitalization (%)', 'Risk Band & Strategy']:
                if field == 'Portfolio':
                    self.assertEqual([(r['Instrument'], r['Percent to Net Assets']) for r in data[field]],
                                     [(r['Instrument'], r['Percent to Net Assets']) for r in self.funds[name][field]])
                else:
                    self.assertEqual(data[field], self.funds[name][field])
