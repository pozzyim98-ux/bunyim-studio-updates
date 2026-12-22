import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, FolderOpen, Globe2, KeyRound, RefreshCw, Save, Settings2, X } from 'lucide-react';
import { CyberNeuralBg } from '../CyberNeuralBg';
import type {
  AppSettings,
  EdgeVoice,
  ServerHealthReport,
  SystemDiagnosticsInfo,
  TranslationServerMode,
  TranslatorEngine,
  WhisperModelSize,
} from '../../../electron/types';

interface SettingsModalProps {
  settings: AppSettings;
  voices: EdgeVoice[];
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
}

export function SettingsModal({
  settings,
  voices,
  onClose,
  onSave,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const [saving, setSaving] = useState(false);
  const [diag, setDiag] = useState<SystemDiagnosticsInfo | null>(null);
  const [serverHealth, setServerHealth] = useState<ServerHealthReport | null>(null);
  const [checkingServers, setCheckingServers] = useState(false);

  const runServerCheck = async (customUrl?: string) => {
    setCheckingServers(true);
    try {
      const rep = await window.ttsApi?.checkTranslationServers(customUrl);
      if (rep) setServerHealth(rep);
    } finally {
      setCheckingServers(false);
    }
  };

  useEffect(() => {
    void window.ttsApi?.getDiagnostics().then(setDiag).catch(() => undefined);
    void runServerCheck(settings.chinaMirrorUrl);
  }, []);

  const khmerVoices = voices.filter((v) => v.locale.startsWith('km-'));
  const voiceChoices = khmerVoices.length > 0 ? khmerVoices : voices.slice(0, 20);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative w-full max-w-2xl overflow-hidden rounded-2xl border p-5 shadow-2xl"
      >
        <CyberNeuralBg contained />
        <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Settings2 className="h-5 w-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">
              Studio Settings / ការកំណត់ AI & សំឡេង
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1 text-xs">
          {/* Default Translator & Whisper */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-slate-300">
                Default Translator
              </label>
              <select
                value={draft.translatorEngine}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    translatorEngine: e.target.value as TranslatorEngine,
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-cyan-400"
              >
                <option value="gemini-web">
                  Gemini Web Auto-Paste (Free & Clear Khmer)
                </option>
                <option value="free-google">Free Google Translate</option>
                <option value="gemini">Gemini AI (API Key)</option>
                <option value="openai-compatible">OpenAI / Ollama Local</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-slate-300">
                Whisper STT Model
              </label>
              <select
                value={draft.whisperModel}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    whisperModel: e.target.value as WhisperModelSize,
                  })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-cyan-400"
              >
                <option value="tiny">Tiny (Fastest)</option>
                <option value="base">Base (Balanced)</option>
                <option value="small">Small (Accurate)</option>
                <option value="medium">Medium (High Accuracy)</option>
                <option value="large-v3">Large-v3 (Best, Heavy)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-slate-300">
                Default Khmer Voice
              </label>
              <select
                value={draft.defaultVoice}
                onChange={(e) =>
                  setDraft({ ...draft, defaultVoice: e.target.value })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-cyan-400"
              >
                {voiceChoices.map((v) => (
                  <option key={v.shortName} value={v.shortName}>
                    {v.shortName} ({v.gender})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Gemini Section */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="mb-2 flex items-center gap-2 font-semibold text-cyan-300">
              <KeyRound className="h-4 w-4" />
              Google Gemini API (សម្រាប់បករឿង & AI Recap)
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-slate-400">API Key</label>
                <input
                  type="password"
                  value={draft.geminiApiKey}
                  onChange={(e) =>
                    setDraft({ ...draft, geminiApiKey: e.target.value })
                  }
                  placeholder="AIza..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-cyan-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Gemini Model</label>
                <input
                  type="text"
                  value={draft.geminiModel}
                  onChange={(e) =>
                    setDraft({ ...draft, geminiModel: e.target.value })
                  }
                  placeholder="gemini-2.5-flash"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-cyan-400"
                />
              </div>
            </div>
          </div>

          {/* OpenAI-Compatible / Local Ollama */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="mb-2 font-semibold text-indigo-300">
              OpenAI-Compatible / Local LLM (DeepSeek, Groq, Ollama)
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-slate-400">Base URL</label>
                <input
                  type="text"
                  value={draft.openaiBaseUrl}
                  onChange={(e) =>
                    setDraft({ ...draft, openaiBaseUrl: e.target.value })
                  }
                  placeholder="http://localhost:11434/v1"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">API Key</label>
                <input
                  type="password"
                  value={draft.openaiApiKey}
                  onChange={(e) =>
                    setDraft({ ...draft, openaiApiKey: e.target.value })
                  }
                  placeholder="sk-..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-indigo-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Model</label>
                <input
                  type="text"
                  value={draft.openaiModel}
                  onChange={(e) =>
                    setDraft({ ...draft, openaiModel: e.target.value })
                  }
                  placeholder="gpt-4o-mini"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-indigo-400"
                />
              </div>
            </div>
          </div>

          {/* External Neural Voice Clone API (Optional) */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="mb-1.5 font-semibold text-fuchsia-300">
              External Voice Clone Server URL (VoxCPM2 / F5-TTS / XTTS, optional)
            </div>
            <p className="mb-2 text-[11px] text-slate-400">
              Built-in local timbre/pitch cloning works offline out of the box. Connect an optional local GPU/neural clone server if available.
            </p>
            <input
              type="text"
              value={draft.voiceCloneApiUrl ?? ''}
              onChange={(e) =>
                setDraft({ ...draft, voiceCloneApiUrl: e.target.value })
              }
              placeholder="http://127.0.0.1:7860/api/clone"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-fuchsia-400"
            />
          </div>

          {/* Translation Server Routing (Global & China Server Auto-Failover) */}
          <div className="rounded-xl border border-emerald-500/25 bg-slate-950/75 p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                <Globe2 className="h-4 w-4" />
                Translation Server & China Route (ប្រព័ន្ធប្ដូរ Server ស្វ័យប្រវត្តិ)
              </div>
              <button
                type="button"
                disabled={checkingServers}
                onClick={() => void runServerCheck(draft.chinaMirrorUrl)}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${checkingServers ? 'animate-spin' : ''}`} />
                {checkingServers ? 'Checking...' : 'ពិនិត្យល្បឿន Server'}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-slate-400">Server Mode</label>
                <select
                  value={draft.translationServer ?? 'auto'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      translationServer: e.target.value as TranslationServerMode,
                    })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-emerald-400"
                >
                  <option value="auto">Auto Fastest + Failover (ណែនាំ)</option>
                  <option value="global">Global Server (International Fast)</option>
                  <option value="china">China Server Route 🇨🇳 (Mirror + Backup)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">
                  Custom China Mirror / Proxy URL (optional)
                </label>
                <input
                  type="text"
                  value={draft.chinaMirrorUrl ?? ''}
                  onChange={(e) =>
                    setDraft({ ...draft, chinaMirrorUrl: e.target.value })
                  }
                  placeholder="https://lingva.ml or https://your-china-mirror..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-emerald-400"
                />
              </div>
            </div>
            {serverHealth && (
              <div className="mt-2.5 grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-3">
                {serverHealth.servers.map((srv) => (
                  <div
                    key={srv.id}
                    className={`rounded-lg border px-2.5 py-1.5 ${
                      srv.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10'
                        : 'border-rose-500/30 bg-rose-500/10'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold text-slate-100">
                      <span className="truncate">{srv.label}</span>
                      <span
                        className={
                          srv.ok ? 'text-emerald-300' : 'text-rose-300'
                        }
                      >
                        {srv.ok ? `${srv.latencyMs ?? 0}ms` : 'Offline'}
                      </span>
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {srv.endpoint}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* System Health & Dependency Diagnostics */}
          <div className="rounded-xl border border-cyan-500/25 bg-slate-950/75 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-cyan-300">
                <Activity className="h-4 w-4" />
                System Health & Dependencies Diagnostics
              </div>
              <button
                type="button"
                onClick={() => void window.ttsApi?.openLogsFolder()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
              >
                <FolderOpen className="h-3 w-3 text-cyan-400" />
                បើក Folder Logs
              </button>
            </div>
            {diag ? (
              <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
                <div className="rounded-lg bg-slate-900/90 px-2.5 py-1.5">
                  FFmpeg:{' '}
                  <span className={diag.ffmpegOk ? 'font-bold text-emerald-400' : 'font-bold text-rose-400'}>
                    {diag.ffmpegOk ? 'OK' : 'Missing'}
                  </span>
                </div>
                <div className="rounded-lg bg-slate-900/90 px-2.5 py-1.5">
                  Whisper STT:{' '}
                  <span className={diag.fasterWhisperOk ? 'font-bold text-emerald-400' : 'font-bold text-amber-300'}>
                    {diag.fasterWhisperOk ? 'Ready' : 'Not Installed'}
                  </span>
                </div>
                <div className="rounded-lg bg-slate-900/90 px-2.5 py-1.5">
                  Edge TTS:{' '}
                  <span className={diag.edgeTtsOk ? 'font-bold text-emerald-400' : 'font-bold text-amber-300'}>
                    {diag.edgeTtsOk ? 'Ready' : 'Not Installed'}
                  </span>
                </div>
                <div className="rounded-lg bg-slate-900/90 px-2.5 py-1.5">
                  GPU Encoder: <b className="text-cyan-200">{diag.hwEncoder || 'CPU (libx264)'}</b>
                </div>
                <div className="rounded-lg bg-slate-900/90 px-2.5 py-1.5">
                  RAM: <b className="text-slate-100">{diag.freeRamGb}/{diag.totalRamGb} GB</b>
                </div>
                <div className="rounded-lg bg-slate-900/90 px-2.5 py-1.5">
                  Disk Free: <b className="text-slate-100">{diag.freeDiskGb ?? '?'} GB</b>
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-slate-400">Checking runtime dependencies...</div>
            )}
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
