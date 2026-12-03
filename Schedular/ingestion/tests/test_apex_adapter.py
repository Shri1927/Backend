"""Apex extraction regressions: attribution, signed exposures and the supplied PDF."""
import os
from pathlib import Path
from types import SimpleNamespace
import unittest

import pymupdf

from factsheetDataIngestion.apex_adapter import extract_positions, sections
from factsheetDataIngestion.app import extract_factsheet


class ApexLayoutTests(unittest.TestCase):
    def test_a_left_column_footer_does_not_remove_right_column_holdings(self):
        with pymupdf.open() as document:
            page = document.new_page(width=595, height=842)
            page.insert_text((190, 90), 'HEDGING POSITION THROUGH OPTIONS', fontsize=11)
            page.insert_text((40, 140), 'Example option')
            page.insert_text((260, 140), '-0.05%')
            page.insert_text((330, 600), 'OTHERS: 0.40%', fontsize=11)
            page.insert_text((310, 720), 'Indus Infra Trust', fontsize=8)
            page.insert_text((520, 720), '0.27%', fontsize=8)
            page.insert_text((310, 740), 'Mindspace Business Parks Reit', fontsize=8)
            page.insert_text((520, 740), '0.13%', fontsize=8)
            page.insert_text((40, 700), 'Issuer(s) / Stock(s) disclaimer', fontsize=6)
            data = {'Portfolio': [], 'Derivative Portfolio': [], 'Portfolio Totals (%)': {}}
            extract_positions([page], data)
            self.assertEqual([row['Percent to Net Assets'] for row in data['Portfolio']], [0.27, 0.13])
            self.assertEqual(data['Derivative Portfolio'][0]['Percent to Net Assets'], -0.05)

    def test_shared_introductions_and_other_scheme_returns_are_not_attributed(self):
        pages = [SimpleNamespace(get_text=lambda text=text: text) for text in (
            'Apex Hybrid Long-Short Fund', 'Hybrid holdings continuation',
            'Apex Equity Long-Short Fund & Apex Equity Ex-Top 100 Long-Short Fund',
            'Apex Equity Long-Short Fund', 'Equity holdings continuation',
            'Performance Of Other Schemes Managed By Fund Managers', 'Other fund returns')]
        groups, annexure = sections(pages)
        self.assertEqual(groups['Apex Hybrid Long-Short Fund'], pages[:2])
        self.assertEqual(groups['Apex Equity Long-Short Fund'], pages[3:5])
        self.assertEqual(annexure, [pages[5]])


PDF = Path(os.environ.get('APEX_PDF_FIXTURE',
    Path(__file__).resolve().parents[2] / 'tmp/apex-user-source-2026-10.pdf'))


@unittest.skipUnless(PDF.is_file(), 'Set APEX_PDF_FIXTURE to the user-supplied October 2026 factsheet')
class ApexSuppliedPdfTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.funds = extract_factsheet(PDF)

    def test_all_three_schemes_have_their_own_published_metrics(self):
        expected = {
            'Apex Hybrid Long-Short Fund': (614.86, 10.74, 1.41, 102, 72),
            'Apex Equity Long-Short Fund': (149.65, 9.87, 2.05, 88, 54),
            'Apex Equity Ex-Top 100 Long-Short Fund': (278.88, 9.93, 2.01, 106, 66),
        }
        self.assertEqual(set(self.funds), set(expected))
        for name, (aum, nav, expense, holdings, hedges) in expected.items():
            data = self.funds[name]
            self.assertIn(data['Extraction Validation']['Status'], ('passed', 'passed_with_warnings'))
            self.assertEqual(data['Portfolio Date'], '2026-10-30')
            self.assertEqual(data['AUM (INR Cr)']['Month End AUM'], aum)
            self.assertEqual(data['NAV']['Regular Plan (Growth)'], nav)
            self.assertEqual(data['Base Expense Ratio (%)']['Regular Plan'], expense)
            self.assertEqual((len(data['Portfolio']), len(data['Derivative Portfolio'])), (holdings, hedges))

    def test_unhedged_shorts_and_option_hedges_stay_separate(self):
        data = self.funds['Apex Equity Ex-Top 100 Long-Short Fund']
        position = next(row for row in data['Portfolio'] if row['Instrument']=='Central Depository Services (I) Ltd.')
        self.assertEqual(position['Percent to Net Assets'], -2.34)
        self.assertEqual(data['Source Pages'], [11, 12, 13])
        self.assertEqual(data['Risk Band & Strategy']['Investment Strategy Risk Band'], 'Level 3')
        self.assertEqual(data['Asset Allocation (%)'], {})
        self.assertIn('Published Benchmark Conflict', data['Supplementary Fields'])

    def test_hybrid_subtotals_and_benchmark_performance_reconcile(self):
        data = self.funds['Apex Hybrid Long-Short Fund']
        self.assertTrue(all(row['Within Tolerance'] for row in
            data['Extraction Validation']['Checks']['portfolio_subtotals'].values()))
        self.assertAlmostEqual(sum(data['Asset Allocation (%)'].values()), 100)
        self.assertEqual(data['Debt Portfolio Quants']['YTM (%)'], 8.43)
        regular = [row for row in data['Scheme Performance'] if 'Regular' in row['Scheme']]
        self.assertEqual([row['Simple Annualized Return (%)'] for row in regular], [13.73, 12.37])
        self.assertEqual([row['Benchmark Return (%)'] for row in regular], [-2.83, 0.17])


if __name__ == '__main__':
    unittest.main()
