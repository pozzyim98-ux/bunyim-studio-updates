import { app } from 'electron';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

function getUserDataBase(): string {
  try {
    if (app?.isReady?.() || typeof app?.getPath === 'function') {
      return app.getPath('userData');
    }
  } catch {
    // fallback in CLI/test mode
  }
  return path.join(os.homedir(), '.bunyim-studio-pro');
}

export function getLogsDir(): string {
  return path.join(getUserDataBase(), 'logs');
}

export function getLogFilePath(): string {
  return path.join(getLogsDir(), 'app.log');
}

export function logEvent(
  level: LogLevel,
  scope: string,
  message: string,
  extra?: unknown
): void {
  const ts = new Date().toISOString();
  const detail =
    extra === undefined
      ? ''
      : extra instanceof Error
        ? ` | ${extra.stack || extra.message}`
        : ` | ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`;
  const line = `[${ts}] [${level}] [${scope}] ${message}${detail}\n`;
  try {
    const dir = getLogsDir();
    fsSync.mkdirSync(dir, { recursive: true });
    const logPath = getLogFilePath();
    if (fsSync.existsSync(logPath) && fsSync.statSync(logPath).size > 4 * 1024 * 1024) {
      const rotated = path.join(dir, 'app.prev.log');
      fsSync.rmSync(rotated, { force: true });
      fsSync.renameSync(logPath, rotated);
    }
    fsSync.appendFileSync(logPath, line, 'utf-8');
  } catch {
    // never crash caller on logging failure
  }
}

export async function cleanupExpiredTempFiles(maxAgeHours = 24): Promise<number> {
  const tmp = os.tmpdir();
  const cutoffMs = Date.now() - maxAgeHours * 3600 * 1000;
  let removed = 0;
  try {
    const entries = await fs.readdir(tmp, { withFileTypes: true });
    const prefixes = [
      'dub-stt-',
      'dub-tl-',
      'dub-batch-tts-',
      'dub-ocr-',
      'dub-merge-',
      'dub-voice-',
    ];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (!prefixes.some((p) => ent.name.startsWith(p))) continue;
      const full = path.join(tmp, ent.name);
      try {
        const st = await fs.stat(full);
        if (st.mtimeMs < cutoffMs) {
          await fs.rm(full, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // skip busy/locked folder
      }
    }
  } catch {
    // ignore temp scan failure
  }
  return removed;
}
