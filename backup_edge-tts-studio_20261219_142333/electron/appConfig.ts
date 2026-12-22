import { app } from 'electron';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface BunyimAppConfig {
  version: string;
  updateManifestUrl: string;
}

const DEFAULT_CONFIG: BunyimAppConfig = {
  version: '1.0.0',
  updateManifestUrl: '',
};

export function getAppRootDir(): string {
  const candidates = [
    path.resolve(__dirname, '..'),
    process.cwd(),
  ];
  for (const dir of candidates) {
    if (fsSync.existsSync(path.join(dir, 'package.json'))) {
      return dir;
    }
  }
  return process.cwd();
}

export function getShippedConfigPath(): string {
  if (app?.isPackaged) {
    return path.join(app.getPath('userData'), 'bunyim-config.json');
  }
  return path.join(getAppRootDir(), 'bunyim-config.json');
}

export function readAppVersion(): string {
  try {
    const pkgPath = path.join(getAppRootDir(), 'package.json');
    const parsed = JSON.parse(fsSync.readFileSync(pkgPath, 'utf-8')) as {
      version?: string;
    };
    return parsed.version || DEFAULT_CONFIG.version;
  } catch {
    return app?.getVersion?.() || DEFAULT_CONFIG.version;
  }
}

export function loadAppConfig(): BunyimAppConfig {
  const version = readAppVersion();
  const candidates = [
    getShippedConfigPath(),
    process.resourcesPath
      ? path.join(process.resourcesPath, 'bunyim-config.json')
      : '',
    path.join(getAppRootDir(), 'bunyim-config.json'),
  ].filter(Boolean);

  for (const cfgPath of candidates) {
    try {
      if (fsSync.existsSync(cfgPath)) {
        const parsed = JSON.parse(
          fsSync.readFileSync(cfgPath, 'utf-8')
        ) as Partial<BunyimAppConfig>;
        if (parsed.updateManifestUrl) {
          return {
            version,
            updateManifestUrl: parsed.updateManifestUrl,
          };
        }
      }
    } catch {
      // Try next candidate
    }
  }
  return { ...DEFAULT_CONFIG, version };
}

export async function saveUpdateManifestUrlConfig(
  manifestUrl: string
): Promise<string> {
  const clean = manifestUrl.trim();
  const cfgPath = getShippedConfigPath();
  const current = loadAppConfig();
  const payload = JSON.stringify(
    { ...current, updateManifestUrl: clean },
    null,
    2
  );
  await fs.mkdir(path.dirname(cfgPath), { recursive: true });
  await fs.writeFile(cfgPath, payload, 'utf-8');

  // Also sync to workspace/resources bunyim-config.json when writable so next build inherits it
  const extraTargets = [
    path.join(getAppRootDir(), 'bunyim-config.json'),
    process.resourcesPath
      ? path.join(process.resourcesPath, 'bunyim-config.json')
      : '',
  ].filter((p) => p && !p.toLowerCase().endsWith('.asar\\bunyim-config.json') && !p.toLowerCase().includes('.asar/') && p !== cfgPath);

  for (const target of extraTargets) {
    try {
      if (fsSync.existsSync(target) || target.startsWith(getAppRootDir())) {
        await fs.writeFile(target, payload, 'utf-8');
      }
    } catch {
      // Ignore read-only paths such as inside Program Files or asar
    }
  }
  return clean;
}
