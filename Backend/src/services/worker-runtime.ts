import { existsSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '../config/env.js';

const nativeRoot = fileURLToPath(new URL('../../.render-workers/', import.meta.url));
export function workerRuntime(config: AppConfig, root = nativeRoot, environment = process.env) {
  if (!existsSync(join(root, 'ready.json'))) {
    return { python: config.scheduler.python,
      worker: fileURLToPath(new URL('../../../Schedular/scripts/run_server_job.py', import.meta.url)),
      cwd: fileURLToPath(new URL('../../../Schedular/', import.meta.url)),
      data: environment.FACTSHEET_DATA_DIR ?? fileURLToPath(new URL('../../../Schedular/data/factsheets/', import.meta.url)),
      benchmarks: environment.BENCHMARK_DATA_DIR ?? fileURLToPath(new URL('../../../Schedular/data/benchmark-refresh/', import.meta.url)),
      extra: {} as NodeJS.ProcessEnv };
  }
  const python = join(root, 'venv/bin/python');
  const worker = join(root, 'project/scripts/run_server_job.py');
  if (!existsSync(python) || !existsSync(worker)) throw new Error('Prepared native worker runtime is incomplete');
  const native = join(root, 'native');
  const triplet = process.arch === 'arm64' ? 'aarch64-linux-gnu' : 'x86_64-linux-gnu';
  const data = environment.FACTSHEET_DATA_DIR && !environment.FACTSHEET_DATA_DIR.startsWith('/app/')
    ? isAbsolute(environment.FACTSHEET_DATA_DIR) ? environment.FACTSHEET_DATA_DIR
      : join(root, 'project', environment.FACTSHEET_DATA_DIR)
    : join(root, 'data/factsheets');
  const tessdata = join(native, 'usr/share/tesseract-ocr/5/tessdata');
  return { python, worker, cwd: join(root, 'project'), data,
    benchmarks: environment.BENCHMARK_DATA_DIR ?? join(root, 'data/benchmark-refresh'), extra: {
    PLAYWRIGHT_BROWSERS_PATH: join(root, 'browsers'),
    PATH: [join(native, 'usr/bin'), dirname(python), environment.PATH].filter(Boolean).join(delimiter),
    LD_LIBRARY_PATH: [join(native, 'usr/lib', triplet), join(native, 'lib', triplet),
      join(native, 'usr/lib'), join(native, 'lib'), environment.LD_LIBRARY_PATH].filter(Boolean).join(delimiter),
    ...(existsSync(join(tessdata, 'eng.traineddata')) ? { TESSDATA_PREFIX: tessdata } : {}),
    PYTHONDONTWRITEBYTECODE: '1',
  } };
}
