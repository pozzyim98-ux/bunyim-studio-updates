import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { CyberNeuralBg } from '../CyberNeuralBg';
import type {
  BatchCheckpointEpisode,
  DubCue,
  EdgeVoice,
  TranslatorEngine,
  VideoOverlaySettings,
  WhisperModelSize,
} from '../../../electron/types';

type StageStatus = 'idle' | 'running' | 'done' | 'error';

type BatchEpisode = BatchCheckpointEpisode;

interface BatchDubberModalProps {
  initialFiles: string[];
  voices: EdgeVoice[];
  defaultEngine: TranslatorEngine;
  defaultWhisper: WhisperModelSize;
  defaultVoice: string;
  overlays: VideoOverlaySettings;
  onClose: () => void;
  onLoadEpisode: (filePath: string, cues?: DubCue[]) => void;
}

function makeEpisode(filePath: string): BatchEpisode {
  const parts = filePath.split(/[\\/]/);
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    filePath,
    fileName: parts[parts.length - 1] || filePath,
    sttStatus: 'idle',
    tlStatus: 'idle',
    voiceStatus: 'idle',
    exportStatus: 'idle',
  };
}

function StatusBadge({ status }: { status: StageStatus }) {
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 text-cyan-300">
        <Loader2 className="h-3 w-3 animate-spin" />
        Running
      </span>
    );
  }
  if (status === 'done') {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Done
      </span>
    );
  }
  if (status === 'error') {
    return <span className="text-rose-400">Error</span>;
  }
  return <span className="text-slate-500">Idle</span>;
}

export function BatchDubberModal({
  initialFiles,
  voices,
  defaultEngine,
  defaultWhisper,
  defaultVoice,
  overlays,
  onClose,
  onLoadEpisode,
}: BatchDubberModalProps) {
  const [episodes, setEpisodes] = useState<BatchEpisode[]>(() =>
    initialFiles.map(makeEpisode)
  );
  const [outputDir, setOutputDir] = useState('');
  const [sourceLang, setSourceLang] = useState('auto');
  const [whisperModel, setWhisperModel] =
    useState<WhisperModelSize>(defaultWhisper);
  const [translator, setTranslator] = useState<TranslatorEngine>(defaultEngine);
  const [voice, setVoice] = useState(defaultVoice);
  const [autoFit, setAutoFit] = useState(true);
  const [autoDetectSpeakers, setAutoDetectSpeakers] = useState(true);
  const [lipSyncStrict, setLipSyncStrict] = useState(true);
  const [isolateBgm, setIsolateBgm] = useState(overlays.isolateBgm);
  const [mergeAfter, setMergeAfter] = useState(true);
  const [savedBatchAvailable, setSavedBatchAvailable] = useState(false);

  const [running, setRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const cancelRef = useRef(false);
  const episodesRef = useRef<BatchEpisode[]>(episodes);
  episodesRef.current = episodes;

  useEffect(() => {
    if (!window.ttsApi) return;
    void window.ttsApi
      .loadBatchCheckpoint()
      .then((ckpt) => {
        if (!ckpt || ckpt.episodes.length === 0) return;
        const unfinished = ckpt.episodes.some((e) => e.exportStatus !== 'done');
        if (initialFiles.length === 0 && unfinished) {
          setEpisodes(ckpt.episodes);
          setOutputDir(ckpt.outputDir || '');
          setSourceLang(ckpt.sourceLang || 'auto');
          setWhisperModel(ckpt.whisperModel || defaultWhisper);
          setTranslator(ckpt.translator || defaultEngine);
          setVoice(ckpt.voice || defaultVoice);
          setAutoFit(ckpt.autoFit);
          setAutoDetectSpeakers(ckpt.autoDetectSpeakers);
          setLipSyncStrict(ckpt.lipSyncStrict);
          setIsolateBgm(ckpt.isolateBgm);
          setMergeAfter(ckpt.mergeAfter);
          setStatusMessage(
            `បានស្ដារ Batch ចាស់ (${ckpt.episodes.filter((e) => e.exportStatus === 'done').length}/${ckpt.episodes.length} ភាគរួចរាល់) — ចុច Dub All ដើម្បីបន្ត!`
          );
        } else if (unfinished) {
          setSavedBatchAvailable(true);
        }
      })
      .catch(() => undefined);
  }, []);

  const persistCheckpoint = (nextEps: BatchEpisode[], mergedOutputPath?: string) => {
    if (!window.ttsApi || nextEps.length === 0) return;
    void window.ttsApi
      .saveBatchCheckpoint({
        updatedAt: new Date().toISOString(),
        outputDir,
        sourceLang,
        whisperModel,
        translator,
        voice,
        autoFit,
        autoDetectSpeakers,
        lipSyncStrict,
        isolateBgm,
        mergeAfter,
        mergedOutputPath,
        episodes: nextEps,
      })
      .catch(() => undefined);
  };

  const restoreSavedBatch = async () => {
    if (!window.ttsApi) return;
    const ckpt = await window.ttsApi.loadBatchCheckpoint();
    if (!ckpt) return;
    setEpisodes(ckpt.episodes);
    setOutputDir(ckpt.outputDir || '');
    setSourceLang(ckpt.sourceLang || 'auto');
    setWhisperModel(ckpt.whisperModel || defaultWhisper);
    setTranslator(ckpt.translator || defaultEngine);
    setVoice(ckpt.voice || defaultVoice);
    setAutoFit(ckpt.autoFit);
    setAutoDetectSpeakers(ckpt.autoDetectSpeakers);
    setLipSyncStrict(ckpt.lipSyncStrict);
    setIsolateBgm(ckpt.isolateBgm);
    setMergeAfter(ckpt.mergeAfter);
    setSavedBatchAvailable(false);
    setStatusMessage('បានផ្ទុកការងារ Batch ចាស់មកវិញរួចរាល់!');
  };

  const moveEpisode = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= episodes.length) return;
    setEpisodes((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      persistCheckpoint(next);
      return next;
    });
  };

  const khmerVoices = voices.filter((v) => v.locale.startsWith('km-'));
  const voiceList = khmerVoices.length > 0 ? khmerVoices : voices.slice(0, 20);

  const addFiles = async () => {
    if (!window.ttsApi) return;
    const files = await window.ttsApi.pickVideoFiles();
    if (files.length > 0) {
      setEpisodes((prev) => [...prev, ...files.map(makeEpisode)]);
    }
  };

  const importFolder = async () => {
    if (!window.ttsApi) return;
    const res = await window.ttsApi.pickFolderVideos();
    if (res && res.files.length > 0) {
      setEpisodes((prev) => [...prev, ...res.files.map(makeEpisode)]);
      if (!outputDir) {
        setOutputDir(`${res.folder}\\Dubbed_Output`);
      }
    }
  };

  const pickOutDir = async () => {
    if (!window.ttsApi) return;
    const dir = await window.ttsApi.pickDirectory();
    if (dir) setOutputDir(dir);
  };

  const updateEpisode = (id: string, patch: Partial<BatchEpisode>) => {
    setEpisodes((prev) => {
      const next = prev.map((ep) => (ep.id === id ? { ...ep, ...patch } : ep));
      episodesRef.current = next;
      return next;
    });
  };

  const translateBatchViaGeminiWeb = async (
    cues: DubCue[],
    epName: string
  ): Promise<DubCue[]> => {
    if (!window.ttsApi || cues.length === 0) return cues;
    const CHUNK = 200;
    const KHMER_DIGITS = '០១២៣៤៥៦៧៨៩';
    const normDigits = (s: string) =>
      s.replace(/[០-៩]/g, (c) => {
        const i = KHMER_DIGITS.indexOf(c);
        return i >= 0 ? String(i) : c;
      });
    const out = cues.map((c) => ({ ...c }));

    for (let start = 0; start < out.length; start += CHUNK) {
      if (cancelRef.current) break;
      const slice = out.slice(start, start + CHUNK);
      const lines = slice.map((cue, idx) => {
        const gNum = start + idx + 1;
        const dur = Math.max(0.4, cue.endSec - cue.startSec).toFixed(1);
        const gender = cue.detectedGender === 'Female' ? 'ស្រី' : 'ប្រុស';
        const src = (cue.sourceText || cue.translatedText).replace(/\s+/g, ' ').trim();
        return `[${gNum}] (${gender}, ${dur}s) ${src}`;
      });
      const prompt = [
        'អ្នកគឺជាអ្នកបកប្រែរឿងភាគអាជីព។ សូមបកប្រែប្រយោគខាងក្រោមទៅជា "ភាសាខ្មែរនិយាយធម្មជាតិ ច្បាស់ ស្តាប់ងាយយល់" សម្រាប់បញ្ចូលសំឡេងរឿង។',
        'តបត្រឡប់មកវិញ **តែបញ្ជីលេខទម្រង់ [លេខ] អត្ថបទខ្មែរ** ប៉ុណ្ណោះ៖',
        '',
        ...lines,
      ].join('\n');

      setStatusMessage(
        `${epName}: កំពុងបើក Gemini Web បកប្រែ (${start + 1}..${start + slice.length})...`
      );
      let sent = await window.ttsApi.geminiWebSendPrompt(prompt, true);
      while (sent.needsLogin && !cancelRef.current) {
        setStatusMessage(
          'សូម Login គណនី Google ក្នុងផ្ទាំង Gemini ដែលទើបបើក (កំពុងរង់ចាំ)...'
        );
        await new Promise((r) => setTimeout(r, 2500));
        sent = await window.ttsApi.geminiWebSendPrompt(prompt, true);
      }

      let replyText = '';
      for (let tick = 0; tick < 120 && !cancelRef.current; tick++) {
        await new Promise((r) => setTimeout(r, 1200));
        const poll = await window.ttsApi.geminiWebPollReply();
        if (poll.ready && poll.text) {
          replyText = poll.text;
          break;
        }
      }

      if (replyText) {
        const parsed = new Map<number, string>();
        for (const rawLine of normDigits(replyText).split(/\r?\n/)) {
          const m = rawLine
            .trim()
            .match(/^(?:[-*•]\s*)?(?:\*\*)?\[?(\d+)\]?(?:\*\*|[.)])?\s*[:：-]?\s*(.+)$/);
          if (m) {
            const idx = Number(m[1]);
            const val = m[2].replace(/^\((?:ប្រុស|ស្រី)[^)]*\)\s*/i, '').trim();
            if (idx >= 1 && idx <= out.length && val) {
              parsed.set(idx, val);
            }
          }
        }
        slice.forEach((cue, idx) => {
          const tr = parsed.get(start + idx + 1);
          if (tr) cue.translatedText = tr;
        });
      }
    }
    return out;
  };

  const handleLoadAllToMainStudio = async () => {
    if (!window.ttsApi || episodes.length === 0) return;
    if (episodes.length === 1) {
      onLoadEpisode(episodes[0].filePath, episodes[0].cues);
      onClose();
      return;
    }

    cancelRef.current = false;
    setRunning(true);
    try {
      const firstDir = episodes[0].filePath.replace(/[\\/][^\\/]+$/, '');
      const targetDir = outputDir || firstDir;
      const mergedOut = `${targetDir}\\Studio_Combined_${episodes.length}_Parts.mp4`;
      setStatusMessage(
        `កំពុងបញ្ចូលវីដេអូទាំង ${episodes.length} ភាគ ចូលផ្ទាំងធំតែមួយ...`
      );

      await window.ttsApi.mergeVideos(
        episodes.map((e) => e.filePath),
        mergedOut
      );
      if (cancelRef.current) return;

      // Concatenate any already-transcribed cues sequentially with exact episode durations
      const hasAnyCues = episodes.some((e) => e.cues && e.cues.length > 0);
      let combinedCues: DubCue[] | undefined;
      if (hasAnyCues) {
        combinedCues = [];
        let offsetSec = 0;
        for (const ep of episodes) {
          const probe = await window.ttsApi.probeMedia(ep.filePath);
          if (ep.cues && ep.cues.length > 0) {
            for (const c of ep.cues) {
              combinedCues.push({
                ...c,
                id: `${ep.id}-${c.id}`,
                index: combinedCues.length + 1,
                startSec: Number((c.startSec + offsetSec).toFixed(3)),
                endSec: Number((c.endSec + offsetSec).toFixed(3)),
              });
            }
          }
          offsetSec += probe.durationSec || 0;
        }
      }

      onLoadEpisode(mergedOut, combinedCues);
      onClose();
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : 'Failed to combine episodes into Studio.'
      );
    } finally {
      setRunning(false);
    }
  };

  const handleRunBatch = async () => {
    if (!window.ttsApi || episodesRef.current.length === 0) return;

    let targetOutDir = outputDir;
    if (!targetOutDir) {
      const firstDir = episodesRef.current[0].filePath.replace(/[\\/][^\\/]+$/, '');
      targetOutDir = `${firstDir}\\Dubbed_Output`;
      setOutputDir(targetOutDir);
    }

    cancelRef.current = false;
    setRunning(true);
    const exportedPaths: string[] = [];

    try {
      const snapshot = [...episodesRef.current];
      for (let i = 0; i < snapshot.length; i++) {
        if (cancelRef.current) break;
        const ep = episodesRef.current[i] ?? snapshot[i];

        if (ep.exportStatus === 'done' && ep.outputPath) {
          exportedPaths.push(ep.outputPath);
          setStatusMessage(
            `រំលងភាគដែលរួចរាល់ ${i + 1}/${snapshot.length}: ${ep.fileName}`
          );
          continue;
        }

        setStatusMessage(
          `Processing ${i + 1}/${snapshot.length}: ${ep.fileName}`
        );

        try {
          let cues: DubCue[] = ep.cues ? [...ep.cues] : [];

          // 1. Transcribe (resume cleanly if already done)
          if (ep.sttStatus !== 'done' || cues.length === 0) {
            updateEpisode(ep.id, { sttStatus: 'running', error: undefined });
            cues = await window.ttsApi.transcribeVideo({
              videoPath: ep.filePath,
              sourceLang,
              modelSize: whisperModel,
              autoDetectSpeakers,
              lipSyncAlign: lipSyncStrict,
            });
            updateEpisode(ep.id, { sttStatus: 'done', cues });
            persistCheckpoint(episodesRef.current);
          }
          if (cancelRef.current) break;

          // 2. Translate (resume cleanly if already done)
          const needsTranslate =
            ep.tlStatus !== 'done' ||
            cues.some((c) => !(c.translatedText || '').trim() && (c.sourceText || '').trim());
          if (needsTranslate) {
            updateEpisode(ep.id, { tlStatus: 'running', error: undefined });
            if (cues.length > 0) {
              if (translator === 'gemini-web') {
                cues = await translateBatchViaGeminiWeb(cues, ep.fileName);
              } else {
                const translated = await window.ttsApi.translateCues({
                  cues: cues.map((c) => ({
                    id: c.id,
                    text: c.sourceText,
                    durationSec: Math.max(0.4, c.endSec - c.startSec),
                    genderHint: c.detectedGender,
                  })),
                  sourceLang,
                  targetLang: 'Khmer',
                  engine: translator,
                });
                const map = new Map(translated.map((t) => [t.id, t]));
                cues = cues.map((c) => ({
                  ...c,
                  voice: autoDetectSpeakers ? c.voice : voice,
                  translatedText: map.get(c.id)?.translatedText ?? c.sourceText,
                }));
              }
            }
            updateEpisode(ep.id, { tlStatus: 'done', cues });
            persistCheckpoint(episodesRef.current);
          }
          if (cancelRef.current) break;

          // 3. Voice Synthesis (generate missing/failed cues only so 0 sentences remain silent)
          const missingVoices = cues.filter(
            (c) => !c.audioPath && (c.translatedText || c.sourceText).trim().length > 0
          );
          if (ep.voiceStatus !== 'done' || missingVoices.length > 0) {
            updateEpisode(ep.id, { voiceStatus: 'running', error: undefined });
            const targets = missingVoices.length > 0 && ep.cues ? missingVoices : cues;
            const synthesized = await window.ttsApi.synthesizeCuesBatch(
              targets,
              autoFit,
              lipSyncStrict
            );
            const synthMap = new Map(synthesized.map((s) => [s.id, s]));
            cues = cues.map((c) => synthMap.get(c.id) ?? c);
            updateEpisode(ep.id, { voiceStatus: 'done', cues });
            persistCheckpoint(episodesRef.current);
          }
          if (cancelRef.current) break;

          // 4. Export MP4 (preserving source/high quality by default unless user configured lower)
          updateEpisode(ep.id, { exportStatus: 'running', error: undefined });
          const baseName = ep.fileName.replace(/\.[^.]+$/, '');
          const outFile = `${targetOutDir}\\${baseName}_KhmerDub.mp4`;
          await window.ttsApi.exportDubbedVideo({
            videoPath: ep.filePath,
            outputPath: outFile,
            cues,
            overlays: {
              ...overlays,
              isolateBgm,
              exportQuality: overlays.exportQuality ?? 'high',
            },
          });
          exportedPaths.push(outFile);
          updateEpisode(ep.id, {
            exportStatus: 'done',
            outputPath: outFile,
            cues,
          });
          persistCheckpoint(episodesRef.current);
        } catch (err) {
          updateEpisode(ep.id, {
            sttStatus: ep.sttStatus === 'running' ? 'error' : ep.sttStatus,
            tlStatus: ep.tlStatus === 'running' ? 'error' : ep.tlStatus,
            voiceStatus: ep.voiceStatus === 'running' ? 'error' : ep.voiceStatus,
            exportStatus: 'error',
            error: err instanceof Error ? err.message : String(err),
          });
          persistCheckpoint(episodesRef.current);
        }
      }

      if (!cancelRef.current && mergeAfter && exportedPaths.length > 1) {
        setStatusMessage(
          `កំពុងបញ្ចូលទាំង ${exportedPaths.length} ភាគជាវីដេអូតែមួយ...`
        );
        const mergedPath = `${targetOutDir}\\Merged_Full_Movie.mp4`;
        await window.ttsApi.mergeVideos(exportedPaths, mergedPath);
        persistCheckpoint(episodesRef.current, mergedPath);
        setStatusMessage(`រួចរាល់ 100%! បានបញ្ចូលជាវីដេអូតែមួយ៖ ${mergedPath}`);
      } else {
        setStatusMessage(
          cancelRef.current
            ? 'បានផ្អាកការងារ — ទិន្នន័យត្រូវបានរក្សាទុក អាចចុច Dub All ដើម្បីបន្តពីភាគដែលនៅសល់!'
            : `Completed ${exportedPaths.length}/${snapshot.length} episode(s).`
        );
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border p-5 shadow-2xl"
      >
        <CyberNeuralBg contained />
        {/* Header */}
        <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                BATCH DUBBER — {episodes.length} Episodes
              </h2>
              <p className="text-[11px] text-slate-400">
                បករឿងម្តងច្រើនភាគដោយស្វ័យប្រវត្តិ (Transcribe → Translate → Voice → Export MP4 & Merge)
              </p>
            </div>
          </div>
          <button
            disabled={running}
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <button
            disabled={running}
            onClick={() => void addFiles()}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5 text-cyan-400" />
            Add Videos
          </button>
          <button
            disabled={running}
            onClick={() => void importFolder()}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            <FolderOpen className="h-3.5 w-3.5 text-indigo-400" />
            Import Folder
          </button>
          <button
            disabled={running}
            onClick={() => {
              setEpisodes([]);
              void window.ttsApi?.clearBatchCheckpoint();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 font-medium text-rose-300 hover:bg-slate-700 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All
          </button>
          {savedBatchAvailable && (
            <button
              disabled={running}
              onClick={() => void restoreSavedBatch()}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-3 py-1.5 font-medium text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              បន្ត Batch ចាស់
            </button>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={isolateBgm}
                onChange={(e) => setIsolateBgm(e.target.checked)}
                className="accent-cyan-400"
              />
              Isolate BGM
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={autoDetectSpeakers}
                onChange={(e) => setAutoDetectSpeakers(e.target.checked)}
                className="accent-pink-400"
              />
              AI ប្រុស/ស្រី
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={lipSyncStrict}
                onChange={(e) => setLipSyncStrict(e.target.checked)}
                className="accent-emerald-400"
              />
              Lip-Sync
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={autoFit}
                onChange={(e) => setAutoFit(e.target.checked)}
                className="accent-cyan-400"
              />
              Auto-Fit Speed
            </label>
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={mergeAfter}
                onChange={(e) => setMergeAfter(e.target.checked)}
                className="accent-cyan-400"
              />
              Merge Episodes
            </label>
          </div>
        </div>

        {/* Pipeline Settings */}
        <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs sm:grid-cols-5">
          <select
            value={sourceLang}
            onChange={(e) => setSourceLang(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-100"
          >
            <option value="auto">Src: Auto Detect</option>
            <option value="zh">Chinese (zh)</option>
            <option value="en">English (en)</option>
            <option value="th">Thai (th)</option>
            <option value="vi">Vietnamese (vi)</option>
            <option value="ja">Japanese (ja)</option>
            <option value="ko">Korean (ko)</option>
          </select>

          <select
            value={whisperModel}
            onChange={(e) =>
              setWhisperModel(e.target.value as WhisperModelSize)
            }
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-100"
          >
            <option value="tiny">STT: Whisper Tiny</option>
            <option value="base">STT: Whisper Base</option>
            <option value="small">STT: Whisper Small</option>
            <option value="medium">STT: Whisper Medium</option>
          </select>

          <select
            value={translator}
            onChange={(e) => setTranslator(e.target.value as TranslatorEngine)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-100"
          >
            <option value="gemini-web">TL: Gemini Web (ច្បាស់ • ឥតគិតថ្លៃ)</option>
            <option value="free-google">TL: Free Google</option>
            <option value="gemini">TL: Gemini AI (API Key)</option>
            <option value="openai-compatible">TL: OpenAI/Ollama</option>
          </select>

          <select
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-100"
          >
            {voiceList.map((v) => (
              <option key={v.shortName} value={v.shortName}>
                {v.shortName}
              </option>
            ))}
          </select>

          <button
            onClick={() => void pickOutDir()}
            className="truncate rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-left text-slate-300 hover:border-cyan-400"
            title={outputDir || 'Pick Output Folder'}
          >
            Out: {outputDir ? outputDir.split(/[\\/]/).pop() : 'Auto Folder'}
          </button>
        </div>

        {/* Episodes Table */}
        <div className="flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60">
          {episodes.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No episodes queued. Click "Add Videos" or "Import Folder".
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-900 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Episode / Video</th>
                  <th className="px-3 py-2">1. Transcribe</th>
                  <th className="px-3 py-2">2. Translate</th>
                  <th className="px-3 py-2">3. Voice</th>
                  <th className="px-3 py-2">4. Export</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {episodes.map((ep, idx) => (
                  <tr key={ep.id} className="hover:bg-slate-900/50">
                    <td className="px-3 py-2 text-slate-400">#{idx + 1}</td>
                    <td className="max-w-xs px-3 py-2">
                      <div className="truncate font-medium text-slate-200">
                        {ep.fileName}
                      </div>
                      {ep.error && (
                        <div className="truncate text-[10px] text-rose-400">
                          {ep.error}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={ep.sttStatus} />
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={ep.tlStatus} />
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={ep.voiceStatus} />
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={ep.exportStatus} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1">
                        <button
                          disabled={running || idx === 0}
                          onClick={() => moveEpisode(idx, -1)}
                          className="rounded bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                          title="រំកិលឡើងលើ"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          disabled={running || idx === episodes.length - 1}
                          onClick={() => moveEpisode(idx, 1)}
                          className="rounded bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                          title="រំកិលចុះក្រោម"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          disabled={running}
                          onClick={() => {
                            onLoadEpisode(ep.filePath, ep.cues);
                            onClose();
                          }}
                          className="rounded bg-slate-800 px-2 py-1 text-[11px] text-cyan-300 hover:bg-slate-700 disabled:opacity-40"
                        >
                          Load
                        </button>
                        <button
                          disabled={running}
                          onClick={() =>
                            setEpisodes((prev) => {
                              const next = prev.filter((item) => item.id !== ep.id);
                              persistCheckpoint(next);
                              return next;
                            })
                          }
                          className="rounded bg-slate-800 px-2 py-1 text-[11px] text-rose-300 hover:bg-slate-700 disabled:opacity-40"
                        >
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
          <span className="text-slate-400">{statusMessage}</span>
          <div className="flex flex-wrap gap-2">
            {running ? (
              <button
                onClick={() => {
                  cancelRef.current = true;
                  void window.ttsApi?.cancelAllJobs();
                  setStatusMessage('បានបោះបង់ (Cancelled by user).');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 font-semibold text-white hover:bg-rose-400"
              >
                <Square className="h-3.5 w-3.5" />
                បោះបង់ (Cancel)
              </button>
            ) : (
              <>
                <button
                  disabled={episodes.length === 0}
                  onClick={() => void handleLoadAllToMainStudio()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-4 py-2 font-semibold text-indigo-100 hover:bg-indigo-500/30 disabled:opacity-40"
                  title="បញ្ចូលគ្រប់ភាគទាំងអស់ចូលផ្ទាំងធំតែមួយ ដើម្បីប្រើ Gemini Web បកប្រែ & Clone សំឡេង"
                >
                  <Layers className="h-3.5 w-3.5 text-cyan-300" />
                  ដាក់ចូលទាំងអស់ទៅផ្ទាំងធំ ({episodes.length})
                </button>
                <button
                  disabled={episodes.length === 0}
                  onClick={() => void handleRunBatch()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-indigo-500 px-4 py-2 font-semibold text-slate-950 hover:brightness-110 disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5" />
                  Dub All ({episodes.length} Episodes)
                </button>
              </>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
