"""Append verified PRICE index closes from official NSE daily reports and BSE history.

Usage: python scripts/refresh_official_benchmarks.py --from-date 2026-10-13 --to-date 2026-11-05
Raw responses and the import summary are retained under data/benchmark-refresh.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import hashlib
import io
import json
import os
from pathlib import Path
import sys
from zoneinfo import ZoneInfo
from uuid import uuid4

import psycopg
from psycopg.types.json import Jsonb
import requests

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ingestion.tigzig.config import DatabaseConfig, load_environment  # noqa: E402
from database.migrate import verify_target  # noqa: E402

load_environment()
CACHE = Path(os.environ.get('BENCHMARK_DATA_DIR', ROOT / 'data' / 'benchmark-refresh'))
NSE_NAMES = {'NIFTY 50': 'nifty50', 'NIFTY MIDSMALLCAP 400': 'niftymidsml'}
BSE_URL = 'https://www.bseindices.com/AsiaIndexAPI/api/AsiaIndicesGraphData/w'
BENCHMARK_IDS = (*NSE_NAMES.values(), 'bse500')


def automatic_range(latest, today):
    """Catch up the lagging series and recheck a week for source corrections."""
    dates = [latest.get(key) or today - timedelta(days=365) for key in BENCHMARK_IDS]
    return min(min(dates) - timedelta(days=7), today - timedelta(days=7)), today


def write_json(path, value):
    temporary = path.with_name(path.name + '.' + uuid4().hex + '.tmp')
    temporary.write_text(json.dumps(value, indent=2), encoding='utf-8')
    temporary.replace(path)


def positive(value):
    try:
        number = Decimal(str(value).replace(',', ''))
    except InvalidOperation as error:
        raise ValueError('Invalid official closing level') from error
    if not number.is_finite() or number <= 0:
        raise ValueError('Invalid official closing level')
    return number


def parse_nse(text, expected_date):
    values = {}
    for row in csv.DictReader(io.StringIO(text.lstrip('\ufeff'))):
        benchmark = NSE_NAMES.get(row['Index Name'].strip().upper())
        if benchmark is None:
            continue
        observed = datetime.strptime(row['Index Date'], '%d-%m-%Y').date()
        if observed != expected_date:
            raise ValueError('NSE report date differs from requested date')
        if benchmark in values:
            raise ValueError('Duplicate index in official NSE report')
        values[benchmark] = positive(row['Closing Index Value'])
    if set(values) != set(NSE_NAMES.values()):
        raise ValueError('Official NSE report omits a required index')
    return values


def parse_bse(text, first, last):
    payload = json.loads(text)
    if not isinstance(payload, str) or '#@#' not in payload:
        raise ValueError('Invalid official BSE history response')
    header = json.loads(payload.split('#@#')[0])
    if (not isinstance(header, list) or not header or not isinstance(header[0], dict)
            or header[0].get('Scrip', '').strip().upper() != 'BSE 500'):
        raise ValueError('Official BSE response is not the BSE 500 price index')
    series = json.loads(payload.split('#@#')[1])
    if not isinstance(series, list) or any(not isinstance(row, dict) for row in series):
        raise ValueError('Invalid official BSE observation rows')
    values = {}
    for row in series:
        observed = datetime.strptime(row['date'], '%a %b %d %Y %H:%M:%S').date()
        if not first <= observed <= last:
            continue
        value = positive(row['value'])
        if observed in values and values[observed] != value:
            raise ValueError('Conflicting official BSE closes on the same date')
        values[observed] = value
    if not values:
        raise ValueError('Official BSE response contains no closes in the requested range')
    return values


def download(url, filename, allow_missing=False):
    path = CACHE / filename
    # Always revalidate upstream: a same-day cache may precede publication or
    # contain an index close later corrected by the publisher.
    response = requests.get(url, timeout=(8, 30))
    if response.status_code == 404 and allow_missing:
        return None
    response.raise_for_status()
    text = response.text
    temporary = path.with_name(path.name + '.' + uuid4().hex + '.tmp')
    temporary.write_text(text, encoding='utf-8')
    temporary.replace(path)
    return text, hashlib.sha256(text.encode('utf-8')).hexdigest()


def refresh_benchmarks(first=None, last=None):
    config = DatabaseConfig.from_env()
    today = datetime.now(ZoneInfo('Asia/Kolkata')).date()
    if first is None:
        with psycopg.connect(**config.connection_kwargs()) as connection:
            verify_target(connection)
            latest = dict(connection.execute('''SELECT benchmark_id,max(observation_date)
                FROM public.app_benchmark_history GROUP BY benchmark_id''').fetchall())
        first, automatic_last = automatic_range(latest, today)
        last = last or automatic_last
    last = last or today
    if first > last or last > today:
        raise ValueError('Benchmark range must be ordered and must not include future dates')
    CACHE.mkdir(parents=True, exist_ok=True)
    days = [first + timedelta(days=i) for i in range((last - first).days + 1)]
    # Query calendar dates too: exchanges can publish special weekend sessions.
    # A missing official report never becomes an invented close.

    def daily(day):
        url = f'https://archives.nseindia.com/content/indices/ind_close_all_{day:%d%m%Y}.csv'
        try:
            downloaded = download(url, f'nse-{day}.csv', allow_missing=True)
            if downloaded is None:
                return day, {}, None, None
            text, digest = downloaded
            return day, parse_nse(text, day), {'url': url, 'sha256': digest}, None
        except (requests.RequestException, ValueError, KeyError) as error:
            return day, {}, None, f'NSE {day}: {type(error).__name__}'

    observations = {benchmark: [] for benchmark in [*NSE_NAMES.values(), 'bse500']}
    missing, errors = [], []
    with ThreadPoolExecutor(max_workers=3) as executor:
        for day, values, source, error in executor.map(daily, days):
            if error:
                errors.append(error)
            if not values:
                missing.append(day.isoformat())
            for benchmark, level in values.items():
                observations[benchmark].append((day, level, source))
    if len(days) >= 5 and not observations['nifty50']:
        errors.append('NSE: no official reports returned across the catch-up window')
    bse_url = (f'{BSE_URL}?index=17&flag=1&sector=&seriesid=DT'
               f'&frd={first:%Y%m%d}&tod={last:%Y%m%d}')
    try:
        text, digest = download(bse_url, f'bse500-{first}-{last}.json')
        observations['bse500'] = [(day, level, {'url': bse_url, 'sha256': digest})
                                 for day, level in sorted(parse_bse(text, first, last).items())]
    except (requests.RequestException, ValueError, KeyError, IndexError) as error:
        errors.append(f'BSE 500: {type(error).__name__}')
    summary = {'generatedAt': datetime.now(timezone.utc).isoformat(),
               'fromDate': str(first), 'toDate': str(last), 'status': 'failed' if errors else 'succeeded',
               'errors': errors, 'missingNseReports': missing, 'benchmarks': {}}
    with psycopg.connect(**config.connection_kwargs()) as connection:
        verify_target(connection)
        connection.execute("SELECT pg_advisory_xact_lock(hashtextextended('VB-SIF:BENCHMARKS',0))")
        for benchmark, values in observations.items():
            changed = 0
            for day, level, source in values:
                changed += connection.execute('''
                    INSERT INTO public.app_benchmark_history
                        (benchmark_id,observation_date,index_level,source_version)
                    VALUES (%s,%s,%s,%s)
                    ON CONFLICT (benchmark_id,observation_date) DO UPDATE SET
                        index_level=EXCLUDED.index_level,source_version=EXCLUDED.source_version,
                        updated_at=now()
                    WHERE app_benchmark_history.index_level IS DISTINCT FROM EXCLUDED.index_level
                ''', (benchmark, day, level, 'official-price-index:sha256:' + source['sha256'])).rowcount
            stored_first, stored_last, count = connection.execute('''
                SELECT min(observation_date),max(observation_date),count(*)
                FROM public.app_benchmark_history WHERE benchmark_id=%s
            ''', (benchmark,)).fetchone()
            if values:
                metadata = {'firstObservationDate': str(stored_first), 'latestObservationDate': str(stored_last),
                            'officialSourceUrl': BSE_URL if benchmark == 'bse500' else
                            'https://archives.nseindia.com/content/indices/'}
                connection.execute('''
                UPDATE public.app_benchmarks SET index_variant='PRICE',coverage_status='available',
                    metadata=metadata || %s,updated_at=now() WHERE benchmark_id=%s
                    AND (index_variant<>'PRICE' OR coverage_status<>'available' OR NOT metadata @> %s)
                ''', (Jsonb(metadata), benchmark, Jsonb(metadata)))
            summary['benchmarks'][benchmark] = {'importedCloses': len(values),
                'changedCloses': changed, 'unchangedCloses': len(values)-changed,
                'latestDate': str(stored_last) if stored_last else None, 'historyCount': count, 'variant': 'PRICE',
                'sources': [source for _, _, source in values]}
    write_json(CACHE / 'latest-import.json', summary)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--from-date', type=date.fromisoformat)
    parser.add_argument('--to-date', type=date.fromisoformat)
    args = parser.parse_args()
    summary = refresh_benchmarks(args.from_date, args.to_date)
    print(json.dumps({**summary, 'benchmarks': {key: {k: v for k, v in value.items() if k != 'sources'}
          for key, value in summary['benchmarks'].items()}}, indent=2))
    return 0 if summary['status'] == 'succeeded' else 1


if __name__ == '__main__':
    raise SystemExit(main())
