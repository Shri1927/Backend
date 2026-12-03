"""One benchmark check, with durable logs for Windows Task Scheduler."""
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime
from pathlib import Path
import os
import sys
import traceback
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]


def main():
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    logs = ROOT / 'logs'
    logs.mkdir(exist_ok=True)
    day = datetime.now(ZoneInfo('Asia/Kolkata')).date()
    with (logs / f'benchmark-sync-{day}.log').open('a', encoding='utf-8', buffering=1) as output:
        with redirect_stdout(output), redirect_stderr(output):
            try:
                from scripts.refresh_official_benchmarks import main as refresh
                return refresh()
            except Exception:
                traceback.print_exc()
                return 1


if __name__ == '__main__':
    raise SystemExit(main())
