import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Palette, RotateCcw, Sparkles, Type, X } from 'lucide-react';
import { CyberNeuralBg } from '../CyberNeuralBg';
import type { SubtitleStyleConfig } from '../../../electron/types';

export interface SubtitlePreset {
  id: string;
  label: string;
  style: SubtitleStyleConfig;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleConfig = {
  presetId: 'gold-drama',
  fontFamily: 'Khmer OS Siemreap',
  fontSize: 30,
  primaryColor: '#fde047',
  outlineColor: '#000000',
  outlineWidth: 2.5,
  shadowDepth: 1.5,
  backColor: '#000000',
  backOpacity: 45,
  bold: true,
  marginBottom: 42,
};

export const SUBTITLE_PRESETS: SubtitlePreset[] = [
  {
    id: 'gold-drama',
    label: 'Gold Drama',
    style: { ...DEFAULT_SUBTITLE_STYLE },
  },
  {
    id: 'classic-white',
    label: 'Classic White',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'classic-white',
      primaryColor: '#ffffff',
      outlineColor: '#0f172a',
      outlineWidth: 2.5,
      backOpacity: 50,
    },
  },
  {
    id: 'neon-cyan',
    label: 'Neon Cyan',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'neon-cyan',
      primaryColor: '#22d3ee',
      outlineColor: '#083344',
      outlineWidth: 3,
      backOpacity: 35,
    },
  },
  {
    id: 'fire-red',
    label: 'Fire Red',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'fire-red',
      primaryColor: '#f87171',
      outlineColor: '#450a0a',
      outlineWidth: 3,
      backOpacity: 40,
    },
  },
  {
    id: 'mint-glow',
    label: 'Mint Glow',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'mint-glow',
      primaryColor: '#4ade80',
      outlineColor: '#052e16',
      outlineWidth: 2.5,
      backOpacity: 40,
    },
  },
  {
    id: 'dark-pill',
    label: 'Dark Pill',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'dark-pill',
      primaryColor: '#f8fafc',
      outlineColor: '#000000',
      outlineWidth: 1,
      shadowDepth: 0,
      backColor: '#09090b',
      backOpacity: 82,
    },
  },
  {
    id: 'pink-romance',
    label: 'Pink Romance',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'pink-romance',
      primaryColor: '#f472b6',
      outlineColor: '#500724',
      outlineWidth: 2.5,
      backOpacity: 35,
    },
  },
  {
    id: 'royal-purple',
    label: 'Royal Purple',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'royal-purple',
      primaryColor: '#e9d5ff',
      outlineColor: '#3b0764',
      outlineWidth: 3,
      backColor: '#1e1b4b',
      backOpacity: 60,
    },
  },
  {
    id: 'amber-cinema',
    label: 'Amber Cinema',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'amber-cinema',
      primaryColor: '#fbbf24',
      outlineColor: '#1c1917',
      outlineWidth: 2,
      shadowDepth: 2,
      backOpacity: 55,
    },
  },
  {
    id: 'ice-blue',
    label: 'Ice Blue',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'ice-blue',
      primaryColor: '#93c5fd',
      outlineColor: '#172554',
      outlineWidth: 2.5,
      backOpacity: 40,
    },
  },
  {
    id: 'sunset-orange',
    label: 'Sunset Orange',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'sunset-orange',
      primaryColor: '#fb923c',
      outlineColor: '#431407',
      outlineWidth: 2.8,
      backOpacity: 35,
    },
  },
  {
    id: 'crimson-action',
    label: 'Crimson Action',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'crimson-action',
      primaryColor: '#ffffff',
      outlineColor: '#991b1b',
      outlineWidth: 3.5,
      backColor: '#450a0a',
      backOpacity: 50,
    },
  },
  {
    id: 'silver-minimal',
    label: 'Silver Minimal',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'silver-minimal',
      primaryColor: '#e2e8f0',
      outlineColor: '#020617',
      outlineWidth: 1.5,
      shadowDepth: 1,
      backOpacity: 0,
      bold: false,
    },
  },
  {
    id: 'teal-breeze',
    label: 'Teal Breeze',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'teal-breeze',
      primaryColor: '#5eead4',
      outlineColor: '#042f2e',
      outlineWidth: 2.5,
      backOpacity: 40,
    },
  },
  {
    id: 'jade-martial',
    label: 'Jade Martial',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'jade-martial',
      fontFamily: 'Khmer OS Muol Light',
      primaryColor: '#86efac',
      outlineColor: '#064e3b',
      outlineWidth: 3,
      backOpacity: 45,
    },
  },
  {
    id: 'violet-mystic',
    label: 'Violet Mystic',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'violet-mystic',
      primaryColor: '#c4b5fd',
      outlineColor: '#2e1065',
      outlineWidth: 2.8,
      backOpacity: 45,
    },
  },
  {
    id: 'coral-pop',
    label: 'Coral Pop',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'coral-pop',
      primaryColor: '#fda4af',
      outlineColor: '#4c0519',
      outlineWidth: 2.5,
      backOpacity: 45,
    },
  },
  {
    id: 'cobalt-steel',
    label: 'Cobalt Steel',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'cobalt-steel',
      primaryColor: '#60a5fa',
      outlineColor: '#0f172a',
      outlineWidth: 2.5,
      backColor: '#0f172a',
      backOpacity: 65,
    },
  },
  {
    id: 'lemon-bright',
    label: 'Lemon Bright',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'lemon-bright',
      primaryColor: '#fef08a',
      outlineColor: '#422006',
      outlineWidth: 2.5,
      backOpacity: 30,
    },
  },
  {
    id: 'obsidian-box',
    label: 'Obsidian Box',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'obsidian-box',
      primaryColor: '#fde047',
      outlineColor: '#000000',
      outlineWidth: 1,
      backColor: '#000000',
      backOpacity: 88,
    },
  },
  {
    id: 'soft-cream',
    label: 'Soft Cream',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'soft-cream',
      primaryColor: '#fef3c7',
      outlineColor: '#292524',
      outlineWidth: 2,
      backOpacity: 40,
    },
  },
  {
    id: 'rose-gold',
    label: 'Rose Gold',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'rose-gold',
      primaryColor: '#fecdd3',
      outlineColor: '#881337',
      outlineWidth: 2.5,
      backOpacity: 45,
    },
  },
  {
    id: 'khmer-legend',
    label: 'Khmer Legend',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'khmer-legend',
      fontFamily: 'Khmer OS Muol Light',
      fontSize: 32,
      primaryColor: '#facc15',
      outlineColor: '#1e1b4b',
      outlineWidth: 3.2,
      shadowDepth: 2,
      backColor: '#020617',
      backOpacity: 50,
    },
  },
  {
    id: 'clean-tiktok',
    label: 'TikTok Clean',
    style: {
      ...DEFAULT_SUBTITLE_STYLE,
      presetId: 'clean-tiktok',
      primaryColor: '#ffffff',
      outlineColor: '#000000',
      outlineWidth: 3.2,
      shadowDepth: 1.5,
      backOpacity: 0,
      marginBottom: 85,
    },
  },
];

const KHMER_FONTS = [
  'Khmer OS Siemreap',
  'Khmer OS Muol Light',
  'Kantumruy Pro',
  'Noto Sans Khmer',
  'Arial',
];

interface SubtitleStyleModalProps {
  initialStyle: SubtitleStyleConfig;
  onApply: (next: SubtitleStyleConfig) => void;
  onClose: () => void;
}

export function SubtitleStyleModal({
  initialStyle,
  onApply,
  onClose,
}: SubtitleStyleModalProps) {
  const [draft, setDraft] = useState<SubtitleStyleConfig>({ ...initialStyle });

  const hexToRgba = (hex: string, opacityPct: number) => {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2) || '00', 16) || 0;
    const g = parseInt(clean.slice(2, 4) || '00', 16) || 0;
    const b = parseInt(clean.slice(4, 6) || '00', 16) || 0;
    const a = Math.max(0, Math.min(1, opacityPct / 100));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
      >
        <CyberNeuralBg contained />
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300">
              <Palette className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Subtitle Styles Editor / កំណត់ម៉ូដអក្សរខ្មែរ ({SUBTITLE_PRESETS.length} Presets)
              </h2>
              <p className="text-[11px] text-slate-400">
                Customize Khmer subtitle fonts, outline, shadow, background box & position for preview and MP4 burn-in
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Live Khmer Preview Banner */}
          <div className="relative flex h-32 items-end justify-center overflow-hidden rounded-xl border border-slate-800 bg-gradient-to-br from-slate-950 via-indigo-950/50 to-slate-900 pb-4">
            <div className="absolute left-3 top-2.5 flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-400">
              <Sparkles className="h-3 w-3 text-amber-400" />
              Live Preview
            </div>
            <div
              className="rounded-lg px-3 py-1 text-center transition-all"
              style={{
                fontFamily: `"${draft.fontFamily}", "Khmer OS Siemreap", sans-serif`,
                fontSize: `${Math.min(34, Math.max(15, Math.round(draft.fontSize * 0.72)))}px`,
                fontWeight: draft.bold ? 700 : 400,
                color: draft.primaryColor,
                backgroundColor:
                  draft.backOpacity > 0
                    ? hexToRgba(draft.backColor, draft.backOpacity)
                    : 'transparent',
                textShadow: `0 0 ${draft.outlineWidth * 1.4}px ${draft.outlineColor}, 1px 1px ${Math.max(1, draft.shadowDepth * 2)}px ${draft.outlineColor}`,
                WebkitTextStroke:
                  draft.outlineWidth >= 2
                    ? `${Math.min(1.4, draft.outlineWidth * 0.35)}px ${draft.outlineColor}`
                    : undefined,
              }}
            >
              សួស្តី! នេះជាឧទាហរណ៍អក្សររឿងភាគខ្មែរសម្រាប់វីដេអូរបស់អ្នក
            </div>
          </div>

          {/* 24 Presets Grid */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold text-slate-200">
                Style Presets ({SUBTITLE_PRESETS.length})
              </span>
              <button
                onClick={() => setDraft({ ...DEFAULT_SUBTITLE_STYLE })}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Default
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {SUBTITLE_PRESETS.map((preset) => {
                const active = draft.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    onClick={() => setDraft({ ...preset.style })}
                    className={`group flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 text-center transition ${
                      active
                        ? 'border-cyan-400 bg-cyan-500/15 ring-1 ring-cyan-400/50'
                        : 'border-slate-800 bg-slate-950/70 hover:border-slate-600'
                    }`}
                  >
                    <span
                      className="rounded px-1.5 py-0.5 text-xs font-bold"
                      style={{
                        color: preset.style.primaryColor,
                        backgroundColor:
                          preset.style.backOpacity > 0
                            ? hexToRgba(
                                preset.style.backColor,
                                Math.min(85, preset.style.backOpacity)
                              )
                            : 'transparent',
                        textShadow: `0 0 3px ${preset.style.outlineColor}`,
                      }}
                    >
                      ខ្មែរ Aa
                    </span>
                    <span className="truncate text-[10px] text-slate-300">
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Detailed Typography & Box Controls */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 flex items-center gap-1 text-slate-400">
                <Type className="h-3.5 w-3.5" />
                Font Family (Khmer)
              </label>
              <select
                value={draft.fontFamily}
                onChange={(e) =>
                  setDraft({ ...draft, fontFamily: e.target.value })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 outline-none focus:border-amber-400"
              >
                {KHMER_FONTS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">
                Font Size ({draft.fontSize}px)
              </label>
              <input
                type="range"
                min={16}
                max={64}
                value={draft.fontSize}
                onChange={(e) =>
                  setDraft({ ...draft, fontSize: Number(e.target.value) })
                }
                className="mt-2 w-full accent-amber-400"
              />
            </div>

            <div className="flex items-end">
              <label className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-200">
                <span>Bold Text</span>
                <input
                  type="checkbox"
                  checked={draft.bold}
                  onChange={(e) =>
                    setDraft({ ...draft, bold: e.target.checked })
                  }
                  className="accent-amber-400"
                />
              </label>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">Text Color</label>
              <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5">
                <input
                  type="color"
                  value={draft.primaryColor}
                  onChange={(e) =>
                    setDraft({ ...draft, primaryColor: e.target.value })
                  }
                  className="h-6 w-8 cursor-pointer bg-transparent"
                />
                <span className="font-mono text-[11px] text-slate-300">
                  {draft.primaryColor}
                </span>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">Outline Color</label>
              <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5">
                <input
                  type="color"
                  value={draft.outlineColor}
                  onChange={(e) =>
                    setDraft({ ...draft, outlineColor: e.target.value })
                  }
                  className="h-6 w-8 cursor-pointer bg-transparent"
                />
                <span className="font-mono text-[11px] text-slate-300">
                  {draft.outlineColor}
                </span>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">
                Background Color
              </label>
              <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5">
                <input
                  type="color"
                  value={draft.backColor}
                  onChange={(e) =>
                    setDraft({ ...draft, backColor: e.target.value })
                  }
                  className="h-6 w-8 cursor-pointer bg-transparent"
                />
                <span className="font-mono text-[11px] text-slate-300">
                  {draft.backColor}
                </span>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">
                Box Opacity ({draft.backOpacity}%)
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={draft.backOpacity}
                onChange={(e) =>
                  setDraft({ ...draft, backOpacity: Number(e.target.value) })
                }
                className="mt-2 w-full accent-cyan-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-slate-400">
                Outline ({draft.outlineWidth.toFixed(1)})
              </label>
              <input
                type="range"
                min={0}
                max={5}
                step={0.5}
                value={draft.outlineWidth}
                onChange={(e) =>
                  setDraft({ ...draft, outlineWidth: Number(e.target.value) })
                }
                className="mt-2 w-full accent-cyan-400"
              />
            </div>

            <div>
              <label className="mb-1 block text-slate-400">
                Shadow ({draft.shadowDepth.toFixed(1)})
              </label>
              <input
                type="range"
                min={0}
                max={5}
                step={0.5}
                value={draft.shadowDepth}
                onChange={(e) =>
                  setDraft({ ...draft, shadowDepth: Number(e.target.value) })
                }
                className="mt-2 w-full accent-cyan-400"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-slate-400">
                Margin From Bottom ({draft.marginBottom}px)
              </label>
              <input
                type="range"
                min={10}
                max={220}
                value={draft.marginBottom}
                onChange={(e) =>
                  setDraft({ ...draft, marginBottom: Number(e.target.value) })
                }
                className="mt-2 w-full accent-emerald-400"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-4 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              onApply(draft);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
          >
            <Check className="h-3.5 w-3.5" />
            Apply Subtitle Style
          </button>
        </div>
      </motion.div>
    </div>
  );
}
