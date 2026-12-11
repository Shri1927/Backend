import importlib.util
from pathlib import Path
import shutil
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('vps_configuration', HERE / 'configure_vps.py')
config = importlib.util.module_from_spec(spec)
spec.loader.exec_module(config)


class DeploymentConfigurationTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.directory = Path(self.folder.name)
        for name in config.ENV_FILES:
            shutil.copyfile(HERE / (name + '.example'), self.directory / (name + '.example'))

    def fill_smtp(self):
        path = self.directory / 'identity.env'
        config.update_env(path, self.directory / 'identity.env.example', {
            'SMTP_USER': 'sender@example.com', 'SMTP_PASSWORD': 'test-only-app-password', 'SMTP_FROM_EMAIL': 'sender@example.com',
        })

    def test_initialization_generates_matching_credentials_and_detects_missing_smtp(self):
        config.initialize(self.directory)
        main = config.read_env(self.directory / '.env')
        reader = config.read_env(self.directory / 'research.env')
        migration = config.read_env(self.directory / 'research-migrate.env')
        self.assertEqual(reader['PGPASSWORD'], migration['BACKEND_PGPASSWORD'])
        self.assertEqual(main['RESEARCH_DB_PASSWORD'], migration['PGPASSWORD'])
        self.assertNotEqual(reader['PGPASSWORD'], reader['SCHEDULER_PGPASSWORD'])
        errors = config.check(self.directory)
        self.assertIn('identity.env: configure SMTP_PASSWORD', errors)
        self.assertNotIn(reader['PGPASSWORD'], '\n'.join(errors))
        self.fill_smtp()
        self.assertEqual(config.check(self.directory), [])

    def test_reinitialization_preserves_all_existing_secrets(self):
        config.initialize(self.directory)
        self.fill_smtp()
        original_identity = config.read_env(self.directory / 'identity.env')
        before = {name: (self.directory / name).read_bytes() for name in config.ENV_FILES}
        config.initialize(self.directory)
        self.assertEqual(before, {name: (self.directory / name).read_bytes() for name in config.ENV_FILES})
        config.initialize(self.directory, 'https://api.example.com:443/', 'public')
        after = config.read_env(self.directory / 'identity.env')
        self.assertEqual(after['PUBLIC_API_URL'], 'https://api.example.com/api/v1')
        self.assertEqual(config.read_env(self.directory / '.env')['CADDY_TLS_DIRECTIVE'], '')
        for key in ('JWT_SIGNING_KEY', 'FIELD_ENCRYPTION_KEY', 'IDENTIFIER_HMAC_KEY', 'OTP_HMAC_KEY', 'SMTP_PASSWORD'):
            self.assertEqual(after[key], original_identity[key])
        self.assertEqual(config.check(self.directory), [])

    def test_mismatched_credentials_and_database_target_fail_without_writes(self):
        config.initialize(self.directory)
        file = self.directory / 'research-migrate.env'
        config.update_env(file, self.directory / 'research-migrate.env.example', {'PGPASSWORD': 'a-different-test-password-0000'})
        before = {name: (self.directory / name).read_bytes() for name in config.ENV_FILES}
        with self.assertRaisesRegex(ValueError, 'disagree'):
            config.initialize(self.directory)
        self.assertEqual(before, {name: (self.directory / name).read_bytes() for name in config.ENV_FILES})
        self.assertIn('Migration owner password: values must match', config.check(self.directory))

    def test_identity_connection_credentials_are_url_encoded_and_preserved(self):
        config.initialize(self.directory)
        self.fill_smtp()
        main_file = self.directory / '.env'
        password = "test$complex'identity-password-0000"
        config.update_env(main_file, self.directory / '.env.example', {'IDENTITY_DB_PASSWORD': password})
        identity_file = self.directory / 'identity.env'
        config.update_env(identity_file, self.directory / 'identity.env.example', {'DATABASE_URL': '<regenerate>'})
        config.initialize(self.directory)
        self.assertEqual(config.read_env(main_file)['IDENTITY_DB_PASSWORD'], password)
        self.assertIn('%24complex%27', config.read_env(identity_file)['DATABASE_URL'])
        self.assertEqual(config.check(self.directory), [])

    def test_legacy_owner_runtime_is_moved_to_separate_logins_without_rotating_owner(self):
        config.initialize(self.directory)
        main = config.read_env(self.directory / '.env')
        reader_file = self.directory / 'research.env'
        migration_file = self.directory / 'research-migrate.env'
        config.update_env(reader_file, self.directory / 'research.env.example', {
            'PGUSER': main['RESEARCH_DB_USER'], 'PGPASSWORD': main['RESEARCH_DB_PASSWORD'],
            'SCHEDULER_PGUSER': main['RESEARCH_DB_USER'], 'SCHEDULER_PGPASSWORD': main['RESEARCH_DB_PASSWORD'],
        })
        migration_file.unlink()
        config.initialize(self.directory)
        reader = config.read_env(reader_file)
        migration = config.read_env(migration_file)
        self.assertEqual(migration['PGPASSWORD'], main['RESEARCH_DB_PASSWORD'])
        self.assertNotEqual(reader['PGUSER'], migration['PGUSER'])
        self.assertNotEqual(reader['PGPASSWORD'], migration['PGPASSWORD'])

    def test_only_public_https_origins_are_accepted(self):
        for url in ['http://api.example.com', 'https://localhost:8443', 'https://127.1:8443',
                    'https://127.0.0.1:8443', 'https://192.168.1.1', 'https://api.example.com/api',
                    'https://user:secret@api.example.com', 'https://api.example.com/?',
                    'https://api.example.com:0', 'https://api..example.com', 'https://api.example.com:80']:
            with self.subTest(url=url), self.assertRaises(ValueError):
                config.public_settings(url)
        with self.assertRaises(ValueError):
            config.public_settings(config.DEFAULT_URL, 'public')
        self.assertEqual(config.app_config('https://api.example.com:443')['IDENTITY_BASE_URL'], 'https://api.example.com/api/v1')

    def test_stale_public_host_and_missing_certificates_are_reported(self):
        config.initialize(self.directory)
        self.fill_smtp()
        config.update_env(self.directory / '.env', self.directory / '.env.example', {'PUBLIC_HOST': 'stale.example.com'})
        self.assertTrue(any('PUBLIC_HOST is stale' in error for error in config.check(self.directory)))
        config.initialize(self.directory)
        errors = config.check(self.directory, require_certificates=True)
        self.assertEqual(len(errors), 3)


if __name__ == '__main__':
    unittest.main()
