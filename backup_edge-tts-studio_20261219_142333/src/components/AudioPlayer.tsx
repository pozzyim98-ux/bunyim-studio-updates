import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Download, FileText, Pause, Play, RotateCcw, Volume2 } from 'lucide-react';
import type { TtsSynthesizeResult } from '../../electron/types';

interface AudioPlayerProps {
  result: TtsSynthesizeResult;
  onSaveAudio: (result: TtsSynthesizeResult) => void;
  onSaveSrt: (result: TtsSynthesizeResult) => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function AudioPlayer({
  result,
  onSaveAudio,
  onSaveSrt,
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const audioSrc = useMemo(
    () => `data:${result.mimeType};base64,${result.audioBase64}`,
    [result.audioBase64, result.mimeType]
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    setCurrentTime(0);
    setDuration(0);
    audio.load();
    void audio
      .play()
      .then(() => setIsPlaying(true))
      .catch(() => setIsPlaying(false));
  }, [audioSrc]);

  const togglePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().then(() => setIsPlaying(true));
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const restartPlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    void audio.play().then(() => setIsPlaying(true));
  };

  const handleSeek = (value: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = value;
    setCurrentTime(value);
  };

  const barHeights = [0.45, 0.85, 0.6, 1, 0.7, 0.9, 0.5, 0.8, 0.65, 0.95, 0.55, 0.75];

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="rounded-2xl border border-cyan-500/30 bg-slate-900/90 p-4 shadow-lg shadow-cyan-950/30"
    >
      <audio
        ref={audioRef}
        src={audioSrc}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onEnded={() => setIsPlaying(false)}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.94 }}
            onClick={togglePlayback}
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 shadow-md shadow-cyan-500/25 transition hover:brightness-110"
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
          </motion.button>

          <button
            onClick={restartPlayback}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 text-slate-300 transition hover:border-slate-600 hover:text-white"
            title="Replay"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Volume2 className="h-4 w-4 text-cyan-400" />
              <span>{result.voice}</span>
              <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[11px] font-medium uppercase text-cyan-300">
                {result.format}
              </span>
            </div>
            <div className="text-xs text-slate-400">
              {formatTime(currentTime)} / {formatTime(duration)}
            </div>
          </div>
        </div>

        {/* Animated Equalizer */}
        <div className="flex h-8 items-end gap-1 px-2">
          {barHeights.map((base, idx) => (
            <motion.span
              key={idx}
              className="w-1 rounded-full bg-gradient-to-t from-cyan-500 to-indigo-400"
              animate={
                isPlaying
                  ? {
                      height: [
                        `${Math.round(base * 12)}px`,
                        `${Math.round(base * 28)}px`,
                        `${Math.round(base * 10)}px`,
                      ],
                    }
                  : { height: '6px' }
              }
              transition={
                isPlaying
                  ? {
                      duration: 0.55 + (idx % 4) * 0.12,
                      repeat: Infinity,
                      repeatType: 'reverse',
                      ease: 'easeInOut',
                    }
                  : { duration: 0.2 }
              }
            />
          ))}
        </div>
      </div>

      {/* Progress Scrubber */}
      <div className="mt-3">
        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.05}
          value={Math.min(currentTime, duration || 1)}
          onChange={(e) => handleSeek(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-cyan-400"
        />
      </div>

      {/* Export Buttons */}
      <div className="mt-3 flex flex-wrap gap-2">
        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={() => onSaveAudio(result)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 ring-1 ring-slate-700 transition hover:bg-slate-700 hover:ring-cyan-500/40"
        >
          <Download className="h-3.5 w-3.5 text-cyan-400" />
          Save {result.format.toUpperCase()}
        </motion.button>

        {result.srtContent.trim().length > 0 && (
          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => onSaveSrt(result)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 ring-1 ring-slate-700 transition hover:bg-slate-700 hover:ring-indigo-400/40"
          >
            <FileText className="h-3.5 w-3.5 text-indigo-400" />
            Save SRT Subtitles
          </motion.button>
        )}
      </div>
    </motion.div>
  );
}
