import { app } from 'electron';
import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { getAppRootDir, getShippedConfigPath, loadAppConfig } from './appConfig';
import type { DubProgressEvent, UpdateCheckResult, UpdateManifest } from './types';

const execFileAsync = promisify(execFile);

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function compareSemver(a: string, b: string): number {
  const pa = a
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = b
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function appendCacheBuster(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    u.searchParams.set('_cb', String(Date.now()));
    return u.toString();
  } catch {
    return urlStr;
  }
}

function fetchText(urlOrPath: string, bustCache = false): Promise<string> {
  if (!/^https?:\/\//i.test(urlOrPath)) {
    const localPath = urlOrPath.startsWith('file://')
      ? new URL(urlOrPath)
      : urlOrPath;
    return fs.readFile(localPath, 'utf-8');
  }
  const targetUrl = bustCache ? appendCacheBuster(urlOrPath) : urlOrPath;
  return new Promise((resolve, reject) => {
    const client = targetUrl.startsWith('https://') ? https : http;
    const req = client.get(
      targetUrl,
      {
        headers: {
          'User-Agent': 'BUNYIM-STUDIO-PRO-Updater',
          'Cache-Control': 'no-cache',
        },
        timeout: 10000,
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          resolve(fetchText(res.headers.location, false));
          return;
        }
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Update check timed out'));
    });
  });
}

function downloadFileWithProgress(
  urlOrPath: string,
  destPath: string,
  onPct: (pct: number) => void
): Promise<void> {
  if (!/^https?:\/\//i.test(urlOrPath)) {
    const localPath = urlOrPath.startsWith('file://')
      ? new URL(urlOrPath)
      : urlOrPath;
    return fs.copyFile(localPath, destPath).then(() => onPct(100));
  }
  return new Promise((resolve, reject) => {
    const client = urlOrPath.startsWith('https://') ? https : http;
    const req = client.get(
      urlOrPath,
      { headers: { 'User-Agent': 'BUNYIM-STUDIO-PRO-Updater' }, timeout: 30000 },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          resolve(downloadFileWithProgress(res.headers.location, destPath, onPct));
          return;
        }
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`Download failed (HTTP ${res.statusCode})`));
          return;
        }
        const total = Number(res.headers['content-length'] || 0);
        let received = 0;
        const stream = fsSync.createWriteStream(destPath);
        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (total > 0) {
            onPct(Math.min(90, Math.round((received / total) * 90)));
          }
        });
        res.pipe(stream);
        stream.on('finish', () => {
          stream.close(() => {
            onPct(92);
            resolve();
          });
        });
        stream.on('error', reject);
      }
    );
    req.on('error', reject);
  });
}

export async function checkForUpdates(
  customManifestUrl?: string
): Promise<UpdateCheckResult> {
  const cfg = loadAppConfig();
  const targetUrl = (customManifestUrl ?? cfg.updateManifestUrl).trim();
  if (!targetUrl) {
    return {
      hasUpdate: false,
      currentVersion: cfg.version,
    };
  }

  try {
    const raw = await fetchText(targetUrl, true);
    const manifest = JSON.parse(raw) as Partial<UpdateManifest>;
    const latest = String(manifest.version || '').trim();
    if (!latest || !manifest.downloadUrl) {
      return {
        hasUpdate: false,
        currentVersion: cfg.version,
        error: 'Invalid update manifest JSON.',
      };
    }
    const newer = compareSemver(latest, cfg.version) > 0;
    return {
      hasUpdate: newer,
      currentVersion: cfg.version,
      latestVersion: latest,
      notes: manifest.notes || '- Improve Speed\n- Fix Error',
      downloadUrl: manifest.downloadUrl,
    };
  } catch (err) {
    return {
      hasUpdate: false,
      currentVersion: cfg.version,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function extractZipArchive(zipPath: string, extractDir: string): Promise<void> {
  await fs.mkdir(extractDir, { recursive: true });
  try {
    // Windows 10/11 built-in bsdtar extracts .zip in <0.2s without PowerShell AMSI warnings
    await execFileAsync('tar.exe', ['-xf', zipPath, '-C', extractDir], {
      windowsHide: true,
      maxBuffer: 1024 * 1024 * 10,
    });
  } catch {
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
      ],
      { windowsHide: true, maxBuffer: 1024 * 1024 * 10 }
    );
  }
}

export async function downloadAndInstallUpdate(
  downloadUrl: string,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<void> {
  const cleanUrl = downloadUrl.trim();
  if (!cleanUrl) {
    throw new Error('Download URL is missing.');
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bunyim-upd-'));
  const isExe = cleanUrl.toLowerCase().split('?')[0].endsWith('.exe');
  const filePath = path.join(
    tmpDir,
    isExe ? 'bunyim-update.exe' : 'bunyim-update.zip'
  );

  emitProgress?.({
    jobId: 'updater',
    stage: 'download',
    progress: 5,
    message: 'កំពុងទាញយក Update ថ្មី...',
  });

  await downloadFileWithProgress(cleanUrl, filePath, (pct) => {
    emitProgress?.({
      jobId: 'updater',
      stage: 'download',
      progress: pct,
      message: `កំពុងទាញយក Update... ${pct}%`,
    });
  });

  if (isExe) {
    spawn(filePath, [], { detached: true, stdio: 'ignore' }).unref();
    await sleep(300);
    app.exit(0);
    return;
  }

  const exePath = process.execPath;
  const pid = process.pid;
  const extractDir = path.join(tmpDir, 'extracted');
  const shippedCfgPath = getShippedConfigPath();
  const isPackaged = app.isPackaged;

  if (isPackaged) {
    const tempBase = path.resolve(os.tmpdir()).toLowerCase();
    if (path.resolve(exePath).toLowerCase().startsWith(tempBase)) {
      throw new Error(
        'Portable .exe ដំណើរការក្នុង Temp មិនអាចជំនួសឯកសារជាប់លាប់បានទេ — សូមដំឡើង Setup.exe ម្ដងដំបូង ឬទាញយក .exe ថ្មី។'
      );
    }
  }

  emitProgress?.({
    jobId: 'updater',
    stage: 'extract',
    progress: 96,
    message: 'កំពុងរៀបចំឯកសារ Update...',
  });

  await extractZipArchive(filePath, extractDir);

  const resDir = isPackaged ? process.resourcesPath : '';
  const appRoot = isPackaged ? path.dirname(exePath) : getAppRootDir();
  const cfgFile = path.join(tmpDir, 'update-job.json');
  const applyScript = path.join(tmpDir, 'apply-update.cjs');
  const logFile = path.join(tmpDir, 'update.log');

  await fs.writeFile(
    cfgFile,
    JSON.stringify(
      {
        pid,
        isPackaged,
        exePath,
        appRoot,
        resDir,
        extractDir,
        userCfgPath: shippedCfgPath,
        logFile,
      },
      null,
      2
    ),
    'utf-8'
  );

  // Pure Node.js updater script (no PowerShell .ps1 temp scripts, zero Defender false-positives)
  const applyCode = `'use strict';
process.noAsar = true;
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
function log(msg) {
  try { fs.appendFileSync(job.logFile, '[' + new Date().toISOString() + '] ' + msg + '\\n'); } catch {}
}
function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function copyWithRetry(src, dst) {
  for (let i = 0; i < 15; i++) {
    try {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      return;
    } catch (e) {
      log('Retry ' + i + ' copying ' + dst + ': ' + (e && e.message));
      sleepSync(400);
    }
  }
  fs.copyFileSync(src, dst);
}

log('Updater started for PID ' + job.pid);
for (let w = 0; w < 40 && isAlive(job.pid); w++) {
  sleepSync(300);
}
sleepSync(600);

try {
  if (job.isPackaged) {
    const asarSrc = path.join(job.extractDir, 'app.asar');
    const asarDst = path.join(job.resDir, 'app.asar');
    let pySrc = path.join(job.extractDir, 'python', 'dub_worker.py');
    if (!fs.existsSync(pySrc)) pySrc = path.join(job.extractDir, 'electron', 'python', 'dub_worker.py');
    const pyDst = path.join(job.resDir, 'python', 'dub_worker.py');
    const cfgSrc = path.join(job.extractDir, 'bunyim-config.json');
    const cfgDst = path.join(job.resDir, 'bunyim-config.json');

    let canWriteDirect = false;
    try {
      const probe = path.join(job.resDir, '.write_probe_' + Date.now());
      fs.writeFileSync(probe, '1');
      fs.unlinkSync(probe);
      canWriteDirect = true;
    } catch {}

    if (canWriteDirect) {
      if (fs.existsSync(asarSrc)) copyWithRetry(asarSrc, asarDst);
      if (fs.existsSync(pySrc)) copyWithRetry(pySrc, pyDst);
      if (fs.existsSync(cfgSrc)) copyWithRetry(cfgSrc, cfgDst);
    } else {
      // Installed under read-only Program Files: elevate once via PowerShell Copy-Item (no temp .ps1 script)
      const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
      const psSteps = [];
      if (fs.existsSync(asarSrc)) psSteps.push('Copy-Item -LiteralPath ' + q(asarSrc) + ' -Destination ' + q(asarDst) + ' -Force');
      if (fs.existsSync(pySrc)) psSteps.push('New-Item -ItemType Directory -LiteralPath ' + q(path.dirname(pyDst)) + ' -Force | Out-Null; Copy-Item -LiteralPath ' + q(pySrc) + ' -Destination ' + q(pyDst) + ' -Force');
      if (fs.existsSync(cfgSrc)) psSteps.push('Copy-Item -LiteralPath ' + q(cfgSrc) + ' -Destination ' + q(cfgDst) + ' -Force');
      const innerCmd = psSteps.join('; ');
      const outerArg = '-NoProfile -Command "' + innerCmd.replace(/"/g, '') + '"';
      const psSingle = "'" + outerArg.replace(/'/g, "''") + "'";
      execFileSync('powershell.exe', [
        '-NoProfile',
        '-Command',
        'Start-Process -FilePath powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ' + psSingle
      ], { windowsHide: true });
    }

    if (fs.existsSync(cfgSrc) && fs.existsSync(path.dirname(job.userCfgPath))) {
      try {
        const nextCfg = JSON.parse(fs.readFileSync(cfgSrc, 'utf8'));
        if (fs.existsSync(job.userCfgPath)) {
          const prevCfg = JSON.parse(fs.readFileSync(job.userCfgPath, 'utf8'));
          if (prevCfg.updateManifestUrl && !nextCfg.updateManifestUrl) nextCfg.updateManifestUrl = prevCfg.updateManifestUrl;
        }
        fs.writeFileSync(job.userCfgPath, JSON.stringify(nextCfg, null, 2), 'utf8');
      } catch {}
    }
  } else {
    for (const entry of ['dist', 'dist-electron', 'electron', 'package.json']) {
      const s = path.join(job.extractDir, entry);
      const d = path.join(job.appRoot, entry);
      if (fs.existsSync(s)) fs.cpSync(s, d, { recursive: true, force: true });
    }
  }
  log('Files updated cleanly.');
} catch (err) {
  log('Update failed: ' + (err && err.stack ? err.stack : String(err)));
}

const relaunchEnv = { ...process.env };
delete relaunchEnv.ELECTRON_RUN_AS_NODE;
delete relaunchEnv.ELECTRON_NO_ASAR;
const args = job.isPackaged ? [] : ['.'];
log('Relaunching ' + job.exePath);
spawn(job.exePath, args, {
  detached: true,
  stdio: 'ignore',
  cwd: job.appRoot,
  env: relaunchEnv,
  windowsHide: false,
}).unref();
`;
  await fs.writeFile(applyScript, applyCode, 'utf-8');

  emitProgress?.({
    jobId: 'updater',
    stage: 'restart',
    progress: 100,
    message: 'កំពុងបើកកម្មវិធីឡើងវិញ...',
  });

  // Launch trusted BUNYIM STUDIO PRO.exe in pure Node mode to apply patch & relaunch
  const workerEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1' };
  spawn(exePath, [applyScript, cfgFile], {
    detached: true,
    stdio: 'ignore',
    env: workerEnv,
    windowsHide: true,
  }).unref();

  await sleep(450);
  app.exit(0);
}
