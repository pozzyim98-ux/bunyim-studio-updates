import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Image as ImageIcon,
  Move,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { VideoOverlaySettings } from '../../../electron/types';
import { localMediaUrl } from '../../utils/srt';

interface CoverImageModalProps {
  overlays: VideoOverlaySettings;
  aspectRatio: VideoOverlaySettings['aspectRatio'];
  onUpdate: (patch: Partial<VideoOverlaySettings>) => void;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}

const THUMB_ASPECTS: Array<{
  id: NonNullable<VideoOverlaySettings['coverAspect']>;
  label: string;
}> = [
  { id: '9:16', label: '9:16 TikTok/Reels' },
  { id: '16:9', label: '16:9 YouTube' },
  { id: '1:1', label: '1:1 Square' },
  { id: 'original', label: 'Original' },
];

export function CoverImageModal({
  overlays,
  aspectRatio,
  onUpdate,
  onNotify,
  onClose,
}: CoverImageModalProps) {
  const [tab, setTab] = useState<'cover' | 'promo'>('cover');
  const [savingThumb, setSavingThumb] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const enabled = Boolean(overlays.coverEnabled);
  const coverPath = overlays.coverImagePath ?? '';
  const coverAspect = overlays.coverAspect ?? aspectRatio;
  const coverX = overlays.coverX ?? 50;
  const coverY = overlays.coverY ?? 50;
  const coverZoom = overlays.coverZoom ?? 100;
  const coverIntroSec = overlays.coverIntroSec ?? 0;

  const promoEnabled = Boolean(overlays.promoEnabled);
  const promoPath = overlays.promoVideoPath ?? '';
  const promoPlacement = overlays.promoPlacement ?? 'start';
  const promoDurationSec = overlays.promoDurationSec ?? 0;

  const handleUpload = async () => {
    const picked = await window.ttsApi?.pickImageFile();
    if (picked) {
      onUpdate({
        coverImagePath: picked,
        coverEnabled: true,
        coverAspect: overlays.coverAspect ?? aspectRatio,
        coverX: overlays.coverX ?? 50,
        coverY: overlays.coverY ?? 50,
        coverZoom: overlays.coverZoom ?? 100,
      });
    }
  };

  const handleSaveThumbnailSeparate = async () => {
    if (!window.ttsApi || !coverPath) return;
    const pickedOut = await window.ttsApi.pickSaveImagePath(
      `thumbnail_${coverAspect.replace(':', 'x')}.jpg`
    );
    if (!pickedOut) return;
    setSavingThumb(true);
    try {
      const saved = await window.ttsApi.saveCoverThumbnail({
        imagePath: coverPath,
        outputPath: pickedOut,
        aspectRatio: coverAspect,
        coverX,
        coverY,
        coverZoom,
      });
      onNotify?.(`រក្សាទុក Thumbnail ដាច់ដោយឡែកជោគជ័យ៖ ${saved}`);
    } finally {
      setSavingThumb(false);
    }
  };

  const handlePickPromo = async () => {
    const picked = await window.ttsApi?.pickVideoFile();
    if (picked) {
      onUpdate({
        promoVideoPath: picked,
        promoEnabled: true,
        promoPlacement: overlays.promoPlacement ?? 'start',
        promoDurationSec: overlays.promoDurationSec ?? 0,
      });
    }
  };

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!coverPath || !stageRef.current) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initX = coverX;
    const initY = coverY;
    const rect = stageRef.current.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - startX) / Math.max(120, rect.width)) * 100;
      const dy = ((ev.clientY - startY) / Math.max(120, rect.height)) * 100;
      onUpdate({
        coverX: Math.max(0, Math.min(100, Math.round(initX - dx))),
        coverY: Math.max(0, Math.min(100, Math.round(initY - dy))),
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const previewAspectClass =
    coverAspect === '9:16'
      ? 'aspect-[9/16] max-h-64 mx-auto'
      : coverAspect === '4:5'
        ? 'aspect-[4/5] max-h-64 mx-auto'
        : coverAspect === '1:1'
          ? 'aspect-square max-h-64 mx-auto'
          : 'aspect-video w-full';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]">
      <div className="modal-3d flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                Thumbnail (Cover Image) & Promotional Video
              </h2>
              <p className="text-[11px] text-slate-400">
                រៀបចំរូបគម្រប Thumbnail (9:16 / 16:9 / 1:1) និងវីដេអូផ្សព្វផ្សាយ (ដើម ឬ ចុងរឿង)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="mb-3 flex gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            onClick={() => setTab('cover')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-semibold transition ${
              tab === 'cover'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            1. Add Cover Image (Thumbnail)
          </button>
          <button
            onClick={() => setTab('promo')}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-semibold transition ${
              tab === 'promo'
                ? 'bg-indigo-500 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            2. Add Promotional Video ({promoEnabled && promoPath ? 'ON' : 'OFF'})
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
          {tab === 'cover' ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void handleUpload()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {coverPath ? 'ប្តូររូប Cover ថ្មី' : 'Upload រូប Cover'}
                </button>
                {coverPath && (
                  <>
                    <button
                      disabled={savingThumb}
                      onClick={() => void handleSaveThumbnailSeparate()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3 py-1.5 font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
                      title="រក្សាទុក Thumbnail ជារូប JPG/PNG ដាច់ដោយឡែកពីវីដេអូ"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {savingThumb ? 'Saving...' : 'Save Thumbnail ដាច់ដោយឡែក'}
                    </button>
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => onUpdate({ coverEnabled: e.target.checked })}
                        className="accent-cyan-400"
                      />
                      ភ្ជាប់ចូល MP4
                    </label>
                    <button
                      onClick={() =>
                        onUpdate({ coverImagePath: undefined, coverEnabled: false })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-rose-200 hover:bg-rose-500/25"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      លុប
                    </button>
                  </>
                )}
              </div>

              {/* Aspect Ratio Choices: 9:16, 16:9, 1:1, Original */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400">ទំហំ Thumbnail:</span>
                {THUMB_ASPECTS.map((ar) => (
                  <button
                    key={ar.id}
                    onClick={() => onUpdate({ coverAspect: ar.id })}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                      coverAspect === ar.id
                        ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {ar.label}
                  </button>
                ))}
              </div>

              {/* Preview Stage */}
              <div
                ref={stageRef}
                onPointerDown={handleDragStart}
                className={`relative overflow-hidden rounded-xl border border-cyan-500/35 bg-slate-950 ${previewAspectClass} ${
                  coverPath ? 'cursor-grab active:cursor-grabbing' : ''
                }`}
                title={coverPath ? 'អូសដើម្បីកែទីតាំងរូប Cover Image' : undefined}
              >
                {coverPath ? (
                  <>
                    <img
                      src={localMediaUrl(coverPath)}
                      alt="Cover Thumbnail Preview"
                      draggable={false}
                      style={{
                        objectPosition: `${coverX}% ${coverY}%`,
                        transform: `scale(${(coverZoom / 100).toFixed(2)})`,
                      }}
                      className="h-full w-full select-none object-cover transition-transform duration-100"
                    />
                    <div className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-slate-950/80 px-2 py-0.5 text-[10px] text-cyan-200">
                      <Move className="h-3 w-3" />
                      អូសរូប ({coverAspect}) • ({coverX}%, {coverY}%)
                    </div>
                  </>
                ) : (
                  <div className="flex h-full min-h-[170px] flex-col items-center justify-center gap-1.5 text-slate-500">
                    <ImageIcon className="h-8 w-8 text-slate-600" />
                    <span>ចុច "Upload រូប Cover" ដើម្បីជ្រើសរើសរូបគម្របវីដេអូ</span>
                  </div>
                )}
              </div>

              {coverPath && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3 sm:grid-cols-4">
                  <label>
                    ទីតាំងឆ្វេង-ស្តាំ ({coverX}%)
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={coverX}
                      onChange={(e) => onUpdate({ coverX: Number(e.target.value) })}
                      className="mt-1 w-full accent-cyan-400"
                    />
                  </label>
                  <label>
                    ទីតាំងលើ-ក្រោម ({coverY}%)
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={coverY}
                      onChange={(e) => onUpdate({ coverY: Number(e.target.value) })}
                      className="mt-1 w-full accent-cyan-400"
                    />
                  </label>
                  <label>
                    Zoom ({coverZoom}%)
                    <input
                      type="range"
                      min={100}
                      max={200}
                      value={coverZoom}
                      onChange={(e) => onUpdate({ coverZoom: Number(e.target.value) })}
                      className="mt-1 w-full accent-emerald-400"
                    />
                  </label>
                  <label>
                    Intro Frame មុនរឿង
                    <select
                      value={coverIntroSec}
                      onChange={(e) =>
                        onUpdate({ coverIntroSec: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    >
                      <option value={0}>Thumbnail តែប៉ុណ្ណោះ (0s)</option>
                      <option value={1}>បង្ហាញ 1 វិនាទីដំបូង</option>
                      <option value={2}>បង្ហាញ 2 វិនាទីដំបូង</option>
                      <option value={3}>បង្ហាញ 3 វិនាទីដំបូង</option>
                      <option value={5}>បង្ហាញ 5 វិនាទីដំបូង</option>
                    </select>
                  </label>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void handlePickPromo()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 font-semibold text-white hover:bg-indigo-400"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {promoPath ? 'ប្តូរវីដេអូផ្សព្វផ្សាយ (Promo)' : 'ជ្រើសរើស Promotional Video'}
                </button>
                {promoPath && (
                  <>
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200">
                      <input
                        type="checkbox"
                        checked={promoEnabled}
                        onChange={(e) => onUpdate({ promoEnabled: e.target.checked })}
                        className="accent-indigo-400"
                      />
                      បើកប្រើ Promo Video
                    </label>
                    <button
                      onClick={() =>
                        onUpdate({ promoVideoPath: undefined, promoEnabled: false })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-rose-200 hover:bg-rose-500/25"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      លុប Promo
                    </button>
                  </>
                )}
              </div>

              {promoPath ? (
                <>
                  <div className="overflow-hidden rounded-xl border border-indigo-500/35 bg-black">
                    <video
                      src={localMediaUrl(promoPath)}
                      controls
                      className="max-h-56 w-full object-contain"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/75 p-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-semibold text-slate-300">
                        ទីតាំងដាក់វីដេអូផ្សព្វផ្សាយ (Placement)
                      </label>
                      <select
                        value={promoPlacement}
                        onChange={(e) =>
                          onUpdate({
                            promoPlacement: e.target.value as 'start' | 'end' | 'both',
                          })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                      >
                        <option value="start">ដើមរឿង (Intro — មុនចាប់ផ្ដើម)</option>
                        <option value="end">ចុងរឿង (Outro — ក្រោយចប់រឿង)</option>
                        <option value="both">ទាំងដើម និងចុងរឿង (Start + End)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold text-slate-300">
                        រយៈពេល Promo ({promoDurationSec > 0 ? `${promoDurationSec}s` : 'ពេញ Clip'})
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={30}
                        step={1}
                        value={promoDurationSec}
                        onChange={(e) =>
                          onUpdate({ promoDurationSec: Number(e.target.value) })
                        }
                        className="w-full accent-indigo-400"
                      />
                      <div className="text-[10px] text-slate-400">
                        ដាក់ `0` ដើម្បីប្រើរយៈពេលដើមពេញលេញ ឬរំកិលកំណត់ `1–30` វិនាទី
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex min-h-[190px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-700 bg-slate-950/60 text-slate-500">
                  <Film className="h-8 w-8 text-slate-600" />
                  <span>ជ្រើសរើសវីដេអូផ្សព្វផ្សាយ (Intro/Outro) ដើម្បីដាក់នៅដើម ឬចុងរឿងដោយស្វ័យប្រវត្តិ</span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            រក្សាទុក & បិទ (Done)
          </button>
        </div>
      </div>
    </div>
  );
}
