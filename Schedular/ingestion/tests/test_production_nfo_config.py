from dataclasses import replace
import os
import unittest
from unittest.mock import patch
import psycopg

from ingestion.tigzig.config import DatabaseConfig
from scripts.configure_production_nfo import runtime_credentials, configure_access


class ProductionRuntimeConfigurationTests(unittest.TestCase):
    def test_runtime_users_are_distinct_non_owner_logins_with_strong_credentials(self):
        config = DatabaseConfig('research-db', 5432, 'research', 'migration_owner', 'test-only', 'verify-full', 10, 15000)
        env = {'NODE_ENV': 'production', 'BACKEND_PGUSER': 'sif_api', 'BACKEND_PGPASSWORD': 'test-reader-password-00000000',
               'SCHEDULER_PGUSER': 'sif_worker', 'SCHEDULER_PGPASSWORD': 'test-worker-password-00000000'}
        with patch.dict(os.environ, env, clear=True):
            self.assertEqual([role[2] for role in runtime_credentials(config)], ['sif_backend', 'sif_ingestion'])
            with self.assertRaises(ValueError): runtime_credentials(replace(config, sslmode='disable'))
        for invalid in [
            {'NODE_ENV': 'development'}, {'BACKEND_PGUSER': 'migration_owner'},
            {'SCHEDULER_PGUSER': 'sif_api'}, {'BACKEND_PGUSER': 'postgres'},
            {'BACKEND_PGPASSWORD': '<generate-reader-password>'}, {'SCHEDULER_PGPASSWORD': 'short'},
        ]:
            with self.subTest(invalid=invalid), patch.dict(os.environ, env | invalid, clear=True):
                with self.assertRaises(ValueError): runtime_credentials(config)


@unittest.skipUnless(os.environ.get('NFO_TEST_DATABASE') == 'sif_nfo_test', 'Isolated test database required')
class ProductionAccessTests(unittest.TestCase):
    def test_actual_grants_preserve_nfo_history_and_block_api_writes(self):
        config = DatabaseConfig.from_env()
        self.assertEqual((config.host, config.dbname), ('127.0.0.1', 'sif_nfo_test'))
        with psycopg.connect(**config.connection_kwargs(), autocommit=True) as connection:
            marker = connection.execute("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()").fetchone()[0]
            self.assertEqual(marker, 'SIFGURU_ISOLATED_LOCAL_TEST')
            connection.execute('BEGIN')
            try:
                configure_access(connection, True)
                for role, privilege, expected in [
                    ('sif_backend', 'SELECT', True), ('sif_backend', 'INSERT', False),
                    ('sif_backend', 'UPDATE', False), ('sif_backend', 'DELETE', False),
                    ('sif_ingestion', 'SELECT', True), ('sif_ingestion', 'INSERT', True),
                    ('sif_ingestion', 'UPDATE', True), ('sif_ingestion', 'DELETE', False),
                    ('sif_ingestion', 'TRUNCATE', False),
                ]:
                    self.assertEqual(connection.execute("SELECT has_table_privilege(%s,'public.sif_nfo_offers',%s)", (role, privilege)).fetchone()[0], expected)
                self.assertFalse(connection.execute("SELECT has_table_privilege('sif_ingestion','public.app_schema_migrations','UPDATE')").fetchone()[0])
                self.assertTrue(connection.execute("SELECT has_sequence_privilege('sif_ingestion','public.sif_nfo_offers_nfo_id_seq','USAGE')").fetchone()[0])
                self.assertFalse(connection.execute("SELECT has_sequence_privilege('sif_ingestion','public.sif_nfo_offers_nfo_id_seq','UPDATE')").fetchone()[0])
            finally:
                connection.execute('ROLLBACK')
