from datetime import date, timedelta
from decimal import Decimal
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from scripts.refresh_official_benchmarks import automatic_range, download, parse_bse, parse_nse, refresh_benchmarks


class OfficialBenchmarkTests(unittest.TestCase):
    def test_automatic_range_catches_up_lagging_series_and_rechecks_recent_prices(self):
        today = date(2026, 11, 22)
        first, last = automatic_range({'nifty50': date(2026, 11, 20),
            'niftymidsml': date(2026, 11, 5), 'bse500': date(2026, 11, 19)}, today)
        self.assertEqual((first, last), (date(2026, 10, 29), today))
        self.assertEqual(automatic_range({}, today)[0], today - timedelta(days=372))

    def test_existing_download_cache_is_rechecked_for_publisher_corrections(self):
        with TemporaryDirectory() as folder, patch('scripts.refresh_official_benchmarks.CACHE', Path(folder)), \
             patch('scripts.refresh_official_benchmarks.requests.get') as get:
            (Path(folder)/'nse.csv').write_text('old cached price', encoding='utf-8')
            get.return_value.text = 'corrected official price'
            text, digest = download('https://example.invalid/nse.csv', 'nse.csv')
            self.assertEqual(text, 'corrected official price')
            get.assert_called_once()

    def test_failed_bse_source_does_not_discard_valid_nse_closes(self):
        first = date(2026, 11, 5)
        nse = ('Index Name,Index Date,Closing Index Value\n'
               'Nifty 50,05-11-2026,24536.6\nNifty MidSmallcap 400,05-11-2026,20562.3\n')
        conn = MagicMock()
        conn.execute.return_value.rowcount = 1
        conn.execute.return_value.fetchone.return_value = (first, first, 1)
        def fetch(url, name, **kwargs):
            if name.startswith('bse'):
                raise ValueError('Invalid source identity')
            return nse, 'a'*64
        with TemporaryDirectory() as folder, patch('scripts.refresh_official_benchmarks.CACHE', Path(folder)), \
             patch('scripts.refresh_official_benchmarks.psycopg.connect') as connect, \
             patch('scripts.refresh_official_benchmarks.verify_target'), \
             patch('scripts.refresh_official_benchmarks.download', side_effect=fetch):
            connect.return_value.__enter__.return_value = conn
            report = refresh_benchmarks(first, first)
        self.assertEqual(report['status'], 'failed')
        self.assertEqual(report['benchmarks']['nifty50']['changedCloses'], 1)
        self.assertEqual(report['benchmarks']['niftymidsml']['changedCloses'], 1)
        self.assertEqual(report['benchmarks']['bse500']['importedCloses'], 0)
        inserts = [call for call in conn.execute.call_args_list if 'INSERT INTO public.app_benchmark_history' in call.args[0]]
        self.assertEqual(len(inserts), 2)
        self.assertTrue(all('IS DISTINCT FROM' in call.args[0] for call in inserts))
        self.assertIn('BSE 500: ValueError', report['errors'])

    def test_official_special_weekend_session_is_not_filtered_out(self):
        day = date(2026, 11, 8)  # Sunday; accept only published, dated closes.
        nse = ('Index Name,Index Date,Closing Index Value\n'
               'Nifty 50,08-11-2026,24536.6\nNifty MidSmallcap 400,08-11-2026,20562.3\n')
        bse = json.dumps(json.dumps([{'Scrip': 'BSE 500'}]) + '#@#' + json.dumps([
            {'date': 'Sun Nov 08 2026 00:00:00', 'value': '36345.27'}]))
        conn = MagicMock()
        conn.execute.return_value.rowcount = 1
        conn.execute.return_value.fetchone.return_value = (day, day, 1)
        with TemporaryDirectory() as folder, patch('scripts.refresh_official_benchmarks.CACHE', Path(folder)), \
             patch('scripts.refresh_official_benchmarks.psycopg.connect') as connect, \
             patch('scripts.refresh_official_benchmarks.verify_target'), \
             patch('scripts.refresh_official_benchmarks.download', side_effect=lambda url, name, **kw:
                   (bse if name.startswith('bse') else nse, 'b'*64)):
            connect.return_value.__enter__.return_value = conn
            report = refresh_benchmarks(day, day)
        self.assertEqual(report['status'], 'succeeded')
        self.assertEqual([r['changedCloses'] for r in report['benchmarks'].values()], [1, 1, 1])

    def test_nse_requires_both_indexes_for_the_exact_report_date(self):
        text = ('Index Name,Index Date,Closing Index Value\n'
                'Nifty 50,05-11-2026,24536.6\n'
                'Nifty MidSmallcap 400,05-11-2026,20562.3\n')
        self.assertEqual(parse_nse(text, date(2026, 11, 5)), {
            'nifty50': Decimal('24536.6'), 'niftymidsml': Decimal('20562.3')})
        with self.assertRaises(ValueError):
            parse_nse(text, date(2026, 11, 4))
        with self.assertRaises(ValueError):
            parse_nse(text.split('Nifty MidSmallcap')[0], date(2026, 11, 5))
        with self.assertRaises(ValueError):
            parse_nse(text.replace('24536.6', 'NaN'), date(2026, 11, 5))
        with self.assertRaises(ValueError):
            parse_nse(text.replace('24536.6', 'not a price'), date(2026, 11, 5))

    def test_bse_verifies_index_identity_and_rejects_conflicting_closes(self):
        def payload(name='BSE 500', second='36345.27'):
            header = json.dumps([{'Scrip': name}])
            values = json.dumps([
                {'date': 'Thu Nov 05 2026 00:00:00', 'value': '36345.27'},
                {'date': 'Thu Nov 05 2026 00:00:00', 'value': second},
            ])
            return json.dumps(header + '#@#' + values)
        first, last = date(2026, 11, 1), date(2026, 11, 5)
        self.assertEqual(parse_bse(payload(), first, last), {
            date(2026, 11, 5): Decimal('36345.27')})
        with self.assertRaises(ValueError):
            parse_bse(payload('BSE SENSEX'), first, last)
        with self.assertRaises(ValueError):
            parse_bse(payload(second='36000'), first, last)
        with self.assertRaises(ValueError):
            parse_bse(payload(), date(2026, 10, 1), date(2026, 10, 31))
        with self.assertRaises(ValueError):
            parse_bse('{}', first, last)


if __name__ == '__main__':
    unittest.main()
