export interface EdgeVoice {
  shortName: string;
  friendlyName: string;
  gender: string;
  locale: string;
  contentCategories: string[];
  voicePersonalities: string[];
}

export type AudioFormat = 'mp3' | 'wav';

export interface TtsSynthesizeRequest {
  text: string;
  voice: string;
  rate: number;
  pitch: number;
  volume: number;
  format: AudioFormat;
}

export interface TtsSynthesizeResult {
  audioBase64: string;
  mimeType: string;
  format: AudioFormat;
  srtContent: string;
  durationMs?: number;
  voice: string;
  createdAt: string;
}

export interface EnvironmentStatus {
  pythonAvailable: boolean;
  edgeTtsAvailable: boolean;
  ffmpegAvailable: boolean;
  fasterWhisperAvailable: boolean;
  googleGenaiAvailable: boolean;
  pythonVersion?: string;
  error?: string;
}

export interface SaveFileResult {
  canceled: boolean;
  filePath?: string;
}

export type TranslatorEngine =
  | 'free-google'
  | 'gemini-web'
  | 'gemini'
  | 'openai-compatible';
export type TranslationServerMode = 'auto' | 'global' | 'china';
export type WhisperModelSize = 'tiny' | 'base' | 'small' | 'medium' | 'large-v3';

export interface AppSettings {
  translatorEngine: TranslatorEngine;
  translationServer?: TranslationServerMode;
  chinaMirrorUrl?: string;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  whisperModel: WhisperModelSize;
  defaultVoice: string;
  voiceCloneApiUrl?: string;
}

export interface ServerHealthItem {
  id: 'global' | 'china' | 'tts';
  label: string;
  region: string;
  ok: boolean;
  latencyMs: number | null;
  endpoint: string;
}

export interface ServerHealthReport {
  servers: ServerHealthItem[];
  recommended: TranslationServerMode;
  checkedAt: string;
}

export interface MediaProbeInfo {
  filePath: string;
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  codecName?: string;
  audioCodec?: string;
  pixFmt?: string;
  rFrameRate?: string;
  sampleRate?: number;
  channels?: number;
  bitrateKbps?: number;
  needsPreviewRemux?: boolean;
}

export interface ClonedVoiceProfile {
  id: string;
  name: string;
  gender: 'Male' | 'Female';
  baseEdgeVoice: string;
  pitchHz: number;
  pitchOffsetHz: number;
  formantShift: number; // 0.84 .. 1.18
  warmthDb: number; // -6 .. +6
  presenceDb?: number; // -5 .. +5
  rateOffset: number; // -20 .. +30
  humanize?: boolean;
  refAudioPath: string;
  sourceLabel?: string;
  createdAt: string;
}

export interface DubCue {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  sourceText: string;
  translatedText: string;
  voice: string;
  rate: number;
  pitch: number;
  cloneProfileId?: string;
  speakerLabel?: string;
  detectedGender?: 'Male' | 'Female';
  detectedPitchHz?: number;
  audioPath?: string;
  audioDurationSec?: number;
  appliedTempo?: number;
  status: 'idle' | 'generating' | 'ready' | 'error';
  error?: string;
}

export interface TranscribeRequest {
  videoPath: string;
  sourceLang: string;
  modelSize: WhisperModelSize;
  autoDetectSpeakers?: boolean;
  lipSyncAlign?: boolean;
}

export interface OcrSubtitlesRequest {
  videoPath: string;
  engine: TranslatorEngine;
  sampleFps?: number;
  subtitleRegionTopPct?: number;
}

export interface DetectSpeakersRequest {
  videoPath: string;
  cues: DubCue[];
  lipSyncAlign?: boolean;
}

export interface TranslateCuesRequest {
  cues: Array<{
    id: string;
    text: string;
    durationSec?: number;
    genderHint?: 'Male' | 'Female';
  }>;
  sourceLang: string;
  targetLang: string;
  engine: TranslatorEngine;
  customContext?: string;
  lipSync?: boolean;
}

export interface SynthesizeCueRequest {
  cue: DubCue;
  autoFit: boolean;
  lipSyncStrict?: boolean;
  maxDurationSec?: number;
  maxTempo?: number;
  cloneProfile?: ClonedVoiceProfile;
}

export interface SubtitleStyleConfig {
  presetId: string;
  fontFamily: string;
  fontSize: number;
  primaryColor: string;
  outlineColor: string;
  outlineWidth: number;
  shadowDepth: number;
  backColor: string;
  backOpacity: number; // 0..100
  bold: boolean;
  marginBottom: number;
}

export type RenderResolution = 'original' | '480p' | '720p' | '1080p' | '4k';
export type ExportQuality = 'fast' | 'compact' | 'high';

export interface VideoOverlaySettings {
  keepOriginalAudio: boolean;
  originalAudioVolume: number;
  isolateBgm: boolean;
  duckOriginalUnderSpeech: boolean;
  soundtrackPath?: string;
  soundtrackVolume: number;
  blurEnabled: boolean;
  blurX: number;
  blurY: number;
  blurWidth: number;
  blurHeight: number;
  blurStrength: number;
  textOverlayEnabled: boolean;
  overlayText: string;
  overlayTextSize: number;
  overlayTextColor: string;
  overlayTextY: number;
  textOverlayMoving?: boolean;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkOpacity: number;
  watermarkMoving: boolean;
  logoPath?: string;
  logoEnabled: boolean;
  logoX: number;
  logoY: number;
  logoScale: number;
  logoOpacity?: number;
  coverImagePath?: string;
  coverEnabled?: boolean;
  coverAspect?: 'original' | '9:16' | '16:9' | '1:1' | '4:5';
  coverX?: number; // 0..100 horizontal crop/focus position
  coverY?: number; // 0..100 vertical crop/focus position
  coverZoom?: number; // 100..200%
  coverIntroSec?: number; // 0 = MP4 thumbnail only, 1..5 = also prepend intro card
  promoVideoPath?: string;
  promoEnabled?: boolean;
  promoPlacement?: 'start' | 'end' | 'both';
  promoDurationSec?: number; // 0 = full promo video, >0 = trim to N sec
  burnSubtitles: boolean;
  subtitleFontSize: number;
  subtitleColor: string;
  subtitleMarginBottom: number;
  subtitleStyle?: SubtitleStyleConfig;
  aspectRatio: 'original' | '9:16' | '16:9' | '1:1' | '4:5';
  renderResolution?: RenderResolution;
  exportQuality?: ExportQuality;
  flipHorizontal: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  hueRotate?: number;
  zoomScale?: number;
  sharpness?: number;
  vignette?: number;
  effectId?: 'none' | 'dreamy' | 'vintage' | 'neon' | 'cinema' | 'warm_glow';
  backgroundMode?: 'black' | 'blur' | 'color' | 'image';
  backgroundColor?: string;
  backgroundImagePath?: string;
  audioCleanEnabled?: boolean;
  pipOverlayEnabled?: boolean;
  pipVideoPath?: string;
  pipX?: number;
  pipY?: number;
  pipScale?: number;
  pipOpacity?: number;
  avatarEnabled?: boolean;
  avatarImagePath?: string;
  avatarLabel?: string;
  avatarX?: number;
  avatarY?: number;
  avatarScale?: number;
  stickers?: EditorStickerItem[];
  textOverlays?: EditorTextItem[];
}

export interface EditorStickerItem {
  id: string;
  label: string;
  emoji?: string;
  imagePath?: string;
  x: number; // 0..100
  y: number; // 0..100
  scale: number; // 5..45 (% of video width)
  startSec: number;
  endSec: number;
}

export interface EditorTextItem {
  id: string;
  text: string;
  x: number; // 0..100
  y: number; // 0..100
  fontSize: number;
  color: string;
  startSec: number;
  endSec: number;
}

export interface ExportDubbedVideoRequest {
  videoPath: string;
  outputPath: string;
  cues: DubCue[];
  overlays: VideoOverlaySettings;
}

export interface SaveCoverThumbnailRequest {
  imagePath: string;
  outputPath: string;
  aspectRatio?: 'original' | '9:16' | '16:9' | '1:1' | '4:5';
  coverX?: number;
  coverY?: number;
  coverZoom?: number;
}

export interface EditorClipTransition {
  type: 'none' | 'fade' | 'wipeleft' | 'slideright';
  durationSec: number;
}

export interface EditorVideoClip {
  id: string;
  filePath: string;
  fileName: string;
  sourceDurationSec: number;
  inSec: number;
  outSec: number;
  speed: number; // 0.5 .. 2.5
  volume: number; // 0 .. 150
  muted: boolean;
  flipHorizontal?: boolean;
  cropAspect?: 'original' | '9:16' | '16:9' | '1:1' | '4:5';
  transition?: EditorClipTransition;
}

export interface EditorAudioClip {
  id: string;
  filePath: string;
  fileName: string;
  startSec: number;
  durationSec: number;
  trimStartSec?: number;
  volume: number; // 0 .. 150
  cleanAudio?: boolean;
}

export interface EditorFilterPreset {
  filterId:
    | 'none'
    | 'golden_sunset'
    | 'vivid'
    | 'warm_vintage'
    | 'cool_night'
    | 'noir_bw'
    | 'cinematic_teal'
    | 'khmer_drama';
}

export interface ExportEditorTimelineRequest {
  clips: EditorVideoClip[];
  extraAudioClips: EditorAudioClip[];
  cues: DubCue[];
  overlays: VideoOverlaySettings;
  filterId: EditorFilterPreset['filterId'];
  outputPath: string;
}

export interface CutPartsRequest {
  videoPath: string;
  outputDir: string;
  secondsPerPart: number;
  startPart: number;
  endPart?: number;
}

export interface RecapRequest {
  videoPath: string;
  tone: 'dramatic' | 'funny' | 'suspense' | 'documentary';
  sampleEverySec: number;
  engine: TranslatorEngine;
  voice: string;
  transcriptText?: string;
}

export interface ExtractVoiceCloneRequest {
  sourcePath: string; // video or audio path
  startSec?: number;
  endSec?: number;
  name?: string;
}

export interface SystemStats {
  cpuPercent: number;
  ramUsedMb: number;
  ramTotalMb: number;
}

export interface DubProgressEvent {
  jobId: string;
  stage: string;
  progress: number;
  message: string;
}

export type LicensePlan = '1M' | '3M' | '1Y' | 'LIFE';

export interface LicenseStatus {
  valid: boolean;
  expired: boolean;
  clockTampered?: boolean;
  deviceId: string;
  plan?: LicensePlan;
  planLabel?: string;
  activatedAt?: string;
  expiresAt?: string | null;
  daysLeft?: number | null;
  maskedKey?: string;
  message: string;
}

export interface UpdateManifest {
  version: string;
  notes: string;
  downloadUrl: string;
  mandatory?: boolean;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion?: string;
  notes?: string;
  downloadUrl?: string;
  error?: string;
}

export interface ElectronTtsApi {
  localMediaPort: number;
  getFilePath: (file: File) => string;
  checkEnvironment: () => Promise<EnvironmentStatus>;
  installAiEngines: () => Promise<EnvironmentStatus>;
  listVoices: () => Promise<EdgeVoice[]>;
  synthesize: (request: TtsSynthesizeRequest) => Promise<TtsSynthesizeResult>;
  saveAudio: (
    audioBase64: string,
    defaultFileName: string,
    format: AudioFormat
  ) => Promise<SaveFileResult>;
  saveSubtitles: (
    srtContent: string,
    defaultFileName: string
  ) => Promise<SaveFileResult>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  pickVideoFile: () => Promise<string | null>;
  pickVideoFiles: () => Promise<string[]>;
  pickFolderVideos: () => Promise<{ folder: string; files: string[] } | null>;
  pickDirectory: () => Promise<string | null>;
  pickAudioFile: () => Promise<string | null>;
  pickImageFile: () => Promise<string | null>;
  pickSrtFile: () => Promise<{ filePath: string; content: string } | null>;
  readSrtFile: (
    filePath: string
  ) => Promise<{ filePath: string; content: string }>;
  pickSaveVideoPath: (defaultName: string) => Promise<string | null>;
  openPathInExplorer: (filePath: string) => Promise<void>;
  getSystemStats: () => Promise<SystemStats>;
  probeMedia: (videoPath: string) => Promise<MediaProbeInfo>;
  ensurePlayablePreview: (
    videoPath: string,
    forceTranscode?: boolean
  ) => Promise<string>;
  extractVideoPoster: (videoPath: string) => Promise<string | null>;
  cancelAllJobs: () => Promise<void>;
  isolateVideoBgm: (videoPath: string) => Promise<string>;
  extractVoiceClone: (
    request: ExtractVoiceCloneRequest
  ) => Promise<ClonedVoiceProfile>;
  autoCloneCharacters: (
    videoPath: string,
    cues: DubCue[]
  ) => Promise<{ profiles: ClonedVoiceProfile[]; cues: DubCue[] }>;
  transcribeVideo: (request: TranscribeRequest) => Promise<DubCue[]>;
  ocrVideoSubtitles: (request: OcrSubtitlesRequest) => Promise<DubCue[]>;
  detectSpeakers: (request: DetectSpeakersRequest) => Promise<DubCue[]>;
  translateCues: (
    request: TranslateCuesRequest
  ) => Promise<
    Array<{
      id: string;
      translatedText: string;
      detectedGender?: 'Male' | 'Female';
    }>
  >;
  synthesizeCue: (request: SynthesizeCueRequest) => Promise<DubCue>;
  synthesizeCuesBatch: (
    cues: DubCue[],
    autoFit: boolean,
    lipSyncStrict?: boolean,
    cloneProfiles?: ClonedVoiceProfile[]
  ) => Promise<DubCue[]>;
  readMediaBase64: (filePath: string) => Promise<string>;
  exportDubbedVideo: (request: ExportDubbedVideoRequest) => Promise<string>;
  saveCoverThumbnail: (request: SaveCoverThumbnailRequest) => Promise<string>;
  pickSaveImagePath: (defaultName: string) => Promise<string | null>;
  exportEditorTimeline: (request: ExportEditorTimelineRequest) => Promise<string>;
  saveTempPngAsset: (dataUrl: string, prefix?: string) => Promise<string>;
  verifyDubTiming: (cues: DubCue[]) => Promise<DubCue[]>;
  cutVideoParts: (request: CutPartsRequest) => Promise<string[]>;
  mergeVideos: (videoPaths: string[], outputPath: string) => Promise<string>;
  generateMovieRecap: (request: RecapRequest) => Promise<DubCue[]>;
  onProgress: (callback: (event: DubProgressEvent) => void) => () => void;
  getLicenseStatus: () => Promise<LicenseStatus>;
  activateLicenseKey: (licenseKey: string) => Promise<LicenseStatus>;
  clearLicenseForTest: (masterPassword: string) => Promise<LicenseStatus>;
  ownerVerifyPassword: (masterPassword: string) => Promise<boolean>;
  ownerGenerateLicenseKey: (payload: {
    masterPassword: string;
    plan: LicensePlan;
    targetDeviceId?: string;
  }) => Promise<string>;
  checkForUpdates: (customManifestUrl?: string) => Promise<UpdateCheckResult>;
  downloadAndInstallUpdate: (downloadUrl: string) => Promise<void>;
  getAppConfig: () => Promise<{
    version: string;
    updateManifestUrl: string;
  }>;
  saveUpdateManifestUrl: (
    masterPassword: string,
    manifestUrl: string
  ) => Promise<string>;
  buildReleaseBundle: (payload: {
    masterPassword: string;
    version: string;
    notes: string;
    downloadUrl: string;
    patchOnly?: boolean;
  }) => Promise<{
    portableDir: string;
    zipPath: string;
    updateZipPath: string;
    manifestPath: string;
  }>;
  geminiWebSendPrompt: (
    promptText: string,
    autoSend?: boolean
  ) => Promise<{ autoPasted: boolean; autoSent: boolean; needsLogin: boolean }>;
  geminiWebPollReply: () => Promise<{
    ready: boolean;
    streaming: boolean;
    text: string;
    needsLogin: boolean;
  }>;
  geminiWebClose: () => Promise<void>;
  saveJobCheckpoint: (payload: {
    videoPath: string;
    stage: 'transcribe' | 'translate' | 'tts' | 'ready';
    cues: DubCue[];
    overlays?: Partial<VideoOverlaySettings>;
    bgmAudioPath?: string | null;
  }) => Promise<JobCheckpointRecord | null>;
  loadJobCheckpoint: (videoPath: string) => Promise<JobCheckpointRecord | null>;
  clearJobCheckpoint: (videoPath: string) => Promise<void>;
  saveBatchCheckpoint: (payload: BatchCheckpointRecord) => Promise<void>;
  loadBatchCheckpoint: () => Promise<BatchCheckpointRecord | null>;
  clearBatchCheckpoint: () => Promise<void>;
  listPresets: () => Promise<OverlayPreset[]>;
  savePreset: (payload: {
    id?: string;
    name: string;
    isDefault?: boolean;
    overlays: VideoOverlaySettings;
  }) => Promise<OverlayPreset[]>;
  deletePreset: (id: string) => Promise<OverlayPreset[]>;
  setDefaultPreset: (id: string | null) => Promise<OverlayPreset[]>;
  getDiagnostics: () => Promise<SystemDiagnosticsInfo>;
  openLogsFolder: () => Promise<void>;
  checkTranslationServers: (chinaMirrorUrl?: string) => Promise<ServerHealthReport>;
}

export interface OverlayPreset {
  id: string;
  name: string;
  updatedAt: string;
  isDefault?: boolean;
  overlays: VideoOverlaySettings;
}

export interface BatchCheckpointEpisode {
  id: string;
  filePath: string;
  fileName: string;
  sttStatus: 'idle' | 'running' | 'done' | 'error';
  tlStatus: 'idle' | 'running' | 'done' | 'error';
  voiceStatus: 'idle' | 'running' | 'done' | 'error';
  exportStatus: 'idle' | 'running' | 'done' | 'error';
  outputPath?: string;
  cues?: DubCue[];
  error?: string;
}

export interface BatchCheckpointRecord {
  updatedAt: string;
  outputDir: string;
  sourceLang: string;
  whisperModel: WhisperModelSize;
  translator: TranslatorEngine;
  voice: string;
  autoFit: boolean;
  autoDetectSpeakers: boolean;
  lipSyncStrict: boolean;
  isolateBgm: boolean;
  mergeAfter: boolean;
  mergedOutputPath?: string;
  episodes: BatchCheckpointEpisode[];
}

export interface JobCheckpointRecord {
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

export interface SystemDiagnosticsInfo {
  ffmpegOk: boolean;
  ffprobeOk: boolean;
  ffmpegPath: string;
  pythonCmd: string;
  edgeTtsOk: boolean;
  fasterWhisperOk: boolean;
  hwEncoder: string | null;
  cpuCount: number;
  totalRamGb: number;
  freeRamGb: number;
  freeDiskGb: number | null;
  logFilePath: string;
}
