import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Docker already supplies this runtime. Local builds must remain offline.
const nativeRender = process.env.RENDER === 'true' && process.platform === 'linux'
  && process.env.INTERNAL_SCHEDULERS_ENABLED === 'true'
  && !existsSync('/opt/venv/bin/python');
if (nativeRender) {
  console.log('Preparing internal scheduler workers for the existing Render Node service.');
  const result = spawnSync('python3', [fileURLToPath(new URL('./prepare_render_workers.py', import.meta.url))],
    { stdio: 'inherit', env: process.env });
  if (result.error || result.status !== 0) {
    console.error('Worker preparation failed during build; the previous deployment remains available.');
    process.exitCode = 1;
  }
}
