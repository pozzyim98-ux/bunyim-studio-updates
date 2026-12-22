import { app } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OverlayPreset, VideoOverlaySettings } from './types';

function getPresetsFilePath(): string {
  try {
    if (typeof app?.getPath === 'function') {
      return path.join(app.getPath('userData'), 'bunyim-presets.json');
    }
  } catch {
    // CLI / verification fallback
  }
  return path.join(os.homedir(), '.bunyim-studio-pro', 'bunyim-presets.json');
}

async function readPresetsRaw(): Promise<OverlayPreset[]> {
  const file = getPresetsFilePath();
  try {
    const raw = await fs.readFile(file, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OverlayPreset[]) : [];
  } catch {
    return [];
  }
}

async function writePresetsRaw(presets: OverlayPreset[]): Promise<void> {
  const file = getPresetsFilePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${Date.now()}`;
  await fs.writeFile(tmp, JSON.stringify(presets, null, 2), 'utf-8');
  await fs.rename(tmp, file);
}

export async function listPresets(): Promise<OverlayPreset[]> {
  return readPresetsRaw();
}

export async function savePreset(payload: {
  id?: string;
  name: string;
  isDefault?: boolean;
  overlays: VideoOverlaySettings;
}): Promise<OverlayPreset[]> {
  const cleanName = payload.name.trim() || 'Preset 1';
  const presets = await readPresetsRaw();
  const id = payload.id?.trim() || `preset-${Date.now()}`;
  const existingIdx = presets.findIndex((p) => p.id === id);

  let next = presets.map((p) =>
    payload.isDefault ? { ...p, isDefault: false } : p
  );

  const entry: OverlayPreset = {
    id,
    name: cleanName,
    updatedAt: new Date().toISOString(),
    isDefault: Boolean(payload.isDefault),
    overlays: { ...payload.overlays },
  };

  if (existingIdx >= 0) {
    next[existingIdx] = entry;
  } else {
    next = [entry, ...next];
  }

  await writePresetsRaw(next);
  return next;
}

export async function deletePreset(id: string): Promise<OverlayPreset[]> {
  const presets = await readPresetsRaw();
  const next = presets.filter((p) => p.id !== id);
  await writePresetsRaw(next);
  return next;
}

export async function setDefaultPreset(
  id: string | null
): Promise<OverlayPreset[]> {
  const presets = await readPresetsRaw();
  const next = presets.map((p) => ({
    ...p,
    isDefault: Boolean(id && p.id === id),
  }));
  await writePresetsRaw(next);
  return next;
}
