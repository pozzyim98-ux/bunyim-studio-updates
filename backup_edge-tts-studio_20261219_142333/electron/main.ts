import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  autoCloneCharacters,
  checkTranslationServers,
  cutVideoParts,
  detectSpeakers,
  ensurePlayablePreview,
  exportDubbedVideo,
  exportEditorTimeline,
  extractVideoPoster,
  extractVoiceClone,
  generateMovieRecap,
  getSystemDiagnostics,
  isolateVideoBgm,
  mergeVideos,
  ocrVideoSubtitles,
  probeMedia,
  saveCoverThumbnail,
  saveTempPngAsset,
  synthesizeCue,
  synthesizeCuesBatch,
  transcribeVideo,
  translateCues,
  verifyAndAlignDubCues,
} from './mediaService';
import {
  clearBatchCheckpoint,
  clearJobCheckpoint,
  loadBatchCheckpoint,
  loadJobCheckpoint,
  saveBatchCheckpoint,
  saveJobCheckpoint,
} from './jobStore';
import {
  deletePreset,
  listPresets,
  savePreset,
  setDefaultPreset,
} from './presetStore';
import { cleanupExpiredTempFiles, getLogsDir, logEvent } from './logger';
import { loadAppConfig, saveUpdateManifestUrlConfig } from './appConfig';
import {
  geminiWebClose,
  geminiWebPollReply,
  geminiWebSendPrompt,
} from './geminiWebService';
import {
  activateLicenseKey,
  clearLicenseRecord,
  generateLicenseKeyInternal,
  getLicenseStatus,
  verifyOwnerPassword,
} from './licenseService';
import { buildCustomerReleaseBundle } from './releaseBuilder';
import { checkForUpdates, downloadAndInstallUpdate } from './updaterService';
import { loadSettings, saveSettings } from './settingsStore';
import {
  cancelAllActiveJobs,
  checkEnvironment,
  installAiEngines,
  listEdgeVoices,
  resetJobCancellation,
  synthesizeWithEdgeTts,
} from './ttsService';
import type {
  AppSettings,
  AudioFormat,
  ClonedVoiceProfile,
  CutPartsRequest,
  DetectSpeakersRequest,
  DubCue,
  DubProgressEvent,
  ExportDubbedVideoRequest,
  ExportEditorTimelineRequest,
  ExtractVoiceCloneRequest,
  LicensePlan,
  OcrSubtitlesRequest,
  RecapRequest,
  SaveCoverThumbnailRequest,
  SynthesizeCueRequest,
  TranscribeRequest,
  TranslateCuesRequest,
  TtsSynthesizeRequest,
} from './types';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'localmedia',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let localMediaPort = 0;
let localMediaServer: http.Server | null = null;

function emitProgress(event: DubProgressEvent): void {
  mainWindow?.webContents.send('dub:progress', event);
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'application/octet-stream';
}

function startLocalMediaServer(): Promise<number> {
  if (localMediaServer && localMediaPort > 0) {
    return Promise.resolve(localMediaPort);
  }
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        const filePath = u.searchParams.get('path');
        if (!filePath || !fsSync.existsSync(filePath)) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const stat = fsSync.statSync(filePath);
        const total = stat.size;
        const mime = getMimeType(filePath);
        const rangeHeader = req.headers.range;

        if (rangeHeader) {
          const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
          if (!match || (!match[1] && !match[2])) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` });
            res.end();
            return;
          }
          const MAX_HTTP_RANGE = 4 * 1024 * 1024;
          let start: number;
          let requestedEnd: number;
          if (!match[1] && match[2]) {
            const suffixLen = Number(match[2]);
            start = Math.max(0, total - suffixLen);
            requestedEnd = total - 1;
          } else {
            start = Number(match[1]);
            requestedEnd = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
          }
          const end = Math.min(requestedEnd, start + MAX_HTTP_RANGE - 1);
          if (start >= total || start < 0 || end < start) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Content-Type': mime,
            'Content-Length': String(end - start + 1),
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          const stream = fsSync.createReadStream(filePath, { start, end });
          res.on('close', () => {
            if (!stream.destroyed) stream.destroy();
          });
          stream.on('error', () => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
          });
          stream.pipe(res);
          return;
        }

        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fsSync.createReadStream(filePath);
        res.on('close', () => {
          if (!stream.destroyed) stream.destroy();
        });
        stream.on('error', () => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
      } catch {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        localMediaServer = server;
        localMediaPort = addr.port;
        resolve(addr.port);
      } else {
        reject(new Error('Failed to bind local media server'));
      }
    });
  });
}

function registerLocalMediaProtocol(): void {
  protocol.handle('localmedia', async (request) => {
    const url = new URL(request.url);
    const filePath = url.searchParams.get('path');
    if (!filePath || !fsSync.existsSync(filePath)) {
      return new Response('Not Found', { status: 404 });
    }
    if (localMediaPort > 0) {
      return net.fetch(
        `http://127.0.0.1:${localMediaPort}/media?path=${encodeURIComponent(filePath)}`,
        {
          method: request.method,
          headers: request.headers,
        }
      );
    }
    return new Response('Media server not ready', { status: 503 });
  });
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    process.resourcesPath
      ? path.join(process.resourcesPath, 'bunyim-logo.ico')
      : '',
    path.join(__dirname, '..', 'dist', 'bunyim-logo.ico'),
    path.join(__dirname, '..', 'dist', 'bunyim-logo.png'),
    path.join(__dirname, '..', 'public', 'bunyim-logo.png'),
    path.join(process.cwd(), 'public', 'bunyim-logo.png'),
  ].filter(Boolean);
  return candidates.find((p) => fsSync.existsSync(p));
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 1080,
    minHeight: 720,
    backgroundColor: '#020617',
    title: 'BUNYIM STUDIO PRO',
    icon: resolveAppIconPath(),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      additionalArguments: [`--local-media-port=${localMediaPort}`],
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.maximize();
    mainWindow?.show();
    mainWindow?.focus();
  });

  const isDev = process.env.NODE_ENV === 'development';
  if (isDev) {
    void mainWindow.loadURL('http://localhost:5173');
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('tts:check-environment', () => checkEnvironment());
  ipcMain.handle('tts:install-ai-engines', () =>
    installAiEngines(emitProgress)
  );
  ipcMain.handle('tts:list-voices', () => listEdgeVoices());
  ipcMain.handle('tts:synthesize', (_e, request: TtsSynthesizeRequest) =>
    synthesizeWithEdgeTts(request)
  );

  ipcMain.handle(
    'tts:save-audio',
    async (
      _e,
      payload: {
        audioBase64: string;
        defaultFileName: string;
        format: AudioFormat;
      }
    ) => {
      if (!mainWindow) return { canceled: true };
      const ext = payload.format === 'wav' ? 'wav' : 'mp3';
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save Generated Speech',
        defaultPath: `${payload.defaultFileName}.${ext}`,
        filters: [
          {
            name: ext === 'wav' ? 'WAV Audio' : 'MP3 Audio',
            extensions: [ext],
          },
        ],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      await fs.writeFile(
        result.filePath,
        Buffer.from(payload.audioBase64, 'base64')
      );
      return { canceled: false, filePath: result.filePath };
    }
  );

  ipcMain.handle(
    'tts:save-subtitles',
    async (
      _e,
      payload: { srtContent: string; defaultFileName: string }
    ) => {
      if (!mainWindow) return { canceled: true };
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save Subtitles (SRT)',
        defaultPath: `${payload.defaultFileName}.srt`,
        filters: [{ name: 'SubRip Subtitles', extensions: ['srt'] }],
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      await fs.writeFile(result.filePath, payload.srtContent, 'utf-8');
      return { canceled: false, filePath: result.filePath };
    }
  );

  // Settings
  ipcMain.handle('dub:get-settings', () => loadSettings());
  ipcMain.handle('dub:save-settings', (_e, settings: AppSettings) =>
    saveSettings(settings)
  );

  // File Pickers
  ipcMain.handle('dub:pick-video-file', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Video File',
      properties: ['openFile'],
      filters: [
        {
          name: 'Videos',
          extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'ts'],
        },
      ],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle('dub:pick-video-files', async () => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Video Episodes',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Videos',
          extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm'],
        },
      ],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('dub:pick-folder-videos', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Folder of Videos',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const folder = res.filePaths[0];
    const entries = await fs.readdir(folder);
    const videoExts = new Set(['.mp4', '.mkv', '.mov', '.avi', '.webm']);
    const files = entries
      .filter((name) => videoExts.has(path.extname(name).toLowerCase()))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((name) => path.join(folder, name));
    return { folder, files };
  });

  ipcMain.handle('dub:pick-directory', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Output Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle('dub:pick-audio-file', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Background Music',
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg'] }],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle('dub:pick-image-file', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Logo / Image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  function decodeSubtitleBuffer(buf: Buffer): string {
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      return buf.subarray(2).toString('utf16le');
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      const swapped = Buffer.allocUnsafe(buf.length - 2);
      for (let i = 2; i + 1 < buf.length; i += 2) {
        swapped[i - 2] = buf[i + 1];
        swapped[i - 1] = buf[i];
      }
      return swapped.toString('utf16le');
    }
    const cleanBuf =
      buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
        ? buf.subarray(3)
        : buf;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(cleanBuf);
    } catch {
      try {
        return new TextDecoder('gb18030').decode(cleanBuf);
      } catch {
        return cleanBuf.toString('latin1');
      }
    }
  }

  ipcMain.handle('dub:pick-srt-file', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: 'Import SRT / VTT Subtitles',
      properties: ['openFile'],
      filters: [
        { name: 'Subtitle Files', extensions: ['srt', 'vtt', 'ass', 'ssa', 'txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const buf = await fs.readFile(res.filePaths[0]);
    return { filePath: res.filePaths[0], content: decodeSubtitleBuffer(buf) };
  });

  ipcMain.handle('dub:read-srt-file', async (_e, filePath: string) => {
    const buf = await fs.readFile(filePath);
    return { filePath, content: decodeSubtitleBuffer(buf) };
  });

  ipcMain.handle('dub:pick-save-video', async (_e, defaultName: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Dubbed Video',
      defaultPath: defaultName,
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
    });
    return res.canceled ? null : (res.filePath ?? null);
  });

  ipcMain.handle('dub:open-in-explorer', (_e, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle('dub:system-stats', () => {
    const totalMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMb = Math.round(os.freemem() / (1024 * 1024));
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total +=
        c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    const cpuPercent =
      total > 0 ? Math.max(1, Math.min(100, Math.round((1 - idle / total) * 100))) : 10;
    return { cpuPercent, ramUsedMb: totalMb - freeMb, ramTotalMb: totalMb };
  });

  // Media & Dubbing operations (gated by valid active license)
  const ensureLicensed = async () => {
    const st = await getLicenseStatus();
    if (!st.valid) {
      throw new Error(st.message || 'License required or expired.');
    }
  };

  ipcMain.handle('dub:cancel-all', () => {
    cancelAllActiveJobs();
  });

  ipcMain.handle('dub:probe-media', (_e, videoPath: string) =>
    probeMedia(videoPath)
  );

  ipcMain.handle(
    'dub:ensure-preview',
    (
      _e,
      payload: string | { videoPath: string; forceTranscode?: boolean }
    ) => {
      resetJobCancellation();
      if (typeof payload === 'string') {
        return ensurePlayablePreview(payload, emitProgress, false);
      }
      return ensurePlayablePreview(
        payload.videoPath,
        emitProgress,
        Boolean(payload.forceTranscode)
      );
    }
  );

  ipcMain.handle('dub:extract-poster', (_e, videoPath: string) =>
    extractVideoPoster(videoPath)
  );

  ipcMain.handle('dub:isolate-bgm', async (_e, videoPath: string) => {
    await ensureLicensed();
    resetJobCancellation();
    return isolateVideoBgm(videoPath, emitProgress);
  });

  ipcMain.handle(
    'dub:extract-voice-clone',
    async (_e, request: ExtractVoiceCloneRequest) => {
      await ensureLicensed();
      resetJobCancellation();
      return extractVoiceClone(request);
    }
  );

  ipcMain.handle(
    'dub:auto-clone-characters',
    async (_e, payload: { videoPath: string; cues: DubCue[] }) => {
      await ensureLicensed();
      resetJobCancellation();
      return autoCloneCharacters(payload.videoPath, payload.cues, emitProgress);
    }
  );

  ipcMain.handle('dub:transcribe', async (_e, request: TranscribeRequest) => {
    await ensureLicensed();
    resetJobCancellation();
    const settings = await loadSettings();
    return transcribeVideo(request, settings.defaultVoice, emitProgress);
  });

  ipcMain.handle(
    'dub:ocr-subtitles',
    async (_e, request: OcrSubtitlesRequest) => {
      await ensureLicensed();
      resetJobCancellation();
      const settings = await loadSettings();
      return ocrVideoSubtitles(request, settings, emitProgress);
    }
  );

  ipcMain.handle(
    'dub:detect-speakers',
    async (_e, request: DetectSpeakersRequest) => {
      await ensureLicensed();
      resetJobCancellation();
      const settings = await loadSettings();
      return detectSpeakers(request, settings.defaultVoice, emitProgress);
    }
  );

  ipcMain.handle('dub:translate', async (_e, request: TranslateCuesRequest) => {
    await ensureLicensed();
    resetJobCancellation();
    const settings = await loadSettings();
    return translateCues(request, settings, emitProgress);
  });

  ipcMain.handle(
    'dub:synthesize-cue',
    async (_e, request: SynthesizeCueRequest) => {
      await ensureLicensed();
      resetJobCancellation();
      return synthesizeCue(request);
    }
  );

  ipcMain.handle(
    'dub:synthesize-cues-batch',
    async (
      _e,
      payload: {
        cues: DubCue[];
        autoFit: boolean;
        lipSyncStrict?: boolean;
        cloneProfiles?: ClonedVoiceProfile[];
      }
    ) => {
      await ensureLicensed();
      resetJobCancellation();
      return synthesizeCuesBatch(
        payload.cues,
        payload.autoFit,
        Boolean(payload.lipSyncStrict),
        emitProgress,
        payload.cloneProfiles ?? []
      );
    }
  );

  ipcMain.handle('dub:read-media-base64', async (_e, filePath: string) => {
    const buf = await fs.readFile(filePath);
    return buf.toString('base64');
  });

  ipcMain.handle(
    'dub:export-video',
    async (_e, request: ExportDubbedVideoRequest) => {
      await ensureLicensed();
      resetJobCancellation();
      return exportDubbedVideo(request, emitProgress);
    }
  );

  ipcMain.handle(
    'dub:pick-save-image',
    async (_e, defaultName: string) => {
      const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
      if (!win) return null;
      const res = await dialog.showSaveDialog(win, {
        title: 'Save Thumbnail Image',
        defaultPath: defaultName,
        filters: [
          { name: 'JPEG Image', extensions: ['jpg', 'jpeg'] },
          { name: 'PNG Image', extensions: ['png'] },
        ],
      });
      return res.canceled ? null : (res.filePath ?? null);
    }
  );

  ipcMain.handle(
    'dub:save-cover-thumbnail',
    async (_e, request: SaveCoverThumbnailRequest) => {
      await ensureLicensed();
      return saveCoverThumbnail(request);
    }
  );

  ipcMain.handle(
    'editor:export-timeline',
    async (_e, request: ExportEditorTimelineRequest) => {
      await ensureLicensed();
      resetJobCancellation();
      return exportEditorTimeline(request, emitProgress);
    }
  );

  ipcMain.handle(
    'editor:save-temp-png',
    async (_e, payload: { dataUrl: string; prefix?: string }) => {
      await ensureLicensed();
      return saveTempPngAsset(payload.dataUrl, payload.prefix);
    }
  );

  ipcMain.handle('dub:verify-timing', async (_e, cues: DubCue[]) => {
    await ensureLicensed();
    return verifyAndAlignDubCues(cues);
  });

  ipcMain.handle('dub:cut-parts', async (_e, request: CutPartsRequest) => {
    await ensureLicensed();
    resetJobCancellation();
    return cutVideoParts(request, emitProgress);
  });

  ipcMain.handle(
    'dub:merge-videos',
    async (_e, payload: { videoPaths: string[]; outputPath: string }) => {
      await ensureLicensed();
      resetJobCancellation();
      return mergeVideos(payload.videoPaths, payload.outputPath);
    }
  );

  ipcMain.handle('dub:generate-recap', async (_e, request: RecapRequest) => {
    await ensureLicensed();
    resetJobCancellation();
    const settings = await loadSettings();
    return generateMovieRecap(request, settings);
  });

  // License & Owner Controls
  ipcMain.handle('license:status', () => getLicenseStatus());
  ipcMain.handle('license:activate', (_e, licenseKey: string) =>
    activateLicenseKey(licenseKey)
  );
  ipcMain.handle('license:clear-test', (_e, masterPassword: string) => {
    if (!verifyOwnerPassword(masterPassword)) {
      throw new Error('Owner master password incorrect.');
    }
    return clearLicenseRecord();
  });
  ipcMain.handle('owner:verify-password', (_e, masterPassword: string) =>
    verifyOwnerPassword(masterPassword)
  );
  ipcMain.handle(
    'owner:generate-key',
    (
      _e,
      payload: {
        masterPassword: string;
        plan: LicensePlan;
        targetDeviceId?: string;
      }
    ) => {
      if (!verifyOwnerPassword(payload.masterPassword)) {
        throw new Error('Owner master password incorrect.');
      }
      return generateLicenseKeyInternal(payload.plan, payload.targetDeviceId);
    }
  );

  // Auto-Updater & Release Bundler
  ipcMain.handle('app:get-config', () => loadAppConfig());
  ipcMain.handle(
    'updater:check',
    (_e, customManifestUrl?: string) => checkForUpdates(customManifestUrl)
  );
  ipcMain.handle('updater:download-install', (_e, downloadUrl: string) =>
    downloadAndInstallUpdate(downloadUrl, emitProgress)
  );
  ipcMain.handle(
    'owner:save-manifest-url',
    (_e, payload: { masterPassword: string; manifestUrl: string }) => {
      if (!verifyOwnerPassword(payload.masterPassword)) {
        throw new Error('Owner master password incorrect.');
      }
      return saveUpdateManifestUrlConfig(payload.manifestUrl);
    }
  );
  ipcMain.handle(
    'owner:build-release',
    (
      _e,
      payload: {
        masterPassword: string;
        version: string;
        notes: string;
        downloadUrl: string;
        patchOnly?: boolean;
      }
    ) => {
      if (!verifyOwnerPassword(payload.masterPassword)) {
        throw new Error('Owner master password incorrect.');
      }
      return buildCustomerReleaseBundle(payload);
    }
  );

  // Gemini Web Bridge
  ipcMain.handle(
    'gemini-web:send-prompt',
    async (
      _e,
      payload: { promptText: string; autoSend?: boolean }
    ) => {
      await ensureLicensed();
      return geminiWebSendPrompt(
        payload.promptText,
        payload.autoSend !== false
      );
    }
  );
  ipcMain.handle('gemini-web:poll-reply', () => geminiWebPollReply());
  ipcMain.handle('gemini-web:close', () => geminiWebClose());

  // Durable Job Checkpoints & System Diagnostics
  ipcMain.handle(
    'job:save-checkpoint',
    (_e, payload) => saveJobCheckpoint(payload)
  );
  ipcMain.handle('job:load-checkpoint', (_e, videoPath: string) =>
    loadJobCheckpoint(videoPath)
  );
  ipcMain.handle('job:clear-checkpoint', (_e, videoPath: string) =>
    clearJobCheckpoint(videoPath)
  );
  ipcMain.handle('batch:save-checkpoint', (_e, payload) =>
    saveBatchCheckpoint(payload)
  );
  ipcMain.handle('batch:load-checkpoint', () => loadBatchCheckpoint());
  ipcMain.handle('batch:clear-checkpoint', () => clearBatchCheckpoint());
  ipcMain.handle('preset:list', () => listPresets());
  ipcMain.handle('preset:save', (_e, payload) => savePreset(payload));
  ipcMain.handle('preset:delete', (_e, id: string) => deletePreset(id));
  ipcMain.handle('preset:set-default', (_e, id: string | null) =>
    setDefaultPreset(id)
  );
  ipcMain.handle('app:get-diagnostics', () => getSystemDiagnostics());
  ipcMain.handle('app:check-servers', (_e, chinaMirrorUrl?: string) =>
    checkTranslationServers(chinaMirrorUrl)
  );
  ipcMain.handle('app:open-logs', async () => {
    const dir = getLogsDir();
    await fs.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });
}

process.on('uncaughtException', (err) => {
  logEvent('ERROR', 'process', 'Uncaught exception', {
    message: err.message,
    stack: err.stack,
  });
});

process.on('unhandledRejection', (reason) => {
  logEvent('ERROR', 'process', 'Unhandled rejection', String(reason));
});

app.whenReady().then(async () => {
  logEvent('INFO', 'app', `Started BUNYIM STUDIO PRO v${app.getVersion()}`);
  void cleanupExpiredTempFiles(24);
  await startLocalMediaServer().catch(() => 0);
  registerLocalMediaProtocol();
  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('will-quit', () => {
  try {
    localMediaServer?.close();
  } catch {
    // ignore close error on quit
  }
  localMediaServer = null;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
