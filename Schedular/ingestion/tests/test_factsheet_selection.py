"""An explicitly selected publisher edition survives routine loader updates."""
import unittest

import psycopg

from ingestion.tigzig.config import DatabaseConfig


class PreferredFactsheetTests(unittest.TestCase):
    def setUp(self):
        self.connection = psycopg.connect(**DatabaseConfig.from_env().connection_kwargs())
        self.addCleanup(self.connection.close)
        # Every probe rolls back, including after an assertion fails.
        self.addCleanup(self.connection.rollback)
        self.connection.execute("SET LOCAL lock_timeout = '3s'")
        self.connection.execute("""
            SELECT pg_advisory_xact_lock(hashtextextended('VB-SIF:FACTSHEETS',0))
        """)
        rows = self.connection.execute("""
            SELECT r.report_id, r.is_primary,
                   d.sha256 = st.preferred_factsheet_sha256 AS preferred
              FROM public.sif_factsheet_reports r
              JOIN public.sif_strategies st USING (strategy_id)
              JOIN public.sif_factsheet_documents d USING (document_id)
             WHERE st.slug = 'platinum-hybrid-long-short-fund'
               AND st.preferred_factsheet_sha256 IS NOT NULL
               AND r.section_key = 'MAIN' AND r.plan_edition = 'COMBINED'
               AND r.validation_status IN ('PASSED','WARNING')
        """).fetchall()
        self.preferred = next((row[0] for row in rows if row[2]), None)
        self.other = next((row[0] for row in rows if not row[2]), None)
        if self.preferred is None or self.other is None:
            self.skipTest('Selected Platinum edition and another stored edition required')

    def primary(self, report_id):
        return self.connection.execute(
            'SELECT is_primary FROM public.sif_factsheet_reports WHERE report_id=%s',
            (report_id,),
        ).fetchone()[0]

    def test_loader_cannot_promote_another_edition(self):
        self.connection.execute(
            'UPDATE public.sif_factsheet_reports SET is_primary=TRUE WHERE report_id=%s',
            (self.other,),
        )
        self.assertFalse(self.primary(self.other))
        self.assertTrue(self.primary(self.preferred))

    def test_loader_cannot_clear_selected_edition_during_month_replacement(self):
        self.connection.execute(
            'UPDATE public.sif_factsheet_reports SET is_primary=FALSE WHERE report_id=%s',
            (self.preferred,),
        )
        self.assertTrue(self.primary(self.preferred))

    def test_failed_validation_is_still_excluded(self):
        self.connection.execute("""
            UPDATE public.sif_factsheet_reports
               SET validation_status='FAILED' WHERE report_id=%s
        """, (self.preferred,))
        self.assertFalse(self.primary(self.preferred))

    def test_unselected_strategies_keep_their_existing_selection(self):
        row = self.connection.execute("""
            SELECT r.report_id, r.is_primary
              FROM public.sif_factsheet_reports r
              JOIN public.sif_strategies st USING (strategy_id)
             WHERE st.preferred_factsheet_sha256 IS NULL
             ORDER BY r.report_id LIMIT 1
        """).fetchone()
        self.assertIsNotNone(row)
        self.connection.execute(
            'UPDATE public.sif_factsheet_reports SET is_primary=FALSE WHERE report_id=%s',
            (row[0],),
        )
        self.assertFalse(self.primary(row[0]))


if __name__ == '__main__':
    unittest.main()
