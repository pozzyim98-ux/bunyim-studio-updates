import { useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  Edit3,
  Layers,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { OverlayPreset, VideoOverlaySettings } from '../../../electron/types';

interface PresetModalProps {
  presets: OverlayPreset[];
  currentOverlays: VideoOverlaySettings;
  onPresetsChanged: (next: OverlayPreset[]) => void;
  onApplyPreset: (preset: OverlayPreset) => void;
  onClose: () => void;
}

export function PresetModal({
  presets,
  currentOverlays,
  onPresetsChanged,
  onApplyPreset,
  onClose,
}: PresetModalProps) {
  const [nameInput, setNameInput] = useState('');
  const [setAsDefault, setSetAsDefault] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!window.ttsApi) return;
    const clean = nameInput.trim() || `Preset ${presets.length + 1}`;
    setSaving(true);
    try {
      const next = await window.ttsApi.savePreset({
        id: editingId ?? undefined,
        name: clean,
        isDefault: setAsDefault,
        overlays: currentOverlays,
      });
      onPresetsChanged(next);
      setNameInput('');
      setEditingId(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.ttsApi) return;
    const next = await window.ttsApi.deletePreset(id);
    onPresetsChanged(next);
    if (editingId === id) {
      setEditingId(null);
      setNameInput('');
    }
  };

  const handleToggleDefault = async (preset: OverlayPreset) => {
    if (!window.ttsApi) return;
    const next = await window.ttsApi.setDefaultPreset(
      preset.isDefault ? null : preset.id
    );
    onPresetsChanged(next);
  };

  const summarize = (o: VideoOverlaySettings) => {
    const tags: string[] = [];
    if (o.logoEnabled && o.logoPath) tags.push('Logo');
    if (o.blurEnabled) tags.push('Blur');
    if (o.burnSubtitles) {
      tags.push(`Sub ${o.subtitleStyle?.fontSize ?? o.subtitleFontSize}px`);
    }
    if (o.coverEnabled && o.coverImagePath) tags.push('Cover');
    if (o.flipHorizontal) tags.push('Flip');
    if (o.aspectRatio !== 'original') tags.push(o.aspectRatio);
    return tags.length > 0 ? tags.join(' • ') : 'Standard Clean';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]">
      <div className="modal-3d flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                Preset Settings / រក្សាទុកការកំណត់ប្រើប្រាស់ឡើងវិញ
              </h2>
              <p className="text-[11px] text-slate-400">
                រក្សាទុក Logo, Blur, Subtitle Style, Font, Position, Cover & Copyright ដើម្បីប្រើស្វ័យប្រវត្តិលើវីដេអូថ្មី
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

        {/* Save Current Settings Bar */}
        <div className="mb-3 space-y-2 rounded-xl border border-cyan-500/30 bg-slate-950/80 p-3 text-xs">
          <div className="font-semibold text-cyan-200">
            {editingId ? 'កែឈ្មោះ / អាប់ដេត Preset' : 'បង្កើត Preset ថ្មីពីការកំណត់បច្ចុប្បន្ន'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="ដាក់ឈ្មោះ Preset (ឧ. Reels 9:16 + Logo + Khmer Sub)"
              className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-cyan-400"
            />
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={setAsDefault}
                onChange={(e) => setSetAsDefault(e.target.checked)}
                className="accent-amber-400"
              />
              ប្រើស្វ័យប្រវត្តិលើវីដេអូថ្មី
            </label>
            <button
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              {editingId ? 'Update Preset' : 'Save Preset'}
            </button>
            {editingId && (
              <button
                onClick={() => {
                  setEditingId(null);
                  setNameInput('');
                }}
                className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
            )}
          </div>
          <div className="text-[10px] text-slate-400">
            បច្ចុប្បន្ន៖ {summarize(currentOverlays)}
          </div>
        </div>

        {/* Saved Presets List */}
        <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
          {presets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
              មិនទាន់មាន Preset រក្សាទុកនៅឡើយទេ — សូមដាក់ឈ្មោះរួចចុច "Save Preset" ខាងលើ!
            </div>
          ) : (
            presets.map((p) => (
              <div
                key={p.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 ${
                  p.isDefault
                    ? 'border-amber-400/50 bg-amber-500/10'
                    : 'border-slate-800 bg-slate-950/65'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-semibold text-white">
                    {p.isDefault && (
                      <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                        Default Auto
                      </span>
                    )}
                    <span className="truncate">{p.name}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">
                    {summarize(p.overlays)}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => {
                      onApplyPreset(p);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    ប្រើឥឡូវ
                  </button>
                  <button
                    onClick={() => void handleToggleDefault(p)}
                    className={`rounded-lg border px-2 py-1 ${
                      p.isDefault
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-400/50'
                    }`}
                    title="កំណត់ឲ្យប្រើស្វ័យប្រវត្តិពេលបើកវីដេអូថ្មី"
                  >
                    <Star className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => {
                      setEditingId(p.id);
                      setNameInput(p.name);
                      setSetAsDefault(Boolean(p.isDefault));
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-cyan-300 hover:bg-slate-800"
                    title="កែឈ្មោះ ឬ Update Preset នេះដោយការកំណត់ថ្មី"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => void handleDelete(p.id)}
                    className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-rose-300 hover:bg-rose-500/20"
                    title="លុប Preset"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
