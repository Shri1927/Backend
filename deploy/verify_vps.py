"""Verify the public gateway using certificate validation; never bypass TLS."""
import argparse
from pathlib import Path
import ssl
import time
import urllib.request
from configure_vps import read_env, public_settings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ca', type=Path)
    parser.add_argument('--base-url')
    args = parser.parse_args()
    origin = public_settings(args.base_url or read_env(Path(__file__).with_name('.env'))['PUBLIC_BASE_URL'])['PUBLIC_BASE_URL']
    context = ssl.create_default_context(cafile=str(args.ca) if args.ca else None)
    for path in ('/health', '/api/v1/health/ready', '/api/nfos'):
        for attempt in range(12):
            try:
                with urllib.request.urlopen(origin + path, context=context, timeout=8) as response:
                    if response.status != 200:
                        raise RuntimeError('Unexpected status')
                print(f'{path}: HTTP 200, TLS verified')
                break
            except Exception:
                if attempt == 11:
                    print(f'{path}: verification failed; inspect Compose health and logs')
                    return 1
                time.sleep(5)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
