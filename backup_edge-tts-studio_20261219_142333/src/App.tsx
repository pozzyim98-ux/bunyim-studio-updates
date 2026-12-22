import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Clock,
  Download,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  RefreshCw,
  Scissors,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  AudioFormat,
  DubCue,
  DubProgressEvent,
  EdgeVoice,
  EnvironmentStatus,
  LicenseStatus,
  TtsSynthesizeResult,
  VideoOverlaySettings,
} from '../electron/types';
import { AudioPlayer } from './components/AudioPlayer';
import { CyberNeuralBg } from './components/CyberNeuralBg';
import { LicenseGateModal } from './components/LicenseGateModal';
import { OwnerAdminModal } from './components/OwnerAdminModal';
import { UpdateModal } from './components/UpdateModal';
import { VoiceSelector } from './components/VoiceSelector';
import { CapCutVideoEditor } from './components/dub/CapCutVideoEditor';
import { DubbingStudio } from './components/dub/DubbingStudio';
import { SettingsModal } from './components/dub/SettingsModal';
import { DEFAULT_OVERLAY_SETTINGS } from './utils/srt';

interface HistoryItem {
  id: string;
  previewText: string;
  result: TtsSynthesizeResult;
}

const DEFAULT_SETTINGS: AppSettings = {
  translatorEngine: 'free-google',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
  whisperModel: 'base',
  defaultVoice: 'km-KH-PisethNeural',
  voiceCloneApiUrl: '',
};

const SAMPLE_SCRIPTS = [
  {
    label: 'ភាសាខ្មែរ (Khmer)',
    voice: 'km-KH-SreymomNeural',
    text: 'សួស្តី! នេះគឺជាកម្មវិធីបំប្លែងអក្សរទៅជាសំឡេងដោយប្រើប្រាស់ Edge TTS ជាមួយបច្ចេកវិទ្យា Electron និង React។',
  },
  {
    label: 'Khmer Male (Piseth)',
    voice: 'km-KH-PisethNeural',
    text: 'សូមស្វាគមន៍មកកាន់ស្ទូឌីយោសំឡេង Edge TTS។ អ្នកអាចកែសម្រួលល្បឿន និងកម្រិតសំឡេងបានតាមតម្រូវការ។',
  },
  {
    label: 'English Studio',
    voice: 'en-US-AriaNeural',
    text: 'Welcome to Edge TTS Studio! Generate natural-sounding neural speech and synchronized SRT subtitles in seconds.',
  },
];

export default function App() {
  const [activeMode, setActiveMode] = useState<'dubbing' | 'editor' | 'tts'>('dubbing');
  const [editorSeed, setEditorSeed] = useState<{
    videoPath: string | null;
    cues: DubCue[];
    overlays: VideoOverlaySettings;
    bgmAudioPath: string | null;
    seq: number;
  }>({
    videoPath: null,
    cues: [],
    overlays: DEFAULT_OVERLAY_SETTINGS,
    bgmAudioPath: null,
    seq: 0,
  });
  const [envStatus, setEnvStatus] = useState<EnvironmentStatus | null>(null);
  const [voices, setVoices] = useState<EdgeVoice[]>([]);
  const [settingUpAi, setSettingUpAi] = useState(false);
  const [loadingVoices, setLoadingVoices] = useState(true);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);

  // Licensing & Auto-Updater state
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatus | null>(null);
  const [showLicenseModal, setShowLicenseModal] = useState(false);
  const [showOwnerAdmin, setShowOwnerAdmin] = useState(false);
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [availableUpdate, setAvailableUpdate] = useState<{
    version: string;
    notes: string;
    downloadUrl: string;
  } | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updatePct, setUpdatePct] = useState(0);
  const [updateText, setUpdateText] = useState('');

  const [text, setText] = useState(SAMPLE_SCRIPTS[0].text);
  const [selectedVoice, setSelectedVoice] = useState('km-KH-SreymomNeural');
  const [rate, setRate] = useState(0);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(0);
  const [format, setFormat] = useState<AudioFormat>('mp3');

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [progress, setProgress] = useState<DubProgressEvent | null>(null);
  const [currentResult, setCurrentResult] = useState<TtsSynthesizeResult | null>(
    null
  );
  const [history, setHistory] = useState<HistoryItem[]>([]);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3600);
  };

  const initialize = useCallback(async () => {
    if (!window.ttsApi) {
      setError(
        'Electron IPC bridge is unavailable. Please run this app inside Electron.'
      );
      setLoadingVoices(false);
      return;
    }

    setLoadingVoices(true);
    setError(null);
    try {
      const [status, loadedSettings] = await Promise.all([
        window.ttsApi.checkEnvironment(),
        window.ttsApi.getSettings(),
      ]);
      setEnvStatus(status);
      setSettings(loadedSettings);

      if (!status.edgeTtsAvailable || !status.fasterWhisperAvailable) {
        setError(
          status.error ||
            'ខ្វះ AI Engine (edge-tts / faster-whisper) — សូមចុច "ដំឡើង AI ស្វ័យប្រវត្តិ (Install AI)" ខាងលើ!'
        );
      }

      const voiceList = await window.ttsApi.listVoices();
      setVoices(voiceList);
      if (
        voiceList.length > 0 &&
        !voiceList.some((v) => v.shortName === selectedVoice)
      ) {
        setSelectedVoice(voiceList[0].shortName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingVoices(false);
    }
  }, [selectedVoice]);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    if (!window.ttsApi) return;
    const unsub = window.ttsApi.onProgress((evt) => {
      if (evt.jobId === 'updater') {
        setUpdatePct(evt.progress);
        setUpdateText(evt.message);
        return;
      }
      setProgress(evt.progress >= 100 ? null : evt);
    });
    return unsub;
  }, []);

  // Poll License Status on startup + every 30s (locks immediately if 1M/3M/1Y expires)
  useEffect(() => {
    if (!window.ttsApi) return;
    const refreshLicense = () => {
      void window.ttsApi
        ?.getLicenseStatus()
        .then((st) => {
          setLicenseStatus(st);
          if (!st.valid) setShowLicenseModal(true);
        })
        .catch(() => undefined);
    };
    refreshLicense();
    const timer = setInterval(refreshLicense, 30000);

    // Check remote update manifest on startup
    void window.ttsApi
      .getAppConfig()
      .then((cfg) => setAppVersion(cfg.version))
      .catch(() => undefined);
    void window.ttsApi
      .checkForUpdates()
      .then((res) => {
        if (res.hasUpdate && res.latestVersion && res.downloadUrl) {
          setAvailableUpdate({
            version: res.latestVersion,
            notes: res.notes || '- Improve Speed\n- Fix Error',
            downloadUrl: res.downloadUrl,
          });
          setShowUpdateModal(true);
        }
      })
      .catch(() => undefined);

    return () => clearInterval(timer);
  }, []);

  const handleInstallAiEngines = async () => {
    if (!window.ttsApi || settingUpAi) return;
    setSettingUpAi(true);
    setError(null);
    try {
      const nextStatus = await window.ttsApi.installAiEngines();
      setEnvStatus(nextStatus);
      const voiceList = await window.ttsApi.listVoices();
      setVoices(voiceList);
      showToast('ដំឡើង AI Engine (Python + Whisper + Edge-TTS) រួចរាល់ ១០០%!');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSettingUpAi(false);
      setProgress(null);
    }
  };

  const handleManualCheckUpdate = async () => {
    if (!window.ttsApi) return;
    const res = await window.ttsApi.checkForUpdates();
    if (res.hasUpdate && res.latestVersion && res.downloadUrl) {
      setAvailableUpdate({
        version: res.latestVersion,
        notes: res.notes || '- Improve Speed\n- Fix Error',
        downloadUrl: res.downloadUrl,
      });
      setShowUpdateModal(true);
    } else if (res.error) {
      setError(`Update check: ${res.error}`);
    } else {
      showToast(`BUNYIM STUDIO PRO v${res.currentVersion} is up to date!`);
    }
  };

  const handleSaveSettings = async (next: AppSettings) => {
    if (!window.ttsApi) return;
    const saved = await window.ttsApi.saveSettings(next);
    setSettings(saved);
    showToast('Settings saved.');
  };

  const handleGenerate = async () => {
    if (!window.ttsApi) return;
    if (!text.trim()) {
      setError('សូមបញ្ចូលអក្សរជាមុនសិន (Please enter text to synthesize).');
      return;
    }

    setGenerating(true);
    setError(null);
    try {
      const result = await window.ttsApi.synthesize({
        text,
        voice: selectedVoice,
        rate,
        pitch,
        volume,
        format,
      });

      setCurrentResult(result);
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          previewText: text.trim().slice(0, 72),
          result,
        },
        ...prev.slice(0, 9),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveAudio = async (result: TtsSynthesizeResult) => {
    if (!window.ttsApi) return;
    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19);
    const saved = await window.ttsApi.saveAudio(
      result.audioBase64,
      `${result.voice}-${timestamp}`,
      result.format
    );
    if (!saved.canceled && saved.filePath) {
      showToast(`Saved audio to ${saved.filePath}`);
    }
  };

  const handleSaveSrt = async (result: TtsSynthesizeResult) => {
    if (!window.ttsApi) return;
    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19);
    const saved = await window.ttsApi.saveSubtitles(
      result.srtContent,
      `${result.voice}-${timestamp}`
    );
    if (!saved.canceled && saved.filePath) {
      showToast(`Saved subtitles to ${saved.filePath}`);
    }
  };

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-[#08152e] via-[#040919] to-black text-slate-100">
      <CyberNeuralBg />
      <div className="cyber-prism-line relative z-30 h-[2px] w-full shrink-0 opacity-90" />
      {/* Compact Header */}
      <header className="panel-3d relative z-30 shrink-0 border-b border-cyan-500/25 bg-slate-950/75 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
          <div className="flex items-center gap-3">
            <motion.div
              initial={{ rotate: -8, scale: 0.9 }}
              animate={{ rotate: 0, scale: 1 }}
              className="h-10 w-10 overflow-hidden rounded-xl shadow-lg shadow-cyan-500/25 ring-1 ring-cyan-400/40"
            >
              <img
                src="./bunyim-logo.png"
                alt="BUNYIM STUDIO PRO"
                className="h-full w-full object-cover"
              />
            </motion.div>
            <div>
              <h1 className="bg-gradient-to-r from-cyan-300 via-white to-fuchsia-300 bg-clip-text text-sm font-extrabold tracking-wide text-transparent">
                BUNYIM STUDIO PRO
              </h1>
              <p className="text-[11px] leading-relaxed text-slate-400">
                កម្មវិធីបករឿង AI • Clone សំឡេង & បង្កើតសំឡេងខ្មែរ
              </p>
            </div>

            {/* Mode Switcher */}
            <div className="ml-3 flex rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
              <button
                onClick={() => setActiveMode('dubbing')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition ${
                  activeMode === 'dubbing'
                    ? 'bg-gradient-to-r from-cyan-400 to-indigo-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Clapperboard className="h-3.5 w-3.5" />
                Dubbing Studio / បករឿង
              </button>
              <button
                onClick={() => setActiveMode('editor')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition ${
                  activeMode === 'editor'
                    ? 'bg-gradient-to-r from-cyan-400 to-indigo-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Scissors className="h-3.5 w-3.5" />
                CapCut Editor / កាត់ត
              </button>
              <button
                onClick={() => setActiveMode('tts')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition ${
                  activeMode === 'tts'
                    ? 'bg-gradient-to-r from-cyan-400 to-indigo-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                Quick TTS
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {envStatus?.edgeTtsAvailable ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                <CheckCircle2 className="h-3 w-3" />
                Edge TTS
              </span>
            ) : (
              <button
                disabled={settingUpAi}
                onClick={() => void handleInstallAiEngines()}
                className="inline-flex animate-pulse items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                title="ចុចដើម្បីទាញយក និងដំឡើង Python + Whisper + Edge-TTS ដោយស្វ័យប្រវត្តិ"
              >
                {settingUpAi ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
                {settingUpAi ? 'កំពុងដំឡើង AI...' : 'ដំឡើង AI ស្វ័យប្រវត្តិ'}
              </button>
            )}

            {envStatus?.fasterWhisperAvailable ? (
              <span className="rounded-full bg-indigo-500/15 px-2.5 py-1 font-medium text-indigo-300 ring-1 ring-indigo-500/30">
                Whisper STT
              </span>
            ) : (
              envStatus?.edgeTtsAvailable && (
                <button
                  disabled={settingUpAi}
                  onClick={() => void handleInstallAiEngines()}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-1 font-semibold text-amber-200 ring-1 ring-amber-400/50 hover:bg-amber-500/30"
                >
                  <Download className="h-3 w-3" />
                  {settingUpAi ? 'កំពុងដំឡើង AI...' : 'Install Whisper'}
                </button>
              )
            )}

            {envStatus?.ffmpegAvailable && (
              <span className="rounded-full bg-cyan-500/15 px-2.5 py-1 font-medium text-cyan-300 ring-1 ring-cyan-500/30">
                FFmpeg
              </span>
            )}

            <button
              onClick={() => setShowLicenseModal(true)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 transition ${
                licenseStatus?.valid
                  ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35 hover:bg-emerald-500/25'
                  : 'bg-rose-500/20 text-rose-200 ring-rose-500/40 hover:bg-rose-500/30'
              }`}
              title="មើល ឬបញ្ចូលពាក្យសម្ងាត់ License"
            >
              <KeyRound className="h-3 w-3" />
              {licenseStatus?.valid
                ? licenseStatus.daysLeft === null
                  ? 'Lifetime'
                  : `${licenseStatus.plan} • ${licenseStatus.daysLeft}d`
                : 'License'}
            </button>

            <button
              onClick={() => {
                if (availableUpdate) {
                  setShowUpdateModal(true);
                } else {
                  void handleManualCheckUpdate();
                }
              }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium transition ${
                availableUpdate
                  ? 'animate-pulse border-emerald-400/70 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-indigo-400/50 hover:text-white'
              }`}
              title={
                availableUpdate
                  ? `មាន Update v${availableUpdate.version} — ចុចដើម្បីដំឡើងភ្លាម!`
                  : 'Check for Updates'
              }
            >
              <Download
                className={`h-3 w-3 ${
                  availableUpdate ? 'text-emerald-300' : 'text-indigo-400'
                }`}
              />
              {availableUpdate ? `Update v${availableUpdate.version}` : `v${appVersion}`}
            </button>

            <button
              onClick={() => setShowOwnerAdmin(true)}
              className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-amber-300 hover:border-amber-400/50 hover:text-amber-200"
              title="Owner Admin (បង្កើត Key & Bundle File)"
            >
              <Lock className="h-3 w-3" />
              Owner
            </button>

            <button
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-slate-200 hover:border-cyan-400/50 hover:text-white"
            >
              <Settings className="h-3.5 w-3.5 text-cyan-400" />
              Settings
            </button>

            <button
              onClick={() => void initialize()}
              className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-300 hover:border-slate-600 hover:text-white"
              title="Refresh environment & voices"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>
        </div>
      </header>

      {/* Global Error / Progress Bar */}
      {(error || progress) && (
        <div className="mx-auto w-full max-w-[1600px] shrink-0 px-4 pt-2">
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="mb-2 flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-xs text-rose-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div className="max-h-36 flex-1 overflow-y-auto whitespace-pre-wrap break-words">
                  {error}
                </div>
                {envStatus &&
                  (!envStatus.pythonAvailable ||
                    !envStatus.edgeTtsAvailable ||
                    !envStatus.fasterWhisperAvailable) && (
                    <button
                      disabled={settingUpAi}
                      onClick={() => void handleInstallAiEngines()}
                      className="shrink-0 rounded-lg bg-amber-400 px-3 py-1 font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
                    >
                      {settingUpAi ? 'កំពុងដំឡើង...' : '⚡ ដំឡើង AI ស្វ័យប្រវត្តិ'}
                    </button>
                  )}
                <button
                  onClick={() => setError(null)}
                  className="text-rose-300 hover:text-white"
                >
                  Dismiss
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {progress && (
            <div className="panel-3d mb-2 rounded-2xl border border-cyan-400/40 bg-gradient-to-b from-slate-900/95 via-slate-900/90 to-slate-950/95 px-4 py-2.5 text-xs">
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-cyan-100">
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
                  <span className="font-semibold tracking-wide drop-shadow">
                    {progress.message}
                  </span>
                </div>
                <span className="rounded-full border border-cyan-400/50 bg-gradient-to-b from-cyan-500/30 to-indigo-600/30 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
                  {Math.round(progress.progress)}%
                </span>
              </div>
              <div className="h-3.5 w-full overflow-hidden rounded-full border border-slate-700/70 bg-slate-950 p-[2px] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)]">
                <div
                  style={{ width: `${Math.max(3, Math.min(100, progress.progress))}%` }}
                  className="hud-bar-3d h-full rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-500 transition-all duration-300"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Workspace (no stacking context trap so child modals/fullscreen stay above header!) */}
      <div
        className={
          activeMode === 'dubbing'
            ? 'min-h-0 flex-1 overflow-hidden'
            : 'hidden'
        }
      >
        <DubbingStudio
          voices={voices}
          settings={settings}
          onNotify={showToast}
          onError={setError}
          onOpenInCapCut={(payload) => {
            setEditorSeed((prev) => ({
              ...payload,
              seq: prev.seq + 1,
            }));
            setActiveMode('editor');
          }}
        />
      </div>
      <div
        className={
          activeMode === 'editor'
            ? 'min-h-0 flex-1 overflow-hidden'
            : 'hidden'
        }
      >
        <CapCutVideoEditor
          key={editorSeed.seq}
          initialVideoPath={editorSeed.videoPath}
          initialCues={editorSeed.cues}
          initialOverlays={editorSeed.overlays}
          initialBgmPath={editorSeed.bgmAudioPath}
          onBackToDubbing={() => setActiveMode('dubbing')}
          onNotify={showToast}
          onError={setError}
        />
      </div>
      {activeMode === 'tts' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <main className="mx-auto grid max-w-7xl grid-cols-1 gap-5 px-5 py-4 lg:grid-cols-12">
          {/* Left Column: Text Input + Voice Parameters */}
          <section className="space-y-5 lg:col-span-7">
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 shadow-xl backdrop-blur"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Mic className="h-4 w-4 text-cyan-400" />
                  <span className="text-sm font-semibold text-white">
                    Script / អត្ថបទសម្រាប់អាន
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {SAMPLE_SCRIPTS.map((sample) => (
                    <button
                      key={sample.label}
                      onClick={() => {
                        setText(sample.text);
                        setSelectedVoice(sample.voice);
                      }}
                      className="rounded-lg bg-slate-800/80 px-2.5 py-1.5 text-xs leading-normal font-medium text-slate-300 ring-1 ring-slate-700 transition hover:bg-slate-800 hover:text-cyan-300"
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                rows={8}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="វាយបញ្ចូលអក្សរខ្មែរ ឬអង់គ្លេសនៅទីនេះ... (Enter Khmer or English text here)"
                className="w-full resize-y rounded-xl border border-slate-700/80 bg-slate-950/90 p-3.5 text-[15px] leading-[1.85] text-slate-100 placeholder-slate-500 outline-none transition focus:border-cyan-400/70"
              />

              <div className="mt-2.5 flex items-center justify-between text-xs text-slate-400">
                <span>
                  {text.length} characters •{' '}
                  {text.trim() ? text.trim().split(/\s+/).length : 0} words
                </span>
                <button
                  onClick={() => setText('')}
                  className="inline-flex items-center gap-1 text-slate-400 transition hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              </div>
            </motion.div>

            {/* Prosody Controls */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.05 }}
              className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 backdrop-blur"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-indigo-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Voice Tuning & Output
                  </h2>
                </div>

                <button
                  onClick={() => {
                    setRate(0);
                    setPitch(0);
                    setVolume(0);
                  }}
                  className="text-xs text-cyan-400 transition hover:text-cyan-300"
                >
                  Reset Defaults
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="text-slate-300">Speed (ល្បឿន)</span>
                    <span className="font-mono text-cyan-300">
                      {rate >= 0 ? `+${rate}%` : `${rate}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={100}
                    step={5}
                    value={rate}
                    onChange={(e) => setRate(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-cyan-400"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="text-slate-300">Pitch (សំនៀង)</span>
                    <span className="font-mono text-indigo-300">
                      {pitch >= 0 ? `+${pitch}Hz` : `${pitch}Hz`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={2}
                    value={pitch}
                    onChange={(e) => setPitch(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-indigo-400"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="text-slate-300">Volume (កម្រិតសំឡេង)</span>
                    <span className="font-mono text-emerald-300">
                      {volume >= 0 ? `+${volume}%` : `${volume}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={5}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-emerald-400"
                  />
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Format:</span>
                  {(['mp3', 'wav'] as const).map((fmt) => {
                    const disabled = fmt === 'wav' && !envStatus?.ffmpegAvailable;
                    return (
                      <button
                        key={fmt}
                        disabled={disabled}
                        onClick={() => setFormat(fmt)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold uppercase transition ${
                          format === fmt
                            ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/60'
                            : 'bg-slate-800 text-slate-400 hover:text-white disabled:cursor-not-allowed disabled:opacity-40'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>

                <motion.button
                  whileHover={{ scale: generating ? 1 : 1.02 }}
                  whileTap={{ scale: generating ? 1 : 0.97 }}
                  disabled={generating || !envStatus?.edgeTtsAvailable}
                  onClick={() => void handleGenerate()}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-500 to-indigo-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-cyan-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {generating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Generating Speech...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Generate Speech / បង្កើតសំឡេង
                    </>
                  )}
                </motion.button>
              </div>
            </motion.div>

            <AnimatePresence mode="wait">
              {currentResult && (
                <div className="space-y-4">
                  <AudioPlayer
                    result={currentResult}
                    onSaveAudio={(r) => void handleSaveAudio(r)}
                    onSaveSrt={(r) => void handleSaveSrt(r)}
                  />

                  {currentResult.srtContent.trim().length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
                    >
                      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                        Generated Subtitles (SRT)
                      </h3>
                      <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-950/80 p-3 font-mono text-[11px] text-slate-300">
                        {currentResult.srtContent}
                      </pre>
                    </motion.div>
                  )}
                </div>
              )}
            </AnimatePresence>
          </section>

          {/* Right Column */}
          <aside className="space-y-5 lg:col-span-5">
            <VoiceSelector
              voices={voices}
              selectedVoice={selectedVoice}
              loading={loadingVoices}
              onSelectVoice={setSelectedVoice}
            />

            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 backdrop-blur">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-slate-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Recent Generations ({history.length})
                  </h2>
                </div>
                {history.length > 0 && (
                  <button
                    onClick={() => setHistory([])}
                    className="text-xs text-slate-400 transition hover:text-rose-400"
                  >
                    Clear
                  </button>
                )}
              </div>

              {history.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Generated audio clips will appear here for quick replay.
                </p>
              ) : (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {history.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => setCurrentResult(item.result)}
                      className="w-full rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 text-left transition hover:border-cyan-500/40 hover:bg-slate-900"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-cyan-300">
                          {item.result.voice}
                        </span>
                        <span className="uppercase text-slate-500">
                          {item.result.format}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-300">
                        {item.previewText}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </main>
        </div>
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          voices={voices}
          onClose={() => setShowSettings(false)}
          onSave={handleSaveSettings}
        />
      )}

      {licenseStatus && (!licenseStatus.valid || showLicenseModal) && (
        <LicenseGateModal
          status={licenseStatus}
          canClose={licenseStatus.valid}
          onActivated={(next) => {
            setLicenseStatus(next);
            if (next.valid) {
              setShowLicenseModal(false);
              showToast(`License Activated: ${next.planLabel}`);
            }
          }}
          onOpenOwnerAdmin={() => setShowOwnerAdmin(true)}
          onClose={() => setShowLicenseModal(false)}
        />
      )}

      {showOwnerAdmin && (
        <OwnerAdminModal
          currentDeviceId={licenseStatus?.deviceId || 'BYM-0000-0000'}
          onLicenseChanged={(next) => {
            setLicenseStatus(next);
            if (next.valid) setShowLicenseModal(false);
          }}
          onSimulateUpdatePopup={(payload) => {
            setAvailableUpdate(payload);
            setShowUpdateModal(true);
          }}
          onClose={() => setShowOwnerAdmin(false)}
        />
      )}

      {availableUpdate && showUpdateModal && (
        <UpdateModal
          version={availableUpdate.version}
          notes={availableUpdate.notes}
          downloadUrl={availableUpdate.downloadUrl}
          progressPct={updatePct}
          progressText={updateText}
          onClose={() => setShowUpdateModal(false)}
        />
      )}

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-5 right-5 z-50 rounded-xl border border-emerald-500/40 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-emerald-200 shadow-2xl"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
