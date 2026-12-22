import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppSettings } from './types';

const DEFAULT_SETTINGS: AppSettings = {
  translatorEngine: 'free-google',
  translationServer: 'auto',
  chinaMirrorUrl: '',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
  whisperModel: 'base',
  defaultVoice: 'km-KH-PisethNeural',
  voiceCloneApiUrl: '',
};

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'edge-tts-studio-settings.json');
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const raw = await fs.readFile(getSettingsPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(
  next: Partial<AppSettings>
): Promise<AppSettings> {
  const current = await loadSettings();
  const merged: AppSettings = { ...current, ...next };
  await fs.mkdir(path.dirname(getSettingsPath()), { recursive: true });
  await fs.writeFile(
    getSettingsPath(),
    JSON.stringify(merged, null, 2),
    'utf-8'
  );
  return merged;
}
