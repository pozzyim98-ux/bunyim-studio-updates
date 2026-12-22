import { app } from 'electron';
import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { getAppRootDir, loadAppConfig } from './appConfig';
import { resolveFfmpegPath, resolveFfprobePath } from './ttsService';

const execFileAsync = promisify(execFile);

async function copyIfExists(src: string, dst: string): Promise<void> {
  if (!fsSync.existsSync(src)) return;
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.cp(src, dst, { recursive: true, force: true });
}

async function createZipFromDir(
  sourceGlobOrDir: string,
  zipOutPath: string
): Promise<void> {
  await fs.rm(zipOutPath, { force: true }).catch(() => undefined);
  await fs.mkdir(path.dirname(zipOutPath), { recursive: true });
  const ps = `Compress-Archive -Path "${sourceGlobOrDir.replace(
    /"/g,
    '""'
  )}" -DestinationPath "${zipOutPath.replace(/"/g, '""')}" -Force`;
  await execFileAsync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps],
    { windowsHide: true, maxBuffer: 1024 * 1024 * 10 }
  );
}

async function resolveReleaseOutputRoot(appRoot: string): Promise<string> {
  if (!app?.isPackaged) {
    return path.join(appRoot, 'release');
  }
  const besideExe = path.join(path.dirname(process.resourcesPath), 'release');
  try {
    await fs.mkdir(besideExe, { recursive: true });
    return besideExe;
  } catch {
    const desktopFallback = path.join(
      app.getPath('desktop'),
      'BUNYIM-STUDIO-PRO-Releases'
    );
    await fs.mkdir(desktopFallback, { recursive: true });
    return desktopFallback;
  }
}

async function resolveDubWorkerSource(appRoot: string): Promise<string | null> {
  const candidates = [
    path.join(appRoot, 'electron', 'python', 'dub_worker.py'),
    process.resourcesPath
      ? path.join(process.resourcesPath, 'python', 'dub_worker.py')
      : '',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fsSync.existsSync(p)) return p;
  }
  return null;
}

async function createAppAsarPackage(
  asarInputDir: string,
  outAsarPath: string
): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const asar = require('@electron/asar') as {
      createPackage: (src: string, dest: string) => Promise<void>;
    };
    await asar.createPackage(asarInputDir, outAsarPath);
    return fsSync.existsSync(outAsarPath);
  } catch {
    return false;
  }
}

export async function buildCustomerReleaseBundle(params: {
  version: string;
  notes: string;
  downloadUrl: string;
  patchOnly?: boolean;
}): Promise<{
  portableDir: string;
  zipPath: string;
  updateZipPath: string;
  manifestPath: string;
}> {
  const appRoot = getAppRootDir();
  const cfg = loadAppConfig();
  const ver = params.version.trim() || cfg.version || '1.0.1';
  const patchOnly = Boolean(params.patchOnly);

  const releaseRoot = await resolveReleaseOutputRoot(appRoot);
  const updatePkgDir = path.join(releaseRoot, 'update-package');
  const updateStageDir = path.join(updatePkgDir, '_stage');
  const asarStageDir = path.join(updatePkgDir, '_asar_stage');

  await fs.rm(updateStageDir, { recursive: true, force: true });
  await fs.rm(asarStageDir, { recursive: true, force: true });
  await fs.mkdir(updateStageDir, { recursive: true });
  await fs.mkdir(asarStageDir, { recursive: true });

  const prodPkg = {
    name: 'bunyim-studio-pro',
    version: ver,
    productName: 'BUNYIM STUDIO PRO',
    description: 'BUNYIM STUDIO PRO - AI Khmer Video Dubbing & Voice Cloning',
    author: 'BUNYIM STUDIO PRO',
    main: 'dist-electron/main.js',
  };

  const cfgData = {
    version: ver,
    updateManifestUrl: cfg.updateManifestUrl,
  };

  // Stage lightweight files for both loose folder/Portable.zip AND packed app.asar
  for (const targetRoot of [updateStageDir, asarStageDir]) {
    await fs.writeFile(
      path.join(targetRoot, 'package.json'),
      JSON.stringify(prodPkg, null, 2),
      'utf-8'
    );
    await fs.writeFile(
      path.join(targetRoot, 'bunyim-config.json'),
      JSON.stringify(cfgData, null, 2),
      'utf-8'
    );
    await copyIfExists(
      path.join(appRoot, 'dist'),
      path.join(targetRoot, 'dist')
    );
    await copyIfExists(
      path.join(appRoot, 'dist-electron'),
      path.join(targetRoot, 'dist-electron')
    );
  }

  // Copy Python worker to both loose path (electron/python) and packaged resource path (python/)
  const workerSrc = await resolveDubWorkerSource(appRoot);
  if (workerSrc) {
    await copyIfExists(
      workerSrc,
      path.join(updateStageDir, 'electron', 'python', 'dub_worker.py')
    );
    await copyIfExists(
      workerSrc,
      path.join(updateStageDir, 'python', 'dub_worker.py')
    );
  }

  // Pack compact app.asar (~1 MB) so installed Setup.exe / win-unpacked apps update in-place!
  await createAppAsarPackage(
    asarStageDir,
    path.join(updateStageDir, 'app.asar')
  );
  await fs.rm(asarStageDir, { recursive: true, force: true });

  const updateZipPath = path.join(
    updatePkgDir,
    `BUNYIM-STUDIO-PRO-update-v${ver}.zip`
  );
  await createZipFromDir(path.join(updateStageDir, '*'), updateZipPath);
  await fs.rm(updateStageDir, { recursive: true, force: true });

  const manifestPath = path.join(updatePkgDir, 'update.json');
  await fs.writeFile(
    manifestPath,
    JSON.stringify(
      {
        version: ver,
        notes: params.notes.trim() || '- Improve Speed\n- Fix Error',
        downloadUrl:
          params.downloadUrl.trim() ||
          `https://YOUR-SERVER-OR-GITHUB/BUNYIM-STUDIO-PRO-update-v${ver}.zip`,
      },
      null,
      2
    ),
    'utf-8'
  );

  const portableDir = path.join(releaseRoot, 'BUNYIM-STUDIO-PRO-Portable');
  const portableZipPath = path.join(
    releaseRoot,
    `BUNYIM-STUDIO-PRO-v${ver}-Portable.zip`
  );

  if (!patchOnly && !app?.isPackaged) {
    await fs.rm(portableDir, { recursive: true, force: true });
    await fs.mkdir(portableDir, { recursive: true });
    await fs.writeFile(
      path.join(portableDir, 'package.json'),
      JSON.stringify(prodPkg, null, 2),
      'utf-8'
    );
    await fs.writeFile(
      path.join(portableDir, 'bunyim-config.json'),
      JSON.stringify(cfgData, null, 2),
      'utf-8'
    );

    for (const rel of [
      'dist',
      'dist-electron',
      'public',
      path.join('electron', 'python'),
    ]) {
      await copyIfExists(path.join(appRoot, rel), path.join(portableDir, rel));
    }

    await copyIfExists(
      path.join(appRoot, 'node_modules', 'electron'),
      path.join(portableDir, 'node_modules', 'electron')
    );

    const ffmpeg = resolveFfmpegPath();
    const ffprobe = resolveFfprobePath();
    if (ffmpeg) {
      await copyIfExists(ffmpeg, path.join(portableDir, 'bin', 'ffmpeg.exe'));
    }
    if (ffprobe) {
      await copyIfExists(ffprobe, path.join(portableDir, 'bin', 'ffprobe.exe'));
    }

    const launchBat = [
      '@echo off',
      'cd /d "%~dp0"',
      'set ELECTRON_RUN_AS_NODE=',
      'start "" ".\\node_modules\\electron\\dist\\electron.exe" .',
    ].join('\r\n');
    await fs.writeFile(
      path.join(portableDir, 'BUNYIM-STUDIO-PRO.bat'),
      launchBat,
      'utf-8'
    );

    const installDepsBat = [
      '@echo off',
      'echo Installing Python AI engines for BUNYIM STUDIO PRO...',
      'python -m pip install --upgrade edge-tts faster-whisper google-genai numpy',
      'echo Done! You can now launch BUNYIM-STUDIO-PRO.bat',
      'pause',
    ].join('\r\n');
    await fs.writeFile(
      path.join(portableDir, 'Install-AI-Dependencies.bat'),
      installDepsBat,
      'utf-8'
    );

    await createZipFromDir(portableDir, portableZipPath);
  }

  return {
    portableDir: patchOnly ? updatePkgDir : portableDir,
    zipPath: patchOnly ? updateZipPath : portableZipPath,
    updateZipPath,
    manifestPath,
  };
}
