"""Run database reload regressions in a disposable copy of the local database.

Uses the existing private .env.local-backup by default. Neither the template
database nor the cloud database is modified. The copy is dropped on exit.
"""
import argparse
import os
from pathlib import Path
import subprocess
import sys
from uuid import uuid4

from dotenv import dotenv_values
import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--env-file', default='.env.local-backup')
    args = parser.parse_args()
    path = ROOT / args.env_file
    if not path.is_file():
        raise RuntimeError('A private local PostgreSQL environment file is required')
    values = dotenv_values(path)
    host = values.get('PGHOST', '')
    if host not in ('localhost', '127.0.0.1', '::1'):
        raise RuntimeError('Reload regressions can run only against local PostgreSQL')
    template = values.get('PGDATABASE')
    if not template or template.startswith('sif_test_reload_'):
        raise RuntimeError('Choose the existing local development database as the template')
    name = 'sif_test_reload_' + uuid4().hex
    # The generated name is the only database this command can delete.
    assert len(name) < 63 and name.startswith('sif_test_reload_')
    created = False
    with psycopg.connect(host=host, port=int(values.get('PGPORT') or 5432),
                         dbname='postgres', user=values['PGUSER'], password=values['PGPASSWORD'],
                         sslmode=values.get('PGSSLMODE') or 'disable', autocommit=True,
                         connect_timeout=10,
                         options='-c statement_timeout=30000') as admin:
        try:
            admin.execute(sql.SQL('CREATE DATABASE {} TEMPLATE {}').format(
                sql.Identifier(name), sql.Identifier(template)))
            created = True
            print('Created an isolated local database copy for reload tests.', flush=True)
            environment = {key: value for key, value in os.environ.items()
                           if not key.startswith(('PG', 'BACKEND_PG', 'SCHEDULER_PG'))}
            environment.update({key: value for key, value in values.items()
                                if value is not None and (key.startswith('PG') or key == 'APP_TIMEZONE')})
            environment.update({'PGDATABASE': name, 'PGEXPECTED_DATABASE': name,
                                'SIF_TEST_DATABASE': name, 'SIF_ENV_FILE': str(path),
                                'PYTHONUNBUFFERED': '1'})
            result = subprocess.run([sys.executable, '-m', 'unittest', '-v',
                                     'ingestion.tests.test_factsheet_normalization.FactsheetReloadTests'],
                                    cwd=ROOT, env=environment, timeout=180)
            return result.returncode
        finally:
            if created:
                admin.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(name)))
                print('Removed the temporary local test database.', flush=True)


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
    except psycopg.Error as error:
        print(f'Local database test setup failed ({type(error).__name__}); no cloud connection was used.',
              file=sys.stderr)
        raise SystemExit(1)
