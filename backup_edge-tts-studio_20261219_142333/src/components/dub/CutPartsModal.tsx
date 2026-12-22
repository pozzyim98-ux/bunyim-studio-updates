import { useState } from 'react';
import { motion } from 'framer-motion';
import { FolderOpen, Layers, Loader2, Scissors, X } from 'lucide-react';
import { CyberNeuralBg } from '../CyberNeuralBg';
import type { MediaProbeInfo } from '../../../electron/types';

interface CutPartsModalProps {
  initialVideoPath?: string | null;
  onClose: () => void;
  onSendToBatch: (partFiles: string[]) => void;
}

const PRESETS = [
  { label: '30s', sec: 30 },
  { label: '60s (Shorts)', sec: 60 },
  { label: '90s (Reels)', sec: 90 },
  { label: '2m', sec: 120 },
  { label: '3m', sec: 180 },
];

export function CutPartsModal({
  initialVideoPath,
  onClose,
  onSendToBatch,
}: CutPartsModalProps) {
  const [videoPath, setVideoPath] = useState(initialVideoPath ?? '');
  const [probe, setProbe] = useState<MediaProbeInfo | null>(null);
  const [secondsPerPart, setSecondsPerPart] = useState(60);
  const [startPart, setStartPart] = useState(1);
  const [endPart, setEndPart] = useState(1);
  const [outputDir, setOutputDir] = useState('');
  const [slicing, setSlicing] = useState(false);
  const [createdParts, setCreatedParts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const inspectVideo = async (filePath: string) => {
    if (!window.ttsApi) return;
    setVideoPath(filePath);
    setCreatedParts([]);
    setError(null);
    const info = await window.ttsApi.probeMedia(filePath);
    setProbe(info);
    const estTotal = Math.max(1, Math.ceil(info.durationSec / secondsPerPart));
    setStartPart(1);
    setEndPart(estTotal);
    const folder = filePath.replace(/\.[^.]+$/, '') + '_Parts';
    setOutputDir(folder);
  };

  const handleBrowseVideo = async () => {
    if (!window.ttsApi) return;
    const picked = await window.ttsApi.pickVideoFile();
    if (picked) await inspectVideo(picked);
  };

  const handleBrowseOut = async () => {
    if (!window.ttsApi) return;
    const dir = await window.ttsApi.pickDirectory();
    if (dir) setOutputDir(dir);
  };

  const handlePreset = (sec: number) => {
    setSecondsPerPart(sec);
    if (probe) {
      const total = Math.max(1, Math.ceil(probe.durationSec / sec));
      setEndPart(total);
    }
  };

  const handleSlice = async () => {
    if (!window.ttsApi || !videoPath || !outputDir) return;
    setSlicing(true);
    setError(null);
    try {
      const files = await window.ttsApi.cutVideoParts({
        videoPath,
        outputDir,
        secondsPerPart,
        startPart,
        endPart,
      });
      setCreatedParts(files);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSlicing(false);
    }
  };

  const totalPartsEstimate = probe
    ? Math.max(1, Math.ceil(probe.durationSec / secondsPerPart))
    : 1;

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
            <Scissors className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                CUT PARTS / កាត់វីដេអូជាភាគខ្លីៗ
              </h2>
              <p className="text-[11px] text-slate-400">
                Fast lossless slicing (-c copy) ready for Reels & Batch Dubbing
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

          {/* Source Video */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-slate-300">SOURCE VIDEO</span>
              <button
                onClick={() => void handleBrowseVideo()}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-cyan-300 hover:bg-slate-700"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Browse Video...
              </button>
            </div>
            <div className="truncate font-mono text-[11px] text-slate-400">
              {videoPath || 'No video selected'}
            </div>
            {probe && (
              <div className="mt-1 text-[11px] text-emerald-300">
                Duration: {Math.floor(probe.durationSec / 60)}m{' '}
                {Math.round(probe.durationSec % 60)}s • {probe.width}x
                {probe.height} • Est. {totalPartsEstimate} parts
              </div>
            )}
          </div>

          {/* Slice Config */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-300">Seconds per Part:</span>
              <input
                type="number"
                min={5}
                max={3600}
                value={secondsPerPart}
                onChange={(e) => handlePreset(Math.max(5, Number(e.target.value)))}
                className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
              />
              {PRESETS.map((p) => (
                <button
                  key={p.sec}
                  onClick={() => handlePreset(p.sec)}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    secondsPerPart === p.sec
                      ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-slate-300">
                Start Part:
                <input
                  type="number"
                  min={1}
                  max={totalPartsEstimate}
                  value={startPart}
                  onChange={(e) => setStartPart(Math.max(1, Number(e.target.value)))}
                  className="w-16 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                />
              </label>

              <label className="flex items-center gap-2 text-slate-300">
                End Part:
                <input
                  type="number"
                  min={startPart}
                  max={totalPartsEstimate}
                  value={endPart}
                  onChange={(e) =>
                    setEndPart(Math.max(startPart, Number(e.target.value)))
                  }
                  className="w-16 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                />
              </label>
            </div>
          </div>

          {/* Output Folder */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-semibold text-slate-300">
                OUTPUT FOLDER
              </span>
              <button
                onClick={() => void handleBrowseOut()}
                className="rounded-lg bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
              >
                Select Folder...
              </button>
            </div>
            <div className="truncate font-mono text-[11px] text-slate-400">
              {outputDir || 'Choose output folder'}
            </div>
          </div>

          {createdParts.length > 0 && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-emerald-200">
              Created {createdParts.length} sliced video parts!
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
          <div>
            {createdParts.length > 0 && (
              <button
                onClick={() => {
                  onSendToBatch(createdParts);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Layers className="h-4 w-4" />
                Load {createdParts.length} Parts into Batch Dubber
              </button>
            )}
          </div>

          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              Close
            </button>
            <button
              disabled={slicing || !videoPath || !outputDir}
              onClick={() => void handleSlice()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              {slicing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Slicing...
                </>
              ) : (
                <>
                  <Scissors className="h-3.5 w-3.5" />
                  Slice Video Now
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
