"""Apply checked migrations and provision non-owner research runtime roles."""
import json
import os
from pathlib import Path
import re
import sys

import psycopg
from psycopg import sql

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from database.migrate import migrate
from ingestion.tigzig.config import DatabaseConfig


def runtime_credentials(config):
    if os.environ.get('NODE_ENV') != 'production' or config.sslmode != 'verify-full':
        raise ValueError('Production provisioning requires NODE_ENV=production and verified database TLS')
    credentials = []
    for user_key, password_key, group in (
        ('BACKEND_PGUSER', 'BACKEND_PGPASSWORD', 'sif_backend'),
        ('SCHEDULER_PGUSER', 'SCHEDULER_PGPASSWORD', 'sif_ingestion'),
    ):
        name, password = os.environ.get(user_key, ''), os.environ.get(password_key, '')
        if (not re.fullmatch(r'[a-z][a-z0-9_]{0,62}', name)
                or name in (config.user, 'postgres', 'sif_backend', 'sif_ingestion')
                or len(password) < 24 or '<' in password):
            raise ValueError('Configure distinct runtime login names and strong passwords before provisioning')
        credentials.append((name, password, group))
    if credentials[0][0] == credentials[1][0]:
        raise ValueError('Reader and scheduler must use distinct runtime logins')
    return credentials


def create_roles(connection, config, credentials):
    with connection.transaction():
        for group in ('sif_backend', 'sif_ingestion'):
            if not connection.execute('SELECT 1 FROM pg_roles WHERE rolname=%s', (group,)).fetchone():
                connection.execute(sql.SQL('CREATE ROLE {} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS').format(sql.Identifier(group)))
            flags = connection.execute('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,rolcanlogin FROM pg_roles WHERE rolname=%s', (group,)).fetchone()
            if any(flags):
                raise ValueError('Runtime group roles must be unprivileged NOLOGIN roles')
        for name, password, group in credentials:
            if not connection.execute('SELECT 1 FROM pg_roles WHERE rolname=%s', (name,)).fetchone():
                connection.execute(sql.SQL('CREATE ROLE {} LOGIN PASSWORD {} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS').format(sql.Identifier(name), sql.Literal(password)))
            flags = connection.execute('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=%s', (name,)).fetchone()
            if any(flags):
                raise ValueError('Runtime logins must not have owner or bypass privileges')
            if connection.execute('SELECT pg_has_role(%s,%s,\'MEMBER\')', (name, config.user)).fetchone()[0]:
                raise ValueError('Runtime logins must not inherit the migration owner role')
            if connection.execute("SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='public' AND r.rolname=%s)", (name,)).fetchone()[0]:
                raise ValueError('Runtime logins must not own public database objects')
            connection.execute(sql.SQL('GRANT {} TO {}').format(sql.Identifier(group), sql.Identifier(name)))
        connection.execute(sql.SQL('GRANT CONNECT ON DATABASE {} TO sif_backend,sif_ingestion').format(sql.Identifier(config.dbname)))


def configure_access(connection, enable_public_import):
    with connection.transaction():
        connection.execute('GRANT USAGE ON SCHEMA public TO sif_backend,sif_ingestion')
        connection.execute('REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON ALL TABLES IN SCHEMA public FROM sif_backend')
        connection.execute('GRANT SELECT ON ALL TABLES IN SCHEMA public TO sif_backend')
        connection.execute('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO sif_ingestion')
        connection.execute('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO sif_ingestion')
        connection.execute('REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.app_schema_migrations FROM sif_backend,sif_ingestion')
        connection.execute('REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.sif_nfo_offers FROM sif_backend')
        connection.execute('REVOKE DELETE,TRUNCATE ON public.sif_nfo_offers,public.sif_scheduler_jobs FROM sif_ingestion')
        connection.execute('REVOKE ALL ON SEQUENCE public.sif_nfo_offers_nfo_id_seq FROM sif_backend,sif_ingestion')
        connection.execute('GRANT USAGE ON SEQUENCE public.sif_nfo_offers_nfo_id_seq TO sif_ingestion')
        caches = {'sif_scheme_return_cache', 'sif_scheme_risk_cache'}
        for table in caches:
            connection.execute(sql.SQL('GRANT INSERT,UPDATE ON public.{} TO sif_backend').format(sql.Identifier(table)))
        tables = connection.execute("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity").fetchall()
        for (table,) in tables:
            for role in ('sif_backend', 'sif_ingestion'):
                commands = ['SELECT']
                if table != 'app_schema_migrations' and (role == 'sif_ingestion' or table in caches):
                    commands += ['INSERT', 'UPDATE']
                    if role == 'sif_ingestion' and table not in ('sif_nfo_offers', 'sif_scheduler_jobs'):
                        commands.append('DELETE')
                for command in commands:
                    policy = f'vps_{role}_{command.lower()}'
                    connection.execute(sql.SQL('DROP POLICY IF EXISTS {} ON public.{}').format(sql.Identifier(policy), sql.Identifier(table)))
                    condition = 'WITH CHECK(true)' if command == 'INSERT' else 'USING(true) WITH CHECK(true)' if command == 'UPDATE' else 'USING(true)'
                    connection.execute(sql.SQL('CREATE POLICY {} ON public.{} FOR {} TO {} {}').format(sql.Identifier(policy), sql.Identifier(table), sql.SQL(command), sql.Identifier(role), sql.SQL(condition)))
        connection.execute("UPDATE public.sif_data_sources SET enabled=false WHERE source_code='LOCAL_NFO_FIXTURE'")
        connection.execute("UPDATE public.sif_data_sources SET enabled=%s WHERE source_code='AMFI_SIF_NFO'", (enable_public_import,))


def main():
    try:
        config = DatabaseConfig.from_env()
        credentials = runtime_credentials(config)
        public_import = os.environ.get('AMFI_NFO_ALLOW_PUBLIC_IMPORT') == 'true'
        if public_import and (os.environ.get('AMFI_NFO_SOURCE_MODE') != 'amfi'
                or os.environ.get('AMFI_NFO_ALLOW_LOCAL_FIXTURES', 'false') != 'false'
                or os.environ.get('AMFI_NFO_ALLOW_PUBLIC_LOCAL_IMPORT', 'false') != 'false'):
            raise ValueError('Production source activation requires real AMFI mode without local flags')
        with psycopg.connect(**config.connection_kwargs(), autocommit=True) as connection:
            if connection.execute('SELECT current_database(),current_schema()').fetchone() != (config.dbname, 'public'):
                raise ValueError('Unexpected migration database target')
            create_roles(connection, config, credentials)
            result = migrate()
            configure_access(connection, public_import)
        for name, password, group in credentials:
            kwargs = config.connection_kwargs() | {'user': name, 'password': password}
            with psycopg.connect(**kwargs) as connection:
                connection.execute('SELECT 1 FROM public.sif_nfo_offers LIMIT 1')
                forbidden = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] if group == 'sif_backend' else ['DELETE', 'TRUNCATE']
                for privilege in forbidden:
                    if connection.execute("SELECT has_table_privilege(current_user,'public.sif_nfo_offers',%s)", (privilege,)).fetchone()[0]:
                        raise ValueError('Runtime login has excessive NFO privileges; review existing role memberships')
        print(json.dumps({'applied': result['applied'], 'runtime_roles': 'verified', 'amfi_source_enabled': public_import}))
        return 0
    except Exception as error:
        # Database errors can contain credentials. Never print SQL or connection details.
        print(f'Production research configuration failed ({type(error).__name__}); inspect settings and migration state.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
