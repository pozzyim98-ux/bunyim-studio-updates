import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppSettings,
  AudioFormat,
  CutPartsRequest,
  DubProgressEvent,
  ElectronTtsApi,
  ExportDubbedVideoRequest,
  RecapRequest,
  SynthesizeCueRequest,
  TranscribeRequest,
  TranslateCuesRequest,
  TtsSynthesizeRequest,
} from './types';

const mediaPortArg = process.argv.find((a) =>
  a.startsWith('--local-media-port=')
);
const localMediaPort = mediaPortArg ? Number(mediaPortArg.split('=')[1]) || 0 : 0;

const api: ElectronTtsApi = {
  localMediaPort,
  getFilePath: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  checkEnvironment: () => ipcRenderer.invoke('tts:check-environment'),
  installAiEngines: () => ipcRenderer.invoke('tts:install-ai-engines'),
  listVoices: () => ipcRenderer.invoke('tts:list-voices'),
  synthesize: (request: TtsSynthesizeRequest) =>
    ipcRenderer.invoke('tts:synthesize', request),
  saveAudio: (
    audioBase64: string,
    defaultFileName: string,
    format: AudioFormat
  ) =>
    ipcRenderer.invoke('tts:save-audio', {
      audioBase64,
      defaultFileName,
      format,
    }),
  saveSubtitles: (srtContent: string, defaultFileName: string) =>
    ipcRenderer.invoke('tts:save-subtitles', { srtContent, defaultFileName }),
  getSettings: () => ipcRenderer.invoke('dub:get-settings'),
  saveSettings: (settings: AppSettings) =>
    ipcRenderer.invoke('dub:save-settings', settings),
  pickVideoFile: () => ipcRenderer.invoke('dub:pick-video-file'),
  pickVideoFiles: () => ipcRenderer.invoke('dub:pick-video-files'),
  pickFolderVideos: () => ipcRenderer.invoke('dub:pick-folder-videos'),
  pickDirectory: () => ipcRenderer.invoke('dub:pick-directory'),
  pickAudioFile: () => ipcRenderer.invoke('dub:pick-audio-file'),
  pickImageFile: () => ipcRenderer.invoke('dub:pick-image-file'),
  pickSrtFile: () => ipcRenderer.invoke('dub:pick-srt-file'),
  readSrtFile: (filePath: string) => ipcRenderer.invoke('dub:read-srt-file', filePath),
  pickSaveVideoPath: (defaultName: string) =>
    ipcRenderer.invoke('dub:pick-save-video', defaultName),
  openPathInExplorer: (filePath: string) =>
    ipcRenderer.invoke('dub:open-in-explorer', filePath),
  getSystemStats: () => ipcRenderer.invoke('dub:system-stats'),
  probeMedia: (videoPath: string) =>
    ipcRenderer.invoke('dub:probe-media', videoPath),
  ensurePlayablePreview: (videoPath: string, forceTranscode?: boolean) =>
    ipcRenderer.invoke('dub:ensure-preview', { videoPath, forceTranscode }),
  extractVideoPoster: (videoPath: string) =>
    ipcRenderer.invoke('dub:extract-poster', videoPath),
  cancelAllJobs: () => ipcRenderer.invoke('dub:cancel-all'),
  isolateVideoBgm: (videoPath: string) =>
    ipcRenderer.invoke('dub:isolate-bgm', videoPath),
  extractVoiceClone: (request) =>
    ipcRenderer.invoke('dub:extract-voice-clone', request),
  autoCloneCharacters: (videoPath, cues) =>
    ipcRenderer.invoke('dub:auto-clone-characters', { videoPath, cues }),
  transcribeVideo: (request: TranscribeRequest) =>
    ipcRenderer.invoke('dub:transcribe', request),
  ocrVideoSubtitles: (request) =>
    ipcRenderer.invoke('dub:ocr-subtitles', request),
  detectSpeakers: (request) =>
    ipcRenderer.invoke('dub:detect-speakers', request),
  translateCues: (request: TranslateCuesRequest) =>
    ipcRenderer.invoke('dub:translate', request),
  synthesizeCue: (request: SynthesizeCueRequest) =>
    ipcRenderer.invoke('dub:synthesize-cue', request),
  synthesizeCuesBatch: (cues, autoFit, lipSyncStrict, cloneProfiles) =>
    ipcRenderer.invoke('dub:synthesize-cues-batch', {
      cues,
      autoFit,
      lipSyncStrict,
      cloneProfiles,
    }),
  readMediaBase64: (filePath: string) =>
    ipcRenderer.invoke('dub:read-media-base64', filePath),
  exportDubbedVideo: (request: ExportDubbedVideoRequest) =>
    ipcRenderer.invoke('dub:export-video', request),
  saveCoverThumbnail: (request) =>
    ipcRenderer.invoke('dub:save-cover-thumbnail', request),
  pickSaveImagePath: (defaultName: string) =>
    ipcRenderer.invoke('dub:pick-save-image', defaultName),
  exportEditorTimeline: (request) =>
    ipcRenderer.invoke('editor:export-timeline', request),
  saveTempPngAsset: (dataUrl: string, prefix?: string) =>
    ipcRenderer.invoke('editor:save-temp-png', { dataUrl, prefix }),
  verifyDubTiming: (cues) => ipcRenderer.invoke('dub:verify-timing', cues),
  cutVideoParts: (request: CutPartsRequest) =>
    ipcRenderer.invoke('dub:cut-parts', request),
  mergeVideos: (videoPaths: string[], outputPath: string) =>
    ipcRenderer.invoke('dub:merge-videos', { videoPaths, outputPath }),
  generateMovieRecap: (request: RecapRequest) =>
    ipcRenderer.invoke('dub:generate-recap', request),
  onProgress: (callback: (event: DubProgressEvent) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      data: DubProgressEvent
    ) => callback(data);
    ipcRenderer.on('dub:progress', listener);
    return () => {
      ipcRenderer.removeListener('dub:progress', listener);
    };
  },
  getLicenseStatus: () => ipcRenderer.invoke('license:status'),
  activateLicenseKey: (licenseKey: string) =>
    ipcRenderer.invoke('license:activate', licenseKey),
  clearLicenseForTest: (masterPassword: string) =>
    ipcRenderer.invoke('license:clear-test', masterPassword),
  ownerVerifyPassword: (masterPassword: string) =>
    ipcRenderer.invoke('owner:verify-password', masterPassword),
  ownerGenerateLicenseKey: (payload) =>
    ipcRenderer.invoke('owner:generate-key', payload),
  checkForUpdates: (customManifestUrl?: string) =>
    ipcRenderer.invoke('updater:check', customManifestUrl),
  downloadAndInstallUpdate: (downloadUrl: string) =>
    ipcRenderer.invoke('updater:download-install', downloadUrl),
  getAppConfig: () => ipcRenderer.invoke('app:get-config'),
  saveUpdateManifestUrl: (masterPassword: string, manifestUrl: string) =>
    ipcRenderer.invoke('owner:save-manifest-url', {
      masterPassword,
      manifestUrl,
    }),
  buildReleaseBundle: (payload) =>
    ipcRenderer.invoke('owner:build-release', payload),
  geminiWebSendPrompt: (promptText: string, autoSend = true) =>
    ipcRenderer.invoke('gemini-web:send-prompt', { promptText, autoSend }),
  geminiWebPollReply: () => ipcRenderer.invoke('gemini-web:poll-reply'),
  geminiWebClose: () => ipcRenderer.invoke('gemini-web:close'),
  saveJobCheckpoint: (payload) =>
    ipcRenderer.invoke('job:save-checkpoint', payload),
  loadJobCheckpoint: (videoPath: string) =>
    ipcRenderer.invoke('job:load-checkpoint', videoPath),
  clearJobCheckpoint: (videoPath: string) =>
    ipcRenderer.invoke('job:clear-checkpoint', videoPath),
  saveBatchCheckpoint: (payload) =>
    ipcRenderer.invoke('batch:save-checkpoint', payload),
  loadBatchCheckpoint: () => ipcRenderer.invoke('batch:load-checkpoint'),
  clearBatchCheckpoint: () => ipcRenderer.invoke('batch:clear-checkpoint'),
  listPresets: () => ipcRenderer.invoke('preset:list'),
  savePreset: (payload) => ipcRenderer.invoke('preset:save', payload),
  deletePreset: (id: string) => ipcRenderer.invoke('preset:delete', id),
  setDefaultPreset: (id: string | null) =>
    ipcRenderer.invoke('preset:set-default', id),
  getDiagnostics: () => ipcRenderer.invoke('app:get-diagnostics'),
  openLogsFolder: () => ipcRenderer.invoke('app:open-logs'),
  checkTranslationServers: (chinaMirrorUrl?: string) =>
    ipcRenderer.invoke('app:check-servers', chinaMirrorUrl),
};

contextBridge.exposeInMainWorld('ttsApi', api);
