import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  AudioLines,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Languages,
  Layers,
  Loader2,
  Maximize2,
  Mic2,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScanText,
  Scissors,
  Sliders,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Type,
  Upload,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppSettings,
  ClonedVoiceProfile,
  DubCue,
  EdgeVoice,
  JobCheckpointRecord,
  MediaProbeInfo,
  OverlayPreset,
  SubtitleStyleConfig,
  SystemStats,
  TranslatorEngine,
  VideoOverlaySettings,
  WhisperModelSize,
} from '../../../electron/types';
import {
  cuesToSrt,
  decodeSubtitleArrayBuffer,
  DEFAULT_OVERLAY_SETTINGS,
  formatShortTime,
  localMediaUrl,
  parseSrtToCues,
} from '../../utils/srt';
import { BatchDubberModal } from './BatchDubberModal';
import { CoverImageModal } from './CoverImageModal';
import { CyberNeuralBg } from '../CyberNeuralBg';
import { CutPartsModal } from './CutPartsModal';
import { GeminiWebModal } from './GeminiWebModal';
import { PresetModal } from './PresetModal';
import { RecapModal } from './RecapModal';
import { RenderVideoModal } from './RenderVideoModal';
import {
  DEFAULT_SUBTITLE_STYLE,
  SubtitleStyleModal,
} from './SubtitleStyleModal';
import { VoiceCloneModal } from './VoiceCloneModal';
import { HUMAN_VOICE_PERSONAS } from '../../../electron/voicePersonas';
import { translateCuesViaGeminiWebInline } from '../../utils/geminiTranslation';

type ToolTab = 'audio' | 'blur' | 'text' | 'subtitles' | 'color' | 'media';

function buildPreviewSubtitleStyle(
  overlays: VideoOverlaySettings,
  scale: number
) {
  const s = overlays.subtitleStyle;
  const color = s?.primaryColor || overlays.subtitleColor;
  const fontSize = Math.max(
    13,
    Math.round((s?.fontSize ?? overlays.subtitleFontSize) * scale)
  );
  const bgHex = (s?.backColor || '#000000').replace('#', '');
  const r = parseInt(bgHex.slice(0, 2) || '00', 16) || 0;
  const g = parseInt(bgHex.slice(2, 4) || '00', 16) || 0;
  const b = parseInt(bgHex.slice(4, 6) || '00', 16) || 0;
  const alpha = s ? Math.max(0, Math.min(1, s.backOpacity / 100)) : 0.65;
  const outlineCol = s?.outlineColor || '#000000';
  const outlineW = s?.outlineWidth ?? 2;
  return {
    color,
    fontSize: `${fontSize}px`,
    fontFamily: `"${s?.fontFamily || 'Khmer OS Siemreap'}", "Khmer OS Siemreap", sans-serif`,
    fontWeight: s?.bold === false ? 400 : 700,
    backgroundColor: `rgba(${r}, ${g}, ${b}, ${alpha})`,
    textShadow: `0 0 ${outlineW * 1.4}px ${outlineCol}, 1px 1px ${Math.max(1, (s?.shadowDepth ?? 1.5) * 2)}px ${outlineCol}`,
    bottom: `${Math.max(6, Math.round((s?.marginBottom ?? overlays.subtitleMarginBottom) * (scale * 0.6)))}px`,
  };
}

interface DubbingStudioProps {
  voices: EdgeVoice[];
  settings: AppSettings;
  onNotify: (msg: string) => void;
  onError: (msg: string | null) => void;
  onOpenInCapCut?: (payload: {
    videoPath: string | null;
    cues: DubCue[];
    overlays: VideoOverlaySettings;
    bgmAudioPath: string | null;
  }) => void;
}

export function DubbingStudio({
  voices,
  settings,
  onNotify,
  onError,
  onOpenInCapCut,
}: DubbingStudioProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fullVideoRef = useRef<HTMLVideoElement | null>(null);
  const srtFileInputRef = useRef<HTMLInputElement | null>(null);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const playerViewportRef = useRef<HTMLDivElement | null>(null);
  const fullViewportRef = useRef<HTMLDivElement | null>(null);
  const cueAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const lastPlayedCueIdRef = useRef<string | null>(null);
  const lastTimeSyncRef = useRef<number>(0);
  const audioDataCacheRef = useRef<Map<string, string>>(new Map());
  const cancelRequestedRef = useRef(false);
  const pendingAutoPlayRef = useRef(false);
  const autoFixedPathsRef = useRef<Set<string>>(new Set());
  const posterRequestSeqRef = useRef(0);
  const ttsLiveOffsetRef = useRef(0);
  const ttsLiveTotalRef = useRef(0);
  const [animTime, setAnimTime] = useState(0);
  const [resumeCandidate, setResumeCandidate] =
    useState<JobCheckpointRecord | null>(null);

  const [videoPath, setVideoPath] = useState<string | null>(null);
  const [previewVideoPath, setPreviewVideoPath] = useState<string | null>(null);
  const [posterPath, setPosterPath] = useState<string | null>(null);
  const [videoFrameReady, setVideoFrameReady] = useState(false);
  const [playerBoxSize, setPlayerBoxSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [fullBoxSize, setFullBoxSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [exportedVideoPath, setExportedVideoPath] = useState<string | null>(
    null
  );
  const [probe, setProbe] = useState<MediaProbeInfo | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBufferingPlay, setIsBufferingPlay] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [fullscreenPreview, setFullscreenPreview] = useState(false);
  const [isDraggingVideo, setIsDraggingVideo] = useState(false);

  // Panel Visibility Toggles (inspired by reference video)
  const [showSrtOverlay, setShowSrtOverlay] = useState(true);
  const [showTimeline, setShowTimeline] = useState(true);
  const [showSubTools, setShowSubTools] = useState(false);
  const [widePlayer, setWidePlayer] = useState(false);
  const [showQuickColor, setShowQuickColor] = useState(false);
  const [showDetailSliders, setShowDetailSliders] = useState(false);
  const [cuePage, setCuePage] = useState(0);
  const CUES_PER_PAGE = 50;

  const [sourceLang, setSourceLang] = useState('auto');
  const [whisperModel, setWhisperModel] = useState<WhisperModelSize>(
    settings.whisperModel
  );
  const [translator, setTranslator] = useState<TranslatorEngine>(
    settings.translatorEngine
  );
  const [defaultVoice, setDefaultVoice] = useState(settings.defaultVoice);
  const [autoFit, setAutoFit] = useState(true);
  const [autoDetectSpeakers, setAutoDetectSpeakers] = useState(true);
  const [lipSyncStrict, setLipSyncStrict] = useState(true);

  const [cues, setCues] = useState<DubCue[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [fxOpenCueId, setFxOpenCueId] = useState<string | null>(null);
  const [translatingCueId, setTranslatingCueId] = useState<string | null>(null);
  const [overlays, setOverlays] = useState<VideoOverlaySettings>(
    DEFAULT_OVERLAY_SETTINGS
  );
  const [activeToolTab, setActiveToolTab] = useState<ToolTab>('audio');

  const [busyTask, setBusyTask] = useState<string | null>(null);
  const busyTaskRef = useRef<string | null>(null);
  busyTaskRef.current = busyTask;

  useEffect(() => {
    if (!busyTask) {
      setProgressPct(0);
      setProgressText('');
    }
  }, [busyTask]);
  const [showCutModal, setShowCutModal] = useState(false);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchInitialFiles, setBatchInitialFiles] = useState<string[]>([]);
  const [showRecapModal, setShowRecapModal] = useState(false);
  const [clonedProfiles, setClonedProfiles] = useState<ClonedVoiceProfile[]>([]);
  const [showCloneModal, setShowCloneModal] = useState(false);
  const [showSubStyleModal, setShowSubStyleModal] = useState(false);
  const [showCoverModal, setShowCoverModal] = useState(false);
  const [showPresetModal, setShowPresetModal] = useState(false);
  const [presets, setPresets] = useState<OverlayPreset[]>([]);
  const [showRenderModal, setShowRenderModal] = useState(false);
  const [showGeminiWebModal, setShowGeminiWebModal] = useState(false);
  const [voiceGenModal, setVoiceGenModal] = useState<{
    done: number;
    total: number;
    ok: number;
    fail: number;
    running: boolean;
    label: string;
  } | null>(null);
  const [bgmAudioPath, setBgmAudioPath] = useState<string | null>(null);
  const [cloningCueId, setCloningCueId] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [oneClickStatus, setOneClickStatus] = useState<{
    status: 'idle' | 'running' | 'done' | 'error';
    stage: string;
    pct: number;
    error: string | null;
  }>({ status: 'idle', stage: '', pct: 0, error: null });
  const [systemStats, setSystemStats] = useState<SystemStats | null>(null);

  const khmerVoices = useMemo(() => {
    const km = voices.filter((v) => v.locale.startsWith('km-'));
    return km.length > 0 ? km : voices.slice(0, 30);
  }, [voices]);

  const activeCue = useMemo(
    () =>
      cues.find(
        (c) => currentTime >= c.startSec && currentTime <= c.endSec
      ) ?? null,
    [cues, currentTime]
  );

  const readyCount = useMemo(
    () => cues.filter((c) => c.status === 'ready').length,
    [cues]
  );
  const retryCount = useMemo(
    () => cues.filter((c) => c.status === 'error').length,
    [cues]
  );

  const totalCuePages = Math.max(1, Math.ceil(cues.length / CUES_PER_PAGE));
  const safeCuePage = Math.min(cuePage, totalCuePages - 1);
  const cuePageOffset = safeCuePage * CUES_PER_PAGE;
  const visibleCues = useMemo(
    () => cues.slice(cuePageOffset, cuePageOffset + CUES_PER_PAGE),
    [cues, cuePageOffset]
  );
  const timelineCues = useMemo(() => {
    if (cues.length <= 160) return cues;
    const stride = Math.ceil(cues.length / 160);
    return cues.filter((_, idx) => idx % stride === 0);
  }, [cues]);

  const staticVoiceOptgroups = useMemo(
    () => (
      <>
        <optgroup label="សំឡេងមនុស្ស AI (10 Human Voices)">
          {HUMAN_VOICE_PERSONAS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Khmer Edge Voices">
          {khmerVoices.map((v) => (
            <option key={v.shortName} value={v.shortName}>
              {v.shortName.replace('km-KH-', '').replace('Neural', '')} (
              {v.gender})
            </option>
          ))}
        </optgroup>
      </>
    ),
    [khmerVoices]
  );

  const buildVideoStyle = () => {
    const flip = overlays.flipHorizontal ? 'scaleX(-1) ' : '';
    const zoom = ((overlays.zoomScale ?? 100) / 100).toFixed(2);
    const hue = Math.round(overlays.hueRotate ?? 0);
    return {
      transform: `${flip}scale(${zoom})`.trim(),
      filter: `brightness(${1 + overlays.brightness}) contrast(${overlays.contrast
        }) saturate(${overlays.saturation}) hue-rotate(${hue}deg)`,
    };
  };

  const fitVideoBoxStyle = (
    viewport: { w: number; h: number },
    media: MediaProbeInfo | null
  ): React.CSSProperties => {
    const vw = media?.width && media.width > 0 ? media.width : 16;
    const vh = media?.height && media.height > 0 ? media.height : 9;
    if (viewport.w > 20 && viewport.h > 20) {
      const scale = Math.min(viewport.w / vw, viewport.h / vh);
      return {
        width: `${Math.max(120, Math.floor(vw * scale))}px`,
        height: `${Math.max(90, Math.floor(vh * scale))}px`,
      };
    }
    return vh > vw
      ? { height: '100%', maxWidth: '100%', aspectRatio: `${vw} / ${vh}` }
      : { width: '100%', maxHeight: '100%', aspectRatio: `${vw} / ${vh}` };
  };

  const applyCopyrightBypassPreset = () => {
    setOverlays((o) => ({
      ...o,
      flipHorizontal: true,
      brightness: 0.02,
      contrast: 1.08,
      saturation: 1.12,
      hueRotate: 6,
      zoomScale: 105,
    }));
    onNotify('បានបើក Copyright Bypass (ត្រឡប់វីដេអូ + កែពណ៌ + Zoom 105%)!');
  };

  const resetCopyrightPreset = () => {
    setOverlays((o) => ({
      ...o,
      flipHorizontal: false,
      brightness: 0,
      contrast: 1,
      saturation: 1,
      hueRotate: 0,
      zoomScale: 100,
    }));
    onNotify('បាន Reset ពណ៌ និងទិសវីដេអូដើមវិញ!');
  };

  const handleVideoTimeUpdate = (sec: number) => {
    if (Math.abs(sec - lastTimeSyncRef.current) < 0.18 && sec > 0.2) return;
    lastTimeSyncRef.current = sec;
    setCurrentTime(sec);
  };

  // Sync playback speed & original volume to video/audio elements
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (fullVideoRef.current) fullVideoRef.current.playbackRate = playbackRate;
    if (bgmAudioRef.current) bgmAudioRef.current.playbackRate = playbackRate;
    if (cueAudioRef.current) cueAudioRef.current.playbackRate = playbackRate;
  }, [playbackRate, fullscreenPreview]);

  // Sync original audio volume to video elements
  useEffect(() => {
    const vol = Math.max(0, Math.min(1, overlays.originalAudioVolume / 100));
    if (videoRef.current) videoRef.current.volume = vol;
    if (fullVideoRef.current) fullVideoRef.current.volume = vol;
  }, [overlays.originalAudioVolume, fullscreenPreview, videoPath]);

  // Animate moving Title/Watermark previews smoothly only while enabled
  useEffect(() => {
    const needsAnim =
      (overlays.textOverlayEnabled && overlays.textOverlayMoving) ||
      (overlays.watermarkEnabled && overlays.watermarkMoving);
    if (!needsAnim) return;
    let rafId = 0;
    const startMs = performance.now();
    let lastUi = 0;
    const tick = (now: number) => {
      if (now - lastUi >= 33) {
        lastUi = now;
        setAnimTime((now - startMs) / 1000);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    overlays.textOverlayEnabled,
    overlays.textOverlayMoving,
    overlays.watermarkEnabled,
    overlays.watermarkMoving,
  ]);

  // Track Player 01 and Pop-out viewport dimensions so video stage NEVER collapses to 0x0 while buffering
  useEffect(() => {
    const el = playerViewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      setPlayerBoxSize({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [videoPath, widePlayer, showSubTools, showQuickColor, showDetailSliders]);

  useEffect(() => {
    if (!fullscreenPreview) return;
    const el = fullViewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      setFullBoxSize({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullscreenPreview, videoPath]);

  // Reset frame-ready flag on media swap & auto-repair stalled long MP4s (e.g. trailing moov atom)
  useEffect(() => {
    setVideoFrameReady(false);
    if (!videoPath || previewVideoPath !== videoPath) return;
    const targetPath = videoPath;
    const timer = setTimeout(() => {
      const el = videoRef.current;
      if (
        el &&
        el.readyState < 2 &&
        !busyTaskRef.current &&
        !autoFixedPathsRef.current.has(targetPath)
      ) {
        autoFixedPathsRef.current.add(targetPath);
        void handleFixVideoPreview();
      }
    }, 6500);
    return () => clearTimeout(timer);
  }, [videoPath, previewVideoPath]);

  // Escape key cleanly closes Fullscreen Pop-out preview
  useEffect(() => {
    if (!fullscreenPreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (fullVideoRef.current) {
          fullVideoRef.current.pause();
          setCurrentTime(fullVideoRef.current.currentTime);
        }
        setIsPlaying(false);
        setFullscreenPreview(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenPreview]);

  // Auto-save durable checkpoint so power/crash recovery restores in 1 click
  useEffect(() => {
    if (!window.ttsApi || !videoPath || cues.length === 0) return;
    const ready = cues.filter((c) => c.status === 'ready').length;
    const stage =
      ready === cues.length
        ? 'ready'
        : cues.some((c) => Boolean(c.audioPath))
          ? 'tts'
          : cues.some((c) => Boolean(c.translatedText?.trim()))
            ? 'translate'
            : 'transcribe';
    const timer = setTimeout(() => {
      void window.ttsApi
        ?.saveJobCheckpoint({
          videoPath,
          stage,
          cues,
          overlays,
          bgmAudioPath,
        })
        .catch(() => undefined);
    }, 1800);
    return () => clearTimeout(timer);
  }, [videoPath, cues, overlays, bgmAudioPath]);

  // Listen to backend progress & poll CPU/RAM telemetry
  useEffect(() => {
    if (!window.ttsApi) return;
    const unsub = window.ttsApi.onProgress((ev) => {
      setProgressPct(ev.progress);
      setProgressText(ev.message);
      if (ev.jobId === 'tts-batch' && ev.stage === 'tts' && ttsLiveTotalRef.current > 0) {
        const m = /\((\d+)\/(\d+)/.exec(ev.message);
        const batchDone = m ? Number(m[1]) : 0;
        const globalDone = Math.min(
          ttsLiveTotalRef.current,
          ttsLiveOffsetRef.current + batchDone
        );
        setVoiceGenModal((prev) =>
          prev && prev.running
            ? {
                ...prev,
                done: Math.max(prev.done, globalDone),
                label: ev.message,
              }
            : prev
        );
      }
    });
    const fetchStats = () => {
      void window.ttsApi
        ?.getSystemStats()
        .then(setSystemStats)
        .catch(() => undefined);
    };
    fetchStats();
    const timer = setInterval(fetchStats, 3000);
    void window.ttsApi
      .listPresets()
      .then((list) => {
        setPresets(list);
        const def = list.find((p) => p.isDefault);
        if (def) {
          setOverlays({ ...DEFAULT_OVERLAY_SETTINGS, ...def.overlays });
        }
      })
      .catch(() => undefined);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, []);

  // Sync live BGM-only audio element when "Remove Vocal (Keep BGM)" preview is active
  useEffect(() => {
    const bgm = bgmAudioRef.current;
    if (!bgm) return;
    bgm.volume = Math.max(0, Math.min(1, overlays.originalAudioVolume / 100));
    bgm.muted = previewMuted || !overlays.keepOriginalAudio || !overlays.isolateBgm;
    if (!overlays.isolateBgm || !bgmAudioPath) {
      bgm.pause();
      return;
    }
    if (Math.abs(bgm.currentTime - currentTime) > 0.35) {
      bgm.currentTime = currentTime;
    }
    if (isPlaying) {
      if (bgm.paused) void bgm.play().catch(() => undefined);
    } else {
      bgm.pause();
    }
  }, [
    isPlaying,
    overlays.isolateBgm,
    overlays.keepOriginalAudio,
    overlays.originalAudioVolume,
    bgmAudioPath,
    previewMuted,
    currentTime,
  ]);

  // Sync dubbed audio playback cleanly with video preview (never overlap or double-play)
  useEffect(() => {
    const audioEl = cueAudioRef.current;
    if (!isPlaying) {
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
      return;
    }
    if (!activeCue || !activeCue.audioPath || !window.ttsApi) {
      return;
    }
    if (lastPlayedCueIdRef.current === activeCue.id) return;
    lastPlayedCueIdRef.current = activeCue.id;

    let cancelled = false;
    const audioPath = activeCue.audioPath;
    if (audioEl && !audioEl.paused) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    const playCueAudio = async () => {
      let dataUrl = audioDataCacheRef.current.get(audioPath);
      if (!dataUrl && window.ttsApi) {
        const b64 = await window.ttsApi.readMediaBase64(audioPath);
        dataUrl = `data:audio/mpeg;base64,${b64}`;
        audioDataCacheRef.current.set(audioPath, dataUrl);
      }
      if (!cancelled && dataUrl && cueAudioRef.current) {
        cueAudioRef.current.src = dataUrl;
        cueAudioRef.current.currentTime = 0;
        void cueAudioRef.current.play().catch(() => undefined);
      }
    };
    void playCueAudio();
    return () => {
      cancelled = true;
    };
  }, [isPlaying, activeCue]);

  const loadVideoFile = async (filePath: string, preloadedCues?: DubCue[]) => {
    if (!window.ttsApi) return;
    onError(null);
    const seq = ++posterRequestSeqRef.current;
    setResumeCandidate(null);
    setVideoPath(filePath);
    setPreviewVideoPath(filePath);
    setPosterPath(null);
    setVideoFrameReady(false);
    setBgmAudioPath(null);
    setCuePage(0);
    setCurrentTime(0);
    setIsPlaying(false);
    setIsBufferingPlay(false);
    pendingAutoPlayRef.current = false;
    lastPlayedCueIdRef.current = null;

    // Auto-apply saved Default Preset for new videos if available
    const defaultPreset = presets.find((p) => p.isDefault);
    if (defaultPreset) {
      setOverlays({ ...DEFAULT_OVERLAY_SETTINGS, ...defaultPreset.overlays });
    }

    if (!preloadedCues) {
      void window.ttsApi
        .loadJobCheckpoint(filePath)
        .then((ckpt) => {
          if (ckpt && ckpt.cues.length > 0 && posterRequestSeqRef.current === seq) {
            setResumeCandidate(ckpt);
          }
        })
        .catch(() => undefined);
    }

    // Fetch instant 0.15s JPEG first-frame poster asynchronously so 1-4h videos appear immediately
    void window.ttsApi
      .extractVideoPoster(filePath)
      .then((shot) => {
        if (shot && posterRequestSeqRef.current === seq) {
          setPosterPath(shot);
        }
      })
      .catch(() => undefined);

    const info = await window.ttsApi.probeMedia(filePath);
    setProbe(info);
    if (preloadedCues) {
      setCues(preloadedCues);
      setSelectedIds(new Set());
    }
    const nativePlayableCodec = ['h264', 'hevc', 'vp9', 'av1'].includes(
      (info.codecName || '').toLowerCase()
    );
    if (info.needsPreviewRemux || !nativePlayableCodec) {
      setBusyTask(
        info.needsPreviewRemux && nativePlayableCodec
          ? 'កំពុងរៀប Index វីដេអូឲ្យចាក់មើលលឿន (+faststart)...'
          : `Converting ${info.codecName || 'video'} preview to H.264 for clear playback...`
      );
      try {
        const playable = await window.ttsApi.ensurePlayablePreview(filePath);
        setPreviewVideoPath(playable);
      } finally {
        setBusyTask(null);
      }
    }
  };

  const handleOpenVideo = async () => {
    if (!window.ttsApi) return;
    const picked = await window.ttsApi.pickVideoFile();
    if (picked) {
      setExportedVideoPath(null);
      await loadVideoFile(picked);
    }
  };

  const handleCloseVideo = () => {
    cancelRequestedRef.current = true;
    videoRef.current?.pause();
    fullVideoRef.current?.pause();
    cueAudioRef.current?.pause();
    bgmAudioRef.current?.pause();
    audioDataCacheRef.current.clear();
    lastPlayedCueIdRef.current = null;
    setIsPlaying(false);
    setCurrentTime(0);
    posterRequestSeqRef.current += 1;
    setVideoPath(null);
    setPreviewVideoPath(null);
    setPosterPath(null);
    setResumeCandidate(null);
    setVideoFrameReady(false);
    setExportedVideoPath(null);
    setProbe(null);
    setCues([]);
    setSelectedIds(new Set());
    setBgmAudioPath(null);
    setFxOpenCueId(null);
    setFullscreenPreview(false);
    onError(null);
    onNotify('បានបិទវីដេអូចេញ! អាចបើក ឬទម្លាក់វីដេអូថ្មីចូលបាន។');
  };

  const handlePickLogo = async () => {
    if (!window.ttsApi) return;
    const picked = await window.ttsApi.pickImageFile();
    if (picked) {
      setOverlays((o) => ({
        ...o,
        logoPath: picked,
        logoEnabled: true,
        logoOpacity: o.logoOpacity ?? 100,
      }));
      onNotify('បានដាក់ Logo រួចរាល់! អូសលើវីដេអូដើម្បីប្តូរទីតាំង។');
    }
  };

  const startBlurDrag = (
    e: React.PointerEvent<HTMLElement>,
    mode: 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const stage = previewStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initX = overlays.blurX;
    const initY = overlays.blurY;
    const initW = overlays.blurWidth;
    const initH = overlays.blurHeight;

    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((ev.clientY - startClientY) / rect.height) * 100;

      if (mode === 'move') {
        const nextX = Math.max(0, Math.min(100 - initW, initX + dxPct));
        const nextY = Math.max(0, Math.min(100 - initH, initY + dyPct));
        setOverlays((o) => ({
          ...o,
          blurX: Math.round(nextX * 10) / 10,
          blurY: Math.round(nextY * 10) / 10,
        }));
        return;
      }

      let left = initX;
      let top = initY;
      let right = initX + initW;
      let bottom = initY + initH;
      const minW = 8;
      const minH = 4;

      if (mode.includes('w')) {
        left = Math.max(0, Math.min(right - minW, initX + dxPct));
      }
      if (mode.includes('e')) {
        right = Math.min(100, Math.max(left + minW, initX + initW + dxPct));
      }
      if (mode.includes('n')) {
        top = Math.max(0, Math.min(bottom - minH, initY + dyPct));
      }
      if (mode.includes('s')) {
        bottom = Math.min(100, Math.max(top + minH, initY + initH + dyPct));
      }

      setOverlays((o) => ({
        ...o,
        blurX: Math.round(left * 10) / 10,
        blurY: Math.round(top * 10) / 10,
        blurWidth: Math.round((right - left) * 10) / 10,
        blurHeight: Math.round((bottom - top) * 10) / 10,
      }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startLogoDrag = (
    e: React.PointerEvent<HTMLElement>,
    mode: 'move' | 'scale'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const stage = previewStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initX = overlays.logoX;
    const initY = overlays.logoY;
    const initScale = overlays.logoScale;

    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((ev.clientY - startClientY) / rect.height) * 100;
      if (mode === 'move') {
        const nextX = Math.max(0, Math.min(95, initX + dxPct));
        const nextY = Math.max(0, Math.min(95, initY + dyPct));
        setOverlays((o) => ({
          ...o,
          logoX: Math.round(nextX * 10) / 10,
          logoY: Math.round(nextY * 10) / 10,
        }));
      } else {
        const nextScale = Math.max(4, Math.min(50, initScale + dxPct));
        setOverlays((o) => ({
          ...o,
          logoScale: Math.round(nextScale * 10) / 10,
        }));
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const importSrtFromContent = (content: string, sourceLabel?: string) => {
    onError(null);
    const parsed = parseSrtToCues(content, defaultVoice);
    if (parsed.length === 0) {
      onError(
        `មិនអាចអានឯកសារ SRT ${sourceLabel ? `(${sourceLabel}) ` : ''}បានទេ — សូមពិនិត្យទម្រង់ពេលវេលា (00:00:01,000 --> 00:00:03,000) ក្នុងឯកសារ!`
      );
      return;
    }
    lastPlayedCueIdRef.current = null;
    setCuePage(0);
    setCues(parsed);
    setSelectedIds(new Set());
    onNotify(`បាននាំចូល SRT ចំនួន ${parsed.length} ជួររួចរាល់!`);
  };

  const handleDropVideo = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingVideo(false);
    const files = Array.from(e.dataTransfer.files || []) as Array<
      File & { path?: string }
    >;
    if (files.length === 0) return;

    const srtFile = files.find((f) => /\.(srt|vtt|ass|ssa|txt)$/i.test(f.name));
    if (srtFile) {
      try {
        const resolvedPath =
          window.ttsApi?.getFilePath?.(srtFile) || srtFile.path || '';
        if (resolvedPath && window.ttsApi?.readSrtFile) {
          const res = await window.ttsApi.readSrtFile(resolvedPath);
          importSrtFromContent(res.content, srtFile.name);
        } else {
          const buf = await srtFile.arrayBuffer();
          importSrtFromContent(decodeSubtitleArrayBuffer(buf), srtFile.name);
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    const firstFile = files[0];
    const vidPath = firstFile
      ? window.ttsApi?.getFilePath?.(firstFile) || firstFile.path || ''
      : '';
    if (vidPath) {
      setExportedVideoPath(null);
      await loadVideoFile(vidPath);
    }
  };

  const handleImportSrt = async () => {
    onError(null);
    if (window.ttsApi?.pickSrtFile) {
      try {
        const res = await window.ttsApi.pickSrtFile();
        if (!res) return;
        importSrtFromContent(res.content, res.filePath.split(/[\\/]/).pop());
        return;
      } catch {
        // fall through to native HTML file picker if Electron dialog fails
      }
    }
    srtFileInputRef.current?.click();
  };

  const handleFallbackSrtInput = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      importSrtFromContent(decodeSubtitleArrayBuffer(buf), file.name);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportSrt = async () => {
    if (!window.ttsApi || cues.length === 0) return;
    const srt = cuesToSrt(cues);
    const saved = await window.ttsApi.saveSubtitles(srt, 'khmer-dub-subtitles');
    if (!saved.canceled && saved.filePath) {
      onNotify(`Saved SRT to ${saved.filePath}`);
    }
  };

  const handleCancelBusyTask = async () => {
    cancelRequestedRef.current = true;
    await window.ttsApi?.cancelAllJobs().catch(() => undefined);
    setBusyTask(null);
    setCues((prev) =>
      prev.map((c) => (c.status === 'generating' ? { ...c, status: 'idle' } : c))
    );
    onNotify('បានបោះបង់ដំណើរការ (Cancelled).');
  };

  const handleTranscribe = async () => {
    if (!window.ttsApi || !videoPath) {
      onError('សូមជ្រើសរើសវីដេអូជាមុនសិន (Open a video first).');
      return;
    }
    onError(null);
    cancelRequestedRef.current = false;
    setBusyTask('Transcribing & detecting character voices (Male/Female)...');
    try {
      const nextCues = await window.ttsApi.transcribeVideo({
        videoPath,
        sourceLang,
        modelSize: whisperModel,
        autoDetectSpeakers,
        lipSyncAlign: lipSyncStrict,
      });
      setCues(nextCues);
      setSelectedIds(new Set());
      onNotify(
        `ស្រង់អក្សរបាន ${nextCues.length} ជួរ និងចាប់សំឡេងតួអង្គប្រុស/ស្រីរួចរាល់!`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyTask(null);
    }
  };

  const handleOcrSubtitles = async () => {
    if (!window.ttsApi || !videoPath) {
      onError('សូមជ្រើសរើសវីដេអូជាមុនសិន (Open a video first).');
      return;
    }
    onError(null);
    setBusyTask('OCR អានអក្សរលើវីដេអូ និងបកប្រែជាខ្មែរ...');
    try {
      const ocrCues = await window.ttsApi.ocrVideoSubtitles({
        videoPath,
        engine: translator,
      });
      setCues(ocrCues);
      setSelectedIds(new Set());
      onNotify(`OCR អានបាន ${ocrCues.length} ជួរ និងចាប់តួអង្គប្រុស/ស្រីរួចរាល់!`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyTask(null);
    }
  };

  const handleDetectSpeakers = async () => {
    if (!window.ttsApi || !videoPath || cues.length === 0) {
      onError('សូមបើកវីដេអូ និងមានជួរអក្សរជាមុនសិន។');
      return;
    }
    onError(null);
    setBusyTask('កំពុងវិភាគសំឡេងតួអង្គប្រុស/ស្រី និងតម្រឹមមាត់...');
    try {
      const updated = await window.ttsApi.detectSpeakers({
        videoPath,
        cues,
        lipSyncAlign: lipSyncStrict,
      });
      setCues(updated);
      onNotify('ចាប់សំឡេងតួអង្គប្រុស/ស្រី និងតម្រឹមមាត់រួចរាល់!');
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyTask(null);
    }
  };

  const handleTranslateAll = async () => {
    if (!window.ttsApi || cues.length === 0) {
      onError('មិនទាន់មានអត្ថបទសម្រាប់បកប្រែទេ។');
      return;
    }
    if (translator === 'gemini-web') {
      setShowGeminiWebModal(true);
      return;
    }
    onError(null);
    cancelRequestedRef.current = false;
    setBusyTask(`កំពុងបកប្រែ ${cues.length} ជួរឱ្យអស់ពាក្យ (${translator})...`);
    try {
      const results = await window.ttsApi.translateCues({
        cues: cues.map((c) => ({
          id: c.id,
          text: c.sourceText || c.translatedText,
          durationSec: Math.max(0.4, c.endSec - c.startSec),
          genderHint: c.detectedGender,
        })),
        sourceLang,
        targetLang: 'Khmer',
        engine: translator,
        lipSync: lipSyncStrict,
      });
      const map = new Map(results.map((r) => [r.id, r]));
      setCues((prev) =>
        prev.map((c) => {
          const item = map.get(c.id);
          if (!item) return c;
          const aiGender = item.detectedGender;
          const nextVoice =
            autoDetectSpeakers && !c.detectedPitchHz && aiGender
              ? aiGender === 'Female'
                ? 'km-KH-SreymomNeural'
                : 'km-KH-PisethNeural'
              : c.voice;
          return {
            ...c,
            translatedText: item.translatedText,
            detectedGender: c.detectedGender ?? aiGender,
            voice: nextVoice,
          };
        })
      );
      onNotify('បកប្រែជាភាសាខ្មែររួចរាល់គ្រប់ជួរ!');
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyTask(null);
    }
  };

  const handleTranslateSingleCue = async (cue: DubCue) => {
    if (!window.ttsApi) return;
    const textToTranslate = (cue.sourceText || cue.translatedText).trim();
    if (!textToTranslate) return;

    setTranslatingCueId(cue.id);
    onError(null);
    try {
      const results = await window.ttsApi.translateCues({
        cues: [
          {
            id: cue.id,
            text: textToTranslate,
            durationSec: Math.max(0.4, cue.endSec - cue.startSec),
            genderHint: cue.detectedGender,
          },
        ],
        sourceLang,
        targetLang: 'Khmer',
        engine: translator,
        lipSync: lipSyncStrict,
      });
      const tr = results[0]?.translatedText;
      if (tr) {
        setCues((prev) =>
          prev.map((c) => (c.id === cue.id ? { ...c, translatedText: tr } : c))
        );
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setTranslatingCueId(null);
    }
  };

  const synthesizeSingleCue = async (cueId: string) => {
    if (!window.ttsApi) return;
    const target = cues.find((c) => c.id === cueId);
    if (!target) return;

    setCues((prev) =>
      prev.map((c) => (c.id === cueId ? { ...c, status: 'generating' } : c))
    );
    try {
      const cloneProfile = target.cloneProfileId
        ? clonedProfiles.find((p) => p.id === target.cloneProfileId)
        : undefined;
      const updated = await window.ttsApi.synthesizeCue({
        cue: target,
        autoFit,
        lipSyncStrict,
        cloneProfile,
      });
      setCues((prev) => prev.map((c) => (c.id === cueId ? updated : c)));
    } catch (err) {
      setCues((prev) =>
        prev.map((c) =>
          c.id === cueId
            ? {
              ...c,
              status: 'error',
              error: err instanceof Error ? err.message : String(err),
            }
            : c
        )
      );
    }
  };

  const handleGenerateAllVoices = async (
    mode: boolean | 'selected' = false
  ) => {
    if (!window.ttsApi || cues.length === 0) {
      onError('No cue lines to synthesize.');
      return;
    }
    const targets =
      mode === 'selected'
        ? cues.filter((c) => selectedIds.has(c.id))
        : mode === true
          ? cues.filter((c) => c.status !== 'ready')
          : cues;
    if (targets.length === 0) {
      onNotify(
        mode === true
          ? 'All lines are already 100% ready!'
          : 'Please check at least 1 subtitle line first.'
      );
      return;
    }

    onError(null);
    cancelRequestedRef.current = false;
    const total = targets.length;
    setBusyTask(`បង្កើតសំឡេងខ្មែររហ័ស (0/${total} ជួរ)...`);
    setVoiceGenModal({
      done: 0,
      total,
      ok: 0,
      fail: 0,
      running: true,
      label: `កំពុងត្រៀមបង្កើតសំឡេងខ្មែរ (${total} ជួរ)...`,
    });
    const targetIdSet = new Set(targets.map((t) => t.id));
    setCues((prev) =>
      prev.map((c) =>
        targetIdSet.has(c.id) ? { ...c, status: 'generating' } : c
      )
    );
    try {
      const BATCH_SIZE = 120;
      const allUpdated: DubCue[] = [];
      let doneSoFar = 0;
      let okSoFar = 0;
      let failSoFar = 0;
      ttsLiveTotalRef.current = total;
      ttsLiveOffsetRef.current = 0;

      for (let start = 0; start < targets.length; start += BATCH_SIZE) {
        if (cancelRequestedRef.current) break;
        const slice = targets.slice(start, start + BATCH_SIZE);
        const endNum = Math.min(targets.length, start + slice.length);
        ttsLiveOffsetRef.current = start;
        const stepPct = Math.round((start / total) * 100);
        setProgressPct(Math.max(2, stepPct));
        setVoiceGenModal({
          done: doneSoFar,
          total,
          ok: okSoFar,
          fail: failSoFar,
          running: true,
          label: `កំពុងបង្កើតសំឡេងជួរ ${start + 1} → ${endNum} / ${total}...`,
        });

        const updatedSlice = await window.ttsApi.synthesizeCuesBatch(
          slice,
          autoFit,
          lipSyncStrict,
          clonedProfiles
        );
        if (cancelRequestedRef.current) break;

        allUpdated.push(...updatedSlice);
        doneSoFar += updatedSlice.length;
        okSoFar += updatedSlice.filter((u) => u.status === 'ready').length;
        failSoFar = doneSoFar - okSoFar;

        const sliceMap = new Map(updatedSlice.map((u) => [u.id, u]));
        setCues((prev) => prev.map((c) => sliceMap.get(c.id) ?? c));

        const pctNow = Math.round((doneSoFar / total) * 100);
        setProgressPct(pctNow);
        setBusyTask(`បង្កើតសំឡេងខ្មែរ ${doneSoFar}/${total} ជួរ (${pctNow}%)`);
        setVoiceGenModal({
          done: doneSoFar,
          total,
          ok: okSoFar,
          fail: failSoFar,
          running: true,
          label: `រួចរាល់ ${doneSoFar}/${total} ជួរ (${pctNow}%)...`,
        });
      }

      // Multi-pass automatic self-healing so zero cues remain failed after temporary network blips
      let finalUpdated = allUpdated;
      for (let pass = 0; pass < 3; pass++) {
        if (cancelRequestedRef.current) break;
        const failedSlice = finalUpdated.filter((u) => u.status === 'error');
        if (failedSlice.length === 0) break;
        setBusyTask(
          `កំពុងបំពេញជួរដែលនៅសល់ (ជុំទី ${pass + 1}/3 • ${failedSlice.length} ជួរ)...`
        );
        setVoiceGenModal((v) =>
          v
            ? {
                ...v,
                label: `កំពុងជួសជុលជួរនៅសល់ (ជុំ ${pass + 1}/3 • ${failedSlice.length} ជួរ)...`,
              }
            : v
        );
        await new Promise((r) => setTimeout(r, 350));
        const retried = await window.ttsApi.synthesizeCuesBatch(
          failedSlice,
          autoFit,
          lipSyncStrict,
          clonedProfiles
        );
        const retryMap = new Map(retried.map((r) => [r.id, r]));
        setCues((prev) => prev.map((c) => retryMap.get(c.id) ?? c));
        finalUpdated = finalUpdated.map((u) => retryMap.get(u.id) ?? u);
      }

      const ok = finalUpdated.filter((c) => c.status === 'ready').length;
      const failCount = finalUpdated.length - ok;
      setProgressPct(100);
      setVoiceGenModal({
        done: finalUpdated.length,
        total,
        ok,
        fail: failCount,
        running: false,
        label:
          failCount > 0
            ? `បង្កើតបាន ${ok}/${finalUpdated.length} ជួរ (នៅសល់ ${failCount} ជួរអាចចុច Retry)`
            : `ជោគជ័យ 100%! បង្កើតសំឡេងខ្មែររួចរាល់ ${ok}/${finalUpdated.length} ជួរ!`,
      });
      onNotify(
        failCount > 0
          ? `បង្កើតបាន ${ok}/${finalUpdated.length} ជួរ — ចុច "បង្កើតឡើងវិញ (${failCount})" ដើម្បីបង្កើតជួរដែលមិនទាន់ដើរ!`
          : `បង្កើតសំឡេងខ្មែររួចរាល់ ${ok}/${finalUpdated.length} ជួរ!`
      );
    } catch (err) {
      setVoiceGenModal(null);
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyTask(null);
    }
  };

  const handleOneClickDub = async () => {
    if (!window.ttsApi || !videoPath) {
      onError('សូមជ្រើសរើសវីដេអូជាមុនសិន (Open a video first).');
      return;
    }
    onError(null);
    cancelRequestedRef.current = false;
    const setStage = (pct: number, stage: string) => {
      setProgressPct(pct);
      setProgressText(stage);
      setBusyTask(stage);
      setOneClickStatus({ status: 'running', stage, pct, error: null });
    };

    try {
      // 1) Transcribe (reuses existing cues automatically on resume)
      let workingCues = [...cues];
      if (workingCues.length === 0) {
        setStage(8, '1/4 កំពុងស្រង់អក្សរ និងវិភាគសំឡេងតួអង្គ (Transcribe)...');
        workingCues = await window.ttsApi.transcribeVideo({
          videoPath,
          sourceLang,
          modelSize: whisperModel,
          autoDetectSpeakers,
          lipSyncAlign: lipSyncStrict,
        });
        if (cancelRequestedRef.current) {
          throw new Error('បានបញ្ឈប់ការងារតាមសំណើ។');
        }
        setCues(workingCues);
        await window.ttsApi.saveJobCheckpoint({
          videoPath,
          stage: 'transcribe',
          cues: workingCues,
          overlays,
          bgmAudioPath,
        });
      }

      if (workingCues.length === 0) {
        throw new Error('រកមិនឃើញសំឡេងនិយាយក្នុងវីដេអូនេះទេ។');
      }

      // 2) Translate inline with existing Gemini (API or Web) / engine without interrupting popups
      const missingTranslate = workingCues.filter((c) => !c.translatedText.trim());
      if (missingTranslate.length > 0) {
        setStage(
          32,
          `2/4 កំពុងបកប្រែភាសាខ្មែរ (${missingTranslate.length}/${workingCues.length} ជួរ • ${translator})...`
        );

        if (translator === 'gemini-web') {
          const translatedMap = await translateCuesViaGeminiWebInline({
            ttsApi: window.ttsApi,
            cues: workingCues,
            lipSyncStrict,
            isCancelled: () => cancelRequestedRef.current,
            onBatchApplied: (updates, doneCount, totalCount, statusMsg) => {
              if (updates.length > 0) {
                const patch = new Map(updates.map((u) => [u.id, u.translatedText]));
                workingCues = workingCues.map((c) =>
                  patch.has(c.id)
                    ? { ...c, translatedText: patch.get(c.id)! }
                    : c
                );
                setCues(workingCues);
              }
              const pct = 32 + Math.round((doneCount / Math.max(1, totalCount)) * 30);
              setStage(pct, `2/4 ${statusMsg}`);
            },
          });
          if (translatedMap.size > 0) {
            workingCues = workingCues.map((c) => ({
              ...c,
              translatedText: translatedMap.get(c.id) ?? c.translatedText,
            }));
            setCues(workingCues);
          }
        } else {
          const results = await window.ttsApi.translateCues({
            cues: missingTranslate.map((c) => ({
              id: c.id,
              text: c.sourceText || c.translatedText,
              durationSec: Math.max(0.4, c.endSec - c.startSec),
              genderHint: c.detectedGender,
            })),
            sourceLang,
            targetLang: 'Khmer',
            engine: translator,
            lipSync: lipSyncStrict,
          });
          if (cancelRequestedRef.current) {
            throw new Error('បានបញ្ឈប់ការងារតាមសំណើ។');
          }
          const map = new Map(results.map((r) => [r.id, r]));
          workingCues = workingCues.map((c) => {
            const item = map.get(c.id);
            const aiGender = item?.detectedGender;
            const nextVoice =
              autoDetectSpeakers && !c.detectedPitchHz && aiGender
                ? aiGender === 'Female'
                  ? 'km-KH-SreymomNeural'
                  : 'km-KH-PisethNeural'
                : c.voice || defaultVoice;
            return {
              ...c,
              voice: nextVoice,
              detectedGender: c.detectedGender ?? aiGender,
              translatedText: item?.translatedText ?? c.translatedText,
            };
          });
          setCues(workingCues);
        }

        await window.ttsApi.saveJobCheckpoint({
          videoPath,
          stage: 'translate',
          cues: workingCues,
          overlays,
          bgmAudioPath,
        });
      }

      // 3) Synthesize ONLY pending cues so partial runs resume cleanly without losing completed voices
      const pendingVoiceCues = workingCues.filter(
        (c) => !(c.status === 'ready' && c.audioPath)
      );
      if (pendingVoiceCues.length > 0) {
        setStage(
          65,
          `3/4 កំពុងបង្កើតសំឡេងខ្មែរ (${pendingVoiceCues.length}/${workingCues.length} ជួរ)...`
        );
        const pendingIds = new Set(pendingVoiceCues.map((c) => c.id));
        setCues((prev) =>
          prev.map((c) => (pendingIds.has(c.id) ? { ...c, status: 'generating' } : c))
        );
        const voicedPending = await window.ttsApi.synthesizeCuesBatch(
          pendingVoiceCues,
          autoFit,
          lipSyncStrict,
          clonedProfiles
        );
        if (cancelRequestedRef.current) {
          throw new Error('បានបញ្ឈប់ការងារតាមសំណើ។');
        }
        const voicedMap = new Map(voicedPending.map((c) => [c.id, c]));
        workingCues = workingCues.map((c) => voicedMap.get(c.id) ?? c);
      }

      // 4) Final full-sequence audio + subtitle timing alignment check (no overlaps / no cut-off speech)
      setStage(94, '4/4 កំពុងពិនិត្យ និងតម្រឹមសំឡេងខ្មែរជាមួយ Subtitle (Anti-Cutoff Sync)...');
      const alignedCues = await window.ttsApi.verifyDubTiming(workingCues);
      setCues(alignedCues);
      await window.ttsApi.saveJobCheckpoint({
        videoPath,
        stage: 'ready',
        cues: alignedCues,
        overlays,
        bgmAudioPath,
      });

      const ok = alignedCues.filter((c) => c.status === 'ready').length;
      const doneMsg = `One Click ជោគជ័យ! សំឡេងខ្មែរ & Subtitle រួចរាល់ (${ok}/${alignedCues.length} ជួរ) — ចុច EDIT VIDEO ដើម្បីកាត់ត និង Export!`;
      setOneClickStatus({
        status: 'done',
        stage: doneMsg,
        pct: 100,
        error: null,
      });
      onNotify(doneMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setOneClickStatus((prev) => ({
        status: 'error',
        stage: 'ដំណើរការត្រូវបានផ្អាក — អាចចុចបន្តការងារពីកន្លែងដែលបានធ្វើរួច',
        pct: prev.pct,
        error: msg,
      }));
      onError(msg);
    } finally {
      setBusyTask(null);
    }
  };

  const handlePlayCuePreview = async (cue: DubCue) => {
    if (!window.ttsApi) return;
    if (!cue.audioPath) {
      await synthesizeSingleCue(cue.id);
      return;
    }
    let dataUrl = audioDataCacheRef.current.get(cue.audioPath);
    if (!dataUrl) {
      const b64 = await window.ttsApi.readMediaBase64(cue.audioPath);
      dataUrl = `data:audio/mpeg;base64,${b64}`;
      audioDataCacheRef.current.set(cue.audioPath, dataUrl);
    }
    if (cueAudioRef.current) {
      cueAudioRef.current.src = dataUrl;
      void cueAudioRef.current.play();
    }
  };

  const handleToggleIsolateBgm = async () => {
    if (!window.ttsApi) return;
    const nextVal = !overlays.isolateBgm;
    setOverlays((o) => ({ ...o, isolateBgm: nextVal }));
    if (nextVal && videoPath && !bgmAudioPath) {
      onError(null);
      setBusyTask(
        'កំពុងបិទសំឡេងនិយាយដើម ទុកតែភ្លេង (Removing Vocals, Keeping BGM)...'
      );
      try {
        const bgm = await window.ttsApi.isolateVideoBgm(videoPath);
        setBgmAudioPath(bgm);
        onNotify(
          'បានបិទសំឡេងនិយាយចិនដើមរួចរាល់ — នៅសល់តែភ្លេង BGM!'
        );
      } catch (err) {
        setOverlays((o) => ({ ...o, isolateBgm: false }));
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyTask(null);
      }
    }
  };

  const handleCloneCueRef = async (cue: DubCue) => {
    if (!window.ttsApi || !videoPath) {
      onError('សូមបើកវីដេអូជាមុនសិន។');
      return;
    }
    onError(null);
    setCloningCueId(cue.id);
    try {
      const profile = await window.ttsApi.extractVoiceClone({
        sourcePath: videoPath,
        startSec: cue.startSec,
        endSec: Math.max(cue.endSec, cue.startSec + 1.5),
        name: cue.speakerLabel || `តួ #${cue.index}`,
      });
      setClonedProfiles((prev) => [profile, ...prev]);
      setCues((prev) =>
        prev.map((c) =>
          c.id === cue.id
            ? {
              ...c,
              cloneProfileId: profile.id,
              voice: profile.baseEdgeVoice,
              pitch: profile.pitchOffsetHz,
              detectedGender: profile.gender,
              detectedPitchHz: profile.pitchHz,
              audioPath: undefined,
              status: 'idle',
            }
            : c
        )
      );
      if (cue.audioPath) audioDataCacheRef.current.delete(cue.audioPath);
      onNotify(
        `Cloned voice "${profile.name}" (${profile.gender}, ${profile.pitchHz.toFixed(0)}Hz)!`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloningCueId(null);
    }
  };

  const handleAutoCloneCharacters = async () => {
    if (!window.ttsApi || !videoPath || cues.length === 0) {
      onError('សូមបើកវីដេអូ និងស្រង់អក្សរជាមុនសិន។');
      return;
    }
    onError(null);
    setBusyTask('AI កំពុងចាប់ និងចម្លងសំឡេងតួអង្គទាំងអស់ពីវីដេអូ...');
    try {
      const res = await window.ttsApi.autoCloneCharacters(videoPath, cues);
      setClonedProfiles(res.profiles);
      setCues(res.cues);
      onNotify(
        `ចម្លងសំឡេងតួអង្គបាន ${res.profiles.length} តួអង្គស្វ័យប្រវត្តិ!`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyTask(null);
    }
  };

  const handleAssignCloneProfile = (
    profileId: string,
    scope: 'selected' | 'all',
    profileObj?: ClonedVoiceProfile
  ) => {
    const profile =
      profileObj ?? clonedProfiles.find((p) => p.id === profileId);
    if (!profile) return;
    setCues((prev) =>
      prev.map((c) => {
        if (scope === 'selected' && !selectedIds.has(c.id)) return c;
        if (c.audioPath) audioDataCacheRef.current.delete(c.audioPath);
        return {
          ...c,
          cloneProfileId: profile.id,
          voice: profile.baseEdgeVoice,
          pitch: profile.pitchOffsetHz,
          detectedGender: profile.gender,
          detectedPitchHz: profile.pitchHz,
          audioPath: undefined,
          status: 'idle',
        };
      })
    );
    onNotify(
      `បានភ្ជាប់សំឡេង Clone "${profile.name}"! ចុច 3. Generate Voices ដើម្បីបង្កើតសំឡេងថ្មី។`
    );
  };

  const handleExportVideo = () => {
    if (!videoPath) {
      onError('Please open a video before exporting.');
      return;
    }
    setShowRenderModal(true);
  };

  const addNewCue = () => {
    const lastEnd = cues.length > 0 ? cues[cues.length - 1].endSec : 0;
    const next: DubCue = {
      id: `manual-${Date.now()}`,
      index: cues.length + 1,
      startSec: Number(lastEnd.toFixed(1)),
      endSec: Number((lastEnd + 3).toFixed(1)),
      sourceText: '',
      translatedText: '',
      voice: defaultVoice,
      rate: 0,
      pitch: 0,
      status: 'idle',
    };
    setCues((prev) => [...prev, next]);
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === cues.length && cues.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(cues.map((c) => c.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyGenderToScope = (gender: 'Male' | 'Female') => {
    const voice =
      gender === 'Female' ? 'km-KH-SreymomNeural' : 'km-KH-PisethNeural';
    const label = gender === 'Female' ? 'ស្រី ១' : 'ប្រុស ១';
    const hasSel = selectedIds.size > 0;
    setCues((prev) =>
      prev.map((c) => {
        if (hasSel && !selectedIds.has(c.id)) return c;
        if (c.audioPath) audioDataCacheRef.current.delete(c.audioPath);
        return {
          ...c,
          cloneProfileId: undefined,
          voice,
          detectedGender: gender,
          speakerLabel: label,
          pitch: 0,
          audioPath: undefined,
          status: 'idle',
        };
      })
    );
    onNotify(
      `ប្តូរទៅសំឡេង${gender === 'Female' ? 'ស្រី' : 'ប្រុស'} (${hasSel ? `${selectedIds.size} ជួរ` : 'ទាំងអស់'
      })!`
    );
  };

  const applyCharacterRoleToScope = (
    roleKey: 'lead_m' | 'lead_f' | 'support' | 'villain' | 'other'
  ) => {
    const roleMeta: Record<
      typeof roleKey,
      { label: string; gender: 'Male' | 'Female'; fallbackVoice: string; keywords: string[] }
    > = {
      lead_m: {
        label: 'តួឯកប្រុស',
        gender: 'Male',
        fallbackVoice: 'persona:male-hero-warm',
        keywords: ['តួឯកប្រុស', 'តួឯក', 'lead', 'hero'],
      },
      lead_f: {
        label: 'តួឯកស្រី',
        gender: 'Female',
        fallbackVoice: 'persona:female-hero-soft',
        keywords: ['តួឯកស្រី', 'តួឯក', 'heroine'],
      },
      support: {
        label: 'តួរង',
        gender: 'Male',
        fallbackVoice: 'persona:male-casual',
        keywords: ['តួរង', 'support'],
      },
      villain: {
        label: 'តួអាក្រក់',
        gender: 'Male',
        fallbackVoice: 'persona:male-villain-dark',
        keywords: ['តួអាក្រក់', 'villain'],
      },
      other: {
        label: 'តួផ្សេងៗ',
        gender: 'Male',
        fallbackVoice: 'persona:elder-wise',
        keywords: ['តួផ្សេង', 'តួចាស់', 'other'],
      },
    };

    const cfg = roleMeta[roleKey];
    const matchedClone =
      clonedProfiles.find((p) =>
        cfg.keywords.some((kw) => p.name.toLowerCase().includes(kw))
      ) ??
      (roleKey === 'lead_m' || roleKey === 'lead_f'
        ? clonedProfiles.find((p) => p.gender === cfg.gender)
        : undefined);

    const hasSel = selectedIds.size > 0;
    setCues((prev) =>
      prev.map((c) => {
        if (hasSel && !selectedIds.has(c.id)) return c;
        if (c.audioPath) audioDataCacheRef.current.delete(c.audioPath);
        if (matchedClone) {
          return {
            ...c,
            cloneProfileId: matchedClone.id,
            voice: matchedClone.baseEdgeVoice,
            pitch: matchedClone.pitchOffsetHz,
            detectedGender: matchedClone.gender,
            detectedPitchHz: matchedClone.pitchHz,
            speakerLabel: matchedClone.name,
            audioPath: undefined,
            status: 'idle',
          };
        }
        return {
          ...c,
          cloneProfileId: undefined,
          voice: cfg.fallbackVoice,
          pitch: 0,
          detectedGender: cfg.gender,
          speakerLabel: cfg.label,
          audioPath: undefined,
          status: 'idle',
        };
      })
    );
    onNotify(
      matchedClone
        ? `ដាក់តួអង្គ "${cfg.label}" → Clone "${matchedClone.name}" (${hasSel ? `${selectedIds.size} ជួរ` : 'ទាំងអស់'
        })!`
        : `ដាក់តួអង្គ "${cfg.label}" (${hasSel ? `${selectedIds.size} ជួរ` : 'ទាំងអស់'
        })! ចុច 3. Generate Voices ដើម្បីបង្កើតសំឡេង។`
    );
  };

  const deleteSelectedCues = () => {
    if (selectedIds.size === 0) return;
    setCues((prev) => prev.filter((c) => !selectedIds.has(c.id)));
    setSelectedIds(new Set());
  };

  const toggleCueGender = (cueId: string) => {
    setCues((prev) =>
      prev.map((c) => {
        if (c.id !== cueId) return c;
        const isFemale =
          c.detectedGender === 'Female' || c.voice.includes('Sreymom');
        const nextGender = isFemale ? 'Male' : 'Female';
        return {
          ...c,
          detectedGender: nextGender,
          speakerLabel: nextGender === 'Female' ? 'ស្រី ១' : 'ប្រុស ១',
          voice:
            nextGender === 'Female'
              ? 'km-KH-SreymomNeural'
              : 'km-KH-PisethNeural',
          pitch: 0,
        };
      })
    );
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, sec);
    lastPlayedCueIdRef.current = null;
    if (videoRef.current) videoRef.current.currentTime = clamped;
    if (fullVideoRef.current) fullVideoRef.current.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const jumpCue = (dir: -1 | 1) => {
    if (cues.length === 0) return;
    const idx = activeCue ? cues.findIndex((c) => c.id === activeCue.id) : -1;
    const nextIdx = Math.max(0, Math.min(cues.length - 1, idx + dir));
    seekTo(cues[nextIdx].startSec);
  };

  const toggleVideoPlay = () => {
    const v = fullscreenPreview ? fullVideoRef.current : videoRef.current;
    if (!v) return;
    if (!isPlaying) {
      if (v.error) {
        pendingAutoPlayRef.current = true;
        setIsBufferingPlay(true);
        void handleVideoDecodeError();
        return;
      }
      pendingAutoPlayRef.current = true;
      if (v.readyState < 2) {
        setIsBufferingPlay(true);
        onNotify('កំពុងផ្ទុកវីដេអូ ដើម្បីចាក់មើល...');
      }
      void v
        .play()
        .then(() => {
          pendingAutoPlayRef.current = false;
          setIsBufferingPlay(false);
          setVideoFrameReady(true);
          setIsPlaying(true);
        })
        .catch(() => {
          if (videoPath && previewVideoPath === videoPath && v.readyState < 2) {
            pendingAutoPlayRef.current = true;
            setIsBufferingPlay(true);
            if (!busyTaskRef.current && !autoFixedPathsRef.current.has(videoPath)) {
              autoFixedPathsRef.current.add(videoPath);
              void handleFixVideoPreview();
            }
          } else {
            pendingAutoPlayRef.current = false;
            setIsBufferingPlay(false);
            setIsPlaying(false);
          }
        });
    } else {
      pendingAutoPlayRef.current = false;
      setIsBufferingPlay(false);
      v.pause();
      cueAudioRef.current?.pause();
      setIsPlaying(false);
    }
  };

  const openFullscreenPreview = (targetPath?: string) => {
    const pathToWatch = targetPath || videoPath;
    if (!pathToWatch) return;
    if (targetPath) {
      void loadVideoFile(targetPath);
    }
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
      setIsPlaying(false);
    }
    setFullscreenPreview(true);
    setTimeout(() => {
      if (fullVideoRef.current) {
        fullVideoRef.current.currentTime = targetPath ? 0 : currentTime;
        void fullVideoRef.current
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => undefined);
      }
    }, 80);
  };

  const handleFixVideoPreview = async () => {
    if (!window.ttsApi || !videoPath) return;
    onError(null);
    cancelRequestedRef.current = false;
    setBusyTask('កំពុងជួសជុលរូបភាពវីដេអូ H.264 ដើម្បីចាក់មើលច្បាស់...');
    try {
      const proxy = await window.ttsApi.ensurePlayablePreview(videoPath, true);
      setPreviewVideoPath(proxy);
      onNotify('ជួសជុលរូបភាពវីដេអូរួចរាល់ — អាចចុចចាក់មើលបានហើយ!');
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyTask(null);
    }
  };

  const handleVideoDecodeError = async () => {
    if (!window.ttsApi || !videoPath || previewVideoPath !== videoPath) return;
    await handleFixVideoPreview();
  };

  const totalDuration = probe?.durationSec || 60;

  return (
    <div className="flex h-full w-full flex-col gap-1.5 overflow-hidden px-3 py-1.5">
      <audio ref={cueAudioRef} className="hidden" />
      <audio
        ref={bgmAudioRef}
        src={bgmAudioPath ? localMediaUrl(bgmAudioPath) : undefined}
        className="hidden"
      />
      <input
        ref={srtFileInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa,.txt"
        onChange={(e) => void handleFallbackSrtInput(e)}
        className="hidden"
      />

      {/* 1. Compact 3D Cyber Pipeline Toolbar */}
      <div className="panel-3d relative z-20 flex shrink-0 flex-wrap items-center gap-1.5 rounded-xl border border-cyan-500/25 bg-slate-950/90 px-2.5 py-1.5 text-xs">
        <button
          onClick={() => void handleOpenVideo()}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-cyan-300 ring-1 ring-cyan-500/40 hover:bg-slate-700"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="max-w-[140px] truncate">
            {probe ? probe.fileName : 'បើកវីដេអូ'}
          </span>
        </button>

        {videoPath && (
          <button
            onClick={handleCloseVideo}
            disabled={Boolean(busyTask)}
            className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2 py-1 font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/35 disabled:opacity-40"
            title="បិទវីដេអូដែលធ្វើរួចចេញ ដើម្បីដាក់វីដេអូថ្មីចូល"
          >
            <X className="h-3.5 w-3.5" />
            បិទវីដេអូ
          </button>
        )}

        <button
          onClick={() => void handleImportSrt()}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
          title="នាំចូលឯកសារ .SRT (Import SRT)"
        >
          <Upload className="h-3.5 w-3.5 text-indigo-400" />
          Import SRT
        </button>

        <button
          disabled={cues.length === 0}
          onClick={() => void handleExportSrt()}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          title="រក្សាទុកជាឯកសារ .SRT (Export SRT)"
        >
          <Download className="h-3.5 w-3.5 text-emerald-400" />
          Export SRT
        </button>

        <button
          disabled={Boolean(busyTask) || !videoPath}
          onClick={() => void handleOcrSubtitles()}
          className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2 py-1 font-medium text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30 disabled:opacity-40"
          title="OCR អានអក្សរចិន/អង់គ្លេសលើវីដេអូ (ត្រូវការ Gemini API Key ក្នុង Settings)"
        >
          <ScanText className="h-3.5 w-3.5" />
          OCR អានអក្សរ
        </button>

        <select
          value={whisperModel}
          onChange={(e) => setWhisperModel(e.target.value as WhisperModelSize)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-100"
          title="Whisper STT Model"
        >
          <option value="tiny">STT: Tiny (លឿនបំផុត 3x)</option>
          <option value="base">STT: Base (ច្បាស់ល្មម)</option>
          <option value="small">STT: Small</option>
          <option value="medium">STT: Medium</option>
          <option value="large-v3">STT: Large-v3</option>
        </select>

        <select
          value={translator}
          onChange={(e) => setTranslator(e.target.value as TranslatorEngine)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-100"
          title="AI Translator Engine"
        >
          <option value="gemini-web">TL: Gemini Web (ច្បាស់ • ឥតគិតថ្លៃ)</option>
          <option value="free-google">TL: Free Google (Fast)</option>
          <option value="gemini">TL: Gemini AI (API Key)</option>
          <option value="openai-compatible">TL: OpenAI / Ollama</option>
        </select>

        <select
          value={sourceLang}
          onChange={(e) => setSourceLang(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-slate-100"
        >
          <option value="auto">Src: Auto</option>
          <option value="zh">Chinese</option>
          <option value="en">English</option>
          <option value="th">Thai</option>
          <option value="vi">Vietnamese</option>
          <option value="ja">Japanese</option>
          <option value="ko">Korean</option>
        </select>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            disabled={Boolean(busyTask) || !videoPath}
            onClick={() => void handleTranscribe()}
            style={{ '--tile-delay': '0.1s' } as React.CSSProperties}
            className="tool-tile-3d inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1 font-semibold text-indigo-200 ring-1 ring-indigo-400/50 hover:bg-indigo-500/30 disabled:opacity-40"
          >
            <AudioLines className="h-3.5 w-3.5" />
            1. ស្រង់អក្សរ
          </button>

          <button
            disabled={Boolean(busyTask) || cues.length === 0}
            onClick={() => void handleTranslateAll()}
            style={{ '--tile-delay': '0.35s' } as React.CSSProperties}
            className="tool-tile-3d inline-flex items-center gap-1 rounded-lg bg-cyan-500/25 px-2.5 py-1 font-semibold text-cyan-100 ring-1 ring-cyan-400/60 hover:bg-cyan-500/35 disabled:opacity-40"
          >
            <Languages className="h-3.5 w-3.5" />
            2. ចុចប្រែខ្មែរ
          </button>

          <button
            disabled={Boolean(busyTask) || cues.length === 0}
            onClick={() => setShowGeminiWebModal(true)}
            style={{ '--tile-delay': '0.6s' } as React.CSSProperties}
            className="tool-tile-3d inline-flex items-center gap-1 rounded-lg bg-indigo-500/25 px-2.5 py-1 font-semibold text-indigo-100 ring-1 ring-indigo-400/60 hover:bg-indigo-500/35 disabled:opacity-40"
            title="បើក Gemini Web ➔ Auto-Paste ឲ្យ Gemini បកខ្មែរច្បាស់ និង Auto-Copy ចូលវិញ"
          >
            <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
            Gemini បកខ្មែរ
          </button>

          <button
            disabled={Boolean(busyTask) || !videoPath}
            onClick={() => void handleOneClickDub()}
            style={{ '--tile-delay': '0.85s' } as React.CSSProperties}
            className="tool-tile-3d inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 px-3 py-1 font-bold text-slate-950 shadow-sm hover:brightness-110 disabled:opacity-40"
            title="One Click៖ ស្រង់អក្សរ ➔ បកប្រែ Gemini ➔ បង្កើតសំឡេងខ្មែរពេញលេញដោយស្វ័យប្រវត្តិ"
          >
            <Zap className="h-3.5 w-3.5" />
            One Click
          </button>

          <button
            onClick={() => setShowCloneModal(true)}
            style={{ '--tile-delay': '1.1s' } as React.CSSProperties}
            className="tool-tile-3d inline-flex items-center gap-1 rounded-lg bg-fuchsia-500/20 px-2.5 py-1 font-semibold text-fuchsia-200 ring-1 ring-fuchsia-400/50 hover:bg-fuchsia-500/30"
            title="Voice Clone Studio (ចម្លងសំឡេងពីវីដេអូផ្ទាល់)"
          >
            <Mic2 className="h-3.5 w-3.5" />
            Clone{clonedProfiles.length > 0 ? ` (${clonedProfiles.length})` : ''}
          </button>

          {onOpenInCapCut && (
            <button
              disabled={!videoPath}
              onClick={() =>
                onOpenInCapCut({
                  videoPath,
                  cues,
                  overlays,
                  bgmAudioPath,
                })
              }
              style={{ '--tile-delay': '1.25s' } as React.CSSProperties}
              className={`tool-tile-3d inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-bold transition disabled:opacity-40 ${
                readyCount > 0
                  ? 'bg-gradient-to-r from-cyan-400 via-sky-400 to-emerald-400 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.45)] hover:brightness-110'
                  : 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50 hover:bg-cyan-500/30'
              }`}
              title="បើក CapCut Video Editor ដោយនាំយកវីដេអូ + សំឡេងខ្មែរ + Subtitle + Effects ដោយផ្ទាល់"
            >
              <Scissors className="h-3.5 w-3.5" />
              EDIT VIDEO
            </button>
          )}

          <button
            disabled={Boolean(busyTask) || !videoPath}
            onClick={() => openFullscreenPreview()}
            style={{ '--tile-delay': '1.35s' } as React.CSSProperties}
            className="tool-tile-3d inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-cyan-200 ring-1 ring-cyan-500/40 hover:bg-slate-700 disabled:opacity-40"
            title="Preview Video + Khmer Voice + Subtitles"
          >
            <Eye className="h-3.5 w-3.5 text-cyan-400" />
            Preview
          </button>

          <button
            disabled={Boolean(busyTask) || !videoPath}
            onClick={handleExportVideo}
            style={{ '--tile-delay': '1.6s' } as React.CSSProperties}
            className="tool-tile-3d inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-emerald-400 to-cyan-500 px-3 py-1 font-semibold text-slate-950 hover:brightness-110 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export MP4
          </button>

          {exportedVideoPath && (
            <button
              onClick={() => openFullscreenPreview(exportedVideoPath)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 font-semibold text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/30"
            >
              <Eye className="h-3.5 w-3.5" />
              មើល MP4 ថ្មី
            </button>
          )}
        </div>
      </div>

      {/* Busy Status with 3D Neon Percentage Progress & Cancel */}
      {busyTask && (
        <div className="panel-3d relative shrink-0 overflow-hidden rounded-xl border border-cyan-400/50 bg-slate-900/95 px-3 py-1.5 text-xs text-cyan-100">
          <div
            style={{ width: `${Math.max(4, Math.min(100, progressPct || 6))}%` }}
            className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-cyan-500/25 via-sky-500/20 to-indigo-500/25 transition-all duration-300"
          />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-cyan-400 drop-shadow-[0_0_6px_rgba(34,211,238,0.8)]" />
              <span className="truncate font-medium">
                {progressText || busyTask}
              </span>
            </div>
            <span className="shrink-0 rounded-full border border-cyan-400/50 bg-cyan-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-200">
              {Math.max(0, Math.min(100, Math.round(progressPct)))}%
            </span>
            <button
              onClick={() => void handleCancelBusyTask()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-gradient-to-b from-rose-500 to-rose-600 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] hover:brightness-110"
            >
              <Square className="h-3 w-3" />
              បោះបង់ (Cancel)
            </button>
          </div>
        </div>
      )}

      {/* One Click Completion / Error Resume Inline Banner with Prominent EDIT VIDEO */}
      {!busyTask && (oneClickStatus.status === 'done' || oneClickStatus.status === 'error' || (readyCount > 0 && videoPath)) && (
        <div
          className={`panel-3d flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs ${
            oneClickStatus.status === 'error'
              ? 'border-rose-400/50 bg-rose-950/35 text-rose-100'
              : 'border-emerald-400/50 bg-emerald-950/30 text-emerald-100'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {oneClickStatus.status === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <span className="truncate font-medium">
              {oneClickStatus.status === 'error'
                ? `${oneClickStatus.stage}: ${oneClickStatus.error ?? ''}`
                : oneClickStatus.status === 'done'
                  ? oneClickStatus.stage
                  : `សំឡេងខ្មែររួចរាល់ ${readyCount}/${cues.length} ជួរ — ត្រៀម EDIT VIDEO ឬ Export បានភ្លាម!`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {oneClickStatus.status === 'error' && (
              <button
                onClick={() => void handleOneClickDub()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1 font-bold text-slate-950 hover:bg-amber-300"
              >
                <Zap className="h-3.5 w-3.5" />
                បន្តការងារ (Resume)
              </button>
            )}
            {onOpenInCapCut && videoPath && (
              <button
                onClick={() =>
                  onOpenInCapCut({
                    videoPath,
                    cues,
                    overlays,
                    bgmAudioPath,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-emerald-400 px-3.5 py-1 font-extrabold text-slate-950 shadow-[0_0_16px_rgba(16,185,129,0.45)] hover:brightness-110"
              >
                <Scissors className="h-3.5 w-3.5" />
                EDIT VIDEO
              </button>
            )}
          </div>
        </div>
      )}

      {/* Durable Crash/Power-Outage Resume Banner */}
      {resumeCandidate && videoPath && cues.length === 0 && !busyTask && (
        <div className="panel-3d flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-100">
          <div className="flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 text-amber-300" />
            <span>
              រកឃើញការងារដែលបានរក្សាទុក ({resumeCandidate.cues.length} ជួរ • ដំណាក់កាល{' '}
              <b>{resumeCandidate.stage}</b>) — ចង់បន្តពីកន្លែងចុងក្រោយទេ?
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                setCues(resumeCandidate.cues);
                if (resumeCandidate.overlays) {
                  setOverlays((prev) => ({ ...prev, ...resumeCandidate.overlays }));
                }
                if (resumeCandidate.bgmAudioPath) {
                  setBgmAudioPath(resumeCandidate.bgmAudioPath);
                }
                setResumeCandidate(null);
                onNotify(
                  `បានស្ដារការងារឡើងវិញ ${resumeCandidate.cues.length} ជួរដោយជោគជ័យ!`
                );
              }}
              className="rounded-lg bg-amber-400 px-3 py-1 font-semibold text-slate-950 hover:bg-amber-300"
            >
              បន្តការងារចាស់ (Resume Job)
            </button>
            <button
              onClick={() => {
                if (videoPath) void window.ttsApi?.clearJobCheckpoint(videoPath);
                setResumeCandidate(null);
              }}
              className="rounded-lg border border-amber-400/40 px-2 py-1 text-amber-200 hover:bg-amber-500/20"
              title="លុប Checkpoint ចាស់"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. Middle One-Screen Workspace (Zero Outer Scroll) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 lg:grid-cols-12">
        {/* LEFT: Far-Left 3D Neon Tool Dock + Full-Height Player */}
        <div
          className={`flex min-h-0 flex-row gap-1.5 transition-all duration-200 ${widePlayer ? 'lg:col-span-8' : 'lg:col-span-6'
            }`}
        >
          {/* Far-Left Vertical 3D Neon Tool Column ("មុខកែខាងក្រោមវីដេអូទាំងអស់ មកដាក់ខាងឆ្វេងមួយជួរ + ភ្លើងរត់ចុះឡើង") */}
          <div className="panel-3d relative flex w-[84px] shrink-0 flex-col gap-1 overflow-y-auto overflow-x-hidden rounded-xl border border-cyan-500/30 bg-slate-950/90 p-1.5">
            <div className="cyber-vertical-runner pointer-events-none" />

            <button
              disabled={Boolean(busyTask)}
              onClick={() => void handleToggleIsolateBgm()}
              style={{ '--tile-delay': '0s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold disabled:opacity-40 ${overlays.isolateBgm
                  ? 'border border-fuchsia-400/80 bg-gradient-to-b from-fuchsia-500/35 to-purple-900/50 text-fuchsia-100 shadow-[0_0_12px_rgba(217,70,239,0.55)]'
                  : 'border border-fuchsia-500/25 bg-slate-900/80 text-fuchsia-200/85 hover:border-fuchsia-400/60'
                }`}
              title="បិទសំឡេងនិយាយដើម នៅសល់តែភ្លេង BGM"
            >
              <Music className="h-3.5 w-3.5 text-fuchsia-300" />
              <span>BGM {overlays.isolateBgm ? 'ON' : ''}</span>
            </button>

            <button
              onClick={() =>
                setOverlays((o) => ({ ...o, blurEnabled: !o.blurEnabled }))
              }
              style={{ '--tile-delay': '0.25s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${overlays.blurEnabled
                  ? 'border border-cyan-400/85 bg-gradient-to-b from-cyan-500/35 to-sky-900/50 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.55)]'
                  : 'border border-cyan-500/25 bg-slate-900/80 text-cyan-200/85 hover:border-cyan-400/60'
                }`}
              title="បើក/បិទប្រអប់ Blur អក្សរដើម"
            >
              <EyeOff className="h-3.5 w-3.5 text-cyan-300" />
              <span>Blur {overlays.blurEnabled ? 'ON' : ''}</span>
            </button>

            <div className="flex flex-col gap-0.5">
              <button
                onClick={() => {
                  if (!overlays.logoPath) {
                    void handlePickLogo();
                  } else {
                    setOverlays((o) => ({ ...o, logoEnabled: !o.logoEnabled }));
                  }
                }}
                style={{ '--tile-delay': '0.5s' } as React.CSSProperties}
                className={`tool-tile-3d flex w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${overlays.logoEnabled && overlays.logoPath
                    ? 'border border-indigo-400/85 bg-gradient-to-b from-indigo-500/35 to-blue-900/50 text-indigo-100 shadow-[0_0_12px_rgba(129,140,248,0.55)]'
                    : 'border border-indigo-500/25 bg-slate-900/80 text-indigo-200/85 hover:border-indigo-400/60'
                  }`}
                title="ដាក់ Logo លើវីដេអូភ្លាម (អាចអូសផ្លាស់ទី និងបន្ថយ Opacity)"
              >
                <ImageIcon className="h-3.5 w-3.5 text-indigo-300" />
                <span>{overlays.logoPath ? `Logo ${overlays.logoEnabled ? 'ON' : 'OFF'}` : 'ដាក់ Logo'}</span>
              </button>
              {overlays.logoPath && (
                <button
                  onClick={() => void handlePickLogo()}
                  className="rounded border border-indigo-500/30 bg-slate-900/80 py-0.5 text-[9px] text-indigo-300 hover:bg-indigo-500/20"
                  title="ប្តូររូប Logo ថ្មី"
                >
                  ប្តូរ Logo
                </button>
              )}
            </div>

            <button
              onClick={() =>
                setOverlays((o) => ({ ...o, burnSubtitles: !o.burnSubtitles }))
              }
              style={{ '--tile-delay': '0.75s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${overlays.burnSubtitles
                  ? 'border border-emerald-400/85 bg-gradient-to-b from-emerald-500/35 to-teal-900/50 text-emerald-100 shadow-[0_0_12px_rgba(52,211,153,0.5)]'
                  : 'border border-emerald-500/25 bg-slate-900/80 text-emerald-200/85 hover:border-emerald-400/60'
                }`}
              title="បើក/បិទអក្សរ Subtitle ខ្មែរ"
            >
              <Subtitles className="h-3.5 w-3.5 text-emerald-300" />
              <span>Sub {overlays.burnSubtitles ? 'ON' : 'OFF'}</span>
            </button>

            <button
              onClick={() => setShowSubStyleModal(true)}
              style={{ '--tile-delay': '1s' } as React.CSSProperties}
              className="tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg border border-amber-500/35 bg-gradient-to-b from-amber-500/20 to-slate-900/80 px-1 py-1.5 text-[10px] font-semibold text-amber-200 hover:border-amber-400"
              title="កែម៉ូដអក្សរ Subtitle (24 Presets)"
            >
              <Palette className="h-3.5 w-3.5 text-amber-300" />
              <span>Style អក្សរ</span>
            </button>

            <button
              onClick={() =>
                setOverlays((o) => ({ ...o, flipHorizontal: !o.flipHorizontal }))
              }
              style={{ '--tile-delay': '1.25s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${overlays.flipHorizontal
                  ? 'border border-sky-400/85 bg-gradient-to-b from-sky-500/35 to-blue-900/50 text-sky-100 shadow-[0_0_12px_rgba(56,189,248,0.55)]'
                  : 'border border-sky-500/25 bg-slate-900/80 text-sky-200/85 hover:border-sky-400/60'
                }`}
              title="ត្រឡប់វីដេអូឆ្វេង-ស្តាំ (Flip ផ្តាច់ Copyright)"
            >
              <RefreshCw className="h-3.5 w-3.5 text-sky-300" />
              <span>ត្រឡប់ {overlays.flipHorizontal ? 'ON' : ''}</span>
            </button>

            <button
              onClick={() => {
                setShowDetailSliders(false);
                setShowSubTools(false);
                setShowQuickColor((s) => !s);
              }}
              style={{ '--tile-delay': '1.5s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${showQuickColor ||
                  Math.abs(overlays.brightness) > 0.01 ||
                  Math.abs(overlays.contrast - 1) > 0.01 ||
                  Math.abs(overlays.saturation - 1) > 0.01 ||
                  Math.abs(overlays.hueRotate ?? 0) >= 1 ||
                  (overlays.zoomScale ?? 100) > 100.5
                  ? 'border border-rose-400/85 bg-gradient-to-b from-rose-500/35 to-pink-900/50 text-rose-100 shadow-[0_0_12px_rgba(244,63,94,0.55)]'
                  : 'border border-rose-500/25 bg-slate-900/80 text-rose-200/85 hover:border-rose-400/60'
                }`}
              title="សារេពណ៌ និង Zoom ផ្តាច់ Copyright"
            >
              <Sliders className="h-3.5 w-3.5 text-rose-300" />
              <span>Copyright</span>
            </button>

            <button
              onClick={() => {
                setShowQuickColor(false);
                setShowDetailSliders(false);
                setActiveToolTab('text');
                setShowSubTools((s) => (s && activeToolTab === 'text' ? false : true));
              }}
              style={{ '--tile-delay': '1.75s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${overlays.textOverlayEnabled || overlays.watermarkEnabled || (showSubTools && activeToolTab === 'text')
                  ? 'border border-violet-400/85 bg-gradient-to-b from-violet-500/35 to-purple-900/50 text-violet-100 shadow-[0_0_12px_rgba(167,139,250,0.5)]'
                  : 'border border-violet-500/25 bg-slate-900/80 text-violet-200/85 hover:border-violet-400/60'
                }`}
              title="ដាក់ Text / Watermark រត់លើវីដេអូ"
            >
              <Type className="h-3.5 w-3.5 text-violet-300" />
              <span>Text / WM</span>
            </button>

            <button
              onClick={() => {
                setShowQuickColor(false);
                setShowDetailSliders(false);
                setActiveToolTab('audio');
                setShowSubTools((s) => (s && activeToolTab === 'audio' ? false : true));
              }}
              style={{ '--tile-delay': '2s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${showSubTools && activeToolTab === 'audio'
                  ? 'border border-teal-400/85 bg-gradient-to-b from-teal-500/35 to-slate-900 text-teal-100'
                  : 'border border-teal-500/25 bg-slate-900/80 text-teal-200/85 hover:border-teal-400/60'
                }`}
              title="លៃតម្រូវសំឡេងដើម / BGM"
            >
              <Volume2 className="h-3.5 w-3.5 text-teal-300" />
              <span>Audio Mix</span>
            </button>

            <button
              onClick={() => setShowCoverModal(true)}
              style={{ '--tile-delay': '2.1s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${overlays.coverEnabled && overlays.coverImagePath
                  ? 'border border-emerald-400/85 bg-gradient-to-b from-emerald-500/35 to-teal-900/50 text-emerald-100 shadow-[0_0_12px_rgba(52,211,153,0.45)]'
                  : 'border border-emerald-500/25 bg-slate-900/80 text-emerald-200/85 hover:border-emerald-400/60'
                }`}
              title="ដាក់រូបគម្របវីដេអូ (Cover Image / Thumbnail)"
            >
              <ImageIcon className="h-3.5 w-3.5 text-emerald-300" />
              <span>{overlays.coverEnabled && overlays.coverImagePath ? 'Cover ON' : 'Cover'}</span>
            </button>

            <button
              onClick={() => setShowPresetModal(true)}
              style={{ '--tile-delay': '2.2s' } as React.CSSProperties}
              className={`tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${presets.some((p) => p.isDefault)
                  ? 'border border-cyan-400/85 bg-gradient-to-b from-cyan-500/35 to-sky-900/50 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.45)]'
                  : 'border border-cyan-500/25 bg-slate-900/80 text-cyan-200/85 hover:border-cyan-400/60'
                }`}
              title="Preset Settings (រក្សាទុក Logo, Blur, Sub Style, Cover សម្រាប់វីដេអូថ្មី)"
            >
              <Layers className="h-3.5 w-3.5 text-cyan-300" />
              <span>Presets{presets.length > 0 ? ` (${presets.length})` : ''}</span>
            </button>

            <button
              onClick={() => {
                setShowQuickColor(false);
                setShowSubTools(false);
                setShowDetailSliders((s) => !s);
              }}
              style={{ '--tile-delay': '2.35s' } as React.CSSProperties}
              className={`tool-tile-3d mt-auto flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-semibold ${showDetailSliders
                  ? 'border border-amber-400/85 bg-gradient-to-b from-amber-500/35 to-slate-900 text-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.45)]'
                  : 'border border-slate-700 bg-slate-900/80 text-slate-300 hover:border-amber-400/60'
                }`}
              title="សារេលម្អិត (Blur, Logo Opacity, Subtitle Size & Color)"
            >
              <Sliders className="h-3.5 w-3.5 text-amber-300" />
              <span>សារេលម្អិត</span>
            </button>
          </div>

          {/* Clean Full-Height Player Panel (Video Stage stays 100% large at all times) */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingVideo(true);
            }}
            onDragLeave={() => setIsDraggingVideo(false)}
            onDrop={(e) => void handleDropVideo(e)}
            className={`panel-3d flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-slate-950/90 p-2 transition ${isDraggingVideo
                ? 'border-cyan-400 ring-2 ring-cyan-400/40'
                : 'border-cyan-500/25'
              }`}
          >
            {/* Player Top Pills (SRT ON, Timeline ON, Sub Tools, Pop-out) */}
            <div className="mb-1.5 flex shrink-0 flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-semibold text-slate-300">Player 01</span>

              <button
                onClick={() => setShowSrtOverlay((s) => !s)}
                className={`rounded-full px-2 py-0.5 font-medium ${showSrtOverlay
                    ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/40'
                    : 'bg-slate-800 text-slate-400'
                  }`}
              >
                SRT {showSrtOverlay ? 'ON' : 'OFF'}
              </button>

              <button
                onClick={() => setShowTimeline((s) => !s)}
                className={`rounded-full px-2 py-0.5 font-medium ${showTimeline
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40'
                    : 'bg-slate-800 text-slate-400'
                  }`}
              >
                Timeline {showTimeline ? 'ON' : 'OFF'}
              </button>

              <button
                onClick={() => setShowSubTools((s) => !s)}
                className={`rounded-full px-2 py-0.5 font-medium ${showSubTools
                    ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/40'
                    : 'bg-slate-800 text-slate-400'
                  }`}
              >
                Sub Tools {showSubTools ? 'ON' : 'OFF'}
              </button>

              <div className="ml-auto flex items-center gap-1">
                <button
                  onClick={() => setWidePlayer((w) => !w)}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition ${widePlayer
                      ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  title="ពង្រីក / បង្រួមផ្ទាំង Player ស្រួលសារេ Blur & Logo"
                >
                  <Maximize2 className="h-3 w-3" />
                  {widePlayer ? 'ទំហំស្ដង់ដារ' : 'Player ធំ'}
                </button>
                <button
                  disabled={!videoPath || Boolean(busyTask)}
                  onClick={() => void handleFixVideoPreview()}
                  className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-amber-300 hover:bg-slate-700 disabled:opacity-40"
                  title="បើវីដេអូខ្មៅ ឬចាក់មិនដើរ ចុចទីនេះដើម្បីជួសជុលរូបភាព"
                >
                  <RefreshCw className="h-3 w-3" />
                  ជួសជុលរូប
                </button>
                <button
                  disabled={!videoPath}
                  onClick={() => openFullscreenPreview()}
                  className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-cyan-300 hover:bg-slate-700 disabled:opacity-40"
                >
                  <Maximize2 className="h-3 w-3" />
                  Pop-out
                </button>
              </div>
            </div>

            {/* Video Canvas (Animated 3D Cyber wings clearly visible around vertical videos!) */}
            {videoPath ? (
              <div
                ref={playerViewportRef}
                className="relative flex min-h-[260px] flex-1 items-center justify-center overflow-hidden rounded-lg bg-slate-950/35 ring-1 ring-cyan-500/25"
              >
                <CyberNeuralBg contained />
                <div
                  ref={previewStageRef}
                  style={fitVideoBoxStyle(playerBoxSize, probe)}
                  className="relative z-10 flex items-center justify-center overflow-hidden bg-black/85 shadow-[0_0_28px_rgba(0,0,0,0.9)]"
                >
                  {posterPath && !videoFrameReady && (
                    <img
                      src={localMediaUrl(posterPath)}
                      alt="Video Preview"
                      onClick={toggleVideoPlay}
                      style={buildVideoStyle()}
                      className="pointer-events-auto absolute inset-0 h-full w-full cursor-pointer object-contain transition-transform duration-150"
                    />
                  )}
                  {!videoFrameReady && !posterPath && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-[11px] text-cyan-200/80">
                      <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
                      <span>កំពុងផ្ទុករូបភាពវីដេអូ...</span>
                    </div>
                  )}
                  <video
                    key={previewVideoPath || videoPath}
                    ref={videoRef}
                    src={localMediaUrl(previewVideoPath || videoPath)}
                    playsInline
                    preload="auto"
                    muted={
                      previewMuted ||
                      !overlays.keepOriginalAudio ||
                      (overlays.isolateBgm && Boolean(bgmAudioPath))
                    }
                    onLoadedMetadata={(e) => {
                      if (
                        e.currentTarget.videoWidth === 0 &&
                        videoPath &&
                        previewVideoPath === videoPath
                      ) {
                        void handleFixVideoPreview();
                      }
                    }}
                    onLoadedData={(e) => {
                      setVideoFrameReady(true);
                      if (pendingAutoPlayRef.current && e.currentTarget.paused) {
                        pendingAutoPlayRef.current = false;
                        void e.currentTarget.play().then(() => {
                          setIsBufferingPlay(false);
                          setIsPlaying(true);
                        }).catch(() => undefined);
                      }
                    }}
                    onCanPlay={(e) => {
                      setVideoFrameReady(true);
                      if (pendingAutoPlayRef.current && e.currentTarget.paused) {
                        pendingAutoPlayRef.current = false;
                        void e.currentTarget.play().then(() => {
                          setIsBufferingPlay(false);
                          setIsPlaying(true);
                        }).catch(() => undefined);
                      }
                    }}
                    onClick={toggleVideoPlay}
                    onTimeUpdate={(e) => {
                      if (!videoFrameReady && e.currentTarget.currentTime > 0) {
                        setVideoFrameReady(true);
                      }
                      handleVideoTimeUpdate(e.currentTarget.currentTime);
                    }}
                    onPlaying={() => {
                      pendingAutoPlayRef.current = false;
                      setIsBufferingPlay(false);
                      setVideoFrameReady(true);
                      setIsPlaying(true);
                    }}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => {
                      if (!pendingAutoPlayRef.current) setIsPlaying(false);
                    }}
                    onEnded={() => {
                      setIsBufferingPlay(false);
                      setIsPlaying(false);
                    }}
                    onError={() => {
                      setIsBufferingPlay(false);
                      void handleVideoDecodeError();
                    }}
                    style={buildVideoStyle()}
                    className={`relative h-full w-full cursor-pointer object-contain transition-transform duration-150 ${videoFrameReady ? 'opacity-100' : 'opacity-0'
                      }`}
                  />

                  {overlays.blurEnabled && (
                    <div
                      onPointerDown={(e) => startBlurDrag(e, 'move')}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        left: `${overlays.blurX}%`,
                        top: `${overlays.blurY}%`,
                        width: `${overlays.blurWidth}%`,
                        height: `${overlays.blurHeight}%`,
                        backdropFilter: `blur(${Math.round(
                          overlays.blurStrength / 2
                        )}px)`,
                      }}
                      className="group absolute cursor-move select-none rounded border-2 border-cyan-400/80 bg-slate-900/25 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
                      title="អូសផ្លាស់ទី Blur ឬចាប់ចំណុចគែមដើម្បីពង្រីក/បង្រួម"
                    >
                      {(
                        [
                          { id: 'nw', cls: '-left-1.5 -top-1.5 cursor-nwse-resize' },
                          { id: 'n', cls: 'left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize' },
                          { id: 'ne', cls: '-right-1.5 -top-1.5 cursor-nesw-resize' },
                          { id: 'e', cls: '-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
                          { id: 'se', cls: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
                          { id: 's', cls: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
                          { id: 'sw', cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
                          { id: 'w', cls: '-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
                        ] as const
                      ).map((pt) => (
                        <span
                          key={pt.id}
                          onPointerDown={(e) => startBlurDrag(e, pt.id)}
                          className={`absolute h-2.5 w-2.5 rounded-full border border-slate-950 bg-cyan-300 shadow ${pt.cls}`}
                        />
                      ))}
                    </div>
                  )}

                  {showQuickColor && (
                    <div className="space-y-1.5 rounded-lg border border-rose-500/30 bg-slate-900/90 p-1.5 text-[10px] text-slate-300">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={applyCopyrightBypassPreset}
                          className="rounded bg-gradient-to-r from-rose-500 to-amber-500 px-2 py-0.5 font-semibold text-slate-950 hover:brightness-110"
                        >
                          ⚡ ផ្តាច់ Copyright Auto (Flip+Color+Zoom)
                        </button>
                        <button
                          onClick={resetCopyrightPreset}
                          className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
                        >
                          Reset ដើម
                        </button>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5 text-[10px] text-slate-400">
                        <label>
                          Bright {overlays.brightness.toFixed(2)}
                          <input
                            type="range"
                            min={-0.3}
                            max={0.3}
                            step={0.02}
                            value={overlays.brightness}
                            onChange={(e) =>
                              setOverlays({ ...overlays, brightness: Number(e.target.value) })
                            }
                            className="w-full accent-rose-400"
                          />
                        </label>
                        <label>
                          Contrast {overlays.contrast.toFixed(2)}
                          <input
                            type="range"
                            min={0.7}
                            max={1.5}
                            step={0.04}
                            value={overlays.contrast}
                            onChange={(e) =>
                              setOverlays({ ...overlays, contrast: Number(e.target.value) })
                            }
                            className="w-full accent-rose-400"
                          />
                        </label>
                        <label>
                          Sat {overlays.saturation.toFixed(2)}
                          <input
                            type="range"
                            min={0.5}
                            max={1.8}
                            step={0.04}
                            value={overlays.saturation}
                            onChange={(e) =>
                              setOverlays({ ...overlays, saturation: Number(e.target.value) })
                            }
                            className="w-full accent-rose-400"
                          />
                        </label>
                        <label>
                          Hue {Math.round(overlays.hueRotate ?? 0)}°
                          <input
                            type="range"
                            min={-30}
                            max={30}
                            step={1}
                            value={overlays.hueRotate ?? 0}
                            onChange={(e) =>
                              setOverlays({ ...overlays, hueRotate: Number(e.target.value) })
                            }
                            className="w-full accent-amber-400"
                          />
                        </label>
                        <label>
                          Zoom {Math.round(overlays.zoomScale ?? 100)}%
                          <input
                            type="range"
                            min={100}
                            max={120}
                            step={1}
                            value={overlays.zoomScale ?? 100}
                            onChange={(e) =>
                              setOverlays({ ...overlays, zoomScale: Number(e.target.value) })
                            }
                            className="w-full accent-cyan-400"
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {showDetailSliders && overlays.logoEnabled && overlays.logoPath && (
                    <div
                      onPointerDown={(e) => startLogoDrag(e, 'move')}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        left: `${overlays.logoX}%`,
                        top: `${overlays.logoY}%`,
                        width: `${overlays.logoScale}%`,
                        opacity: (overlays.logoOpacity ?? 100) / 100,
                      }}
                      className="group absolute cursor-move select-none rounded border border-transparent hover:border-indigo-400/80"
                      title="អូសផ្លាស់ទី Logo ឬចាប់ជ្រុងក្រោមស្តាំដើម្បីប្តូរទំហំ"
                    >
                      <img
                        src={localMediaUrl(overlays.logoPath)}
                        alt="Logo"
                        draggable={false}
                        className="pointer-events-none block h-auto w-full select-none"
                      />
                      <span
                        onPointerDown={(e) => startLogoDrag(e, 'scale')}
                        className="absolute -bottom-1.5 -right-1.5 hidden h-3 w-3 cursor-nwse-resize rounded-full border border-slate-950 bg-indigo-400 shadow group-hover:block"
                        title="ពង្រីក/បង្រួម Logo"
                      />
                    </div>
                  )}

                  {overlays.textOverlayEnabled && overlays.overlayText && (
                    <div
                      style={
                        overlays.textOverlayMoving
                          ? {
                            left: `${(animTime * 18) % 72}%`,
                            top: `calc(${overlays.overlayTextY}% + ${Math.round(
                              Math.sin(animTime * 1.4) * 14
                            )}px)`,
                            color: overlays.overlayTextColor,
                            fontSize: `${Math.max(12, overlays.overlayTextSize * 0.4)}px`,
                          }
                          : {
                            left: 0,
                            right: 0,
                            top: `${overlays.overlayTextY}%`,
                            textAlign: 'center',
                            color: overlays.overlayTextColor,
                            fontSize: `${Math.max(12, overlays.overlayTextSize * 0.4)}px`,
                          }
                      }
                      className="pointer-events-none absolute whitespace-nowrap font-bold drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]"
                    >
                      {overlays.overlayText}
                    </div>
                  )}

                  {overlays.watermarkEnabled && overlays.watermarkText && (
                    <div
                      style={
                        overlays.watermarkMoving
                          ? {
                            left: `${(animTime * 15) % 70}%`,
                            top: `calc(18% + ${Math.round(
                              Math.sin(animTime * 1.5) * 18
                            )}px)`,
                            opacity: overlays.watermarkOpacity / 100,
                          }
                          : {
                            right: '12px',
                            top: '12px',
                            opacity: overlays.watermarkOpacity / 100,
                          }
                      }
                      className="pointer-events-none absolute whitespace-nowrap text-xs font-semibold text-white drop-shadow"
                    >
                      {overlays.watermarkText}
                    </div>
                  )}

                  {showSrtOverlay && activeCue && (
                    <div
                      style={buildPreviewSubtitleStyle(overlays, 0.48)}
                      className="pointer-events-none absolute inset-x-3 rounded px-2.5 py-1 text-center leading-relaxed"
                    >
                      {activeCue.translatedText || activeCue.sourceText}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div
                onClick={() => void handleOpenVideo()}
                className="flex min-h-[260px] flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-cyan-500/35 bg-slate-950/55 text-xs text-slate-300 backdrop-blur-sm hover:border-cyan-400"
              >
                <Film className="h-9 w-9 text-slate-600" />
                <span>ចុចទីនេះ ឬទម្លាក់វីដេអូចូល (Drop Video Here)</span>
                <span className="rounded-lg bg-cyan-500/20 px-3 py-1 text-cyan-300 ring-1 ring-cyan-500/40">
                  បើកវីដេអូ (Open Video)
                </span>
              </div>
            )}

            {/* Player Transport Bar */}
            <div className="mt-1.5 flex shrink-0 items-center gap-1.5 text-xs">
              <button
                disabled={!videoPath}
                onClick={toggleVideoPlay}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-cyan-500/20 px-2.5 text-cyan-200 ring-1 ring-cyan-400/40 hover:bg-cyan-500/30 disabled:opacity-40"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : isBufferingPlay ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {isPlaying ? 'ផ្អាក' : isBufferingPlay ? 'កំពុងផ្ទុក...' : 'ចាក់មើល'}
              </button>

              <button
                disabled={cues.length === 0}
                onClick={() => jumpCue(-1)}
                className="rounded bg-slate-800 p-1 text-slate-300 hover:text-white disabled:opacity-40"
                title="Previous cue"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                disabled={cues.length === 0}
                onClick={() => jumpCue(1)}
                className="rounded bg-slate-800 p-1 text-slate-300 hover:text-white disabled:opacity-40"
                title="Next cue"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>

              <input
                type="range"
                min={0}
                max={totalDuration}
                step={0.1}
                value={Math.min(currentTime, totalDuration)}
                onChange={(e) => seekTo(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer accent-cyan-400"
              />

              <span className="font-mono text-[10px] text-slate-400">
                {formatShortTime(currentTime)}/{formatShortTime(totalDuration)}
              </span>

              <select
                value={playbackRate}
                onChange={(e) => setPlaybackRate(Number(e.target.value))}
                className="rounded bg-slate-800 px-1 py-0.5 text-[10px] text-slate-200"
              >
                <option value={0.75}>0.75x</option>
                <option value={1}>1x</option>
                <option value={1.25}>1.25x</option>
                <option value={1.5}>1.5x</option>
              </select>

              <button
                onClick={() => setPreviewMuted((m) => !m)}
                className="rounded bg-slate-800 p-1 text-slate-300 hover:text-white"
              >
                {previewMuted ? (
                  <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {showQuickColor && (
              <div className="modal-3d fixed bottom-14 left-24 z-40 w-[min(92vw,540px)] overflow-hidden rounded-2xl border bg-slate-950/95 p-3 text-[10px] text-slate-200">
                <div className="relative z-10 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-cyan-500/25 pb-1.5">
                    <span className="font-bold text-rose-300">
                      ⚡ ផ្តាច់ Copyright Color & Zoom
                    </span>
                    <button
                      onClick={applyCopyrightBypassPreset}
                      className="btn-3d rounded-lg bg-gradient-to-r from-rose-500 to-amber-500 px-2.5 py-1 font-semibold text-slate-950 hover:brightness-110"
                    >
                      Auto Bypass (Flip+Color+Zoom)
                    </button>
                    <button
                      onClick={resetCopyrightPreset}
                      className="rounded-lg bg-slate-800/90 px-2 py-1 text-slate-300 hover:bg-slate-700"
                    >
                      Reset ដើម
                    </button>
                    <button
                      onClick={() => setShowQuickColor(false)}
                      className="ml-auto inline-flex items-center gap-0.5 rounded-lg bg-slate-800 px-2 py-1 text-slate-300 hover:bg-rose-500/30 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                      បិទ
                    </button>
                  </div>
                  <div className="grid grid-cols-5 gap-2 text-[10px] text-slate-300">
                    <label>
                      Bright {overlays.brightness.toFixed(2)}
                      <input
                        type="range"
                        min={-0.3}
                        max={0.3}
                        step={0.02}
                        value={overlays.brightness}
                        onChange={(e) =>
                          setOverlays({ ...overlays, brightness: Number(e.target.value) })
                        }
                        className="w-full accent-rose-400"
                      />
                    </label>
                    <label>
                      Contrast {overlays.contrast.toFixed(2)}
                      <input
                        type="range"
                        min={0.7}
                        max={1.5}
                        step={0.04}
                        value={overlays.contrast}
                        onChange={(e) =>
                          setOverlays({ ...overlays, contrast: Number(e.target.value) })
                        }
                        className="w-full accent-rose-400"
                      />
                    </label>
                    <label>
                      Sat {overlays.saturation.toFixed(2)}
                      <input
                        type="range"
                        min={0.5}
                        max={1.8}
                        step={0.04}
                        value={overlays.saturation}
                        onChange={(e) =>
                          setOverlays({ ...overlays, saturation: Number(e.target.value) })
                        }
                        className="w-full accent-rose-400"
                      />
                    </label>
                    <label>
                      Hue {Math.round(overlays.hueRotate ?? 0)}°
                      <input
                        type="range"
                        min={-30}
                        max={30}
                        step={1}
                        value={overlays.hueRotate ?? 0}
                        onChange={(e) =>
                          setOverlays({ ...overlays, hueRotate: Number(e.target.value) })
                        }
                        className="w-full accent-amber-400"
                      />
                    </label>
                    <label>
                      Zoom {Math.round(overlays.zoomScale ?? 100)}%
                      <input
                        type="range"
                        min={100}
                        max={120}
                        step={1}
                        value={overlays.zoomScale ?? 100}
                        onChange={(e) =>
                          setOverlays({ ...overlays, zoomScale: Number(e.target.value) })
                        }
                        className="w-full accent-cyan-400"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}

            {showDetailSliders && (
              <div className="modal-3d fixed bottom-14 left-24 z-40 w-[min(92vw,540px)] overflow-hidden rounded-2xl border bg-slate-950/95 p-3 text-[10px]">
                <div className="relative z-10 space-y-2">
                  <div className="flex items-center justify-between border-b border-cyan-500/25 pb-1.5">
                    <span className="font-bold text-cyan-200">
                      សារេលម្អិត (Sub Size / Blur / Logo)
                    </span>
                    <button
                      onClick={() => setShowDetailSliders(false)}
                      className="inline-flex items-center gap-0.5 rounded-lg bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-rose-500/30 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                      បិទ
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-emerald-300">
                    <label className="col-span-2">
                      Khmer Sub Size: {overlays.subtitleFontSize}px
                      <input
                        type="range"
                        min={24}
                        max={68}
                        value={overlays.subtitleFontSize}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            subtitleFontSize: Number(e.target.value),
                          })
                        }
                        className="w-full accent-emerald-400"
                      />
                    </label>
                    <label className="flex items-center justify-end gap-2">
                      Sub Color
                      <input
                        type="color"
                        value={overlays.subtitleColor}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            subtitleColor: e.target.value,
                          })
                        }
                        className="h-5 w-8 cursor-pointer rounded bg-slate-900"
                      />
                    </label>
                  </div>
                  {overlays.logoEnabled && overlays.logoPath && (
                    <div className="grid grid-cols-4 gap-1.5 text-indigo-300">
                      <label>
                        Logo Opacity {overlays.logoOpacity ?? 100}%
                        <input
                          type="range"
                          min={10}
                          max={100}
                          value={overlays.logoOpacity ?? 100}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              logoOpacity: Number(e.target.value),
                            })
                          }
                          className="w-full accent-indigo-400"
                        />
                      </label>
                      <label>
                        Logo Size {overlays.logoScale}%
                        <input
                          type="range"
                          min={4}
                          max={45}
                          value={overlays.logoScale}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              logoScale: Number(e.target.value),
                            })
                          }
                          className="w-full accent-indigo-400"
                        />
                      </label>
                      <label>
                        Logo X {Math.round(overlays.logoX)}%
                        <input
                          type="range"
                          min={0}
                          max={92}
                          value={Math.round(overlays.logoX)}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              logoX: Number(e.target.value),
                            })
                          }
                          className="w-full accent-indigo-400"
                        />
                      </label>
                      <label>
                        Logo Y {Math.round(overlays.logoY)}%
                        <input
                          type="range"
                          min={0}
                          max={92}
                          value={Math.round(overlays.logoY)}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              logoY: Number(e.target.value),
                            })
                          }
                          className="w-full accent-indigo-400"
                        />
                      </label>
                    </div>
                  )}
                  {overlays.blurEnabled && (
                    <div className="grid grid-cols-4 gap-1.5 text-cyan-300">
                      <label>
                        Blur Y {overlays.blurY}%
                        <input
                          type="range"
                          min={0}
                          max={90}
                          value={overlays.blurY}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurY: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Blur H {overlays.blurHeight}%
                        <input
                          type="range"
                          min={4}
                          max={35}
                          value={overlays.blurHeight}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurHeight: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Blur W {overlays.blurWidth}%
                        <input
                          type="range"
                          min={15}
                          max={100}
                          value={overlays.blurWidth}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurWidth: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Strength {overlays.blurStrength}
                        <input
                          type="range"
                          min={4}
                          max={28}
                          value={overlays.blurStrength}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurStrength: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Floating Collapsible Sub Tools Dock (Never squeezes Video Player height!) */}
          {showSubTools && (
            <div className="modal-3d fixed bottom-14 left-24 z-40 h-44 w-[min(92vw,540px)] overflow-y-auto overflow-x-hidden rounded-2xl border bg-slate-950/95 p-3 text-xs">
              <div className="relative z-10">
                <div className="mb-1.5 flex flex-wrap items-center gap-1 border-b border-slate-800 pb-1">
                  {(
                    [
                      { id: 'audio', label: 'Audio', icon: Volume2 },
                      { id: 'blur', label: 'Blur Box', icon: EyeOff },
                      { id: 'text', label: 'Text/WM', icon: Type },
                      { id: 'subtitles', label: 'Subtitles', icon: Subtitles },
                      { id: 'color', label: 'Color', icon: Palette },
                      { id: 'media', label: 'Music/Logo', icon: Music },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = activeToolTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setActiveToolTab(tab.id)}
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${active
                            ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50'
                            : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                          }`}
                      >
                        <Icon className="h-3 w-3" />
                        {tab.label}
                      </button>
                    );
                  })}
                  <button
                    onClick={() => setShowSubTools(false)}
                    className="ml-auto inline-flex items-center gap-0.5 rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-rose-500/30 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                    បិទ
                  </button>
                </div>

                {activeToolTab === 'audio' && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap gap-3">
                      <label className="flex items-center gap-1 text-slate-200">
                        <input
                          type="checkbox"
                          checked={overlays.keepOriginalAudio}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              keepOriginalAudio: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        Keep Orig Audio
                      </label>
                      <label className="flex items-center gap-1 text-slate-200">
                        <input
                          type="checkbox"
                          checked={overlays.isolateBgm}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              isolateBgm: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        Keep BGM Only
                      </label>
                      <label className="flex items-center gap-1 text-slate-200">
                        <input
                          type="checkbox"
                          checked={overlays.duckOriginalUnderSpeech}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              duckOriginalUnderSpeech: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        Auto-Duck
                      </label>
                    </div>
                    <div className="flex items-center gap-2 text-slate-400">
                      <span>Vol {overlays.originalAudioVolume}%</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={overlays.originalAudioVolume}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            originalAudioVolume: Number(e.target.value),
                          })
                        }
                        className="h-1.5 flex-1 accent-cyan-400"
                      />
                    </div>
                  </div>
                )}

                {activeToolTab === 'blur' && (
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-slate-200">
                      <input
                        type="checkbox"
                        checked={overlays.blurEnabled}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            blurEnabled: e.target.checked,
                          })
                        }
                        className="accent-cyan-400"
                      />
                      Blur Chinese Subtitles
                    </label>
                    <div className="grid grid-cols-4 gap-2 text-[10px] text-slate-400">
                      <label>
                        X {overlays.blurX}%
                        <input
                          type="range"
                          min={0}
                          max={80}
                          value={overlays.blurX}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurX: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Y {overlays.blurY}%
                        <input
                          type="range"
                          min={0}
                          max={90}
                          value={overlays.blurY}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurY: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        W {overlays.blurWidth}%
                        <input
                          type="range"
                          min={10}
                          max={100}
                          value={overlays.blurWidth}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurWidth: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        H {overlays.blurHeight}%
                        <input
                          type="range"
                          min={4}
                          max={40}
                          value={overlays.blurHeight}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              blurHeight: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {activeToolTab === 'text' && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap gap-2.5">
                      <label className="flex items-center gap-1 text-slate-200">
                        <input
                          type="checkbox"
                          checked={overlays.textOverlayEnabled}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              textOverlayEnabled: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        Title
                      </label>
                      <label className="flex items-center gap-1 text-cyan-300">
                        <input
                          type="checkbox"
                          checked={Boolean(overlays.textOverlayMoving)}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              textOverlayMoving: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        Text Moving
                      </label>
                      <label className="flex items-center gap-1 text-slate-200">
                        <input
                          type="checkbox"
                          checked={overlays.watermarkEnabled}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              watermarkEnabled: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        Watermark
                      </label>
                      <label className="flex items-center gap-1 text-indigo-300">
                        <input
                          type="checkbox"
                          checked={overlays.watermarkMoving}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              watermarkMoving: e.target.checked,
                            })
                          }
                          className="accent-indigo-400"
                        />
                        WM Moving
                      </label>
                      <label className="ml-auto flex items-center gap-1 text-[10px] text-slate-400">
                        WM Opacity {overlays.watermarkOpacity}%
                        <input
                          type="range"
                          min={10}
                          max={100}
                          value={overlays.watermarkOpacity}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              watermarkOpacity: Number(e.target.value),
                            })
                          }
                          className="w-16 accent-indigo-400"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={overlays.overlayText}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            overlayText: e.target.value,
                          })
                        }
                        placeholder="Title overlay..."
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                      />
                      <input
                        type="text"
                        value={overlays.watermarkText}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            watermarkText: e.target.value,
                          })
                        }
                        placeholder="Watermark..."
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                      />
                    </div>
                  </div>
                )}

                {activeToolTab === 'subtitles' && (
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 text-slate-200">
                      <input
                        type="checkbox"
                        checked={overlays.burnSubtitles}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            burnSubtitles: e.target.checked,
                          })
                        }
                        className="accent-cyan-400"
                      />
                      Burn-in Khmer Subtitles (Khmer OS Siemreap)
                    </label>
                    <div className="grid grid-cols-3 gap-2 text-[10px] text-slate-400">
                      <label>
                        Size {overlays.subtitleFontSize}
                        <input
                          type="range"
                          min={22}
                          max={72}
                          value={overlays.subtitleFontSize}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              subtitleFontSize: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Margin {overlays.subtitleMarginBottom}
                        <input
                          type="range"
                          min={16}
                          max={180}
                          value={overlays.subtitleMarginBottom}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              subtitleMarginBottom: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label className="flex items-center gap-2">
                        Color
                        <input
                          type="color"
                          value={overlays.subtitleColor}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              subtitleColor: e.target.value,
                            })
                          }
                          className="h-5 w-10 rounded bg-slate-950"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {activeToolTab === 'color' && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={overlays.aspectRatio}
                        onChange={(e) =>
                          setOverlays({
                            ...overlays,
                            aspectRatio: e.target
                              .value as VideoOverlaySettings['aspectRatio'],
                          })
                        }
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-100"
                      >
                        <option value="original">Ratio: Original</option>
                        <option value="9:16">9:16 Reels</option>
                        <option value="16:9">16:9 YouTube</option>
                        <option value="1:1">1:1 Square</option>
                      </select>
                      <label className="flex items-center gap-1 text-slate-200">
                        <input
                          type="checkbox"
                          checked={overlays.flipHorizontal}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              flipHorizontal: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        ត្រឡប់ (Flip)
                      </label>
                      <button
                        onClick={applyCopyrightBypassPreset}
                        className="rounded bg-rose-500/25 px-2 py-0.5 text-[10px] font-semibold text-rose-200 ring-1 ring-rose-400/40 hover:bg-rose-500/35"
                      >
                        ⚡ ផ្តាច់ Copyright Auto
                      </button>
                      <button
                        onClick={resetCopyrightPreset}
                        className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                      >
                        Reset
                      </button>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5 text-[10px] text-slate-400">
                      <label>
                        Bright {overlays.brightness.toFixed(2)}
                        <input
                          type="range"
                          min={-0.3}
                          max={0.3}
                          step={0.02}
                          value={overlays.brightness}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              brightness: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Contrast {overlays.contrast.toFixed(2)}
                        <input
                          type="range"
                          min={0.7}
                          max={1.5}
                          step={0.05}
                          value={overlays.contrast}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              contrast: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Sat {overlays.saturation.toFixed(2)}
                        <input
                          type="range"
                          min={0.5}
                          max={1.8}
                          step={0.05}
                          value={overlays.saturation}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              saturation: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                      <label>
                        Hue {Math.round(overlays.hueRotate ?? 0)}°
                        <input
                          type="range"
                          min={-30}
                          max={30}
                          step={1}
                          value={overlays.hueRotate ?? 0}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              hueRotate: Number(e.target.value),
                            })
                          }
                          className="w-full accent-amber-400"
                        />
                      </label>
                      <label>
                        Zoom {Math.round(overlays.zoomScale ?? 100)}%
                        <input
                          type="range"
                          min={100}
                          max={120}
                          step={1}
                          value={overlays.zoomScale ?? 100}
                          onChange={(e) =>
                            setOverlays({
                              ...overlays,
                              zoomScale: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {activeToolTab === 'media' && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={async () => {
                          const picked = await window.ttsApi?.pickAudioFile();
                          if (picked) {
                            setOverlays({ ...overlays, soundtrackPath: picked });
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                      >
                        <Music className="h-3 w-3 text-cyan-400" />
                        {overlays.soundtrackPath
                          ? overlays.soundtrackPath.split(/[\\/]/).pop()
                          : 'BGM Music'}
                      </button>
                      <button
                        onClick={() => void handlePickLogo()}
                        className="inline-flex items-center gap-1 rounded bg-indigo-500/20 px-2 py-1 text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/30"
                      >
                        <ImageIcon className="h-3 w-3 text-indigo-400" />
                        {overlays.logoPath
                          ? overlays.logoPath.split(/[\\/]/).pop()
                          : 'ជ្រើសរើស Logo'}
                      </button>
                      {overlays.logoPath && (
                        <label className="flex items-center gap-1 text-slate-200">
                          <input
                            type="checkbox"
                            checked={overlays.logoEnabled}
                            onChange={(e) =>
                              setOverlays({
                                ...overlays,
                                logoEnabled: e.target.checked,
                              })
                            }
                            className="accent-indigo-400"
                          />
                          Show Logo
                        </label>
                      )}
                    </div>
                    {overlays.logoPath && (
                      <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-400">
                        <label>
                          Logo Opacity {overlays.logoOpacity ?? 100}%
                          <input
                            type="range"
                            min={10}
                            max={100}
                            value={overlays.logoOpacity ?? 100}
                            onChange={(e) =>
                              setOverlays({
                                ...overlays,
                                logoOpacity: Number(e.target.value),
                              })
                            }
                            className="w-full accent-indigo-400"
                          />
                        </label>
                        <label>
                          Logo Size {overlays.logoScale}%
                          <input
                            type="range"
                            min={4}
                            max={45}
                            value={overlays.logoScale}
                            onChange={(e) =>
                              setOverlays({
                                ...overlays,
                                logoScale: Number(e.target.value),
                              })
                            }
                            className="w-full accent-indigo-400"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: Bulk Rail + Subtitle/SRT Cue Table */}
        <div
          className={`flex min-h-0 gap-1.5 transition-all duration-200 ${widePlayer ? 'lg:col-span-4' : 'lg:col-span-6'
            }`}
        >
          {/* Vertical 3D Cyber Bulk Action Rail with Vertical Light Runner */}
          <div className="panel-3d relative flex w-24 shrink-0 flex-col gap-1.5 overflow-y-auto overflow-x-hidden rounded-xl border border-cyan-500/25 bg-slate-950/90 p-1.5 text-[11px]">
            <div className="cyber-vertical-runner pointer-events-none" />
            <button
              disabled={cues.length === 0}
              onClick={toggleSelectAll}
              style={{ '--tile-delay': '0s' } as React.CSSProperties}
              className="tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg border border-cyan-500/25 bg-slate-900/90 p-1.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              {selectedIds.size === cues.length && cues.length > 0 ? (
                <Square className="h-3.5 w-3.5 text-cyan-400" />
              ) : (
                <CheckSquare className="h-3.5 w-3.5 text-cyan-400" />
              )}
              <span>{selectedIds.size > 0 ? 'Clear Sel' : 'Select All'}</span>
            </button>

            <button
              disabled={cues.length === 0}
              onClick={() => applyGenderToScope('Male')}
              style={{ '--tile-delay': '0.2s' } as React.CSSProperties}
              className="tool-tile-3d rounded-lg bg-sky-500/20 px-1.5 py-1.5 font-medium text-sky-200 ring-1 ring-sky-400/40 hover:bg-sky-500/30 disabled:opacity-40"
            >
              ប្រុសទាំងអស់
            </button>

            <button
              disabled={cues.length === 0}
              onClick={() => applyGenderToScope('Female')}
              style={{ '--tile-delay': '0.4s' } as React.CSSProperties}
              className="tool-tile-3d rounded-lg bg-pink-500/20 px-1.5 py-1.5 font-medium text-pink-200 ring-1 ring-pink-400/40 hover:bg-pink-500/30 disabled:opacity-40"
            >
              ស្រីទាំងអស់
            </button>

            <button
              disabled={Boolean(busyTask) || !videoPath || cues.length === 0}
              onClick={() => void handleDetectSpeakers()}
              style={{ '--tile-delay': '0.6s' } as React.CSSProperties}
              className="tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg bg-indigo-500/25 px-1 py-1.5 font-medium text-indigo-200 ring-1 ring-indigo-400/45 hover:bg-indigo-500/35 disabled:opacity-40"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>AI ប្រុស/ស្រី</span>
            </button>

            <button
              disabled={Boolean(busyTask) || !videoPath || cues.length === 0}
              onClick={() => void handleAutoCloneCharacters()}
              style={{ '--tile-delay': '0.8s' } as React.CSSProperties}
              className="tool-tile-3d flex flex-col items-center gap-0.5 rounded-lg bg-fuchsia-500/25 px-1 py-1.5 font-medium text-fuchsia-200 ring-1 ring-fuchsia-400/45 hover:bg-fuchsia-500/35 disabled:opacity-40"
              title="Auto-Clone voice characters from video"
            >
              <Users className="h-3.5 w-3.5" />
              <span>Clone តួអង្គ</span>
            </button>

            <div className="grid grid-cols-1 gap-1 border-t border-slate-800 pt-1 text-[10px]">
              <button
                disabled={cues.length === 0}
                onClick={() => applyCharacterRoleToScope('lead_m')}
                style={{ '--tile-delay': '1s' } as React.CSSProperties}
                className="tool-tile-3d rounded bg-amber-500/20 px-1 py-1 font-medium text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30 disabled:opacity-40"
                title="កំណត់ជាតួឯកប្រុស"
              >
                តួឯក ♂
              </button>
              <button
                disabled={cues.length === 0}
                onClick={() => applyCharacterRoleToScope('lead_f')}
                style={{ '--tile-delay': '1.2s' } as React.CSSProperties}
                className="tool-tile-3d rounded bg-pink-500/20 px-1 py-1 font-medium text-pink-200 ring-1 ring-pink-400/40 hover:bg-pink-500/30 disabled:opacity-40"
                title="កំណត់ជាតួឯកស្រី"
              >
                តួឯក ♀
              </button>
              <button
                disabled={cues.length === 0}
                onClick={() => applyCharacterRoleToScope('support')}
                style={{ '--tile-delay': '1.4s' } as React.CSSProperties}
                className="tool-tile-3d rounded bg-cyan-500/20 px-1 py-1 font-medium text-cyan-200 ring-1 ring-cyan-400/40 hover:bg-cyan-500/30 disabled:opacity-40"
                title="កំណត់ជាតួរង"
              >
                តួរង
              </button>
              <button
                disabled={cues.length === 0}
                onClick={() => applyCharacterRoleToScope('villain')}
                style={{ '--tile-delay': '1.6s' } as React.CSSProperties}
                className="tool-tile-3d rounded bg-rose-500/20 px-1 py-1 font-medium text-rose-200 ring-1 ring-rose-400/40 hover:bg-rose-500/30 disabled:opacity-40"
                title="កំណត់ជាតួអាក្រក់"
              >
                តួអាក្រក់
              </button>
              <button
                disabled={cues.length === 0}
                onClick={() => applyCharacterRoleToScope('other')}
                style={{ '--tile-delay': '1.8s' } as React.CSSProperties}
                className="tool-tile-3d rounded bg-slate-700/75 px-1 py-1 font-medium text-slate-200 ring-1 ring-slate-500/50 hover:bg-slate-700 disabled:opacity-40"
                title="កំណត់ជាតួផ្សេងៗ"
              >
                តួផ្សេងៗ
              </button>
            </div>

            <button
              disabled={Boolean(busyTask) || cues.length === 0}
              onClick={() => void handleGenerateAllVoices(true)}
              style={{ '--tile-delay': '2s' } as React.CSSProperties}
              className="tool-tile-3d rounded-lg bg-amber-500/20 px-1 py-1.5 font-medium text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30 disabled:opacity-40"
            >
              Retry Failed
            </button>

            <button
              disabled={selectedIds.size === 0}
              onClick={deleteSelectedCues}
              style={{ '--tile-delay': '2.2s' } as React.CSSProperties}
              className="tool-tile-3d mt-auto inline-flex items-center justify-center gap-1 rounded-lg bg-rose-500/20 px-1.5 py-1.5 text-rose-300 ring-1 ring-rose-500/40 hover:bg-rose-500/30 disabled:opacity-30"
            >
              <Trash2 className="h-3 w-3" />
              Del ({selectedIds.size})
            </button>
          </div>

          {/* Subtitle / SRT 3D Glass Table (Also supports Drag & Drop .SRT / .VTT files directly) */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => void handleDropVideo(e)}
            className="panel-3d flex min-h-0 min-w-0 flex-1 flex-col rounded-xl border border-cyan-500/20 bg-slate-950/90 p-2"
          >
            {/* Table Header */}
            <div className="mb-1.5 flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-800 pb-1.5 text-xs">
              <span className="font-semibold text-white">
                Subtitle / SRT ({cues.length})
              </span>

              <select
                value={defaultVoice}
                onChange={(e) => setDefaultVoice(e.target.value)}
                className="max-w-[190px] rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-100"
              >
                <optgroup label="សំឡេងមនុស្ស AI (10 Human Voices)">
                  {HUMAN_VOICE_PERSONAS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Khmer Standard Voices">
                  {khmerVoices.map((v) => (
                    <option key={v.shortName} value={v.shortName}>
                      {v.shortName} ({v.gender})
                    </option>
                  ))}
                </optgroup>
              </select>

              <label className="inline-flex items-center gap-1 text-[11px] text-pink-300">
                <input
                  type="checkbox"
                  checked={autoDetectSpeakers}
                  onChange={(e) => setAutoDetectSpeakers(e.target.checked)}
                  className="accent-pink-400"
                />
                AI ប្រុស/ស្រី
              </label>

              <label className="inline-flex items-center gap-1 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={autoFit}
                  onChange={(e) => setAutoFit(e.target.checked)}
                  className="accent-cyan-400"
                />
                Auto-Fit
              </label>

              <label className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                <input
                  type="checkbox"
                  checked={lipSyncStrict}
                  onChange={(e) => {
                    setLipSyncStrict(e.target.checked);
                    if (e.target.checked) setAutoFit(true);
                  }}
                  className="accent-emerald-400"
                />
                <span title="AI បកប្រែ និងនិយាយស៊ីគ្នានឹងចលនាមាត់តួអង្គ">
                  AI Lip-Sync (ស៊ីមាត់)
                </span>
              </label>

              <div className="ml-auto flex items-center gap-1">
                {totalCuePages > 1 && (
                  <div className="mr-1 flex items-center gap-1 rounded bg-slate-950/80 px-1.5 py-0.5 text-[10px] text-slate-300 ring-1 ring-slate-800">
                    <button
                      disabled={safeCuePage <= 0}
                      onClick={() => setCuePage((p) => Math.max(0, p - 1))}
                      className="rounded px-1 hover:bg-slate-800 disabled:opacity-35"
                    >
                      ◀
                    </button>
                    <span className="font-mono">
                      {safeCuePage + 1}/{totalCuePages}
                    </span>
                    <button
                      disabled={safeCuePage >= totalCuePages - 1}
                      onClick={() =>
                        setCuePage((p) => Math.min(totalCuePages - 1, p + 1))
                      }
                      className="rounded px-1 hover:bg-slate-800 disabled:opacity-35"
                    >
                      ▶
                    </button>
                  </div>
                )}
                <button
                  onClick={() => void handleImportSrt()}
                  className="inline-flex items-center gap-1 rounded bg-indigo-500/20 px-2 py-0.5 text-[11px] font-medium text-indigo-200 ring-1 ring-indigo-400/40 hover:bg-indigo-500/35"
                  title="នាំចូលឯកសារ .SRT / .VTT / .ASS"
                >
                  <Upload className="h-3 w-3" />
                  Import SRT
                </button>
                <button
                  onClick={addNewCue}
                  className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-cyan-300 hover:bg-slate-700"
                >
                  <Plus className="h-3 w-3" />
                  Add
                </button>
                <button
                  disabled={cues.length === 0}
                  onClick={() => void handleExportSrt()}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-emerald-300 hover:bg-slate-700 disabled:opacity-40"
                >
                  Export SRT
                </button>
              </div>
            </div>

            {/* Scrollable Cue Rows (Windowed per 50 rows for zero lag on multi-hour videos) */}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {cues.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2.5 text-center text-xs text-slate-400">
                  <Subtitles className="h-8 w-8 text-slate-700" />
                  <p>
                    បើកវីដេអូ រួចចុច{' '}
                    <strong className="text-indigo-300">1. ស្រង់អក្សរ</strong> ឬ{' '}
                    <strong className="text-amber-300">OCR អានអក្សរ</strong> ឬ{' '}
                    <strong className="text-orange-300">One Click</strong>
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleImportSrt()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/35"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    នាំចូល File SRT / ទម្លាក់ .SRT ទីនេះ
                  </button>
                </div>
              ) : (
                visibleCues.map((cue, pageLocalIdx) => {
                  const idx = cuePageOffset + pageLocalIdx;
                  const isActive = activeCue?.id === cue.id;
                  const isChecked = selectedIds.has(cue.id);
                  return (
                    <div
                      key={cue.id}
                      className={`rounded-lg border p-1.5 text-xs transition ${isActive
                          ? 'border-cyan-400/70 bg-cyan-950/30'
                          : isChecked
                            ? 'border-indigo-400/50 bg-slate-900'
                            : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                        }`}
                    >
                      <div className="mb-1 flex flex-wrap items-center gap-1">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(cue.id)}
                          className="accent-cyan-400"
                        />

                        <button
                          onClick={() => seekTo(cue.startSec)}
                          className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300 hover:bg-slate-700"
                        >
                          #{idx + 1}
                        </button>

                        <input
                          type="number"
                          step="0.1"
                          value={cue.startSec}
                          onChange={(e) =>
                            setCues((prev) =>
                              prev.map((c) =>
                                c.id === cue.id
                                  ? { ...c, startSec: Number(e.target.value) }
                                  : c
                              )
                            )
                          }
                          className="w-14 rounded border border-slate-800 bg-slate-900 px-1 py-0.5 font-mono text-[10px] text-slate-300"
                        />
                        <span className="text-slate-600">→</span>
                        <input
                          type="number"
                          step="0.1"
                          value={cue.endSec}
                          onChange={(e) =>
                            setCues((prev) =>
                              prev.map((c) =>
                                c.id === cue.id
                                  ? { ...c, endSec: Number(e.target.value) }
                                  : c
                              )
                            )
                          }
                          className="w-14 rounded border border-slate-800 bg-slate-900 px-1 py-0.5 font-mono text-[10px] text-slate-300"
                        />

                        <button
                          onClick={() => toggleCueGender(cue.id)}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${cue.detectedGender === 'Female' ||
                              cue.voice.includes('Sreymom')
                              ? 'bg-pink-500/20 text-pink-200 ring-1 ring-pink-400/40'
                              : 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40'
                            }`}
                          title="ចុចដើម្បីប្តូរប្រុស/ស្រី"
                        >
                          {cue.speakerLabel ||
                            (cue.voice.includes('Sreymom') ? 'ស្រី' : 'ប្រុស')}
                          {cue.detectedPitchHz
                            ? ` ${Math.round(cue.detectedPitchHz)}Hz`
                            : ''}
                        </button>

                        <button
                          disabled={cloningCueId === cue.id || !videoPath}
                          onClick={() => void handleCloneCueRef(cue)}
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium disabled:opacity-40 ${cue.cloneProfileId
                              ? 'bg-fuchsia-500/25 text-fuchsia-200 ring-1 ring-fuchsia-400/50'
                              : 'bg-slate-800 text-slate-300 hover:bg-fuchsia-500/20 hover:text-fuchsia-200'
                            }`}
                          title="ចម្លងសំឡេងតួអង្គពីជួរនេះផ្ទាល់ (Clone Reference)"
                        >
                          {cloningCueId === cue.id ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <Mic2 className="h-2.5 w-2.5" />
                          )}
                          Ref
                        </button>

                        <select
                          value={
                            cue.cloneProfileId
                              ? `clone:${cue.cloneProfileId}`
                              : cue.voice
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.startsWith('clone:')) {
                              const cid = val.slice(6);
                              const prof = clonedProfiles.find(
                                (p) => p.id === cid
                              );
                              setCues((prev) =>
                                prev.map((c) => {
                                  if (c.id !== cue.id) return c;
                                  if (c.audioPath) audioDataCacheRef.current.delete(c.audioPath);
                                  return {
                                    ...c,
                                    cloneProfileId: cid,
                                    voice: prof?.baseEdgeVoice || c.voice,
                                    pitch: prof?.pitchOffsetHz ?? c.pitch,
                                    detectedGender:
                                      prof?.gender || c.detectedGender,
                                    audioPath: undefined,
                                    status: 'idle',
                                  };
                                })
                              );
                            } else {
                              setCues((prev) =>
                                prev.map((c) => {
                                  if (c.id !== cue.id) return c;
                                  if (c.audioPath) audioDataCacheRef.current.delete(c.audioPath);
                                  return {
                                    ...c,
                                    cloneProfileId: undefined,
                                    voice: val,
                                    audioPath: undefined,
                                    status: 'idle',
                                  };
                                })
                              );
                            }
                          }}
                          className="ml-auto max-w-[140px] rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-200"
                        >
                          {clonedProfiles.length > 0 && (
                            <optgroup label="Cloned Voices (Video)">
                              {clonedProfiles.map((p) => (
                                <option key={p.id} value={`clone:${p.id}`}>
                                  ★ {p.name} ({p.gender})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {staticVoiceOptgroups}
                        </select>

                        {cue.appliedTempo && Math.abs(cue.appliedTempo - 1) > 0.03 && (
                          <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-300">
                            {cue.appliedTempo}x
                          </span>
                        )}

                        <button
                          disabled={translatingCueId === cue.id}
                          onClick={() => void handleTranslateSingleCue(cue)}
                          className="inline-flex items-center gap-0.5 rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40"
                        >
                          {translatingCueId === cue.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Languages className="h-3 w-3" />
                          )}
                          ប្រែ
                        </button>

                        <button
                          onClick={() => void handlePlayCuePreview(cue)}
                          className="rounded bg-slate-800 p-1 text-cyan-300 hover:bg-slate-700"
                          title="Play line"
                        >
                          {cue.status === 'generating' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                        </button>

                        <button
                          onClick={() => void synthesizeSingleCue(cue.id)}
                          title={
                            cue.error
                              ? `Error: ${cue.error} — ចុចដើម្បីបង្កើតសំឡេងឡើងវិញ`
                              : 'ចុចដើម្បីបង្កើត / បង្កើតសំឡេងឡើងវិញ'
                          }
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${cue.status === 'ready'
                              ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                              : cue.status === 'error'
                                ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/60 hover:bg-rose-500/35'
                                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                            }`}
                        >
                          <RefreshCw
                            className={`h-2.5 w-2.5 ${cue.status === 'generating' ? 'animate-spin' : ''
                              }`}
                          />
                          {cue.status === 'ready'
                            ? '100%'
                            : cue.status === 'error'
                              ? 'Retry'
                              : 'Re-Gen'}
                        </button>

                        <button
                          onClick={() =>
                            setFxOpenCueId(
                              fxOpenCueId === cue.id ? null : cue.id
                            )
                          }
                          className={`rounded px-1.5 py-0.5 text-[10px] ${fxOpenCueId === cue.id
                              ? 'bg-indigo-500/30 text-indigo-200'
                              : 'bg-slate-800 text-slate-300 hover:text-white'
                            }`}
                          title="Per-line Speed & Pitch FX"
                        >
                          <Sliders className="h-3 w-3" />
                        </button>

                        <button
                          onClick={() =>
                            setCues((prev) =>
                              prev.filter((c) => c.id !== cue.id)
                            )
                          }
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>

                      {fxOpenCueId === cue.id && (
                        <div className="mb-1 flex flex-wrap items-center gap-3 rounded bg-slate-900 px-2 py-1 text-[10px] text-slate-300">
                          <label className="flex items-center gap-1">
                            Rate ({cue.rate >= 0 ? `+${cue.rate}%` : `${cue.rate}%`})
                            <input
                              type="range"
                              min={-40}
                              max={60}
                              step={5}
                              value={cue.rate}
                              onChange={(e) =>
                                setCues((prev) =>
                                  prev.map((c) =>
                                    c.id === cue.id
                                      ? { ...c, rate: Number(e.target.value) }
                                      : c
                                  )
                                )
                              }
                              className="w-20 accent-cyan-400"
                            />
                          </label>
                          <label className="flex items-center gap-1">
                            Pitch ({cue.pitch >= 0 ? `+${cue.pitch}Hz` : `${cue.pitch}Hz`})
                            <input
                              type="range"
                              min={-30}
                              max={30}
                              step={2}
                              value={cue.pitch}
                              onChange={(e) =>
                                setCues((prev) =>
                                  prev.map((c) =>
                                    c.id === cue.id
                                      ? { ...c, pitch: Number(e.target.value) }
                                      : c
                                  )
                                )
                              }
                              className="w-20 accent-pink-400"
                            />
                          </label>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-1 sm:grid-cols-12">
                        <input
                          type="text"
                          value={cue.sourceText}
                          onChange={(e) =>
                            setCues((prev) =>
                              prev.map((c) =>
                                c.id === cue.id
                                  ? { ...c, sourceText: e.target.value }
                                  : c
                              )
                            )
                          }
                          placeholder="អត្ថបទដើម..."
                          className="rounded border border-slate-800/70 bg-slate-950/70 px-2 py-1 text-[11px] text-slate-400 outline-none focus:border-indigo-400/60 sm:col-span-5"
                        />
                        <input
                          type="text"
                          value={cue.translatedText}
                          onChange={(e) =>
                            setCues((prev) =>
                              prev.map((c) =>
                                c.id === cue.id
                                  ? { ...c, translatedText: e.target.value }
                                  : c
                              )
                            )
                          }
                          placeholder="អត្ថបទបកប្រែភាសាខ្មែរ..."
                          className="rounded border border-slate-800 bg-slate-900/90 px-2 py-1 text-[13px] leading-relaxed text-slate-100 outline-none focus:border-cyan-400/70 sm:col-span-7"
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Table Footer Status + Generate Voices */}
            <div className="mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-1.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  Ready ({readyCount})
                </span>
                <button
                  disabled={Boolean(busyTask) || retryCount === 0}
                  onClick={() => void handleGenerateAllVoices(true)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${retryCount > 0
                      ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/60 hover:bg-amber-500/35'
                      : 'text-amber-300/60 disabled:cursor-default'
                    }`}
                  title="ចុចដើម្បីបង្កើតសំឡេងឡើងវិញសម្រាប់ជួរដែលមិនទាន់ដើរ"
                >
                  <RefreshCw className="h-3 w-3" />
                  បង្កើតឡើងវិញ ({retryCount})
                </button>
                <span className="text-slate-400">
                  Selected: {selectedIds.size}/{cues.length}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {selectedIds.size > 0 && selectedIds.size < cues.length && (
                  <button
                    disabled={Boolean(busyTask)}
                    onClick={() => void handleGenerateAllVoices('selected')}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-2.5 py-1 font-semibold text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-40"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Re-Gen Selected ({selectedIds.size})
                  </button>
                )}

                <motion.button
                  whileTap={{ scale: 0.97 }}
                  disabled={Boolean(busyTask) || cues.length === 0}
                  onClick={() => void handleGenerateAllVoices(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 px-3 py-1 font-semibold text-slate-950 hover:brightness-110 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  3. Generate Voices ({cues.length})
                </motion.button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Compact 3D Glass Bottom Timeline & Studio Tools */}
      {showTimeline && (
        <div className="panel-3d shrink-0 rounded-xl border border-cyan-500/20 bg-slate-950/90 p-2 text-xs">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              Timeline ({formatShortTime(currentTime)} /{' '}
              {formatShortTime(totalDuration)})
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setShowCutModal(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <Scissors className="h-3 w-3 text-cyan-400" />
                Cut Parts
              </button>
              <button
                onClick={() => setShowBatchModal(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <Layers className="h-3 w-3 text-emerald-400" />
                Batch Dub
              </button>
              <button
                onClick={() => setShowRecapModal(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                <Film className="h-3 w-3 text-indigo-400" />
                Recap AI
              </button>
              {systemStats && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 font-mono text-[10px] text-slate-300"
                  title="System CPU & RAM usage"
                >
                  <Cpu className="h-3 w-3 text-cyan-400" />
                  CPU {systemStats.cpuPercent}% • RAM{' '}
                  {(systemStats.ramUsedMb / 1024).toFixed(1)}/
                  {(systemStats.ramTotalMb / 1024).toFixed(0)}GB
                </span>
              )}
            </div>
          </div>

          <div
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(
                0,
                Math.min(1, (e.clientX - rect.left) / rect.width)
              );
              seekTo(ratio * totalDuration);
            }}
            className="relative cursor-pointer space-y-1 rounded-lg border border-slate-800 bg-slate-950/90 p-1"
          >
            <div
              style={{
                left: `${Math.min(100, (currentTime / totalDuration) * 100)}%`,
              }}
              className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-rose-400"
            />

            <div className="relative h-4 overflow-hidden rounded bg-slate-900">
              {timelineCues.map((cue) => {
                const left = (cue.startSec / totalDuration) * 100;
                const width = Math.max(
                  0.6,
                  ((cue.endSec - cue.startSec) / totalDuration) * 100
                );
                return (
                  <div
                    key={`sub-${cue.id}`}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    className="absolute inset-y-0.5 truncate rounded bg-indigo-500/45 px-1 text-[9px] leading-3 text-indigo-100"
                  >
                    {timelineCues.length <= 120 ? cue.translatedText || cue.sourceText : ''}
                  </div>
                );
              })}
            </div>

            <div className="relative h-4 overflow-hidden rounded bg-slate-900">
              {timelineCues.map((cue) => {
                const left = (cue.startSec / totalDuration) * 100;
                const dur = cue.audioDurationSec ?? cue.endSec - cue.startSec;
                const width = Math.max(0.6, (dur / totalDuration) * 100);
                return (
                  <div
                    key={`aud-${cue.id}`}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    className={`absolute inset-y-0.5 rounded ${cue.status === 'ready'
                        ? 'bg-emerald-500/50 ring-1 ring-emerald-400/70'
                        : 'bg-slate-700/45'
                      }`}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Video Pop-out Modal (Always sits above App Header with prominent Back & Esc) */}
      {fullscreenPreview && videoPath && (
        <div className="fixed inset-0 z-[200] flex flex-col bg-slate-950 p-4">
          <CyberNeuralBg contained />
          <div className="relative z-10 mb-2 flex items-center justify-between gap-3 rounded-xl border border-cyan-500/35 bg-slate-950/80 px-3 py-2 text-xs text-slate-200 backdrop-blur-md">
            <button
              onClick={() => {
                if (fullVideoRef.current) {
                  fullVideoRef.current.pause();
                  setCurrentTime(fullVideoRef.current.currentTime);
                }
                setIsPlaying(false);
                setFullscreenPreview(false);
              }}
              className="btn-3d inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-500 px-3 py-1.5 font-bold text-slate-950 hover:brightness-110"
            >
              <ChevronLeft className="h-4 w-4" />
              ត្រឡប់ក្រោយ (Back)
            </button>
            <span className="truncate font-semibold text-white">
              មើលវីដេអូពេញអេក្រង់ — {probe?.fileName}
            </span>
            <button
              onClick={() => {
                if (fullVideoRef.current) {
                  fullVideoRef.current.pause();
                  setCurrentTime(fullVideoRef.current.currentTime);
                }
                setIsPlaying(false);
                setFullscreenPreview(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/20 px-3 py-1.5 font-semibold text-rose-200 hover:bg-rose-500/35"
            >
              <X className="h-4 w-4" />
              បិទ (Esc)
            </button>
          </div>

          <div
            ref={fullViewportRef}
            className="relative z-10 flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-cyan-500/25 bg-slate-950/35"
          >
            <div
              style={fitVideoBoxStyle(fullBoxSize, probe)}
              className="relative flex items-center justify-center overflow-hidden bg-black/85 shadow-[0_0_32px_rgba(0,0,0,0.9)]"
            >
              {posterPath && !videoFrameReady && (
                <img
                  src={localMediaUrl(posterPath)}
                  alt="Video Preview"
                  onClick={toggleVideoPlay}
                  style={buildVideoStyle()}
                  className="pointer-events-auto absolute inset-0 h-full w-full cursor-pointer object-contain"
                />
              )}
              <video
                key={`full-${previewVideoPath || videoPath}`}
                ref={fullVideoRef}
                src={localMediaUrl(previewVideoPath || videoPath)}
                playsInline
                preload="auto"
                onClick={toggleVideoPlay}
                onLoadedData={() => setVideoFrameReady(true)}
                onCanPlay={() => setVideoFrameReady(true)}
                onPlaying={() => {
                  pendingAutoPlayRef.current = false;
                  setIsBufferingPlay(false);
                  setVideoFrameReady(true);
                  setIsPlaying(true);
                }}
                muted={
                  previewMuted ||
                  !overlays.keepOriginalAudio ||
                  (overlays.isolateBgm && Boolean(bgmAudioPath))
                }
                onTimeUpdate={(e) =>
                  handleVideoTimeUpdate(e.currentTarget.currentTime)
                }
                onPlay={() => setIsPlaying(true)}
                onPause={() => {
                  if (!pendingAutoPlayRef.current) setIsPlaying(false);
                }}
                onError={() => {
                  setIsBufferingPlay(false);
                  void handleVideoDecodeError();
                }}
                style={buildVideoStyle()}
                className={`relative h-full w-full cursor-pointer object-contain ${videoFrameReady ? 'opacity-100' : 'opacity-0'
                  }`}
              />

              {overlays.blurEnabled && (
                <div
                  style={{
                    left: `${overlays.blurX}%`,
                    top: `${overlays.blurY}%`,
                    width: `${overlays.blurWidth}%`,
                    height: `${overlays.blurHeight}%`,
                    backdropFilter: `blur(${Math.round(
                      overlays.blurStrength / 2
                    )}px)`,
                  }}
                  className="pointer-events-none absolute rounded border border-cyan-400/50 bg-slate-900/35"
                />
              )}

              {overlays.logoEnabled && overlays.logoPath && (
                <img
                  src={localMediaUrl(overlays.logoPath)}
                  alt="Logo"
                  style={{
                    left: `${overlays.logoX}%`,
                    top: `${overlays.logoY}%`,
                    width: `${overlays.logoScale}%`,
                    opacity: (overlays.logoOpacity ?? 100) / 100,
                  }}
                  className="pointer-events-none absolute h-auto"
                />
              )}

              {overlays.textOverlayEnabled && overlays.overlayText && (
                <div
                  style={
                    overlays.textOverlayMoving
                      ? {
                        left: `${(animTime * 18) % 72}%`,
                        top: `calc(${overlays.overlayTextY}% + ${Math.round(
                          Math.sin(animTime * 1.4) * 20
                        )}px)`,
                        color: overlays.overlayTextColor,
                        fontSize: `${Math.max(16, overlays.overlayTextSize * 0.7)}px`,
                      }
                      : {
                        left: 0,
                        right: 0,
                        top: `${overlays.overlayTextY}%`,
                        textAlign: 'center',
                        color: overlays.overlayTextColor,
                        fontSize: `${Math.max(16, overlays.overlayTextSize * 0.7)}px`,
                      }
                  }
                  className="pointer-events-none absolute whitespace-nowrap font-bold drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]"
                >
                  {overlays.overlayText}
                </div>
              )}

              {overlays.watermarkEnabled && overlays.watermarkText && (
                <div
                  style={
                    overlays.watermarkMoving
                      ? {
                        left: `${(animTime * 15) % 70}%`,
                        top: `calc(18% + ${Math.round(
                          Math.sin(animTime * 1.5) * 24
                        )}px)`,
                        opacity: overlays.watermarkOpacity / 100,
                      }
                      : {
                        right: '24px',
                        top: '24px',
                        opacity: overlays.watermarkOpacity / 100,
                      }
                  }
                  className="pointer-events-none absolute whitespace-nowrap text-sm font-semibold text-white drop-shadow"
                >
                  {overlays.watermarkText}
                </div>
              )}

              {showSrtOverlay && activeCue && (
                <div
                  style={buildPreviewSubtitleStyle(overlays, 0.85)}
                  className="pointer-events-none absolute inset-x-10 rounded px-4 py-1.5 text-center leading-relaxed"
                >
                  {activeCue.translatedText || activeCue.sourceText}
                </div>
              )}
            </div>
          </div>

          {/* Unflipped Clean Transport Bar for Fullscreen Mode */}
          <div className="relative z-10 mt-2 flex shrink-0 items-center gap-2 rounded-xl border border-cyan-500/30 bg-slate-950/85 px-3 py-2 text-xs backdrop-blur-md">
            <button
              onClick={toggleVideoPlay}
              className="btn-3d inline-flex h-7 items-center gap-1 rounded-lg bg-cyan-500/25 px-3 text-cyan-100 ring-1 ring-cyan-400/50 hover:bg-cyan-500/35"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'ផ្អាក' : 'ចាក់មើល'}
            </button>
            <input
              type="range"
              min={0}
              max={totalDuration}
              step={0.1}
              value={Math.min(currentTime, totalDuration)}
              onChange={(e) => seekTo(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-cyan-400"
            />
            <span className="font-mono text-[11px] text-slate-300">
              {formatShortTime(currentTime)} / {formatShortTime(totalDuration)}
            </span>
            <button
              onClick={() => setPreviewMuted((m) => !m)}
              className="rounded bg-slate-800 p-1 text-slate-300 hover:text-white"
            >
              {previewMuted ? (
                <VolumeX className="h-4 w-4 text-rose-400" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Modals */}
      {showCutModal && (
        <CutPartsModal
          initialVideoPath={videoPath}
          onClose={() => setShowCutModal(false)}
          onSendToBatch={(files) => {
            setBatchInitialFiles(files);
            setShowBatchModal(true);
          }}
        />
      )}

      {showBatchModal && (
        <BatchDubberModal
          initialFiles={batchInitialFiles}
          voices={voices}
          defaultEngine={translator}
          defaultWhisper={whisperModel}
          defaultVoice={defaultVoice}
          overlays={overlays}
          onClose={() => setShowBatchModal(false)}
          onLoadEpisode={(filePath, preCues) => {
            void loadVideoFile(filePath, preCues);
          }}
        />
      )}

      {showRecapModal && (
        <RecapModal
          videoPath={videoPath}
          transcriptText={cues
            .map((c) => c.sourceText || c.translatedText)
            .join('\n')}
          voices={voices}
          defaultEngine={translator}
          defaultVoice={defaultVoice}
          onClose={() => setShowRecapModal(false)}
          onApplyRecapCues={(recapCues) => {
            setCues(recapCues);
            onNotify(`Generated ${recapCues.length} Khmer recap lines!`);
          }}
        />
      )}

      {showCloneModal && (
        <VoiceCloneModal
          videoPath={videoPath}
          videoDurationSec={totalDuration}
          cues={cues}
          selectedCueIds={selectedIds}
          profiles={clonedProfiles}
          onProfilesChange={setClonedProfiles}
          onAssignProfile={handleAssignCloneProfile}
          onAutoCloned={(res) => {
            setClonedProfiles(res.profiles);
            setCues(
              res.cues.map((c) => ({
                ...c,
                audioPath: undefined,
                status: 'idle',
              }))
            );
            onNotify(
              `Auto-cloned ${res.profiles.length} characters! ចុច 3. Generate Voices ដើម្បីបង្កើតសំឡេង។`
            );
          }}
          onClose={() => setShowCloneModal(false)}
        />
      )}

      {showSubStyleModal && (
        <SubtitleStyleModal
          initialStyle={
            overlays.subtitleStyle ?? {
              ...DEFAULT_SUBTITLE_STYLE,
              fontSize: overlays.subtitleFontSize,
              primaryColor: overlays.subtitleColor,
              marginBottom: overlays.subtitleMarginBottom,
            }
          }
          onApply={(style: SubtitleStyleConfig) => {
            setOverlays((prev) => ({
              ...prev,
              burnSubtitles: true,
              subtitleStyle: style,
              subtitleFontSize: style.fontSize,
              subtitleColor: style.primaryColor,
              subtitleMarginBottom: style.marginBottom,
            }));
            onNotify(`Applied subtitle style preset: ${style.presetId}`);
          }}
          onClose={() => setShowSubStyleModal(false)}
        />
      )}

      {showCoverModal && (
        <CoverImageModal
          overlays={overlays}
          aspectRatio={overlays.aspectRatio}
          onUpdate={(patch) => setOverlays((prev) => ({ ...prev, ...patch }))}
          onNotify={onNotify}
          onClose={() => setShowCoverModal(false)}
        />
      )}

      {showPresetModal && (
        <PresetModal
          presets={presets}
          currentOverlays={overlays}
          onPresetsChanged={setPresets}
          onApplyPreset={(preset) => {
            setOverlays({ ...DEFAULT_OVERLAY_SETTINGS, ...preset.overlays });
            onNotify(`បានប្រើ Preset "${preset.name}" រួចរាល់!`);
          }}
          onClose={() => setShowPresetModal(false)}
        />
      )}

      {showRenderModal && videoPath && (
        <RenderVideoModal
          videoPath={videoPath}
          videoFileName={probe?.fileName || 'movie.mp4'}
          cues={cues}
          overlays={overlays}
          autoFit={autoFit}
          lipSyncStrict={lipSyncStrict}
          clonedProfiles={clonedProfiles}
          progressPct={progressPct}
          progressText={progressText}
          onApplyUpdatedCues={(updatedCues) => setCues(updatedCues)}
          onUpdateOverlays={(patch) =>
            setOverlays((prev) => ({ ...prev, ...patch }))
          }
          onExportComplete={(out) => {
            setExportedVideoPath(out);
            onNotify(`Exported MP4: ${out}`);
          }}
          onWatchVideo={(out) => openFullscreenPreview(out)}
          onClose={() => setShowRenderModal(false)}
        />
      )}

      {showGeminiWebModal && cues.length > 0 && (
        <GeminiWebModal
          cues={cues}
          lipSyncStrict={lipSyncStrict}
          onApplyChunkTranslations={(updates) => {
            const map = new Map(updates.map((u) => [u.id, u.translatedText]));
            setCues((prev) =>
              prev.map((c) => {
                const tr = map.get(c.id);
                if (!tr) return c;
                return {
                  ...c,
                  translatedText: tr,
                  status: c.translatedText === tr ? c.status : 'idle',
                };
              })
            );
            onNotify(`Gemini Web បានបកប្រែ និងបញ្ចូលខ្មែរ ${updates.length} ជួរ!`);
          }}
          onClose={() => setShowGeminiWebModal(false)}
        />
      )}

      {voiceGenModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="modal-3d w-full max-w-md space-y-3 rounded-2xl border p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                {voiceGenModal.running ? (
                  <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                )}
                <div>
                  <h3 className="text-sm font-bold text-white">
                    បង្កើតសំឡេងខ្មែរ (Generate Voices)
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {voiceGenModal.label}
                  </p>
                </div>
              </div>
              {!voiceGenModal.running && (
                <button
                  onClick={() => setVoiceGenModal(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-cyan-200">
                  ដំណើរការ: {voiceGenModal.done} / {voiceGenModal.total} ជួរ
                </span>
                <span className="rounded-full border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-0.5 font-mono text-cyan-200">
                  {voiceGenModal.total > 0
                    ? Math.round((voiceGenModal.done / voiceGenModal.total) * 100)
                    : 0}
                  %
                </span>
              </div>
              <div className="h-4 w-full overflow-hidden rounded-full border border-slate-700 bg-slate-950 p-[2px]">
                <div
                  style={{
                    width: `${Math.max(
                      3,
                      voiceGenModal.total > 0
                        ? Math.round((voiceGenModal.done / voiceGenModal.total) * 100)
                        : 0
                    )}%`,
                  }}
                  className="hud-bar-3d h-full rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-emerald-400 transition-all duration-300"
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px]">
              <span className="text-emerald-300">
                ● រួចរាល់ 100%: {voiceGenModal.ok} ជួរ
              </span>
              <span className="text-rose-300">
                ● មិនទាន់ដើរ: {voiceGenModal.fail} ជួរ
              </span>
            </div>

            <div className="flex justify-end gap-2">
              {voiceGenModal.running ? (
                <button
                  onClick={() => {
                    void handleCancelBusyTask();
                    setVoiceGenModal((v) =>
                      v
                        ? {
                          ...v,
                          running: false,
                          label: 'បានបោះបង់ការបង្កើតសំឡេង។',
                        }
                        : v
                    );
                  }}
                  className="rounded-lg bg-rose-500/25 px-3 py-1.5 text-xs font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/40"
                >
                  បោះបង់ (Cancel)
                </button>
              ) : (
                <>
                  {videoPath && voiceGenModal.ok > 0 && (
                    <button
                      onClick={() => {
                        setVoiceGenModal(null);
                        handleExportVideo();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-emerald-400 to-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:brightness-110"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export MP4 ភ្លាម
                    </button>
                  )}
                  <button
                    onClick={() => setVoiceGenModal(null)}
                    className="rounded-lg bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    បិទ (Done)
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
