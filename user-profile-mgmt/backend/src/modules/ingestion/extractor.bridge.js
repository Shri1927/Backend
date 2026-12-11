import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

const EXTRACT_SCRIPT_PATH = fileURLToPath(
  new URL('../../python/extract_dbf.py', import.meta.url),
);

function getTempBaseDir() {
  return env.INGESTION_TEMP_DIRECTORY
    ? path.resolve(env.INGESTION_TEMP_DIRECTORY)
    : os.tmpdir();
}

/**
 * Clean up any abandoned temporary ingestion directories on worker startup.
 */
export async function cleanupAbandonedTempFiles() {
  const baseDir = getTempBaseDir();
  try {
    const entries = await fs.readdir(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('sif_ingest_') || entry.name.startsWith('sif_zip_')) {
        await fs.rm(path.join(baseDir, entry.name), { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {
    // Non-fatal if temp base dir is unreadable
  }
}

/**
 * Extract and parse DBF files from an encrypted ZIP archive via the isolated Python worker.
 * Password is passed only over stdin — never in CLI args, logs, or audit trails.
 *
 * @param {object} opts
 * @param {Buffer} opts.zipBuffer
 * @param {string} [opts.password]
 * @param {number} [opts.maxExtractedBytes]
 * @param {number} [opts.maxArchiveEntries]
 * @param {number} [opts.timeoutSeconds]
 * @returns {Promise<{ ok: boolean, files?: Array<object>, errorCode?: string, message?: string }>}
 */
export async function extractDbfFromZip({
  zipBuffer,
  password = '',
  maxExtractedBytes = env.INGESTION_MAX_EXTRACTED_BYTES,
  maxArchiveEntries = env.INGESTION_MAX_ARCHIVE_ENTRIES,
  timeoutSeconds = env.INGESTION_EXTRACTION_TIMEOUT_SECONDS,
}) {
  const baseDir = getTempBaseDir();
  await fs.mkdir(baseDir, { recursive: true });
  const tempZipPath = path.join(baseDir, `sif_zip_${randomUUID()}.zip`);

  await fs.writeFile(tempZipPath, zipBuffer, { mode: 0o600 });

  try {
    return await new Promise((resolve) => {
      const child = spawn(env.INGESTION_PYTHON_EXECUTABLE, [EXTRACT_SCRIPT_PATH], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      const stdoutChunks = [];
      const stderrChunks = [];
      let totalStdout = 0;
      const maxStdoutBytes = 50 * 1024 * 1024;
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill('SIGKILL');
          resolve({
            ok: false,
            errorCode: 'EXTRACTION_TIMEOUT',
            message: `ZIP extraction exceeded ${timeoutSeconds}s timeout.`,
          });
        }
      }, timeoutSeconds * 1000);

      child.stdout.on('data', (chunk) => {
        totalStdout += chunk.length;
        if (totalStdout > maxStdoutBytes) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            child.kill('SIGKILL');
            resolve({
              ok: false,
              errorCode: 'OUTPUT_LIMIT_EXCEEDED',
              message: 'Extracted DBF payload exceeded memory output cap.',
            });
          }
          return;
        }
        stdoutChunks.push(chunk);
      });

      child.stderr.on('data', (chunk) => {
        if (stderrChunks.length < 20) stderrChunks.push(chunk);
      });

      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          logger.error({ err: err.message }, 'Failed to spawn Python extraction worker');
          resolve({
            ok: false,
            errorCode: 'WORKER_SPAWN_FAILED',
            message: 'Unable to start Python extraction utility.',
          });
        }
      });

      child.on('close', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const rawOut = Buffer.concat(stdoutChunks).toString('utf8').trim();
        try {
          const parsed = JSON.parse(rawOut);
          resolve(parsed);
        } catch {
          const errMsg = Buffer.concat(stderrChunks).toString('utf8').trim().slice(0, 300);
          resolve({
            ok: false,
            errorCode: 'EXTRACTION_FAILED',
            message: errMsg || 'Python extractor returned invalid JSON.',
          });
        }
      });

      child.stdin.write(
        JSON.stringify({
          zipPath: tempZipPath,
          password,
          maxExtractedBytes,
          maxArchiveEntries,
        }),
      );
      child.stdin.end();
    });
  } finally {
    await fs.unlink(tempZipPath).catch(() => {});
  }
}
