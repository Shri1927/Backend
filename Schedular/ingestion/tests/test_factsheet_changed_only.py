"""Regression coverage for skipping unchanged published factsheet content."""
from contextlib import nullcontext
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import json
import unittest
from unittest.mock import Mock, patch

from factsheetDataIngestion.loader import FactsheetIngester, comparable_extraction


class FactsheetChangedOnlyTests(unittest.TestCase):
    def test_download_bookkeeping_does_not_hide_published_changes(self):
        old = {'AUM': 100, 'Factsheet Source': {'SHA256': 'a' * 64,
               'Downloaded At': 'old', 'Local PDF': 'old.pdf', 'PDF URL': 'https://amc/old.pdf'},
               'Additional Factsheet Editions': [{'Factsheet Source': {'Downloaded At': 'old'}}]}
        new = deepcopy(old)
        new['Factsheet Source'].update({'Downloaded At': 'new', 'Local PDF': 'new.pdf'})
        new['Additional Factsheet Editions'][0]['Factsheet Source']['Downloaded At'] = 'new'
        self.assertEqual(comparable_extraction(old), comparable_extraction(new))
        self.assertEqual(old['Factsheet Source']['Downloaded At'], 'old')
        for section, key, value in [(None, 'AUM', 101), ('Factsheet Source', 'SHA256', 'b' * 64),
                                    ('Factsheet Source', 'PDF URL', 'https://amc/new.pdf')]:
            changed = deepcopy(new)
            (changed[section] if section else changed)[key] = value
            self.assertNotEqual(comparable_extraction(old), comparable_extraction(changed))

    def run_load(self, old, new):
        connection = Mock()
        connection.transaction.side_effect = lambda: nullcontext()
        def execute(query, params=None):
            if 'SELECT amc_name,amc_id' in query:
                return SimpleNamespace(fetchall=lambda: [('Test AMC', 1)])
            if 'SELECT strategy_name,strategy_id' in query:
                return SimpleNamespace(fetchall=lambda: [('Test Fund', 2)])
            if 'SELECT r.raw_extraction_json' in query:
                return SimpleNamespace(fetchone=lambda: (old,) if old else None)
            return SimpleNamespace(fetchone=lambda: (0,))
        connection.execute.side_effect = execute
        with patch('factsheetDataIngestion.loader.verify_target'), \
             patch('factsheetDataIngestion.loader.StrategyManager') as manager:
            loader = FactsheetIngester(connection, config=Mock())
            loader._start_run = Mock(return_value=123)
            loader._finish_run = Mock()
            loader._load_scheme = Mock(return_value=('a' * 64, 1, 2, bool(old)))
            with TemporaryDirectory() as directory:
                Path(directory, 'fund.json').write_text(json.dumps({'Test Fund': new}), encoding='utf-8')
                report = loader.load_factsheets(Path(directory), changed_only=True)
            manager.return_value.sync_amcs.assert_not_called()
            manager.return_value.sync_schemes_from_tigzig.assert_not_called()
        return loader, report

    def test_unchanged_report_never_reaches_document_or_child_writes(self):
        old = {'Factsheet Source': {'SHA256': 'a' * 64, 'Downloaded At': 'old'}, 'AUM': 100}
        new = deepcopy(old)
        new['Factsheet Source']['Downloaded At'] = 'new'
        loader, report = self.run_load(old, new)
        loader._load_scheme.assert_not_called()
        self.assertEqual((report.status, report.reports_unchanged, report.reports_ingested),
                         ('SUCCEEDED', 1, 0))
        self.assertEqual(loader._finish_run.call_args.kwargs['counts']['updated'], 0)

    def test_changed_extraction_from_same_pdf_is_loaded(self):
        old = {'Factsheet Source': {'SHA256': 'a' * 64}, 'AUM': 100}
        new = deepcopy(old)
        new['AUM'] = 101
        loader, report = self.run_load(old, new)
        loader._load_scheme.assert_called_once()
        self.assertEqual((report.reports_unchanged, report.reports_ingested), (0, 1))
        self.assertEqual(loader._finish_run.call_args.kwargs['counts']['updated'], 1)

    def test_new_pdf_is_loaded(self):
        data = {'Factsheet Source': {'SHA256': 'b' * 64}, 'AUM': 100}
        loader, report = self.run_load(None, data)
        loader._load_scheme.assert_called_once()
        self.assertEqual(loader._finish_run.call_args.kwargs['counts']['inserted'], 1)


if __name__ == '__main__':
    unittest.main()
