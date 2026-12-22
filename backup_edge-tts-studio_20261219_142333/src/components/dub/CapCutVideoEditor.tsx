import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Captions,
  CheckCircle2,
  Combine,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Loader2,
  Maximize2,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  Ratio,
  Redo2,
  RefreshCw,
  Scissors,
  Sliders,
  Sparkles,
  Sticker,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import type {
  DubCue,
  EditorAudioClip,
  EditorClipTransition,
  EditorFilterPreset,
  EditorStickerItem,
  EditorTextItem,
  EditorVideoClip,
  ExportQuality,
  RenderResolution,
  VideoOverlaySettings,
} from '../../../electron/types';
import {
  cuesToSrt,
  DEFAULT_OVERLAY_SETTINGS,
  formatShortTime,
  localMediaUrl,
} from '../../utils/srt';
import {
  renderAiAvatarPngDataUrl,
  renderAiMediaCardPngDataUrl,
  renderStickerPngDataUrl,
} from '../../utils/editorAssets';
import { CoverImageModal } from './CoverImageModal';

type CapCutTab =
  | 'edit'
  | 'audio'
  | 'text'
  | 'effects'
  | 'overlay'
  | 'captions'
  | 'filters'
  | 'adjust'
  | 'stickers'
  | 'ai_media'
  | 'ai_avatar'
  | 'transcript'
  | 'aspect_ratio'
  | 'background'
  | 'templates';

interface EditorSnapshot {
  clips: EditorVideoClip[];
  extraAudioClips: EditorAudioClip[];
  cues: DubCue[];
  overlays: VideoOverlaySettings;
  filterId: EditorFilterPreset['filterId'];
}

interface CapCutVideoEditorProps {
  initialVideoPath?: string | null;
  initialCues?: DubCue[];
  initialOverlays?: VideoOverlaySettings;
  initialBgmPath?: string | null;
  onBackToDubbing?: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string | null) => void;
}

const FILTER_PRESETS: Array<{
  id: EditorFilterPreset['filterId'];
  label: string;
  css: string;
}> = [
  { id: 'none', label: 'Original', css: '' },
  {
    id: 'golden_sunset',
    label: 'Golden Sunset',
    css: 'brightness(1.04) contrast(1.1) saturate(1.28) sepia(0.18)',
  },
  {
    id: 'vivid',
    label: 'Vivid Cinema',
    css: 'contrast(1.15) saturate(1.35)',
  },
  {
    id: 'warm_vintage',
    label: 'Warm Vintage',
    css: 'brightness(1.03) saturate(0.85) sepia(0.28)',
  },
  {
    id: 'cool_night',
    label: 'Cool Night',
    css: 'contrast(1.08) hue-rotate(14deg) saturate(1.12)',
  },
  {
    id: 'noir_bw',
    label: 'Noir B&W',
    css: 'grayscale(1) contrast(1.2)',
  },
  {
    id: 'cinematic_teal',
    label: 'Cinematic Teal',
    css: 'contrast(1.12) saturate(1.08) hue-rotate(12deg)',
  },
  {
    id: 'khmer_drama',
    label: 'Khmer Drama',
    css: 'brightness(1.03) contrast(1.14) saturate(1.24)',
  },
];

const EFFECT_PRESETS: Array<{
  id: NonNullable<VideoOverlaySettings['effectId']>;
  label: string;
  css: string;
}> = [
  { id: 'none', label: 'None', css: '' },
  { id: 'dreamy', label: 'Dreamy Glow', css: 'brightness(1.03) saturate(1.16) blur(0.4px)' },
  { id: 'vintage', label: 'Retro Film', css: 'sepia(0.35) contrast(1.08)' },
  { id: 'neon', label: 'Neon Punch', css: 'contrast(1.2) saturate(1.48) hue-rotate(10deg)' },
  { id: 'cinema', label: 'Cinema Scope', css: 'contrast(1.14) saturate(0.92)' },
  { id: 'warm_glow', label: 'Warm Story', css: 'brightness(1.04) contrast(1.06) saturate(1.22)' },
];

const QUICK_STICKERS = ['🔥', '😂', '❤️', '⭐', '😱', '💥', '💯', '🎬', '👍', '🇰🇭'];

const AI_AVATAR_PRESETS = [
  { id: 'piseth', name: 'Piseth Studio', subtitle: 'Khmer Male Voice', accent: '#38bdf8' },
  { id: 'sreymom', name: 'Sreymom Host', subtitle: 'Khmer Female Voice', accent: '#f472b6' },
  { id: 'narrator', name: 'Drama Narrator', subtitle: 'Storyteller AI', accent: '#fbbf24' },
  { id: 'anchor', name: 'News Anchor', subtitle: 'Fast Recap Host', accent: '#34d399' },
];

const EDITOR_TEMPLATES: Array<{
  id: string;
  name: string;
  desc: string;
  aspectRatio: VideoOverlaySettings['aspectRatio'];
  filterId: EditorFilterPreset['filterId'];
  effectId: NonNullable<VideoOverlaySettings['effectId']>;
  backgroundMode: NonNullable<VideoOverlaySettings['backgroundMode']>;
  subtitleColor: string;
}> = [
  {
    id: 'khmer_dub',
    name: 'Khmer Drama Dub',
    desc: 'Golden contrast • Crisp Khmer subs',
    aspectRatio: '16:9',
    filterId: 'khmer_drama',
    effectId: 'warm_glow',
    backgroundMode: 'blur',
    subtitleColor: '#fde047',
  },
  {
    id: 'tiktok_reels',
    name: 'TikTok / Reels 9:16',
    desc: '9:16 vertical + Blurred Canvas',
    aspectRatio: '9:16',
    filterId: 'vivid',
    effectId: 'cinema',
    backgroundMode: 'blur',
    subtitleColor: '#ffffff',
  },
  {
    id: 'fb_square',
    name: 'Facebook 1:1 Story',
    desc: '1:1 Square • Balanced drama look',
    aspectRatio: '1:1',
    filterId: 'golden_sunset',
    effectId: 'dreamy',
    backgroundMode: 'blur',
    subtitleColor: '#67e8f9',
  },
  {
    id: 'noir_thriller',
    name: 'Noir Thriller',
    desc: 'High contrast monochrome suspense',
    aspectRatio: '16:9',
    filterId: 'noir_bw',
    effectId: 'cinema',
    backgroundMode: 'black',
    subtitleColor: '#f8fafc',
  },
];

export function CapCutVideoEditor({
  initialVideoPath,
  initialCues = [],
  initialOverlays,
  initialBgmPath,
  onBackToDubbing,
  onNotify,
  onError,
}: CapCutVideoEditorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const bgmRef = useRef<HTMLAudioElement | null>(null);
  const cueAudioRef = useRef<HTMLAudioElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const audioDataCacheRef = useRef<Map<string, string>>(new Map());
  const lastPlayedCueIdRef = useRef<string | null>(null);

  const [clips, setClips] = useState<EditorVideoClip[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [extraAudioClips, setExtraAudioClips] = useState<EditorAudioClip[]>(() =>
    initialBgmPath
      ? [
          {
            id: `aud-init-${Date.now()}`,
            filePath: initialBgmPath,
            fileName: initialBgmPath.split(/[\\/]/).pop() || 'BGM',
            startSec: 0,
            durationSec: 120,
            trimStartSec: 0,
            volume: 55,
            cleanAudio: false,
          },
        ]
      : []
  );
  const [overlays, setOverlays] = useState<VideoOverlaySettings>(
    initialOverlays ?? DEFAULT_OVERLAY_SETTINGS
  );
  const [filterId, setFilterId] =
    useState<EditorFilterPreset['filterId']>('none');
  const [cues, setCues] = useState<DubCue[]>(initialCues);
  const [selectedCueId, setSelectedCueId] = useState<string | null>(
    initialCues[0]?.id ?? null
  );
  const [dubVoiceEnabled, setDubVoiceEnabled] = useState(true);
  const [synthCueId, setSynthCueId] = useState<string | null>(null);

  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);

  const [activeTab, setActiveTab] = useState<CapCutTab>('edit');
  const [playheadSec, setPlayheadSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showCoverModal, setShowCoverModal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [exportMsg, setExportMsg] = useState('');
  const [exportedPath, setExportedPath] = useState<string | null>(null);
  const [dragClipIdx, setDragClipIdx] = useState<number | null>(null);
  const [pxPerSec, setPxPerSec] = useState(28);

  // Interactive tool inputs
  const [customStickerText, setCustomStickerText] = useState('NEW EP');
  const [customTextDraft, setCustomTextDraft] = useState('បករឿងជាភាសាខ្មែរ');
  const [aiMediaPrompt, setAiMediaPrompt] = useState('រឿងភាគចិនបុរាណ • ភាគថ្មី');
  const [aiMediaStyle, setAiMediaStyle] = useState<
    'cinematic' | 'neon' | 'khmer_gold' | 'minimal'
  >('khmer_gold');
  const [aiAvatarPresetIdx, setAiAvatarPresetIdx] = useState(0);
  const [aiAvatarSubtitle, setAiAvatarSubtitle] = useState('Khmer AI Dubbing');

  const pushHistory = (snapshot?: EditorSnapshot) => {
    const snap = snapshot ?? {
      clips: clips.map((c) => ({ ...c })),
      extraAudioClips: extraAudioClips.map((a) => ({ ...a })),
      cues: cues.map((q) => ({ ...q })),
      overlays: {
        ...overlays,
        stickers: overlays.stickers ? [...overlays.stickers] : undefined,
        textOverlays: overlays.textOverlays ? [...overlays.textOverlays] : undefined,
      },
      filterId,
    };
    setUndoStack((u) => [...u.slice(-24), snap]);
    setRedoStack([]);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [
      ...r,
      { clips, extraAudioClips, cues, overlays, filterId },
    ]);
    setClips(prev.clips);
    setExtraAudioClips(prev.extraAudioClips);
    setCues(prev.cues);
    setOverlays(prev.overlays);
    setFilterId(prev.filterId);
    setUndoStack((u) => u.slice(0, -1));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [
      ...u,
      { clips, extraAudioClips, cues, overlays, filterId },
    ]);
    setClips(next.clips);
    setExtraAudioClips(next.extraAudioClips);
    setCues(next.cues);
    setOverlays(next.overlays);
    setFilterId(next.filterId);
    setRedoStack((r) => r.slice(0, -1));
  };

  // Load initial video from DubbingStudio automatically without re-upload
  useEffect(() => {
    if (!initialVideoPath || !window.ttsApi) return;
    let alive = true;
    void window.ttsApi
      .probeMedia(initialVideoPath)
      .then((info) => {
        if (!alive) return;
        const dur = Math.max(1, info.durationSec || 10);
        const clip: EditorVideoClip = {
          id: `clip-${Date.now()}`,
          filePath: initialVideoPath,
          fileName: info.fileName,
          sourceDurationSec: dur,
          inSec: 0,
          outSec: dur,
          speed: 1,
          volume: overlays.originalAudioVolume ?? 100,
          muted: !overlays.keepOriginalAudio,
          flipHorizontal: overlays.flipHorizontal,
          cropAspect: overlays.aspectRatio,
          transition: { type: 'none', durationSec: 0.5 },
        };
        setClips([clip]);
        setSelectedClipId(clip.id);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [initialVideoPath]);

  useEffect(() => {
    setCues(initialCues);
  }, [initialCues]);

  useEffect(() => {
    if (!window.ttsApi) return;
    return window.ttsApi.onProgress((ev) => {
      if (ev.jobId === 'editor-export' || ev.jobId === 'export') {
        setExportPct(ev.progress);
        setExportMsg(ev.message);
      }
    });
  }, []);

  // Compute cumulative timeline ranges
  const timelineSegments = useMemo(() => {
    let cursor = 0;
    return clips.map((clip) => {
      const effectiveDur = Math.max(
        0.2,
        (clip.outSec - clip.inSec) / Math.max(0.5, clip.speed)
      );
      const start = cursor;
      const end = cursor + effectiveDur;
      cursor = end;
      return { clip, start, end, duration: effectiveDur };
    });
  }, [clips]);

  const totalDuration = useMemo(
    () =>
      timelineSegments.length > 0
        ? timelineSegments[timelineSegments.length - 1].end
        : 0,
    [timelineSegments]
  );

  const selectedSegment =
    timelineSegments.find((s) => s.clip.id === selectedClipId) ??
    timelineSegments[0] ??
    null;

  const activeSegment =
    timelineSegments.find(
      (s) => playheadSec >= s.start && playheadSec <= s.end + 0.02
    ) ??
    timelineSegments[0] ??
    null;

  const activeCue = useMemo(
    () =>
      cues.find(
        (c) => playheadSec >= c.startSec && playheadSec <= c.endSec
      ) ?? null,
    [cues, playheadSec]
  );

  const readyVoiceCount = useMemo(
    () => cues.filter((c) => Boolean(c.audioPath)).length,
    [cues]
  );

  // Sync video playback element & volume/speed with timeline playhead
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeSegment) return;
    vid.playbackRate = activeSegment.clip.speed;
    vid.muted = activeSegment.clip.muted || !overlays.keepOriginalAudio;
    const targetVol = overlays.duckOriginalUnderSpeech && activeCue
      ? (activeSegment.clip.volume ?? 100) * 0.25
      : (activeSegment.clip.volume ?? 100);
    vid.volume = Math.max(0, Math.min(1, targetVol / 100));
    const localTime =
      activeSegment.clip.inSec +
      (playheadSec - activeSegment.start) * activeSegment.clip.speed;
    if (Math.abs(vid.currentTime - localTime) > 0.35) {
      vid.currentTime = Math.max(
        activeSegment.clip.inSec,
        Math.min(activeSegment.clip.outSec, localTime)
      );
    }
  }, [
    activeSegment?.clip.id,
    activeSegment?.clip.speed,
    activeSegment?.clip.muted,
    activeSegment?.clip.volume,
    overlays.keepOriginalAudio,
    overlays.duckOriginalUnderSpeech,
    Boolean(activeCue),
    playheadSec,
  ]);

  // Sync Khmer dubbed audio cue playback cleanly during timeline playback (never cut off / never overlap)
  useEffect(() => {
    const audioEl = cueAudioRef.current;
    if (!isPlaying || !dubVoiceEnabled) {
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
      if (!isPlaying) lastPlayedCueIdRef.current = null;
      return;
    }
    if (!activeCue || !activeCue.audioPath || !window.ttsApi) return;
    if (lastPlayedCueIdRef.current === activeCue.id) return;
    lastPlayedCueIdRef.current = activeCue.id;

    let cancelled = false;
    const audioPath = activeCue.audioPath;
    if (audioEl && !audioEl.paused) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    const playCue = async () => {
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
    void playCue();
    return () => {
      cancelled = true;
    };
  }, [isPlaying, dubVoiceEnabled, activeCue]);

  // Sync BGM preview track
  useEffect(() => {
    const bgm = bgmRef.current;
    const track = extraAudioClips[0];
    if (!bgm || !track) return;
    bgm.volume = Math.max(0, Math.min(1, track.volume / 100));
    if (isPlaying && playheadSec >= track.startSec) {
      if (bgm.paused) void bgm.play().catch(() => undefined);
    } else if (!bgm.paused) {
      bgm.pause();
    }
  }, [isPlaying, extraAudioClips, playheadSec]);

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid || timelineSegments.length === 0) return;
    if (isPlaying) {
      vid.pause();
      bgmRef.current?.pause();
      cueAudioRef.current?.pause();
      setIsPlaying(false);
    } else {
      if (playheadSec >= totalDuration - 0.05) {
        setPlayheadSec(0);
      }
      lastPlayedCueIdRef.current = null;
      void vid
        .play()
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => undefined);
    }
  };

  const handleAddVideoClips = async () => {
    if (!window.ttsApi) return;
    const files = await window.ttsApi.pickVideoFiles();
    if (!files || files.length === 0) return;
    pushHistory();
    const added: EditorVideoClip[] = [];
    for (const f of files) {
      const info = await window.ttsApi.probeMedia(f).catch(() => null);
      const dur = Math.max(1, info?.durationSec || 5);
      added.push({
        id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        filePath: f,
        fileName: f.split(/[\\/]/).pop() || f,
        sourceDurationSec: dur,
        inSec: 0,
        outSec: dur,
        speed: 1,
        volume: 100,
        muted: false,
        flipHorizontal: false,
        cropAspect: overlays.aspectRatio,
        transition: { type: 'fade', durationSec: 0.4 },
      });
    }
    setClips((prev) => [...prev, ...added]);
    if (!selectedClipId && added[0]) setSelectedClipId(added[0].id);
    onNotify(`បានបន្ថែម ${added.length} Video Clip ចូល Timeline!`);
  };

  const handleSplitAtPlayhead = () => {
    const seg = activeSegment;
    if (!seg) return;
    const localOffset =
      (playheadSec - seg.start) * seg.clip.speed + seg.clip.inSec;
    if (
      localOffset <= seg.clip.inSec + 0.25 ||
      localOffset >= seg.clip.outSec - 0.25
    ) {
      onError('សូមរំកិលខ្សែ Playhead ទៅកណ្ដាល Clip ជាមុនមុននឹង Split!');
      return;
    }
    pushHistory();
    const splitPt = Number(localOffset.toFixed(2));
    const leftClip: EditorVideoClip = {
      ...seg.clip,
      outSec: splitPt,
    };
    const rightClip: EditorVideoClip = {
      ...seg.clip,
      id: `clip-${Date.now()}-r`,
      inSec: splitPt,
      transition: { type: 'none', durationSec: 0.4 },
    };
    setClips((prev) => {
      const idx = prev.findIndex((c) => c.id === seg.clip.id);
      if (idx < 0) return prev;
      const next = [...prev];
      next.splice(idx, 1, leftClip, rightClip);
      return next;
    });
    setSelectedClipId(rightClip.id);
    onNotify('បាន Split វីដេអូជា 2 ផ្នែករួចរាល់!');
  };

  const handleMergeWithNextClip = () => {
    if (!selectedSegment) return;
    const idx = timelineSegments.findIndex(
      (s) => s.clip.id === selectedSegment.clip.id
    );
    if (idx < 0 || idx >= clips.length - 1) {
      onError('ត្រូវមាន Clip បន្ទាប់ពីក្រោយយ៉ាងតិច ១ ដើម្បី Merge ចូលគ្នា!');
      return;
    }
    const cur = clips[idx];
    const nxt = clips[idx + 1];
    pushHistory();
    if (cur.filePath === nxt.filePath && Math.abs(cur.outSec - nxt.inSec) < 0.5) {
      const merged: EditorVideoClip = {
        ...cur,
        outSec: Math.max(cur.outSec, nxt.outSec),
        transition: nxt.transition,
      };
      setClips((prev) => {
        const out = [...prev];
        out.splice(idx, 2, merged);
        return out;
      });
      onNotify('បាន Merge 2 ផ្នែកនៃ Clip ចូលគ្នាឡើងវិញ!');
    } else {
      // Remove hard cut gap by setting smooth seamless transition across adjacent clips
      setClips((prev) =>
        prev.map((c, i) =>
          i === idx + 1 ? { ...c, transition: { type: 'fade', durationSec: 0.4 } } : c
        )
      );
      onNotify('បានភ្ជាប់ Merge Transition រវាង Clip ទាំង 2!');
    }
  };

  const updateSelectedClip = (
    patch: Partial<EditorVideoClip>,
    recordUndo = true
  ) => {
    if (!selectedSegment) return;
    if (recordUndo) pushHistory();
    setClips((prev) =>
      prev.map((c) =>
        c.id === selectedSegment.clip.id ? { ...c, ...patch } : c
      )
    );
  };

  const moveClip = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= clips.length) return;
    pushHistory();
    setClips((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const deleteSelectedClip = () => {
    if (!selectedSegment) return;
    pushHistory();
    setClips((prev) => prev.filter((c) => c.id !== selectedSegment.clip.id));
    setSelectedClipId(null);
  };

  const handleAddAudio = async () => {
    if (!window.ttsApi) return;
    const picked = await window.ttsApi.pickAudioFile();
    if (!picked) return;
    pushHistory();
    const info = await window.ttsApi.probeMedia(picked).catch(() => null);
    setExtraAudioClips([
      {
        id: `aud-${Date.now()}`,
        filePath: picked,
        fileName: picked.split(/[\\/]/).pop() || picked,
        startSec: Math.max(0, Number(playheadSec.toFixed(1))),
        durationSec: info?.durationSec || 60,
        trimStartSec: 0,
        volume: 65,
        cleanAudio: false,
      },
    ]);
    onNotify(`បានបន្ថែម Audio៖ ${picked.split(/[\\/]/).pop()}`);
  };

  const handleAddSticker = async (label: string, emoji?: string, badgeBg?: string) => {
    if (!window.ttsApi) return;
    try {
      const dataUrl = renderStickerPngDataUrl(emoji || label, badgeBg);
      const savedPath = await window.ttsApi.saveTempPngAsset(dataUrl, 'sticker');
      pushHistory();
      const st: EditorStickerItem = {
        id: `stk-${Date.now()}`,
        label,
        emoji,
        imagePath: savedPath,
        x: 78,
        y: 22,
        scale: 14,
        startSec: Number(Math.max(0, playheadSec).toFixed(1)),
        endSec: Number(
          Math.max(playheadSec + 4, totalDuration > 0 ? Math.min(totalDuration, playheadSec + 6) : 8).toFixed(1)
        ),
      };
      setOverlays((o) => ({
        ...o,
        stickers: [...(o.stickers ?? []), st],
      }));
      onNotify(`បានបន្ថែម Sticker "${label}"!`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickImageSticker = async () => {
    if (!window.ttsApi) return;
    const img = await window.ttsApi.pickImageFile();
    if (!img) return;
    pushHistory();
    const st: EditorStickerItem = {
      id: `stk-${Date.now()}`,
      label: img.split(/[\\/]/).pop() || 'Image Sticker',
      imagePath: img,
      x: 50,
      y: 25,
      scale: 18,
      startSec: Number(Math.max(0, playheadSec).toFixed(1)),
      endSec: Number(Math.max(playheadSec + 5, totalDuration || 10).toFixed(1)),
    };
    setOverlays((o) => ({
      ...o,
      stickers: [...(o.stickers ?? []), st],
    }));
  };

  const handleGenerateAiMedia = async (
    targetRole: 'background' | 'sticker' | 'logo'
  ) => {
    if (!window.ttsApi) return;
    try {
      const dataUrl = renderAiMediaCardPngDataUrl(aiMediaPrompt, aiMediaStyle);
      const savedPath = await window.ttsApi.saveTempPngAsset(dataUrl, 'ai-media');
      pushHistory();
      if (targetRole === 'background') {
        setOverlays((o) => ({
          ...o,
          backgroundMode: 'image',
          backgroundImagePath: savedPath,
        }));
        onNotify('បានបង្កើត AI Media ដាក់ជា Background Canvas!');
      } else if (targetRole === 'logo') {
        setOverlays((o) => ({
          ...o,
          logoEnabled: true,
          logoPath: savedPath,
          logoScale: 24,
        }));
        onNotify('បានបង្កើត AI Media Title Card ដាក់លើវីដេអូ!');
      } else {
        const st: EditorStickerItem = {
          id: `stk-ai-${Date.now()}`,
          label: aiMediaPrompt.slice(0, 18) || 'AI Media',
          imagePath: savedPath,
          x: 50,
          y: 22,
          scale: 34,
          startSec: Number(Math.max(0, playheadSec).toFixed(1)),
          endSec: Number(Math.max(playheadSec + 5, Math.min(totalDuration || 10, playheadSec + 5)).toFixed(1)),
        };
        setOverlays((o) => ({
          ...o,
          stickers: [...(o.stickers ?? []), st],
        }));
        onNotify('បានបង្កើត AI Card Overlay ចូល Timeline!');
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyAiAvatar = async (presetIdx: number, customImgPath?: string) => {
    if (!window.ttsApi) return;
    const preset = AI_AVATAR_PRESETS[presetIdx] ?? AI_AVATAR_PRESETS[0];
    try {
      const imgPath =
        customImgPath ||
        (await window.ttsApi.saveTempPngAsset(
          renderAiAvatarPngDataUrl(preset.name, aiAvatarSubtitle, preset.accent),
          `avatar-${preset.id}`
        ));
      pushHistory();
      setAiAvatarPresetIdx(presetIdx);
      setOverlays((o) => ({
        ...o,
        avatarEnabled: true,
        avatarImagePath: imgPath,
        avatarLabel: preset.name,
        avatarX: o.avatarX ?? 76,
        avatarY: o.avatarY ?? 58,
        avatarScale: o.avatarScale ?? 18,
      }));
      onNotify(`បានបើក AI Avatar "${preset.name}"!`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleResynthesizeCue = async (cue: DubCue) => {
    if (!window.ttsApi) return;
    setSynthCueId(cue.id);
    try {
      const updated = await window.ttsApi.synthesizeCue({
        cue,
        autoFit: true,
        lipSyncStrict: true,
      });
      pushHistory();
      setCues((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      audioDataCacheRef.current.clear();
      onNotify(`បានបង្កើតសំឡេងខ្មែរថ្មីសម្រាប់ជួរ #${cue.index}!`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSynthCueId(null);
    }
  };

  const handleVerifyTiming = async () => {
    if (!window.ttsApi || cues.length === 0) return;
    try {
      const synced = await window.ttsApi.verifyDubTiming(cues);
      pushHistory();
      setCues(synced);
      onNotify(`បានតម្រឹម Timing សំឡេង & Subtitle គ្រប់ ${synced.length} ជួរ!`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportEditor = async () => {
    if (!window.ttsApi || clips.length === 0) return;
    onError(null);
    const outPath = await window.ttsApi.pickSaveVideoPath(
      `BUNYIM_CapCut_${Date.now()}.mp4`
    );
    if (!outPath) return;

    setExporting(true);
    setExportPct(5);
    setExportMsg('កំពុងពិនិត្យ Timing សំឡេងខ្មែរ & Export MP4...');
    try {
      const verifiedCues =
        cues.length > 0 ? await window.ttsApi.verifyDubTiming(cues) : [];
      if (verifiedCues.length > 0) setCues(verifiedCues);
      const out = await window.ttsApi.exportEditorTimeline({
        clips,
        extraAudioClips,
        cues: verifiedCues,
        overlays,
        filterId,
        outputPath: outPath,
      });
      setExportedPath(out);
      onNotify(`Export CapCut MP4 ជោគជ័យ៖ ${out}`);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const activeFilterObj =
    FILTER_PRESETS.find((f) => f.id === filterId) ?? FILTER_PRESETS[0];
  const activeEffectObj =
    EFFECT_PRESETS.find((ef) => ef.id === (overlays.effectId ?? 'none')) ??
    EFFECT_PRESETS[0];

  const aspectCanvasClass =
    overlays.aspectRatio === '9:16'
      ? 'aspect-[9/16] h-full max-w-full'
      : overlays.aspectRatio === '1:1'
        ? 'aspect-square h-full max-w-full'
        : overlays.aspectRatio === '4:5'
          ? 'aspect-[4/5] h-full max-w-full'
          : 'aspect-video max-h-full w-auto max-w-full';

  const stageBgStyle: React.CSSProperties =
    overlays.backgroundMode === 'color' && overlays.backgroundColor
      ? { backgroundColor: overlays.backgroundColor }
      : overlays.backgroundMode === 'image' && overlays.backgroundImagePath
        ? {
            backgroundImage: `url("${localMediaUrl(overlays.backgroundImagePath)}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }
        : { backgroundColor: '#000000' };

  const visibleStickers = (overlays.stickers ?? []).filter(
    (s) => playheadSec >= s.startSec && playheadSec <= s.endSec
  );
  const visibleTimedTexts = (overlays.textOverlays ?? []).filter(
    (t) => playheadSec >= t.startSec && playheadSec <= t.endSec
  );

  const selectedCueObj =
    cues.find((c) => c.id === selectedCueId) ?? activeCue ?? cues[0] ?? null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#090b10] text-slate-100">
      <audio
        ref={bgmRef}
        src={extraAudioClips[0] ? localMediaUrl(extraAudioClips[0].filePath) : undefined}
        className="hidden"
      />
      <audio ref={cueAudioRef} className="hidden" />

      {/* CapCut Top Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-[#0d1017] px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {onBackToDubbing && (
            <button
              onClick={onBackToDubbing}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-slate-200 hover:border-cyan-400 hover:text-white"
              title="ត្រឡប់ទៅ Dubbing Studio វិញ"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-cyan-400" />
              Dubbing
            </button>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1 font-bold text-white">
            <Scissors className="h-3.5 w-3.5 text-cyan-400" />
            CapCut Studio
          </span>
          <button
            onClick={() => void handleAddVideoClips()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-cyan-300 hover:border-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Clips ({clips.length})
          </button>
          {readyVoiceCount > 0 && (
            <button
              onClick={() => setDubVoiceEnabled((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ring-1 transition ${
                dubVoiceEnabled
                  ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/50'
                  : 'bg-slate-900 text-slate-400 ring-slate-700'
              }`}
              title="បើក/បិទ សំឡេងខ្មែរពេល Preview"
            >
              {dubVoiceEnabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              សំឡេងខ្មែរ ({readyVoiceCount})
            </button>
          )}
          <button
            onClick={() => setShowCoverModal(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 font-semibold text-indigo-200 hover:bg-indigo-500/25"
          >
            <ImageIcon className="h-3.5 w-3.5 text-cyan-300" />
            Cover & Promo
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={overlays.aspectRatio}
            onChange={(e) => {
              pushHistory();
              setOverlays((o) => ({
                ...o,
                aspectRatio: e.target.value as VideoOverlaySettings['aspectRatio'],
              }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200"
          >
            <option value="original">Ratio: Original</option>
            <option value="9:16">9:16 TikTok / Reels</option>
            <option value="16:9">16:9 YouTube</option>
            <option value="1:1">1:1 Square</option>
            <option value="4:5">4:5 Facebook</option>
          </select>

          <select
            value={overlays.renderResolution ?? 'original'}
            onChange={(e) =>
              setOverlays((o) => ({
                ...o,
                renderResolution: e.target.value as RenderResolution,
              }))
            }
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200"
          >
            <option value="original">Original Quality</option>
            <option value="4k">4K UHD</option>
            <option value="1080p">1080p Full HD</option>
            <option value="720p">720p HD</option>
          </select>

          <select
            value={overlays.exportQuality ?? 'high'}
            onChange={(e) =>
              setOverlays((o) => ({
                ...o,
                exportQuality: e.target.value as ExportQuality,
              }))
            }
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
          >
            <option value="high">គុណភាពដើម (High)</option>
            <option value="compact">Compact GPU</option>
            <option value="fast">Turbo Fast</option>
          </select>

          {exportedPath && (
            <button
              onClick={() => void window.ttsApi?.openPathInExplorer(exportedPath)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-400/40 hover:bg-emerald-500/30"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              បើក File MP4
            </button>
          )}

          <button
            disabled={exporting || clips.length === 0}
            onClick={() => void handleExportEditor()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-4 py-1.5 font-extrabold text-slate-950 shadow-lg shadow-cyan-500/25 hover:bg-cyan-300 disabled:opacity-40"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {exporting ? `Export ${Math.round(exportPct)}%` : 'Export'}
          </button>
        </div>
      </div>

      {exporting && (
        <div className="shrink-0 border-b border-cyan-500/30 bg-cyan-500/10 px-4 py-1 text-[11px] text-cyan-200">
          <div className="flex justify-between">
            <span>{exportMsg || 'Rendering Timeline MP4...'}</span>
            <span className="font-mono font-bold">{Math.round(exportPct)}%</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
            <div
              style={{ width: `${Math.max(4, Math.min(100, exportPct))}%` }}
              className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-300"
            />
          </div>
        </div>
      )}

      {/* Center Preview Canvas */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[#06070a] p-2">
        {activeSegment ? (
          <div
            ref={stageRef}
            style={stageBgStyle}
            className={`relative overflow-hidden rounded-xl border border-slate-800 shadow-2xl ${
              fullscreen ? 'fixed inset-4 z-50 aspect-auto' : aspectCanvasClass
            }`}
          >
            {overlays.backgroundMode === 'blur' && (
              <video
                src={localMediaUrl(activeSegment.clip.filePath)}
                muted
                className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-55 blur-xl"
              />
            )}

            <video
              key={activeSegment.clip.id}
              ref={videoRef}
              src={localMediaUrl(activeSegment.clip.filePath)}
              playsInline
              onClick={togglePlay}
              onTimeUpdate={(e) => {
                const localT = e.currentTarget.currentTime;
                if (localT >= activeSegment.clip.outSec) {
                  const idx = timelineSegments.findIndex(
                    (s) => s.clip.id === activeSegment.clip.id
                  );
                  if (idx >= 0 && idx + 1 < timelineSegments.length) {
                    setPlayheadSec(timelineSegments[idx + 1].start + 0.02);
                  } else {
                    e.currentTarget.pause();
                    setIsPlaying(false);
                  }
                  return;
                }
                const globalT =
                  activeSegment.start +
                  Math.max(0, localT - activeSegment.clip.inSec) /
                    Math.max(0.5, activeSegment.clip.speed);
                setPlayheadSec(globalT);
              }}
              style={{
                transform: `${activeSegment.clip.flipHorizontal || overlays.flipHorizontal ? 'scaleX(-1) ' : ''}scale(${((overlays.zoomScale ?? 100) / 100).toFixed(2)})`,
                filter: `${activeFilterObj.css} ${activeEffectObj.css} brightness(${1 + overlays.brightness}) contrast(${overlays.contrast}) saturate(${overlays.saturation}) hue-rotate(${overlays.hueRotate ?? 0}deg)`.trim(),
              }}
              className="relative z-10 h-full w-full cursor-pointer object-contain"
            />

            {(overlays.vignette ?? 0) > 0.05 && (
              <div
                style={{
                  boxShadow: `inset 0 0 ${Math.round((overlays.vignette ?? 0) * 140)}px rgba(0,0,0,0.88)`,
                }}
                className="pointer-events-none absolute inset-0 z-20"
              />
            )}

            {overlays.blurEnabled && (
              <div
                style={{
                  left: `${overlays.blurX}%`,
                  top: `${overlays.blurY}%`,
                  width: `${overlays.blurWidth}%`,
                  height: `${overlays.blurHeight}%`,
                  backdropFilter: `blur(${Math.round(overlays.blurStrength / 2)}px)`,
                }}
                className="pointer-events-none absolute z-20 rounded border border-cyan-400/70 bg-slate-900/20"
              />
            )}

            {overlays.pipOverlayEnabled && overlays.pipVideoPath && (
              <video
                src={localMediaUrl(overlays.pipVideoPath)}
                autoPlay={isPlaying}
                muted
                loop
                style={{
                  left: `${overlays.pipX ?? 68}%`,
                  top: `${overlays.pipY ?? 10}%`,
                  width: `${overlays.pipScale ?? 28}%`,
                  opacity: (overlays.pipOpacity ?? 100) / 100,
                }}
                className="pointer-events-none absolute z-20 rounded-lg border border-white/40 shadow-lg"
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
                className="pointer-events-none absolute z-20 h-auto select-none"
              />
            )}

            {overlays.avatarEnabled && overlays.avatarImagePath && (
              <img
                src={localMediaUrl(overlays.avatarImagePath)}
                alt={overlays.avatarLabel || 'AI Avatar'}
                style={{
                  left: `${overlays.avatarX ?? 76}%`,
                  top: `${overlays.avatarY ?? 58}%`,
                  width: `${overlays.avatarScale ?? 18}%`,
                }}
                className={`pointer-events-none absolute z-20 h-auto select-none drop-shadow-xl transition-transform ${
                  isPlaying && activeCue ? 'scale-105' : 'scale-100'
                }`}
              />
            )}

            {visibleStickers.map((st) => (
              <img
                key={st.id}
                src={st.imagePath ? localMediaUrl(st.imagePath) : undefined}
                alt={st.label}
                style={{
                  left: `${st.x}%`,
                  top: `${st.y}%`,
                  width: `${st.scale}%`,
                  transform: 'translate(-50%, -50%)',
                }}
                className="pointer-events-none absolute z-20 h-auto select-none drop-shadow-lg"
              />
            ))}

            {overlays.textOverlayEnabled && overlays.overlayText && (
              <div
                style={{
                  top: `${overlays.overlayTextY}%`,
                  color: overlays.overlayTextColor,
                  fontSize: `${Math.max(12, overlays.overlayTextSize * 0.42)}px`,
                }}
                className="pointer-events-none absolute inset-x-0 z-20 text-center font-bold drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]"
              >
                {overlays.overlayText}
              </div>
            )}

            {visibleTimedTexts.map((tx) => (
              <div
                key={tx.id}
                style={{
                  left: `${tx.x}%`,
                  top: `${tx.y}%`,
                  color: tx.color,
                  fontSize: `${Math.max(12, tx.fontSize * 0.45)}px`,
                  transform: 'translate(-50%, -50%)',
                }}
                className="pointer-events-none absolute z-20 whitespace-nowrap font-bold drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
              >
                {tx.text}
              </div>
            ))}

            {overlays.burnSubtitles && activeCue && (
              <div
                style={{
                  bottom: `${Math.max(8, Math.round((overlays.subtitleMarginBottom || 48) * 0.4))}px`,
                  color: overlays.subtitleColor || '#ffffff',
                }}
                className="pointer-events-none absolute inset-x-4 z-30 text-center text-sm font-bold drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
              >
                <span className="rounded bg-black/60 px-2.5 py-0.5">
                  {activeCue.translatedText || activeCue.sourceText}
                </span>
              </div>
            )}

            {fullscreen && (
              <button
                onClick={() => setFullscreen(false)}
                className="absolute right-3 top-3 z-40 rounded-lg bg-slate-900/90 px-3 py-1 text-xs font-semibold text-white ring-1 ring-slate-600"
              >
                បិទ Fullscreen
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-slate-700 bg-slate-950/80 px-10 py-8 text-center">
            <Film className="h-10 w-10 text-cyan-400" />
            <div className="text-sm font-semibold text-white">
              CapCut Studio Editor — បន្ថែមវីដេអូ ឬចុច EDIT VIDEO ពី Dubbing Studio
            </div>
            <p className="max-w-md text-xs text-slate-400">
              កាត់ Split / Trim / Merge / Speed • Audio Clean • Text & Captions • Stickers • AI Media • AI Avatar • Transcript • Export MP4។
            </p>
            <button
              onClick={() => void handleAddVideoClips()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300"
            >
              <Plus className="h-4 w-4" />
              Import Video Clips
            </button>
          </div>
        )}
      </div>

      {/* Transport & Undo/Redo Bar */}
      <div className="flex shrink-0 items-center justify-between border-y border-slate-800 bg-[#0d1017] px-4 py-1 text-xs">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setFullscreen((f) => !f)}
            className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Fullscreen Preview"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <span className="font-mono text-[11px] text-slate-300">
            {formatShortTime(playheadSec)} / {formatShortTime(totalDuration)}
          </span>
        </div>

        <button
          disabled={clips.length === 0}
          onClick={togglePlay}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-slate-950 shadow hover:bg-cyan-300 disabled:opacity-40"
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 pl-0.5" />}
        </button>

        <div className="flex items-center gap-2">
          <button
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30"
            title="Undo (ត្រឡប់ក្រោយ)"
          >
            <Undo2 className="h-3.5 w-3.5" />
            Undo
          </button>
          <button
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30"
            title="Redo (ធ្វើឡើងវិញ)"
          >
            <Redo2 className="h-3.5 w-3.5" />
            Redo
          </button>
          <input
            type="range"
            min={12}
            max={60}
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            className="w-20 accent-cyan-400"
            title="Zoom Timeline"
          />
        </div>
      </div>

      {/* Multi-Track CapCut Timeline */}
      <div className="flex h-[168px] shrink-0 overflow-hidden bg-[#0b0d13]">
        <div className="flex w-36 shrink-0 flex-col justify-center gap-1.5 border-r border-slate-800 bg-[#0d1017] p-2 text-[10px]">
          <div className="grid grid-cols-3 gap-1">
            <button
              disabled={!selectedSegment}
              onClick={() =>
                updateSelectedClip({ muted: !selectedSegment?.clip.muted })
              }
              className="flex flex-col items-center justify-center gap-0.5 rounded-lg bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            >
              {selectedSegment?.clip.muted ? (
                <VolumeX className="h-3.5 w-3.5 text-rose-400" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
              )}
              <span>{selectedSegment?.clip.muted ? 'Muted' : 'Audio'}</span>
            </button>

            <button
              disabled={!activeSegment}
              onClick={handleSplitAtPlayhead}
              className="flex flex-col items-center justify-center gap-0.5 rounded-lg bg-slate-900 p-1.5 text-cyan-200 ring-1 ring-cyan-500/30 hover:bg-slate-800 disabled:opacity-40"
            >
              <Scissors className="h-3.5 w-3.5 text-cyan-400" />
              <span>Split</span>
            </button>

            <button
              onClick={() => setShowCoverModal(true)}
              className="flex flex-col items-center justify-center gap-0.5 rounded-lg bg-slate-900 p-1.5 text-emerald-200 ring-1 ring-emerald-500/30 hover:bg-slate-800"
            >
              <ImageIcon className="h-3.5 w-3.5 text-emerald-300" />
              <span>Cover</span>
            </button>
          </div>

          <div className="space-y-1 text-[10px] text-slate-400">
            <div className="flex items-center gap-1 rounded bg-slate-900/90 px-1.5 py-0.5 text-teal-300">
              <Music className="h-3 w-3 shrink-0" />
              <span className="truncate">Khmer ({readyVoiceCount}) + BGM</span>
            </div>
            <div className="flex items-center gap-1 rounded bg-slate-900/90 px-1.5 py-0.5 text-slate-300">
              <Type className="h-3 w-3 shrink-0" />
              <span className="truncate">
                Sub ({cues.length}) • Stk ({overlays.stickers?.length ?? 0})
              </span>
            </div>
            <div className="flex items-center gap-1 rounded bg-slate-900/90 px-1.5 py-0.5 text-fuchsia-300">
              <Sparkles className="h-3 w-3 shrink-0" />
              <span className="truncate">{activeFilterObj.label}</span>
            </div>
          </div>
        </div>

        {/* Scrollable Tracks */}
        <div
          className="relative flex-1 overflow-x-auto overflow-y-hidden p-2"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, e.clientX - rect.left + e.currentTarget.scrollLeft);
            const nextTime = Math.min(totalDuration, relX / pxPerSec);
            lastPlayedCueIdRef.current = null;
            setPlayheadSec(nextTime);
          }}
        >
          <div
            style={{ width: `${Math.max(600, totalDuration * pxPerSec + 120)}px` }}
            className="relative mb-1 flex h-4 items-center border-b border-slate-800 text-[9px] font-mono text-slate-500"
          >
            {Array.from({
              length: Math.max(6, Math.ceil(totalDuration / 2) + 1),
            }).map((_, i) => (
              <span
                key={i}
                style={{ left: `${i * 2 * pxPerSec}px` }}
                className="absolute"
              >
                {formatShortTime(i * 2).replace(/\.\d$/, '')}
              </span>
            ))}
          </div>

          <div
            style={{ left: `${8 + playheadSec * pxPerSec}px` }}
            className="pointer-events-none absolute bottom-1 top-1 z-30 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
          />

          {/* Track 1: Video Clips */}
          <div className="mb-1.5 flex h-11 items-center gap-1">
            {timelineSegments.map((seg, idx) => {
              const isSelected = seg.clip.id === selectedSegment?.clip.id;
              const widthPx = Math.max(68, Math.round(seg.duration * pxPerSec));
              return (
                <div
                  key={seg.clip.id}
                  draggable
                  onDragStart={() => setDragClipIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.stopPropagation();
                    if (dragClipIdx !== null && dragClipIdx !== idx) {
                      pushHistory();
                      setClips((prev) => {
                        const next = [...prev];
                        const [moved] = next.splice(dragClipIdx, 1);
                        next.splice(idx, 0, moved);
                        return next;
                      });
                    }
                    setDragClipIdx(null);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedClipId(seg.clip.id);
                    setPlayheadSec(seg.start + 0.01);
                  }}
                  style={{ width: `${widthPx}px` }}
                  className={`relative flex h-full shrink-0 cursor-pointer flex-col justify-between overflow-hidden rounded-lg border p-1 text-[10px] ${
                    isSelected
                      ? 'border-white bg-slate-800/95 ring-2 ring-cyan-400/70'
                      : 'border-slate-700 bg-slate-900/90 hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-semibold text-white">
                    <span className="truncate">{seg.clip.fileName}</span>
                    {seg.clip.speed !== 1 && (
                      <span className="rounded bg-cyan-500/25 px-1 text-[9px] text-cyan-200">
                        {seg.clip.speed}x
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[9px] text-slate-400">
                    <span>{seg.duration.toFixed(1)}s</span>
                    {idx > 0 && seg.clip.transition && seg.clip.transition.type !== 'none' && (
                      <span className="text-amber-300">◇ {seg.clip.transition.type}</span>
                    )}
                  </div>
                </div>
              );
            })}
            <button
              onClick={(e) => {
                e.stopPropagation();
                void handleAddVideoClips();
              }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-slate-950 shadow hover:bg-cyan-300"
              title="Add Video Clip (+)"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {/* Track 2: Synced Khmer Audio + BGM */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              setActiveTab('audio');
            }}
            style={{ width: `${Math.max(260, totalDuration * pxPerSec)}px` }}
            className="mb-1.5 flex h-6 cursor-pointer items-center justify-between rounded-md bg-teal-900/80 px-2.5 text-[10px] font-semibold text-teal-100 ring-1 ring-teal-500/40"
          >
            <span className="truncate">
              {readyVoiceCount > 0 ? `🎙️ Khmer Voice (${readyVoiceCount} lines) ` : ''}
              {extraAudioClips[0]
                ? `• BGM: ${extraAudioClips[0].fileName} (${extraAudioClips[0].volume}%)`
                : readyVoiceCount === 0
                  ? '+ Add Audio / BGM'
                  : ''}
            </span>
          </div>

          {/* Track 3: Text / Captions / Stickers */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              setActiveTab('transcript');
            }}
            style={{ width: `${Math.max(260, totalDuration * pxPerSec)}px` }}
            className="mb-1.5 flex h-6 cursor-pointer items-center rounded-md bg-slate-900/95 px-2.5 text-[10px] text-slate-300 ring-1 ring-slate-700"
          >
            <span className="truncate">
              {overlays.textOverlayEnabled && overlays.overlayText
                ? `Text: ${overlays.overlayText}`
                : '+ Text / Transcript'}
              {overlays.logoEnabled && overlays.logoPath ? ' • Logo' : ''}
              {overlays.avatarEnabled ? ' • AI Avatar' : ''}
              {(overlays.stickers?.length ?? 0) > 0
                ? ` • ${overlays.stickers!.length} Stickers`
                : ''}
              {overlays.burnSubtitles && cues.length > 0 ? ` • ${cues.length} Captions` : ''}
            </span>
          </div>

          {/* Track 4: Filters & Effects */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              setActiveTab('filters');
            }}
            style={{ width: `${Math.max(260, totalDuration * pxPerSec)}px` }}
            className="flex h-6 cursor-pointer items-center justify-between rounded-md bg-fuchsia-600/85 px-2.5 text-[10px] font-bold text-white"
          >
            <span>
              Filter: {activeFilterObj.label}
              {activeEffectObj.id !== 'none' ? ` • FX: ${activeEffectObj.label}` : ''}
            </span>
            {overlays.blurEnabled && <span>Blur ON</span>}
          </div>
        </div>
      </div>

      {/* Contextual Tool Inspector Panel */}
      <div className="max-h-36 shrink-0 overflow-y-auto border-t border-slate-800 bg-[#0d1017] px-3 py-2 text-xs">
        {activeTab === 'edit' && selectedSegment && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={handleSplitAtPlayhead}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-cyan-300 hover:bg-slate-700"
            >
              <Scissors className="h-3.5 w-3.5" />
              Split
            </button>
            <button
              onClick={handleMergeWithNextClip}
              disabled={clips.length < 2}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-emerald-300 hover:bg-slate-700 disabled:opacity-40"
              title="Merge Clip ជាប់គ្នា"
            >
              <Combine className="h-3.5 w-3.5" />
              Merge
            </button>
            <label className="flex items-center gap-1">
              In:
              <input
                type="number"
                step={0.5}
                min={0}
                max={Math.max(0, selectedSegment.clip.outSec - 0.3)}
                value={selectedSegment.clip.inSec}
                onChange={(e) =>
                  updateSelectedClip({
                    inSec: Math.max(
                      0,
                      Math.min(
                        selectedSegment.clip.outSec - 0.3,
                        Number(e.target.value)
                      )
                    ),
                  })
                }
                className="w-16 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center"
              />
            </label>
            <label className="flex items-center gap-1">
              Out:
              <input
                type="number"
                step={0.5}
                min={selectedSegment.clip.inSec + 0.3}
                max={selectedSegment.clip.sourceDurationSec}
                value={selectedSegment.clip.outSec}
                onChange={(e) =>
                  updateSelectedClip({
                    outSec: Math.min(
                      selectedSegment.clip.sourceDurationSec,
                      Math.max(
                        selectedSegment.clip.inSec + 0.3,
                        Number(e.target.value)
                      )
                    ),
                  })
                }
                className="w-16 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center"
              />
            </label>
            <label className="flex items-center gap-1.5">
              Speed <b>{selectedSegment.clip.speed}x</b>
              <input
                type="range"
                min={0.5}
                max={2.5}
                step={0.1}
                value={selectedSegment.clip.speed}
                onChange={(e) =>
                  updateSelectedClip({ speed: Number(e.target.value) }, false)
                }
                className="w-20 accent-cyan-400"
              />
            </label>
            <label className="flex items-center gap-1">
              Transition:
              <select
                value={selectedSegment.clip.transition?.type ?? 'none'}
                onChange={(e) =>
                  updateSelectedClip({
                    transition: {
                      type: e.target.value as EditorClipTransition['type'],
                      durationSec: 0.5,
                    },
                  })
                }
                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px]"
              >
                <option value="none">None</option>
                <option value="fade">Fade</option>
                <option value="wipeleft">Wipe Left</option>
                <option value="slideright">Slide Right</option>
              </select>
            </label>
            <button
              onClick={() =>
                updateSelectedClip({
                  flipHorizontal: !selectedSegment.clip.flipHorizontal,
                })
              }
              className={`rounded px-2 py-1 text-[11px] font-semibold ${
                selectedSegment.clip.flipHorizontal
                  ? 'bg-sky-500/30 text-sky-200 ring-1 ring-sky-400'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              Mirror
            </button>
            <div className="ml-auto flex items-center gap-1">
              {(() => {
                const idx = timelineSegments.findIndex(
                  (s) => s.clip.id === selectedSegment.clip.id
                );
                return (
                  <>
                    <button
                      disabled={idx <= 0}
                      onClick={() => moveClip(idx, -1)}
                      className="rounded bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      disabled={idx < 0 || idx >= clips.length - 1}
                      onClick={() => moveClip(idx, 1)}
                      className="rounded bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </>
                );
              })()}
              <button
                onClick={deleteSelectedClip}
                className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-1 text-rose-200 hover:bg-rose-500/35"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Cut / Delete
              </button>
            </div>
          </div>
        )}

        {activeTab === 'audio' && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => void handleAddAudio()}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-500/25 px-3 py-1 font-semibold text-teal-200 ring-1 ring-teal-400/50 hover:bg-teal-500/35"
            >
              <Music className="h-3.5 w-3.5" />
              បន្ថែម Audio / BGM
            </button>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={overlays.keepOriginalAudio}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, keepOriginalAudio: e.target.checked }))
                }
                className="accent-cyan-400"
              />
              Original Audio
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={Boolean(overlays.audioCleanEnabled)}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, audioCleanEnabled: e.target.checked }))
                }
                className="accent-emerald-400"
              />
              សម្អាត Noise (Denoise)
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={overlays.duckOriginalUnderSpeech}
                onChange={(e) =>
                  setOverlays((o) => ({
                    ...o,
                    duckOriginalUnderSpeech: e.target.checked,
                  }))
                }
                className="accent-amber-400"
              />
              Auto-Duck Under Khmer Voice
            </label>
            {selectedSegment && (
              <label className="flex items-center gap-1.5">
                Orig Vol ({selectedSegment.clip.volume}%):
                <input
                  type="range"
                  min={0}
                  max={150}
                  value={selectedSegment.clip.volume}
                  onChange={(e) =>
                    updateSelectedClip({ volume: Number(e.target.value) }, false)
                  }
                  className="w-20 accent-cyan-400"
                />
              </label>
            )}
            {extraAudioClips[0] && (
              <>
                <label className="flex items-center gap-1">
                  Trim Start:
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={extraAudioClips[0].trimStartSec ?? 0}
                    onChange={(e) =>
                      setExtraAudioClips((prev) =>
                        prev.map((a, i) =>
                          i === 0 ? { ...a, trimStartSec: Math.max(0, Number(e.target.value)) } : a
                        )
                      )
                    }
                    className="w-14 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-center"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  BGM ({extraAudioClips[0].volume}%):
                  <input
                    type="range"
                    min={0}
                    max={150}
                    value={extraAudioClips[0].volume}
                    onChange={(e) =>
                      setExtraAudioClips((prev) =>
                        prev.map((a, i) =>
                          i === 0 ? { ...a, volume: Number(e.target.value) } : a
                        )
                      )
                    }
                    className="w-20 accent-teal-400"
                  />
                </label>
                <button
                  onClick={() => setExtraAudioClips([])}
                  className="rounded bg-rose-500/20 px-2 py-1 text-rose-200"
                >
                  Remove BGM
                </button>
              </>
            )}
          </div>
        )}

        {activeTab === 'text' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={overlays.textOverlayEnabled}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, textOverlayEnabled: e.target.checked }))
                }
                className="accent-cyan-400"
              />
              Main Title
            </label>
            <input
              type="text"
              value={overlays.overlayText}
              onChange={(e) =>
                setOverlays((o) => ({
                  ...o,
                  overlayText: e.target.value,
                  textOverlayEnabled: Boolean(e.target.value.trim()),
                }))
              }
              placeholder="វាយអក្សរចំណងជើងលើវីដេអូ..."
              className="min-w-[160px] flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-white"
            />
            <input
              type="color"
              value={overlays.overlayTextColor}
              onChange={(e) =>
                setOverlays((o) => ({ ...o, overlayTextColor: e.target.value }))
              }
              className="h-7 w-8 rounded bg-transparent"
            />
            <label className="flex items-center gap-1">
              Y {overlays.overlayTextY}%
              <input
                type="range"
                min={5}
                max={90}
                value={overlays.overlayTextY}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, overlayTextY: Number(e.target.value) }))
                }
                className="w-16 accent-cyan-400"
              />
            </label>
            <div className="flex items-center gap-1.5 border-l border-slate-700 pl-2">
              <input
                type="text"
                value={customTextDraft}
                onChange={(e) => setCustomTextDraft(e.target.value)}
                className="w-36 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
              />
              <button
                onClick={() => {
                  if (!customTextDraft.trim()) return;
                  pushHistory();
                  const item: EditorTextItem = {
                    id: `txt-${Date.now()}`,
                    text: customTextDraft.trim(),
                    x: 50,
                    y: 18,
                    fontSize: 34,
                    color: '#fde047',
                    startSec: Number(Math.max(0, playheadSec).toFixed(1)),
                    endSec: Number(
                      Math.max(playheadSec + 4, Math.min(totalDuration || 8, playheadSec + 5)).toFixed(1)
                    ),
                  };
                  setOverlays((o) => ({
                    ...o,
                    textOverlays: [...(o.textOverlays ?? []), item],
                  }));
                }}
                className="rounded-lg bg-cyan-500/25 px-2.5 py-1 font-semibold text-cyan-200 ring-1 ring-cyan-400/50"
              >
                + Add Timed Text
              </button>
              {(overlays.textOverlays?.length ?? 0) > 0 && (
                <button
                  onClick={() => {
                    pushHistory();
                    setOverlays((o) => ({ ...o, textOverlays: [] }));
                  }}
                  className="rounded bg-rose-500/20 px-2 py-1 text-rose-200"
                >
                  Clear ({overlays.textOverlays?.length})
                </button>
              )}
            </div>
          </div>
        )}

        {activeTab === 'effects' && (
          <div className="flex flex-wrap items-center gap-2">
            {EFFECT_PRESETS.map((ef) => (
              <button
                key={ef.id}
                onClick={() => {
                  pushHistory();
                  setOverlays((o) => ({ ...o, effectId: ef.id }));
                }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  (overlays.effectId ?? 'none') === ef.id
                    ? 'border-fuchsia-400 bg-fuchsia-500/30 text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                {ef.label}
              </button>
            ))}
            <label className="ml-2 flex items-center gap-1.5 border-l border-slate-700 pl-2">
              <input
                type="checkbox"
                checked={overlays.blurEnabled}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, blurEnabled: e.target.checked }))
                }
                className="accent-cyan-400"
              />
              Blur Box
            </label>
            {overlays.blurEnabled && (
              <>
                <label className="flex items-center gap-1">
                  Y {overlays.blurY}%
                  <input
                    type="range"
                    min={0}
                    max={90}
                    value={overlays.blurY}
                    onChange={(e) =>
                      setOverlays((o) => ({ ...o, blurY: Number(e.target.value) }))
                    }
                    className="w-16 accent-cyan-400"
                  />
                </label>
                <label className="flex items-center gap-1">
                  Strength {overlays.blurStrength}
                  <input
                    type="range"
                    min={4}
                    max={35}
                    value={overlays.blurStrength}
                    onChange={(e) =>
                      setOverlays((o) => ({ ...o, blurStrength: Number(e.target.value) }))
                    }
                    className="w-16 accent-cyan-400"
                  />
                </label>
              </>
            )}
          </div>
        )}

        {activeTab === 'overlay' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={async () => {
                const img = await window.ttsApi?.pickImageFile();
                if (img) {
                  pushHistory();
                  setOverlays((o) => ({ ...o, logoPath: img, logoEnabled: true }));
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/25 px-3 py-1 font-semibold text-indigo-200 ring-1 ring-indigo-400/50"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              {overlays.logoPath ? 'ប្តូរ Logo' : 'Add Logo Overlay'}
            </button>
            <button
              onClick={async () => {
                const vid = await window.ttsApi?.pickVideoFile();
                if (vid) {
                  pushHistory();
                  setOverlays((o) => ({
                    ...o,
                    pipVideoPath: vid,
                    pipOverlayEnabled: true,
                    pipX: o.pipX ?? 68,
                    pipY: o.pipY ?? 10,
                    pipScale: o.pipScale ?? 28,
                  }));
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 px-3 py-1 font-semibold text-cyan-200 ring-1 ring-cyan-400/50"
            >
              <Film className="h-3.5 w-3.5" />
              {overlays.pipVideoPath ? 'ប្តូរ PIP Video' : '+ Add Video Overlay (PIP)'}
            </button>
            {overlays.pipOverlayEnabled && (
              <button
                onClick={() =>
                  setOverlays((o) => ({ ...o, pipOverlayEnabled: false }))
                }
                className="rounded bg-rose-500/20 px-2 py-1 text-rose-200"
              >
                Hide PIP
              </button>
            )}
            {overlays.logoPath && (
              <label className="flex items-center gap-1.5">
                Logo Opacity {overlays.logoOpacity ?? 100}%
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={overlays.logoOpacity ?? 100}
                  onChange={(e) =>
                    setOverlays((o) => ({ ...o, logoOpacity: Number(e.target.value) }))
                  }
                  className="w-20 accent-indigo-400"
                />
              </label>
            )}
            <button
              onClick={() => setShowCoverModal(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-3 py-1 font-semibold text-emerald-200 ring-1 ring-emerald-400/50"
            >
              <Layers className="h-3.5 w-3.5" />
              Cover & Promo Video
            </button>
          </div>
        )}

        {activeTab === 'captions' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => {
                pushHistory();
                const id = `cue-ed-${Date.now()}`;
                const st = Number(Math.max(0, playheadSec).toFixed(2));
                const newCue: DubCue = {
                  id,
                  index: cues.length + 1,
                  startSec: st,
                  endSec: st + 3,
                  sourceText: 'New Subtitle',
                  translatedText: 'អក្សរបកប្រែថ្មី',
                  voice: 'km-KH-PisethNeural',
                  rate: 0,
                  pitch: 0,
                  status: 'idle',
                };
                setCues((prev) =>
                  [...prev, newCue].sort((a, b) => a.startSec - b.startSec)
                );
                setSelectedCueId(id);
                setOverlays((o) => ({ ...o, burnSubtitles: true }));
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/25 px-2.5 py-1 font-semibold text-emerald-200 ring-1 ring-emerald-400/50"
            >
              <Plus className="h-3.5 w-3.5" />
              + Caption at Playhead
            </button>
            <button
              onClick={async () => {
                const res = await window.ttsApi?.pickSrtFile();
                if (res?.content) {
                  const { parseSrtToCues } = await import('../../utils/srt');
                  const parsed = parseSrtToCues(res.content, 'km-KH-PisethNeural');
                  pushHistory();
                  setCues(parsed);
                  setOverlays((o) => ({ ...o, burnSubtitles: true }));
                  onNotify(`Imported ${parsed.length} subtitles!`);
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-cyan-300"
            >
              <Captions className="h-3.5 w-3.5" />
              Import SRT ({cues.length})
            </button>
            <button
              disabled={cues.length === 0}
              onClick={() => void window.ttsApi?.saveSubtitles(cuesToSrt(cues), 'subtitles.srt')}
              className="rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-slate-200 disabled:opacity-40"
            >
              Export SRT
            </button>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={overlays.burnSubtitles}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, burnSubtitles: e.target.checked }))
                }
                className="accent-emerald-400"
              />
              Burn Subtitle
            </label>
            {selectedCueObj && (
              <input
                type="text"
                value={selectedCueObj.translatedText || selectedCueObj.sourceText}
                onChange={(e) => {
                  const val = e.target.value;
                  setCues((prev) =>
                    prev.map((c) =>
                      c.id === selectedCueObj.id ? { ...c, translatedText: val } : c
                    )
                  );
                }}
                className="min-w-[200px] flex-1 rounded border border-cyan-500/40 bg-slate-900 px-2.5 py-1 text-white"
                placeholder="កែសម្រួលអក្សរ Subtitle..."
              />
            )}
          </div>
        )}

        {activeTab === 'filters' && (
          <div className="flex flex-wrap items-center gap-2">
            {FILTER_PRESETS.map((f) => (
              <button
                key={f.id}
                onClick={() => {
                  pushHistory();
                  setFilterId(f.id);
                }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  filterId === f.id
                    ? 'border-fuchsia-400 bg-fuchsia-500/30 text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'adjust' && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1">
              Brightness ({overlays.brightness.toFixed(2)})
              <input
                type="range"
                min={-0.3}
                max={0.3}
                step={0.02}
                value={overlays.brightness}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, brightness: Number(e.target.value) }))
                }
                className="w-20 accent-cyan-400"
              />
            </label>
            <label className="flex items-center gap-1">
              Contrast ({overlays.contrast.toFixed(2)})
              <input
                type="range"
                min={0.6}
                max={1.6}
                step={0.02}
                value={overlays.contrast}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, contrast: Number(e.target.value) }))
                }
                className="w-20 accent-cyan-400"
              />
            </label>
            <label className="flex items-center gap-1">
              Saturate ({overlays.saturation.toFixed(2)})
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={overlays.saturation}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, saturation: Number(e.target.value) }))
                }
                className="w-20 accent-cyan-400"
              />
            </label>
            <label className="flex items-center gap-1">
              Sharpness ({(overlays.sharpness ?? 0).toFixed(1)})
              <input
                type="range"
                min={0}
                max={1.4}
                step={0.1}
                value={overlays.sharpness ?? 0}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, sharpness: Number(e.target.value) }))
                }
                className="w-16 accent-emerald-400"
              />
            </label>
            <label className="flex items-center gap-1">
              Vignette ({Math.round((overlays.vignette ?? 0) * 100)}%)
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={overlays.vignette ?? 0}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, vignette: Number(e.target.value) }))
                }
                className="w-16 accent-amber-400"
              />
            </label>
            <label className="flex items-center gap-1">
              Zoom ({overlays.zoomScale ?? 100}%)
              <input
                type="range"
                min={100}
                max={150}
                step={2}
                value={overlays.zoomScale ?? 100}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, zoomScale: Number(e.target.value) }))
                }
                className="w-16 accent-indigo-400"
              />
            </label>
            <button
              onClick={() => {
                pushHistory();
                setOverlays((o) => ({
                  ...o,
                  brightness: 0,
                  contrast: 1,
                  saturation: 1,
                  hueRotate: 0,
                  sharpness: 0,
                  vignette: 0,
                  zoomScale: 100,
                }));
              }}
              className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
            >
              Reset
            </button>
          </div>
        )}

        {activeTab === 'stickers' && (
          <div className="flex flex-wrap items-center gap-2">
            {QUICK_STICKERS.map((em) => (
              <button
                key={em}
                onClick={() => void handleAddSticker(em, em)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-base hover:border-cyan-400"
              >
                {em}
              </button>
            ))}
            <input
              type="text"
              value={customStickerText}
              onChange={(e) => setCustomStickerText(e.target.value)}
              className="w-24 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
            />
            <button
              onClick={() => void handleAddSticker(customStickerText, undefined, '#e11d48')}
              className="rounded-lg bg-rose-500/25 px-2.5 py-1 font-semibold text-rose-200 ring-1 ring-rose-400/50"
            >
              + Badge Sticker
            </button>
            <button
              onClick={() => void handlePickImageSticker()}
              className="rounded-lg bg-indigo-500/25 px-2.5 py-1 font-semibold text-indigo-200 ring-1 ring-indigo-400/50"
            >
              + PNG Sticker
            </button>
            {(overlays.stickers?.length ?? 0) > 0 && (
              <button
                onClick={() => {
                  pushHistory();
                  setOverlays((o) => ({ ...o, stickers: [] }));
                }}
                className="rounded bg-rose-500/20 px-2 py-1 text-rose-200"
              >
                Clear ({overlays.stickers?.length})
              </button>
            )}
          </div>
        )}

        {activeTab === 'ai_media' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={aiMediaPrompt}
              onChange={(e) => setAiMediaPrompt(e.target.value)}
              placeholder="សរសេរចំណងជើង ឬ Prompt បង្កើត Media..."
              className="min-w-[200px] flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-white"
            />
            <select
              value={aiMediaStyle}
              onChange={(e) =>
                setAiMediaStyle(
                  e.target.value as 'cinematic' | 'neon' | 'khmer_gold' | 'minimal'
                )
              }
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
            >
              <option value="khmer_gold">Khmer Royal Gold</option>
              <option value="cinematic">Cinematic Dark</option>
              <option value="neon">Neon Cyber</option>
              <option value="minimal">Minimal Studio</option>
            </select>
            <button
              onClick={() => void handleGenerateAiMedia('sticker')}
              className="rounded-lg bg-cyan-400 px-3 py-1 font-bold text-slate-950 hover:bg-cyan-300"
            >
              Generate Title Card
            </button>
            <button
              onClick={() => void handleGenerateAiMedia('background')}
              className="rounded-lg bg-indigo-500/25 px-3 py-1 font-semibold text-indigo-200 ring-1 ring-indigo-400/50"
            >
              Use as Background
            </button>
          </div>
        )}

        {activeTab === 'ai_avatar' && (
          <div className="flex flex-wrap items-center gap-2">
            {AI_AVATAR_PRESETS.map((av, idx) => (
              <button
                key={av.id}
                onClick={() => void handleApplyAiAvatar(idx)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  overlays.avatarEnabled && aiAvatarPresetIdx === idx
                    ? 'border-cyan-400 bg-cyan-500/25 text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                {av.name}
              </button>
            ))}
            <input
              type="text"
              value={aiAvatarSubtitle}
              onChange={(e) => setAiAvatarSubtitle(e.target.value)}
              placeholder="Avatar label..."
              className="w-32 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-white"
            />
            <button
              onClick={async () => {
                const img = await window.ttsApi?.pickImageFile();
                if (img) void handleApplyAiAvatar(aiAvatarPresetIdx, img);
              }}
              className="rounded-lg bg-indigo-500/25 px-2.5 py-1 font-semibold text-indigo-200"
            >
              Upload Avatar PNG
            </button>
            {overlays.avatarEnabled && (
              <button
                onClick={() => setOverlays((o) => ({ ...o, avatarEnabled: false }))}
                className="rounded bg-rose-500/20 px-2 py-1 text-rose-200"
              >
                Remove Avatar
              </button>
            )}
          </div>
        )}

        {activeTab === 'transcript' && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-cyan-300">
                Transcript Editor ({cues.length} ជួរ — ចុចលើជួរដើម្បីកែអក្សរ និង Re-Sync សំឡេងខ្មែរ)
              </span>
              <button
                onClick={() => void handleVerifyTiming()}
                disabled={cues.length === 0}
                className="inline-flex items-center gap-1 rounded bg-emerald-500/25 px-2.5 py-0.5 font-semibold text-emerald-200 ring-1 ring-emerald-400/50 disabled:opacity-40"
              >
                <RefreshCw className="h-3 w-3" />
                Verify Timing (Zero Cutoff)
              </button>
            </div>
            {cues.length === 0 ? (
              <p className="text-slate-400">
                មិនទាន់មាន Transcript ទេ — សូមបករឿងពី Dubbing Studio រួចចុច EDIT VIDEO ឬ Import SRT។
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {cues.slice(0, 80).map((c) => (
                  <div
                    key={c.id}
                    onClick={() => {
                      setSelectedCueId(c.id);
                      lastPlayedCueIdRef.current = null;
                      setPlayheadSec(c.startSec + 0.02);
                    }}
                    className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 ${
                      activeCue?.id === c.id || selectedCueId === c.id
                        ? 'border-cyan-400 bg-cyan-950/35'
                        : 'border-slate-800 bg-slate-900/80'
                    }`}
                  >
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                      {formatShortTime(c.startSec)}
                    </span>
                    <input
                      type="text"
                      value={c.translatedText || c.sourceText}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCues((prev) =>
                          prev.map((x) =>
                            x.id === c.id ? { ...x, translatedText: val } : x
                          )
                        );
                      }}
                      className="min-w-0 flex-1 bg-transparent text-[11px] text-white outline-none"
                    />
                    <button
                      disabled={synthCueId === c.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleResynthesizeCue(c);
                      }}
                      className="shrink-0 rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/35"
                      title="Re-synthesize Khmer voice for this edited line"
                    >
                      {synthCueId === c.id ? '...' : '🔊'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'aspect_ratio' && (
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: '9:16', label: '9:16 TikTok / Reels' },
                { id: '16:9', label: '16:9 YouTube Widescreen' },
                { id: '1:1', label: '1:1 Square Feed' },
                { id: '4:5', label: '4:5 Facebook Portrait' },
                { id: 'original', label: 'Original Source Ratio' },
              ] as Array<{ id: VideoOverlaySettings['aspectRatio']; label: string }>
            ).map((ar) => (
              <button
                key={ar.id}
                onClick={() => {
                  pushHistory();
                  setOverlays((o) => ({ ...o, aspectRatio: ar.id }));
                }}
                className={`rounded-lg border px-3 py-1.5 font-semibold ${
                  overlays.aspectRatio === ar.id
                    ? 'border-cyan-400 bg-cyan-500/25 text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                {ar.label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'background' && (
          <div className="flex flex-wrap items-center gap-2.5">
            {(
              [
                { id: 'black', label: 'Black Solid' },
                { id: 'blur', label: 'Blur Video Frame' },
                { id: 'color', label: 'Custom Color' },
              ] as Array<{
                id: NonNullable<VideoOverlaySettings['backgroundMode']>;
                label: string;
              }>
            ).map((bg) => (
              <button
                key={bg.id}
                onClick={() => {
                  pushHistory();
                  setOverlays((o) => ({ ...o, backgroundMode: bg.id }));
                }}
                className={`rounded-lg border px-3 py-1 font-semibold ${
                  (overlays.backgroundMode ?? 'black') === bg.id
                    ? 'border-cyan-400 bg-cyan-500/25 text-white'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                {bg.label}
              </button>
            ))}
            {(overlays.backgroundMode ?? 'black') === 'color' && (
              <input
                type="color"
                value={overlays.backgroundColor ?? '#0f172a'}
                onChange={(e) =>
                  setOverlays((o) => ({ ...o, backgroundColor: e.target.value }))
                }
                className="h-7 w-10 rounded bg-transparent"
              />
            )}
            <button
              onClick={async () => {
                const img = await window.ttsApi?.pickImageFile();
                if (img) {
                  pushHistory();
                  setOverlays((o) => ({
                    ...o,
                    backgroundMode: 'image',
                    backgroundImagePath: img,
                  }));
                }
              }}
              className="rounded-lg bg-indigo-500/25 px-3 py-1 font-semibold text-indigo-200 ring-1 ring-indigo-400/50"
            >
              Pick Background Image
            </button>
          </div>
        )}

        {activeTab === 'templates' && (
          <div className="flex flex-wrap items-center gap-2">
            {EDITOR_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                onClick={() => {
                  pushHistory();
                  setFilterId(tpl.filterId);
                  setOverlays((o) => ({
                    ...o,
                    aspectRatio: tpl.aspectRatio,
                    effectId: tpl.effectId,
                    backgroundMode: tpl.backgroundMode,
                    subtitleColor: tpl.subtitleColor,
                    burnSubtitles: true,
                  }));
                  onNotify(`បានអនុវត្ត Template "${tpl.name}"!`);
                }}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-left hover:border-cyan-400"
              >
                <div className="font-bold text-white">{tpl.name}</div>
                <div className="text-[10px] text-slate-400">{tpl.desc}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* CapCut Full Scrollable Bottom Toolbar (Matching User Screenshots) */}
      <div className="flex shrink-0 items-center overflow-x-auto border-t border-slate-800 bg-[#07090d] px-1 text-[11px]">
        {(
          [
            { id: 'edit', label: 'Edit', icon: Scissors },
            { id: 'audio', label: 'Audio', icon: Music },
            { id: 'text', label: 'Text', icon: Type },
            { id: 'effects', label: 'Effects', icon: Wand2 },
            { id: 'overlay', label: 'Overlay', icon: Layers },
            { id: 'captions', label: 'Captions', icon: Captions },
            { id: 'filters', label: 'Filters', icon: Sparkles },
            { id: 'adjust', label: 'Adjust', icon: Sliders },
            { id: 'stickers', label: 'Stickers', icon: Sticker },
            { id: 'ai_media', label: 'Generate media', icon: Plus },
            { id: 'ai_avatar', label: 'AI avatar', icon: Bot },
            { id: 'transcript', label: 'Transcript', icon: FileText },
            { id: 'aspect_ratio', label: 'Aspect ratio', icon: Ratio },
            { id: 'background', label: 'Background', icon: Palette },
            { id: 'templates', label: 'Templates', icon: LayoutTemplate },
          ] as Array<{ id: CapCutTab; label: string; icon: typeof Scissors }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex min-w-[76px] shrink-0 flex-col items-center justify-center gap-0.5 px-2.5 py-2 transition ${
                active
                  ? 'border-t-2 border-cyan-400 bg-cyan-500/15 font-bold text-cyan-300'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="whitespace-nowrap text-[10px]">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {showCoverModal && (
        <CoverImageModal
          overlays={overlays}
          aspectRatio={overlays.aspectRatio}
          onUpdate={(patch) => {
            pushHistory();
            setOverlays((prev) => ({ ...prev, ...patch }));
          }}
          onNotify={onNotify}
          onClose={() => setShowCoverModal(false)}
        />
      )}
    </div>
  );
}
