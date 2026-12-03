"""Catalogue identity tests; no database or network required."""
import unittest

from ingestion.tigzig.fund_mapping import Scheme, classify_schemes, source_fund_name


def scheme(name, amc='Example SIF', family='Equity Long-Short Fund', code=1):
    return Scheme('TEST', code, 1, amc, name, family, 'Regular', 'Growth',
                  None, None, ('INFTEST00001',))


class CatalogIdentityTests(unittest.TestCase):
    def test_new_publisher_brand_is_accepted_without_an_allowlist(self):
        fund = scheme('SELECT EQUITY EX-TOP 100 LONG-SHORT FUND-REGULAR-GROWTH',
                      'Sundaram Mutual Fund', 'Equity Ex-Top 100 Long-Short Fund')
        groups, reviews = classify_schemes([fund])
        self.assertEqual(len(groups), 1)
        self.assertEqual(reviews, [])
        self.assertEqual(source_fund_name(fund), 'Select Equity Ex-Top 100 Long-Short Fund')

    def test_an_unknown_future_fund_is_registered_from_source_identity(self):
        fund = scheme('FutureBrand Equity Long-Short Fund - Regular Growth')
        groups, reviews = classify_schemes([fund])
        self.assertEqual(len(groups), 1)
        self.assertEqual(reviews, [])
        self.assertEqual(source_fund_name(fund), 'FutureBrand Equity Long-Short Fund')

    def test_legacy_growth_suffixes_and_sif_names_keep_their_existing_identity(self):
        for name, amc, expected in [
            ('qsif Equity Long Short Fund - Growth Option - Regular Plan',
             'qsif SIF', 'qsif Equity Long-Short Fund'),
            ('Sapphire Equity Long-Short SIF - Regular Growth',
             'Sapphire SIF', 'Sapphire Equity Long-Short Fund'),
            ('MSIF EQUITY LONG-SHORT FUND - REGULAR GROWTH',
             'MSIF', 'MSIF Equity Long-Short Fund'),
        ]:
            self.assertEqual(source_fund_name(scheme(name, amc)), expected)

    def test_distinct_brands_from_one_amc_are_not_merged(self):
        groups, reviews = classify_schemes([
            scheme('First Equity Long-Short Fund Regular Growth'),
            scheme('Second Equity Long-Short Fund Regular Growth', code=2),
        ])
        self.assertEqual(len(groups), 2)
        self.assertEqual(reviews, [])

    def test_a_mismatched_category_is_not_auto_verified(self):
        groups, reviews = classify_schemes([scheme('Example Hybrid Long-Short Fund Regular Growth')])
        self.assertEqual(groups, {})
        self.assertEqual(reviews[0][1], 'scheme_family_mismatch')


if __name__ == '__main__':
    unittest.main()
