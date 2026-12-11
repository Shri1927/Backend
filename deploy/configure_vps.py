"""Prepare and validate VPS settings without starting services or exposing secrets."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import sys
from urllib.parse import quote, urlsplit

DEFAULT_URL = 'https://187.127.178.97:8443'
ENV_FILES = ('.env', 'research.env', 'research-migrate.env', 'identity.env')


def public_settings(raw, tls='internal'):
    value = raw.strip()
    if any(c.isspace() for c in value) or '?' in value or '#' in value:
        raise ValueError('PUBLIC_BASE_URL must be one HTTPS origin without whitespace')
    url = urlsplit(value)
    if (url.scheme != 'https' or not url.hostname or url.username is not None
            or url.password is not None or url.path not in ('', '/') or url.query or url.fragment):
        raise ValueError('PUBLIC_BASE_URL must be an HTTPS origin without /api, credentials or query parameters')
    host = url.hostname.encode('idna').decode('ascii').lower()
    if ':' in host or not re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?', host):
        raise ValueError('Use an IPv4 address or DNS hostname for the VPS')
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if not address and ('.' not in host or host.rsplit('.', 1)[-1].isdigit()
            or len(host) > 253 or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in host.split('.'))):
        raise ValueError('Use a valid public DNS hostname or IPv4 address')
    if host == 'localhost' or host.endswith(('.localhost', '.local')) or (address and (not address.is_global or address.is_multicast or address.is_reserved)):
        raise ValueError('The production base URL must identify a public VPS')
    if tls not in ('internal', 'public'):
        raise ValueError('TLS mode must be internal or public')
    if tls == 'public' and address:
        raise ValueError('Use a DNS hostname for automatic public certificates; retain internal TLS for the existing IP')
    try:
        port = 443 if url.port is None else url.port
    except ValueError:
        raise ValueError('Invalid public HTTPS port') from None
    if not 1 <= port <= 65535 or port == 80:
        raise ValueError('Invalid public HTTPS port')
    origin = f'https://{host}' + (f':{port}' if port != 443 else '')
    return {'PUBLIC_BASE_URL': origin, 'PUBLIC_HOST': host, 'PUBLIC_HTTPS_PORT': str(port),
            'TLS_MODE': tls, 'CADDY_TLS_DIRECTIVE': 'tls internal' if tls == 'internal' else ''}


def read_env(path):
    result = {}
    if not path.exists():
        return result
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        match = re.match(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$', line)
        if not match:
            continue
        key, value = match.groups()
        value = value.strip()
        if value.startswith('"'):
            try:
                value = json.JSONDecoder().raw_decode(value)[0].replace('$$', '$')
            except ValueError:
                raise ValueError(f'{path.name}: invalid quoting for {key}') from None
        elif value.startswith("'"):
            chars, index = [], 1
            while index < len(value):
                if value[index:index + 2] == "\\'":
                    chars.append("'")
                    index += 2
                elif value[index] == "'":
                    break
                else:
                    chars.append(value[index])
                    index += 1
            else:
                raise ValueError(f'{path.name}: invalid quoting for {key}')
            value = ''.join(chars)
        else:
            value = re.split(r'\s+#', value, maxsplit=1)[0].rstrip()
        if key in result:
            raise ValueError(f'{path.name}: duplicate key {key}')
        result[key] = value
    return result


def missing(value):
    return not value or '<' in value or value.startswith('YOUR_')


def update_env(path, template, updates):
    original = path.read_text(encoding='utf-8-sig') if path.exists() else template.read_text(encoding='utf-8-sig')
    pending = dict(updates)
    current = read_env(path) if path.exists() else {}
    def encode(value):
        # Compose expands dollars in double-quoted dotenv values. Preserve literal
        # secrets while using JSON escaping for quotes, Unicode and backslashes.
        return json.dumps(str(value).replace('$', '$$'), ensure_ascii=False)
    lines = []
    for line in original.splitlines():
        key = re.match(r'^([A-Za-z_][A-Za-z0-9_]*)=', line)
        if key and key[1] in pending:
            value = str(pending.pop(key[1]))
            if current.get(key[1]) != value:
                line = key[1] + '=' + encode(value)
        lines.append(line)
    lines.extend(key + '=' + encode(value) for key, value in pending.items())
    path.write_text('\n'.join(lines).rstrip() + '\n', encoding='utf-8')
    if os.name != 'nt':
        path.chmod(0o600)


def initialize(directory, base_url=None, tls=None):
    directory = Path(directory)
    values = {name: read_env(directory / name) for name in ENV_FILES}
    if not (directory / '.env').exists() and any((directory / name).exists() for name in ENV_FILES[1:]):
        raise ValueError('Restore the existing deploy/.env before configuring an existing installation')
    main, research, migration, identity = (values[name] for name in ENV_FILES)
    for config in (research, migration):
        if config.get('PGDATABASE') and config.get('PGEXPECTED_DATABASE') and config['PGDATABASE'] != config['PGEXPECTED_DATABASE']:
            raise ValueError('Existing research database identity settings disagree; review them before initialization')
    public = public_settings(base_url or main.get('PUBLIC_BASE_URL') or DEFAULT_URL, tls or main.get('TLS_MODE') or 'internal')

    def shared(label, candidates, default=None):
        existing = {value for value in candidates if not missing(value)}
        if len(existing) > 1:
            raise ValueError(f'Existing {label} settings disagree; reconcile them before initialization')
        return next(iter(existing)) if existing else default or secrets.token_hex(32)

    owner = shared('research owner', [main.get('RESEARCH_DB_USER'), migration.get('PGUSER')], 'sif_owner')
    owner_password = shared('research owner password', [main.get('RESEARCH_DB_PASSWORD'), migration.get('PGPASSWORD')])
    database = shared('research database', [main.get('RESEARCH_DB_NAME'), research.get('PGDATABASE'), migration.get('PGDATABASE')], 'sif_research')
    reader = shared('API login', [value for value in [research.get('PGUSER'), migration.get('BACKEND_PGUSER')] if value != owner], 'sif_api')
    worker = shared('worker login', [value for value in [research.get('SCHEDULER_PGUSER'), migration.get('SCHEDULER_PGUSER')] if value != owner], 'sif_worker')
    if len({owner, reader, worker}) != 3:
        raise ValueError('Choose distinct migration-owner, API and worker logins before initialization')
    reader_password = shared('API password', [research.get('PGPASSWORD') if research.get('PGUSER') != owner else None,
                                             migration.get('BACKEND_PGPASSWORD') if migration.get('BACKEND_PGUSER') != owner else None])
    worker_password = shared('worker password', [research.get('SCHEDULER_PGPASSWORD') if research.get('SCHEDULER_PGUSER') != owner else None,
                                                 migration.get('SCHEDULER_PGPASSWORD') if migration.get('SCHEDULER_PGUSER') != owner else None])
    bridge_key = shared('monitor bridge key', [research.get('SIF_MONITOR_API_KEY'), identity.get('SIF_MONITOR_API_KEY')])
    identity_user = main.get('IDENTITY_DB_USER') or 'identity'
    identity_password = main.get('IDENTITY_DB_PASSWORD')
    identity_db = main.get('IDENTITY_DB_NAME') or 'identity'
    if not missing(identity.get('DATABASE_URL')):
        existing = urlsplit(identity['DATABASE_URL'])
        from urllib.parse import unquote
        if existing.hostname != 'identity-db':
            raise ValueError('Existing identity DATABASE_URL does not target the Compose identity-db service')
        identity_user = shared('identity login', [main.get('IDENTITY_DB_USER'), unquote(existing.username or '')])
        identity_password = shared('identity database password', [identity_password, unquote(existing.password or '')])
        identity_db = shared('identity database', [main.get('IDENTITY_DB_NAME'), unquote(existing.path.lstrip('/'))])
    if missing(identity_password):
        identity_password = secrets.token_hex(32)
    database_url = f'postgresql://{quote(identity_user, safe="")}:{quote(identity_password, safe="")}@identity-db:5432/{quote(identity_db, safe="")}?schema=public'
    changes = {
        '.env': public | {'RESEARCH_DB_USER': owner, 'RESEARCH_DB_PASSWORD': owner_password, 'RESEARCH_DB_NAME': database,
                         'IDENTITY_DB_USER': identity_user, 'IDENTITY_DB_PASSWORD': identity_password, 'IDENTITY_DB_NAME': identity_db},
        'research.env': {'PGDATABASE': database, 'PGEXPECTED_DATABASE': database, 'PGUSER': reader, 'PGPASSWORD': reader_password,
                         'SCHEDULER_PGUSER': worker, 'SCHEDULER_PGPASSWORD': worker_password, 'SIF_MONITOR_API_KEY': bridge_key,
                         'ADMIN_API_KEY': shared('research admin key', [research.get('ADMIN_API_KEY')])},
        'research-migrate.env': {'PGDATABASE': database, 'PGEXPECTED_DATABASE': database, 'PGUSER': owner, 'PGPASSWORD': owner_password,
                                'BACKEND_PGUSER': reader, 'BACKEND_PGPASSWORD': reader_password,
                                'SCHEDULER_PGUSER': worker, 'SCHEDULER_PGPASSWORD': worker_password},
        'identity.env': {'DATABASE_URL': database_url, 'PUBLIC_BASE_URL': public['PUBLIC_BASE_URL'],
                         'ADMIN_ORIGIN': public['PUBLIC_BASE_URL'], 'PUBLIC_API_URL': public['PUBLIC_BASE_URL'] + '/api/v1',
                         'SIF_API_BASE_URL': 'http://research:10000', 'SIF_ALLOW_INTERNAL_HTTP': 'true',
                         'NODE_EXTRA_CA_CERTS': '', 'SIF_MONITOR_API_KEY': bridge_key},
    }
    for key in ('JWT_SIGNING_KEY', 'FIELD_ENCRYPTION_KEY', 'IDENTIFIER_HMAC_KEY', 'OTP_HMAC_KEY'):
        current = identity.get(key) or (identity.get('OTP_HMAC_SECRET') if key == 'OTP_HMAC_KEY' else None)
        changes['identity.env'][key] = current if not missing(current) else secrets.token_hex(32)
    # Plan all updates before writing any file; existing non-placeholder secrets are retained.
    for name, updates in changes.items():
        for key, value in read_env(directory / (name + '.example')).items():
            if key not in values[name] and key not in updates:
                updates[key] = value
        update_env(directory / name, directory / (name + '.example'), updates)
    return public


def check(directory, require_certificates=False):
    directory = Path(directory)
    values = {name: read_env(directory / name) for name in ENV_FILES}
    errors = []
    for name in ENV_FILES:
        if not (directory / name).is_file():
            errors.append(f'{name}: file missing; run configure_vps.py init')
    if errors:
        return errors
    main, research, migration, identity = (values[name] for name in ENV_FILES)
    try:
        public = public_settings(main.get('PUBLIC_BASE_URL', ''), main.get('TLS_MODE', 'internal'))
    except ValueError as error:
        return [str(error)]
    for key, expected in public.items():
        if main.get(key) != expected:
            errors.append(f'.env: {key} is stale; rerun init with the intended base URL')
    required = {
        '.env': ('RESEARCH_DB_USER', 'RESEARCH_DB_PASSWORD', 'RESEARCH_DB_NAME', 'IDENTITY_DB_USER', 'IDENTITY_DB_PASSWORD', 'IDENTITY_DB_NAME'),
        'research.env': ('PGHOST', 'PGDATABASE', 'PGEXPECTED_DATABASE', 'PGUSER', 'PGPASSWORD', 'SCHEDULER_PGUSER', 'SCHEDULER_PGPASSWORD', 'ADMIN_API_KEY', 'SIF_MONITOR_API_KEY'),
        'research-migrate.env': ('PGHOST', 'PGDATABASE', 'PGEXPECTED_DATABASE', 'PGUSER', 'PGPASSWORD', 'BACKEND_PGUSER', 'BACKEND_PGPASSWORD', 'SCHEDULER_PGUSER', 'SCHEDULER_PGPASSWORD'),
        'identity.env': ('DATABASE_URL', 'REDIS_URL', 'JWT_SIGNING_KEY', 'JWT_ISSUER', 'JWT_ADMIN_AUDIENCE', 'JWT_CLIENT_AUDIENCE', 'FIELD_ENCRYPTION_KEY', 'IDENTIFIER_HMAC_KEY', 'OTP_HMAC_KEY', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_EMAIL'),
    }
    for name, keys in required.items():
        for key in keys:
            if missing(values[name].get(key)):
                errors.append(f'{name}: configure {key}')
    def equal(label, *items):
        if len(set(items)) != 1:
            errors.append(label + ': values must match')
    equal('Research database', main.get('RESEARCH_DB_NAME'), research.get('PGDATABASE'), research.get('PGEXPECTED_DATABASE'), migration.get('PGDATABASE'), migration.get('PGEXPECTED_DATABASE'))
    equal('Migration owner', main.get('RESEARCH_DB_USER'), migration.get('PGUSER'))
    equal('Migration owner password', main.get('RESEARCH_DB_PASSWORD'), migration.get('PGPASSWORD'))
    equal('API login', research.get('PGUSER'), migration.get('BACKEND_PGUSER'))
    equal('API password', research.get('PGPASSWORD'), migration.get('BACKEND_PGPASSWORD'))
    equal('Worker login', research.get('SCHEDULER_PGUSER'), migration.get('SCHEDULER_PGUSER'))
    equal('Worker password', research.get('SCHEDULER_PGPASSWORD'), migration.get('SCHEDULER_PGPASSWORD'))
    equal('Monitor bridge credential', research.get('SIF_MONITOR_API_KEY'), identity.get('SIF_MONITOR_API_KEY'))
    try:
        from urllib.parse import unquote
        url = urlsplit(identity.get('DATABASE_URL', ''))
        if (url.scheme not in ('postgresql', 'postgres') or url.hostname != 'identity-db' or url.port != 5432
                or unquote(url.username or '') != main.get('IDENTITY_DB_USER')
                or unquote(url.password or '') != main.get('IDENTITY_DB_PASSWORD')
                or unquote(url.path.lstrip('/')) != main.get('IDENTITY_DB_NAME')):
            errors.append('Identity DATABASE_URL must match the private identity-db settings in .env')
    except ValueError:
        errors.append('Identity DATABASE_URL is invalid')
    for name, keys in {'.env': ('RESEARCH_DB_PASSWORD', 'IDENTITY_DB_PASSWORD'),
                       'research.env': ('PGPASSWORD', 'SCHEDULER_PGPASSWORD', 'ADMIN_API_KEY', 'SIF_MONITOR_API_KEY'),
                       'identity.env': ('JWT_SIGNING_KEY', 'FIELD_ENCRYPTION_KEY', 'IDENTIFIER_HMAC_KEY', 'OTP_HMAC_KEY')}.items():
        for key in keys:
            if len(values[name].get(key, '')) < 24:
                errors.append(f'{name}: {key} must contain at least 24 characters')
    if len({research.get('PGUSER'), migration.get('PGUSER'), research.get('SCHEDULER_PGUSER')}) != 3:
        errors.append('Use distinct owner, API and worker logins')
    for name in ('research.env', 'research-migrate.env'):
        config = values[name]
        if config.get('NODE_ENV') != 'production' or config.get('PGSSLMODE') != 'verify-full' or config.get('PGHOST') != 'research-db':
            errors.append(f'{name}: production requires research-db and verified database TLS')
        if config.get('AMFI_NFO_ALLOW_LOCAL_FIXTURES') != 'false' or config.get('AMFI_NFO_ALLOW_PUBLIC_LOCAL_IMPORT') != 'false':
            errors.append(f'{name}: local AMFI flags must stay false')
        if config.get('PGPORT') != '5432' or config.get('PGSSLROOTCERT') != '/certs/ca.crt':
            errors.append(f'{name}: use the private PostgreSQL port and mounted CA certificate')
    if research.get('HOST') != '0.0.0.0' or research.get('PORT') != '10000' or identity.get('PORT') != '4000':
        errors.append('API bind settings must match the private research:10000 and identity-api:4000 gateway routes')
    if research.get('AMFI_NFO_SYNC_ENABLED') == 'true':
        if research.get('INTERNAL_SCHEDULERS_ENABLED') != 'true' or 'amfi_nfo' not in research.get('INTERNAL_SCHEDULER_JOBS', '').split(','):
            errors.append('Enabled NFO sync must be included in the enabled internal scheduler jobs')
        for name in ('research.env', 'research-migrate.env'):
            if values[name].get('AMFI_NFO_SOURCE_MODE') != 'amfi' or values[name].get('AMFI_NFO_ALLOW_PUBLIC_IMPORT') != 'true':
                errors.append(f'{name}: enabled production NFO sync requires real AMFI mode and explicit public import')
    for key, expected in {'PUBLIC_BASE_URL': public['PUBLIC_BASE_URL'], 'ADMIN_ORIGIN': public['PUBLIC_BASE_URL'],
                           'PUBLIC_API_URL': public['PUBLIC_BASE_URL'] + '/api/v1', 'SIF_API_BASE_URL': 'http://research:10000',
                           'SIF_ALLOW_INTERNAL_HTTP': 'true', 'REDIS_URL': 'redis://redis:6379', 'OTP_PROVIDER': 'smtp', 'NODE_ENV': 'production'}.items():
        if identity.get(key) != expected:
            errors.append(f'identity.env: {key} does not match the production profile')
    if require_certificates:
        for name in ('ca.crt', 'server.crt', 'server.key'):
            if not (directory / 'certs/pg' / name).is_file():
                errors.append(f'PostgreSQL TLS file missing: certs/pg/{name}')
    return errors


def app_config(origin):
    base = public_settings(origin)['PUBLIC_BASE_URL']
    return {'APP_ENV': 'production', 'PUBLIC_BASE_URL': base, 'RESEARCH_BASE_URL': base, 'IDENTITY_BASE_URL': base + '/api/v1'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('init', 'check', 'app-config'))
    parser.add_argument('--directory', type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument('--base-url')
    parser.add_argument('--tls', choices=('internal', 'public'))
    parser.add_argument('--output', type=Path)
    parser.add_argument('--require-certificates', action='store_true')
    args = parser.parse_args()
    try:
        if args.command == 'init':
            public = initialize(args.directory, args.base_url, args.tls)
            print('Private production settings prepared; existing secrets preserved.')
            print('Public base URL: ' + public['PUBLIC_BASE_URL'])
            print('Configure SMTP in identity.env, then run the check command.')
        elif args.command == 'check':
            errors = check(args.directory, args.require_certificates)
            if errors:
                print('\n'.join(errors), file=sys.stderr)
                return 1
            print('Production settings validated. No services or database contents were changed.')
        else:
            public = args.base_url or read_env(args.directory / '.env').get('PUBLIC_BASE_URL') or DEFAULT_URL
            output = args.output or args.directory / 'client.production.json'
            output.write_text(json.dumps(app_config(public), indent=2) + '\n', encoding='utf-8')
            print('Public client configuration written: ' + str(output))
        return 0
    except (ValueError, OSError) as error:
        # Do not echo environment values or connection strings.
        print(str(error) if isinstance(error, ValueError) else 'Configuration file operation failed; check paths and permissions.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
