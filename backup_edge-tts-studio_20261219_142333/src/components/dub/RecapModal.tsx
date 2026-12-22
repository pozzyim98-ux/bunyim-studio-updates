import { useState } from 'react';
import { motion } from 'framer-motion';
import { Film, Loader2, Sparkles, X } from 'lucide-react';
import { CyberNeuralBg } from '../CyberNeuralBg';
import type {
  DubCue,
  EdgeVoice,
  RecapRequest,
  TranslatorEngine,
} from '../../../electron/types';

interface RecapModalProps {
  videoPath: string | null;
  transcriptText: string;
  voices: EdgeVoice[];
  defaultEngine: TranslatorEngine;
  defaultVoice: string;
  onClose: () => void;
  onApplyRecapCues: (cues: DubCue[]) => void;
}

export function RecapModal({
  videoPath,
  transcriptText,
  voices,
  defaultEngine,
  defaultVoice,
  onClose,
  onApplyRecapCues,
}: RecapModalProps) {
  const [tone, setTone] = useState<RecapRequest['tone']>('dramatic');
  const [sampleEverySec, setSampleEverySec] = useState(10);
  const [engine, setEngine] = useState<TranslatorEngine>(defaultEngine);
  const [voice, setVoice] = useState(defaultVoice);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const khmerVoices = voices.filter((v) => v.locale.startsWith('km-'));
  const voiceList = khmerVoices.length > 0 ? khmerVoices : voices.slice(0, 20);

  const handleGenerate = async () => {
    if (!window.ttsApi || !videoPath) {
      setError('Please open a video in Dubbing Studio first.');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const cues = await window.ttsApi.generateMovieRecap({
        videoPath,
        tone,
        sampleEverySec,
        engine,
        voice,
        transcriptText,
      });
      onApplyRecapCues(cues);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative w-full max-w-xl overflow-hidden rounded-2xl border p-5 shadow-2xl"
      >
        <CyberNeuralBg contained />
        <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Film className="h-5 w-5 text-indigo-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                RECAP STUDIO — AI Movie Narrator
              </h2>
              <p className="text-[11px] text-slate-400">
                វិភាគឈុតវីដេអូ និងសរសេរអត្ថបទសម្រាយរឿងភាសាខ្មែរដោយស្វ័យប្រវត្តិ
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 text-xs">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 p-2.5 text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1.5 block font-medium text-slate-300">
              Narration Tone / ស្ទីលសម្រាយរឿង
            </label>
            <select
              value={tone}
              onChange={(e) => setTone(e.target.value as RecapRequest['tone'])}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-indigo-400"
            >
              <option value="dramatic">
                Dramatic Movie Recap (សម្រាយបែបរន្ធត់/មនោសញ្ចេតនា)
              </option>
              <option value="funny">Funny & Witty (សម្រាយបែបកំប្លែង)</option>
              <option value="suspense">
                Suspense Thriller (សម្រាយបែបអាថ៌កំបាំង)
              </option>
              <option value="documentary">
                Documentary / Calm (សម្រាយបែបឯកសារ)
              </option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block font-medium text-slate-300">
                AI Script Engine
              </label>
              <select
                value={engine}
                onChange={(e) => setEngine(e.target.value as TranslatorEngine)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-indigo-400"
              >
                <option value="gemini">Gemini AI (Vision + Script)</option>
                <option value="openai-compatible">OpenAI / Ollama</option>
                <option value="free-google">
                  Free Transcript Summary (Fallback)
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block font-medium text-slate-300">
                Narrator Voice
              </label>
              <select
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-indigo-400"
              >
                {voiceList.map((v) => (
                  <option key={v.shortName} value={v.shortName}>
                    {v.shortName} ({v.gender})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-medium text-slate-300">
              Sample Video Frame Every: {sampleEverySec}s
            </label>
            <input
              type="range"
              min={4}
              max={30}
              step={2}
              value={sampleEverySec}
              onChange={(e) => setSampleEverySec(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-indigo-400"
            />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            disabled={generating || !videoPath}
            onClick={() => void handleGenerate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-500 to-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50"
          >
            {generating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Analyzing & Writing Recap...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                Generate Movie Recap
              </>
            )}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
