"""Opt-in, rollback-only proof that future ingested SIFs reach the UI catalogue."""
import os
import unittest
from uuid import uuid4

import psycopg

from ingestion.tigzig.catalog import reconcile_catalog
from ingestion.tigzig.config import DatabaseConfig


@unittest.skipUnless(os.environ.get('SIF_CATALOG_LIVE_TESTS') == 'true', 'Opt-in database transaction test')
class CatalogDatabaseTests(unittest.TestCase):
    def test_future_source_fund_is_registered_once_without_a_factsheet(self):
        with psycopg.connect(**DatabaseConfig.from_env().connection_kwargs()) as connection:
            try:
                initial = dict(connection.execute(
                    'SELECT fund_id,reference_fund_id FROM public.app_performance_config'
                ).fetchall())
                token = uuid4().hex[:10]
                source = 'CATALOG_TEST_' + token
                house = connection.execute('''INSERT INTO public.tigzig_fund_houses(original_amc_name)
                    VALUES (%s) RETURNING fund_house_id''', ('Future ' + token + ' SIF',)).fetchone()[0]
                connection.execute('''INSERT INTO public.tigzig_schemes(
                    source,scheme_code,fund_house_id,scheme_name,category_sub,scheme_plan,scheme_option)
                    VALUES (%s,1,%s,%s,'Equity Long-Short Fund','Regular','Growth')
                ''', (source, house, 'Future ' + token + ' Equity Long-Short Fund Regular Growth'))
                connection.execute('''INSERT INTO public.tigzig_scheme_isins(source,scheme_code,identifier_type,isin)
                    VALUES (%s,1,'PRIMARY',%s)''', (source, 'TEST' + token))
                reconcile_catalog(connection)
                registered = connection.execute('''
                    SELECT f.fund_id,c.reference_fund_id FROM public.app_funds f
                    JOIN public.app_performance_config c USING(fund_id)
                    WHERE c.preferred_source=%s AND c.preferred_scheme_code=1
                ''', (source,)).fetchone()
                self.assertIsNotNone(registered)
                self.assertGreater(registered[1], max(initial.values()))
                first = connection.execute('''SELECT fund_id,reference_fund_id,updated_at
                    FROM public.app_performance_config ORDER BY fund_id''').fetchall()
                reconcile_catalog(connection)
                self.assertEqual(first, connection.execute('''SELECT fund_id,reference_fund_id,updated_at
                    FROM public.app_performance_config ORDER BY fund_id''').fetchall())
                after = dict(connection.execute(
                    'SELECT fund_id,reference_fund_id FROM public.app_performance_config'
                ).fetchall())
                self.assertTrue(all(after[fund] == ref for fund, ref in initial.items()))
            finally:
                # Never leave synthetic source or catalogue records in the database.
                connection.rollback()
