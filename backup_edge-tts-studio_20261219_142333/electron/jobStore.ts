import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BatchCheckpointRecord,
  DubCue,
  VideoOverlaySettings,
} from './types';

export interface SavedJobCheckpoint {
  jobKey: string;
  videoPath: string;
  fileName: string;
  fileSize: number;
  mtimeMs: number;
  updatedAt: string;
  stage: 'transcribe' | 'translate' | 'tts' | 'ready';
  cues: DubCue[];
  overlays?: Partial<VideoOverlaySettings>;
  bgmAudioPath?: string | null;
}

function getJobsBaseDir(): string {
  try {
    if (typeof app?.getPath === 'function') {
      return path.join(app.getPath('userData'), 'jobs');
    }
  } catch {
    // CLI fallback
  }
  return path.join(os.homedir(), '.bunyim-studio-pro', 'jobs');
}

export async function computeVideoJobKey(videoPath: string): Promise<{
  jobKey: string;
  fileSize: number;
  mtimeMs: number;
}> {
  const st = await fs.stat(videoPath);
  const raw = `${path.basename(videoPath)}|${st.size}|${Math.round(st.mtimeMs)}`;
  const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
  return { jobKey: `job-${hash}`, fileSize: st.size, mtimeMs: st.mtimeMs };
}

export async function getTranscriptionCheckpointDir(
  videoPath: string,
  modelSize: string,
  sourceLang: string
): Promise<string> {
  const { jobKey } = await computeVideoJobKey(videoPath);
  const safeModel = modelSize.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeLang = sourceLang.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(getJobsBaseDir(), `${jobKey}-stt-${safeModel}-${safeLang}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function clearTranscriptionCheckpointDir(videoPath: string): Promise<void> {
  try {
    const { jobKey } = await computeVideoJobKey(videoPath);
    const base = getJobsBaseDir();
    if (!fsSync.existsSync(base)) return;
    const entries = await fs.readdir(base, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isDirectory() && ent.name.startsWith(`${jobKey}-stt-`)) {
        await fs.rm(path.join(base, ent.name), { recursive: true, force: true });
      }
    }
  } catch {
    // ignore cleanup failure
  }
}

export async function saveJobCheckpoint(payload: {
  videoPath: string;
  stage: SavedJobCheckpoint['stage'];
  cues: DubCue[];
  overlays?: Partial<VideoOverlaySettings>;
  bgmAudioPath?: string | null;
}): Promise<SavedJobCheckpoint | null> {
  if (!payload.videoPath || !fsSync.existsSync(payload.videoPath)) return null;
  const { jobKey, fileSize, mtimeMs } = await computeVideoJobKey(payload.videoPath);
  const base = getJobsBaseDir();
  await fs.mkdir(base, { recursive: true });
  const target = path.join(base, `${jobKey}.json`);
  const tempTarget = path.join(base, `${jobKey}.tmp-${Date.now()}.json`);

  const record: SavedJobCheckpoint = {
    jobKey,
    videoPath: payload.videoPath,
    fileName: path.basename(payload.videoPath),
    fileSize,
    mtimeMs,
    updatedAt: new Date().toISOString(),
    stage: payload.stage,
    cues: payload.cues,
    overlays: payload.overlays,
    bgmAudioPath: payload.bgmAudioPath ?? null,
  };
  await fs.writeFile(tempTarget, JSON.stringify(record), 'utf-8');
  await fs.rename(tempTarget, target);
  return record;
}

export async function loadJobCheckpoint(
  videoPath: string
): Promise<SavedJobCheckpoint | null> {
  if (!videoPath || !fsSync.existsSync(videoPath)) return null;
  try {
    const { jobKey } = await computeVideoJobKey(videoPath);
    const target = path.join(getJobsBaseDir(), `${jobKey}.json`);
    if (!fsSync.existsSync(target)) return null;
    const raw = await fs.readFile(target, 'utf-8');
    const parsed = JSON.parse(raw) as SavedJobCheckpoint;
    if (!Array.isArray(parsed.cues) || parsed.cues.length === 0) return null;
    // Verify cached mp3 audio paths that still exist on disk
    parsed.cues = parsed.cues.map((c) => {
      if (c.audioPath && !fsSync.existsSync(c.audioPath)) {
        return { ...c, audioPath: undefined, status: 'idle' };
      }
      return c;
    });
    return parsed;
  } catch {
    return null;
  }
}

export async function clearJobCheckpoint(videoPath: string): Promise<void> {
  try {
    const { jobKey } = await computeVideoJobKey(videoPath);
    const target = path.join(getJobsBaseDir(), `${jobKey}.json`);
    await fs.rm(target, { force: true });
    await clearTranscriptionCheckpointDir(videoPath);
  } catch {
    // ignore cleanup failure
  }
}

function getBatchCheckpointPath(): string {
  return path.join(getJobsBaseDir(), 'batch-queue-checkpoint.json');
}

export async function saveBatchCheckpoint(
  payload: BatchCheckpointRecord
): Promise<void> {
  const target = getBatchCheckpointPath();
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${Date.now()}`;
  await fs.writeFile(tmp, JSON.stringify(payload), 'utf-8');
  await fs.rename(tmp, target);
}

export async function loadBatchCheckpoint(): Promise<BatchCheckpointRecord | null> {
  try {
    const target = getBatchCheckpointPath();
    if (!fsSync.existsSync(target)) return null;
    const raw = await fs.readFile(target, 'utf-8');
    const parsed = JSON.parse(raw) as BatchCheckpointRecord;
    if (!Array.isArray(parsed.episodes) || parsed.episodes.length === 0) {
      return null;
    }
    // Validate on-disk episode files, cues audio paths, and exported MP4s
    parsed.episodes = parsed.episodes.map((ep) => {
      const hasExport = Boolean(ep.outputPath && fsSync.existsSync(ep.outputPath));
      const sanitizedCues = ep.cues?.map((c) =>
        c.audioPath && !fsSync.existsSync(c.audioPath)
          ? { ...c, audioPath: undefined, status: 'idle' as const }
          : c
      );
      const voiceComplete =
        Boolean(sanitizedCues?.length) &&
        sanitizedCues!.every((c) => Boolean(c.audioPath) || !(c.translatedText || c.sourceText).trim());
      return {
        ...ep,
        cues: sanitizedCues,
        voiceStatus: ep.voiceStatus === 'done' && !voiceComplete ? 'idle' : ep.voiceStatus,
        exportStatus:
          ep.exportStatus === 'done' && !hasExport ? 'idle' : ep.exportStatus,
        outputPath: hasExport ? ep.outputPath : undefined,
      };
    });
    return parsed;
  } catch {
    return null;
  }
}

export async function clearBatchCheckpoint(): Promise<void> {
  await fs.rm(getBatchCheckpointPath(), { force: true }).catch(() => undefined);
}
