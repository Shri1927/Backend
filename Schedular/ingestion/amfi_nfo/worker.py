"""CLI and dispatcher use the same guards, session lock and atomic publication."""
from dataclasses import dataclass, asdict, replace
import json
import os
from pathlib import Path
import time
import psycopg
from ingestion.tigzig.config import DatabaseConfig, load_environment
from .client import FixtureNfoSource, AmfiNfoSource, SourceUnavailable
from .models import ExecutionResult, NfoValidationError
from .parser import normalize_snapshot
from .repository import NfoRepository

@dataclass(frozen=True)
class NfoSettings:
    enabled: bool = False
    mode: str = 'fixture'
    allow_local_fixtures: bool = False
    timeout_seconds: int = 300
    source_url: str = 'https://www.amfiindia.com/sif/new-fund-offer'
    fixture_path: str = str(Path(__file__).parent/'fixtures/complete.json')
    environment: str = 'production'
    allow_public_local_import: bool = False
    allow_public_import: bool = False
    @classmethod
    def from_env(cls):
        load_environment()
        def flag(name):
            value = os.environ.get(name,'false')
            if value not in ('true','false'): raise ValueError('INVALID_NFO_CONFIGURATION')
            return value == 'true'
        timeout = os.environ.get('AMFI_NFO_TIMEOUT_SECONDS','300')
        if not timeout.isdecimal() or not 1<=int(timeout)<=300: raise ValueError('INVALID_NFO_TIMEOUT')
        mode = os.environ.get('AMFI_NFO_SOURCE_MODE','fixture')
        if mode not in ('fixture','amfi'): raise ValueError('INVALID_NFO_MODE')
        return cls(flag('AMFI_NFO_SYNC_ENABLED'),mode,flag('AMFI_NFO_ALLOW_LOCAL_FIXTURES'),int(timeout),
                   os.environ.get('AMFI_NFO_SOURCE_URL',cls.source_url),os.environ.get('AMFI_NFO_FIXTURE_PATH',cls.fixture_path),
                   os.environ.get('NODE_ENV','production'),flag('AMFI_NFO_ALLOW_PUBLIC_LOCAL_IMPORT'),
                   flag('AMFI_NFO_ALLOW_PUBLIC_IMPORT'))

def verify_fixture_isolation(config, settings, connection):
    if (not settings.allow_local_fixtures or settings.environment not in ('development','test') or
        config.host not in ('127.0.0.1','localhost','::1') or config.dbname not in ('sif_research_local','sif_nfo_test')):
        raise ValueError('FIXTURE_DATABASE_ISOLATION_REQUIRED')
    name,address,marker = connection.execute("""SELECT current_database(),host(inet_server_addr()),
        shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()""").fetchone()
    expected = 'SIFGURU_ISOLATED_LOCAL_TEST' if name=='sif_nfo_test' else 'SIFGURU_ISOLATED_LOCAL_DEVELOPMENT'
    if name != config.dbname or address not in ('127.0.0.1','::1') or marker != expected:
        raise ValueError('FIXTURE_DATABASE_ISOLATION_REQUIRED')

def execute(config=None, settings=None, source=None, *, trigger='manual', clock=time.monotonic, before_commit=lambda:None):
    settings = settings or NfoSettings.from_env()
    if not settings.enabled: return ExecutionResult('disabled',error_code='NFO_DISABLED',exit_code=2)
    config = config or DatabaseConfig.from_env()
    if settings.allow_public_import and (settings.environment != 'production' or settings.mode != 'amfi'):
        return ExecutionResult('failed',error_code='INVALID_PRODUCTION_IMPORT_CONFIGURATION',exit_code=1)
    if settings.mode not in ('fixture','amfi'): return ExecutionResult('failed',error_code='INVALID_SOURCE_MODE',exit_code=1)
    production_import = (settings.environment == 'production' and settings.allow_public_import
        and config.sslmode == 'verify-full' and not settings.allow_local_fixtures
        and not settings.allow_public_local_import)
    local_import = (settings.environment in ('development','test') and settings.allow_public_local_import
        and config.host in ('127.0.0.1','localhost','::1') and config.dbname in ('sif_research_local','sif_nfo_test'))
    if settings.mode=='amfi' and not (production_import or local_import):
        if settings.environment == 'production':
            return ExecutionResult('failed',error_code='PRODUCTION_PUBLIC_IMPORT_OPT_IN_AND_TLS_REQUIRED',exit_code=1)
        return ExecutionResult('failed',error_code='LOCAL_PUBLIC_IMPORT_OPT_IN_REQUIRED',exit_code=1)
    if settings.mode == 'fixture' and (not settings.allow_local_fixtures or settings.environment not in ('development','test')
        or config.host not in ('127.0.0.1','localhost','::1') or config.dbname not in ('sif_research_local','sif_nfo_test')):
        return ExecutionResult('failed',error_code='FIXTURE_DATABASE_ISOLATION_REQUIRED',exit_code=1)
    source = source or (FixtureNfoSource(settings.fixture_path) if settings.mode=='fixture' else AmfiNfoSource(settings.source_url,allow_public_read=production_import or local_import))
    if source.mode != settings.mode or source.source_code != ('LOCAL_NFO_FIXTURE' if settings.mode=='fixture' else 'AMFI_SIF_NFO'):
        return ExecutionResult('failed',error_code='SOURCE_CONFIGURATION_MISMATCH',exit_code=1)
    started, run_id, acquired, fetched_count = clock(), None, False, 0
    def check_deadline():
        if clock()-started >= settings.timeout_seconds: raise TimeoutError('SOURCE_TIMEOUT')
    try:
        with psycopg.connect(**config.connection_kwargs(),autocommit=True) as connection:
            if settings.mode=='fixture': verify_fixture_isolation(config,settings,connection)
            elif local_import: verify_fixture_isolation(config,replace(settings,allow_local_fixtures=True),connection)
            elif connection.execute('SELECT current_database(), current_user').fetchone() != (config.dbname, config.user):
                raise ValueError('PRODUCTION_DATABASE_IDENTITY_MISMATCH')
            repository = NfoRepository(connection)
            acquired = repository.acquire()
            if not acquired: return ExecutionResult('skipped',error_code='SOURCE_LOCK_BUSY',exit_code=75)
            try:
                run_id = repository.begin_run(source.source_code,settings.mode,trigger,getattr(source,'identity_contract','fixture-offer-v1'))
                try:
                    check_deadline()
                    snapshot = source.retrieve(timeout_seconds=settings.timeout_seconds-(clock()-started))
                    fetched_count = len(snapshot.records)
                    check_deadline()
                    records = normalize_snapshot(snapshot,check_deadline)
                    counts = repository.publish(source.source_code,run_id,records,int((clock()-started)*1000),check_deadline,before_commit)
                    return ExecutionResult('succeeded',run_id,**counts)
                except Exception as error:
                    code = (error.issue.code if isinstance(error,NfoValidationError) else 'SOURCE_TIMEOUT' if isinstance(error,TimeoutError)
                            else str(error) if isinstance(error,SourceUnavailable) and str(error) in
                            {'LIVE_SOURCE_CONTRACT_AND_AUTHORIZATION_REQUIRED','SOURCE_NETWORK_FAILURE','RETRIES_EXHAUSTED','SOURCE_HTTP_FAILURE','UNVERIFIED_SOURCE_URL'}
                            else 'SOURCE_UNAVAILABLE' if isinstance(error,SourceUnavailable) else 'INGESTION_FAILED')
                    repository.fail(source.source_code,run_id,code,error.issue if isinstance(error,NfoValidationError) else None,int((clock()-started)*1000),fetched_count)
                    return ExecutionResult('failed',run_id,error_code=code,exit_code=1)
            finally: repository.release()
    except Exception:
        return ExecutionResult('failed',run_id,error_code='DATABASE_OR_CONFIGURATION_UNAVAILABLE',exit_code=1)

def main():
    try: result = execute()
    except Exception: result = ExecutionResult('failed',error_code='INVALID_NFO_CONFIGURATION',exit_code=1)
    print(json.dumps(asdict(result)))
    return result.exit_code

if __name__=='__main__': raise SystemExit(main())
