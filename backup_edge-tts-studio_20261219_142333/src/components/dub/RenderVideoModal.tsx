import { useState } from 'react';
import {
  CheckCircle2,
  Film,
  FolderOpen,
  Loader2,
  Play,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  ClonedVoiceProfile,
  DubCue,
  ExportQuality,
  RenderResolution,
  VideoOverlaySettings,
} from '../../../electron/types';

interface RenderVideoModalProps {
  videoPath: string;
  videoFileName: string;
  cues: DubCue[];
  overlays: VideoOverlaySettings;
  autoFit?: boolean;
  lipSyncStrict?: boolean;
  clonedProfiles?: ClonedVoiceProfile[];
  progressPct: number;
  progressText: string;
  onApplyUpdatedCues?: (cues: DubCue[]) => void;
  onUpdateOverlays: (patch: Partial<VideoOverlaySettings>) => void;
  onExportComplete: (outputPath: string) => void;
  onWatchVideo: (outputPath: string) => void;
  onClose: () => void;
}

const RESOLUTIONS: Array<{
  id: RenderResolution;
  label: string;
  hint: string;
}> = [
  { id: 'original', label: 'Original Source', hint: 'Keep source resolution' },
  { id: '480p', label: '480p SD', hint: 'Fastest render, small size' },
  { id: '720p', label: '720p HD', hint: 'Fast & sharp for social' },
  { id: '1080p', label: '1080p Full HD', hint: 'Crisp theater quality' },
  { id: '4k', label: '4K Ultra HD', hint: 'Maximum sharpness' },
];

const ASPECTS: Array<{
  id: VideoOverlaySettings['aspectRatio'];
  label: string;
}> = [
  { id: 'original', label: 'Original' },
  { id: '9:16', label: '9:16 Reels/TikTok' },
  { id: '16:9', label: '16:9 YouTube' },
  { id: '4:5', label: '4:5 Facebook Feed' },
  { id: '1:1', label: '1:1 Square' },
];

const EXPORT_QUALITIES: Array<{
  id: ExportQuality;
  label: string;
  hint: string;
}> = [
  { id: 'fast', label: 'Turbo Fast (លឿនបំផុត)', hint: 'លឿន 2x-4x • No B-Frame stall' },
  { id: 'compact', label: 'Fast + Small MB', hint: 'QuickSync GPU • ទំហំតូចល្មម' },
  { id: 'high', label: 'High Quality', hint: 'Max crisp bitrate' },
];

export function RenderVideoModal({
  videoPath,
  videoFileName,
  cues,
  overlays,
  autoFit = true,
  lipSyncStrict = true,
  clonedProfiles = [],
  progressPct,
  progressText,
  onApplyUpdatedCues,
  onUpdateOverlays,
  onExportComplete,
  onWatchVideo,
  onClose,
}: RenderVideoModalProps) {
  const [resolution, setResolution] = useState<RenderResolution>(
    overlays.renderResolution ?? 'original'
  );
  const [aspectRatio, setAspectRatio] = useState<
    VideoOverlaySettings['aspectRatio']
  >(overlays.aspectRatio);
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(
    overlays.burnSubtitles
  );
  const [keepOriginalAudio, setKeepOriginalAudio] = useState<boolean>(
    overlays.keepOriginalAudio
  );
  const [originalAudioVolume, setOriginalAudioVolume] = useState<number>(
    overlays.originalAudioVolume
  );
  const [isolateBgm, setIsolateBgm] = useState<boolean>(overlays.isolateBgm);
  const [duckOriginal, setDuckOriginal] = useState<boolean>(
    overlays.duckOriginalUnderSpeech
  );
  const [exportQuality, setExportQuality] = useState<ExportQuality>(
    overlays.exportQuality ?? 'compact'
  );
  const [outputPath, setOutputPath] = useState<string>('');
  const [rendering, setRendering] = useState(false);
  const [finishedPath, setFinishedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const readyAudioCount = cues.filter((c) => Boolean(c.audioPath)).length;
  const untranslatedCues = cues.filter((c) => {
    const src = c.sourceText.trim();
    const tr = c.translatedText.trim();
    if (!src) return false;
    return !tr || /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(tr);
  });

  const defaultOutName = () => {
    const stem = videoFileName.replace(/\.[^.]+$/, '') || 'dubbed-khmer';
    return `${stem}_khmer_${resolution}.mp4`;
  };

  const handleBrowseOutput = async () => {
    if (!window.ttsApi) return;
    const picked = await window.ttsApi.pickSaveVideoPath(defaultOutName());
    if (picked) setOutputPath(picked);
  };

  const handleStartRender = async () => {
    if (!window.ttsApi) return;
    setError(null);
    let targetPath = outputPath;
    if (!targetPath) {
      const picked = await window.ttsApi.pickSaveVideoPath(defaultOutName());
      if (!picked) return;
      targetPath = picked;
      setOutputPath(picked);
    }

    const nextPatch: Partial<VideoOverlaySettings> = {
      renderResolution: resolution,
      aspectRatio,
      burnSubtitles,
      keepOriginalAudio,
      originalAudioVolume,
      isolateBgm,
      duckOriginalUnderSpeech: duckOriginal,
      exportQuality,
    };
    onUpdateOverlays(nextPatch);

    setRendering(true);
    try {
      let workingCues = cues;

      // Pre-export completeness guard: translate any skipped/CJK-leftover lines cleanly before TTS
      const needTl = workingCues.filter((c) => {
        const src = c.sourceText.trim();
        const tr = c.translatedText.trim();
        return src && (!tr || /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(tr));
      });
      if (needTl.length > 0) {
        const tlRes = await window.ttsApi.translateCues({
          cues: needTl.map((c) => ({
            id: c.id,
            text: c.sourceText,
            durationSec: Math.max(0.4, c.endSec - c.startSec),
            genderHint: c.detectedGender,
          })),
          sourceLang: 'auto',
          targetLang: 'Khmer',
          engine: 'free-google',
          lipSync: lipSyncStrict,
        });
        const tlMap = new Map(tlRes.map((t) => [t.id, t.translatedText]));
        workingCues = workingCues.map((c) => {
          const fixed = tlMap.get(c.id);
          return fixed ? { ...c, translatedText: fixed, audioPath: undefined, status: 'idle' } : c;
        });
        onApplyUpdatedCues?.(workingCues);
      }

      const missingCues = workingCues.filter((c) => !c.audioPath && (c.translatedText || c.sourceText).trim().length > 0);
      if (missingCues.length > 0) {
        const updated = await window.ttsApi.synthesizeCuesBatch(
          missingCues,
          autoFit,
          lipSyncStrict,
          clonedProfiles
        );
        const updMap = new Map(updated.map((u) => [u.id, u]));
        workingCues = workingCues.map((c) => updMap.get(c.id) ?? c);
        onApplyUpdatedCues?.(workingCues);
      }

      const out = await window.ttsApi.exportDubbedVideo({
        videoPath,
        outputPath: targetPath,
        cues: workingCues,
        overlays: { ...overlays, ...nextPatch },
      });
      setFinishedPath(out);
      onExportComplete(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRendering(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
      <div className="modal-3d relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
              <Film className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Render Video Studio / ផលិតវីដេអូចេញ (MP4)
              </h2>
              <p className="text-[11px] text-slate-400">
                Supports unlimited long movies • {readyAudioCount}/{cues.length} voiced cues ready
              </p>
            </div>
          </div>
          <button
            disabled={rendering}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-5 text-xs">
          {untranslatedCues.length > 0 && (
            <div className="rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-[11px] text-amber-100">
              ⚠ រកឃើញ <b>{untranslatedCues.length}</b> ជួរដែលមិនទាន់បកប្រែ ឬនៅសល់អក្សរបរទេស — កម្មវិធីនឹងបកប្រែ + បង្កើតសំឡេងខ្មែរបំពេញឲ្យគ្រប់ 100% ដោយស្វ័យប្រវត្តិមុន Export!
            </div>
          )}

          {error && (
            <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-200">
              {error}
            </div>
          )}

          {finishedPath ? (
            <div className="space-y-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-5 text-center">
              <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-400" />
              <div>
                <div className="text-base font-bold text-white">
                  Render Complete! / ផលិតវីដេអូរួចរាល់!
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-emerald-200/80">
                  {finishedPath}
                </div>
              </div>
              <div className="flex flex-wrap justify-center gap-3 pt-1">
                <button
                  onClick={() => void window.ttsApi?.openPathInExplorer(finishedPath)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 font-semibold text-white hover:bg-slate-700"
                >
                  <FolderOpen className="h-4 w-4 text-amber-300" />
                  Open Folder / បើកទីតាំង
                </button>
                <button
                  onClick={() => {
                    onWatchVideo(finishedPath);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <Play className="h-4 w-4" />
                  Play Video / មើលវីដេអូ
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Resolution */}
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-200">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
                  Output Resolution / កម្រិតភាពច្បាស់
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {RESOLUTIONS.map((r) => (
                    <button
                      key={r.id}
                      disabled={rendering}
                      onClick={() => setResolution(r.id)}
                      className={`rounded-xl border px-2.5 py-2 text-left transition ${
                        resolution === r.id
                          ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <div className="font-semibold">{r.label}</div>
                      <div className="text-[10px] text-slate-400">{r.hint}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Aspect Ratio */}
              <div>
                <label className="mb-1.5 block font-semibold text-slate-200">
                  Aspect Ratio / ទំហំស៊ុមវីដេអូ
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {ASPECTS.map((a) => (
                    <button
                      key={a.id}
                      disabled={rendering}
                      onClick={() => setAspectRatio(a.id)}
                      className={`rounded-xl border px-2.5 py-2 text-center font-medium transition ${
                        aspectRatio === a.id
                          ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Render Speed & Compact Size */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <Zap className="h-3.5 w-3.5 text-amber-400" />
                    Speed & File Size / ល្បឿន & ទំហំ File (MP4)
                  </label>
                  <button
                    type="button"
                    disabled={rendering}
                    onClick={() => {
                      setResolution('original');
                      setAspectRatio('original');
                      setBurnSubtitles(false);
                      setExportQuality('fast');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 px-2.5 py-1 text-[10px] font-bold text-slate-950 hover:brightness-110 disabled:opacity-40"
                    title="Copy រូបភាពដើម លឿនបំផុតក្នុង ~20-40 វិនាទី (បើកប្រើពេលមិនចាំបាច់ Burn អក្សរ/Blur)"
                  >
                    <Zap className="h-3 w-3" />
                    ⚡ Ultra Speed (Copy រូបដើម • 30 វិនាទី)
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {EXPORT_QUALITIES.map((q) => (
                    <button
                      key={q.id}
                      disabled={rendering}
                      onClick={() => setExportQuality(q.id)}
                      className={`rounded-xl border px-2.5 py-2 text-left transition ${
                        exportQuality === q.id
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <div className="font-semibold">{q.label}</div>
                      <div className="text-[10px] text-slate-400">{q.hint}</div>
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-cyan-300/80">
                  💡 ជំនួយល្បឿន៖ បើបិទ Burn Subtitle ខ្មែរ (គ្មាន Blur/Logo/Flip) កម្មវិធីនឹង Copy រូបដើមចេញក្នុង ~30 វិនាទី! បើត្រូវការ Burn Subtitle / Blur សូមជ្រើស 720p HD + Turbo Fast ដើម្បី Render លឿន 2x-3x។
                </p>
              </div>

              {/* Original Sound Controls + Burn Subtitles */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-200">
                    <input
                      type="checkbox"
                      disabled={rendering}
                      checked={keepOriginalAudio}
                      onChange={(e) => setKeepOriginalAudio(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    {keepOriginalAudio ? (
                      <Volume2 className="h-3.5 w-3.5 text-cyan-400" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                    )}
                    Original Video Audio / សំឡេងដើមវីដេអូ ({keepOriginalAudio ? `${originalAudioVolume}%` : 'Muted 0%'})
                  </label>
                  <div className="flex items-center gap-1 text-[10px]">
                    <button
                      disabled={rendering}
                      onClick={() => {
                        setKeepOriginalAudio(false);
                        setOriginalAudioVolume(0);
                      }}
                      className={`rounded px-2 py-0.5 font-medium ${
                        !keepOriginalAudio
                          ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/50'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      បិទសំឡេងដើម (0%)
                    </button>
                    {[20, 35, 65].map((v) => (
                      <button
                        key={v}
                        disabled={rendering}
                        onClick={() => {
                          setKeepOriginalAudio(true);
                          setOriginalAudioVolume(v);
                        }}
                        className={`rounded px-2 py-0.5 font-medium ${
                          keepOriginalAudio && originalAudioVolume === v
                            ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {v}%
                      </button>
                    ))}
                  </div>
                </div>

                {keepOriginalAudio && (
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={rendering}
                    value={originalAudioVolume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setOriginalAudioVolume(val);
                      if (val === 0) setKeepOriginalAudio(false);
                    }}
                    className="h-1.5 w-full cursor-pointer accent-cyan-400"
                  />
                )}

                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-[11px] text-slate-200">
                    <span>
                      Burn Subtitle ខ្មែរ{' '}
                      <span className="text-[9px] text-emerald-400/80">
                        (OFF = Turbo Copy)
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      disabled={rendering}
                      checked={burnSubtitles}
                      onChange={(e) => setBurnSubtitles(e.target.checked)}
                      className="accent-emerald-400"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-[11px] text-slate-200">
                    <span>Remove Vocal (Keep BGM)</span>
                    <input
                      type="checkbox"
                      disabled={rendering || !keepOriginalAudio}
                      checked={isolateBgm && keepOriginalAudio}
                      onChange={(e) => setIsolateBgm(e.target.checked)}
                      className="accent-fuchsia-400 disabled:opacity-40"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-[11px] text-slate-200">
                    <span>Auto-Duck Under Voice</span>
                    <input
                      type="checkbox"
                      disabled={rendering || !keepOriginalAudio}
                      checked={duckOriginal && keepOriginalAudio}
                      onChange={(e) => setDuckOriginal(e.target.checked)}
                      className="accent-cyan-400 disabled:opacity-40"
                    />
                  </label>
                </div>
              </div>

              {(overlays.coverEnabled && overlays.coverImagePath) ||
              (overlays.promoEnabled && overlays.promoVideoPath) ? (
                <div className="space-y-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                  {overlays.coverEnabled && overlays.coverImagePath && (
                    <div>
                      Cover Thumbnail៖ <b>{overlays.coverImagePath.split(/[\\/]/).pop()}</b>
                      {(overlays.coverIntroSec ?? 0) > 0
                        ? ` (+ ${overlays.coverIntroSec}s Intro)`
                        : ` (${overlays.coverAspect ?? aspectRatio})`}
                    </div>
                  )}
                  {overlays.promoEnabled && overlays.promoVideoPath && (
                    <div>
                      Promotional Video៖ <b>{overlays.promoVideoPath.split(/[\\/]/).pop()}</b> (
                      {overlays.promoPlacement === 'end'
                        ? 'ចុងរឿង'
                        : overlays.promoPlacement === 'both'
                          ? 'ទាំងដើម & ចុងរឿង'
                          : 'ដើមរឿង'}
                      {(overlays.promoDurationSec ?? 0) > 0
                        ? ` • ${overlays.promoDurationSec}s`
                        : ' • ពេញ Clip'}
                      )
                    </div>
                  )}
                </div>
              ) : null}

              {/* Output File Destination */}
              <div>
                <label className="mb-1 block font-semibold text-slate-200">
                  Destination MP4 Path
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={outputPath}
                    placeholder={`Auto prompt or choose: ${defaultOutName()}`}
                    className="flex-1 truncate rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-300 outline-none"
                  />
                  <button
                    disabled={rendering}
                    onClick={() => void handleBrowseOutput()}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    Choose...
                  </button>
                </div>
              </div>

              {/* Render Progress */}
              {rendering && (
                <div className="space-y-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3">
                  <div className="flex items-center justify-between text-cyan-200">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {progressText || 'Rendering dubbed video...'}
                    </span>
                    <span className="font-mono">{Math.round(progressPct)}%</span>
                  </div>
                  <div className="h-3.5 overflow-hidden rounded-full border border-slate-700/70 bg-slate-950 p-[2px] shadow-[inset_0_2px_6px_rgba(0,0,0,0.9)]">
                    <div
                      className="hud-bar-3d h-full rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-emerald-400 transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 px-5 py-3">
          {rendering ? (
            <button
              onClick={() => {
                void window.ttsApi?.cancelAllJobs();
                setError('ការ Render ត្រូវបានបោះបង់ (Cancelled).');
                setRendering(false);
              }}
              className="rounded-lg bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
            >
              បោះបង់ (Cancel Render)
            </button>
          ) : (
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              {finishedPath ? 'Close' : 'Cancel'}
            </button>
          )}
          {!finishedPath && (
            <button
              disabled={rendering || !videoPath}
              onClick={() => void handleStartRender()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
            >
              {rendering ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {rendering ? 'Rendering MP4...' : 'Start Render Video'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
