import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Globe2, Search, Sparkles, User } from 'lucide-react';
import type { EdgeVoice } from '../../electron/types';

interface VoiceSelectorProps {
  voices: EdgeVoice[];
  selectedVoice: string;
  loading: boolean;
  onSelectVoice: (shortName: string) => void;
}

const FEATURED_VOICES = [
  { id: 'km-KH-PisethNeural', label: 'Khmer - Piseth (Male)' },
  { id: 'km-KH-SreymomNeural', label: 'Khmer - Sreymom (Female)' },
  { id: 'en-US-AriaNeural', label: 'English - Aria (Female)' },
  { id: 'en-US-GuyNeural', label: 'English - Guy (Male)' },
];

export function VoiceSelector({
  voices,
  selectedVoice,
  loading,
  onSelectVoice,
}: VoiceSelectorProps) {
  const [search, setSearch] = useState('');
  const [localeFilter, setLocaleFilter] = useState<string>('ALL');
  const [genderFilter, setGenderFilter] = useState<'ALL' | 'Male' | 'Female'>('ALL');

  const quickLocales = useMemo(() => {
    const preferred = ['km-', 'en-', 'th-', 'vi-', 'zh-', 'ja-', 'ko-', 'fr-'];
    return preferred.filter((prefix) =>
      voices.some((v) => v.locale.startsWith(prefix))
    );
  }, [voices]);

  const filteredVoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return voices.filter((voice) => {
      if (localeFilter !== 'ALL' && !voice.locale.startsWith(localeFilter)) {
        return false;
      }
      if (genderFilter !== 'ALL' && voice.gender !== genderFilter) {
        return false;
      }
      if (!q) return true;
      return (
        voice.shortName.toLowerCase().includes(q) ||
        voice.friendlyName.toLowerCase().includes(q) ||
        voice.locale.toLowerCase().includes(q)
      );
    });
  }, [voices, search, localeFilter, genderFilter]);

  return (
    <div className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/70 p-4 backdrop-blur">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Globe2 className="h-4 w-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">
            Voice Library ({filteredVoices.length})
          </h2>
        </div>
        <span className="text-xs text-slate-400">Microsoft Edge Neural</span>
      </div>

      {/* Featured Quick Picks */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {FEATURED_VOICES.map((preset) => {
          const active = selectedVoice === preset.id;
          return (
            <button
              key={preset.id}
              onClick={() => onSelectVoice(preset.id)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                active
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/60'
                  : 'bg-slate-800/80 text-slate-300 ring-1 ring-slate-700 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Sparkles className="h-3 w-3 text-cyan-400" />
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Search & Filter Controls */}
      <div className="mb-3 space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search voice or locale (e.g. km-KH, Piseth, Aria)..."
            className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder-slate-500 outline-none transition focus:border-cyan-400/70"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={localeFilter}
            onChange={(e) => setLocaleFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-1 text-xs text-slate-200 outline-none focus:border-cyan-400"
          >
            <option value="ALL">All Languages</option>
            {quickLocales.map((prefix) => (
              <option key={prefix} value={prefix}>
                {prefix.replace('-', '').toUpperCase()} ({prefix}*)
              </option>
            ))}
          </select>

          {(['ALL', 'Female', 'Male'] as const).map((g) => (
            <button
              key={g}
              onClick={() => setGenderFilter(g)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                genderFilter === g
                  ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/50'
                  : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
              }`}
            >
              {g === 'ALL' ? 'All Genders' : g}
            </button>
          ))}
        </div>
      </div>

      {/* Voice List */}
      <div className="h-64 space-y-1.5 overflow-y-auto pr-1">
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            Loading Edge TTS neural voices...
          </div>
        ) : filteredVoices.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            No matching voices found.
          </div>
        ) : (
          filteredVoices.slice(0, 150).map((voice) => {
            const isSelected = voice.shortName === selectedVoice;
            return (
              <motion.button
                key={voice.shortName}
                whileTap={{ scale: 0.99 }}
                onClick={() => onSelectVoice(voice.shortName)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                  isSelected
                    ? 'bg-gradient-to-r from-cyan-500/20 to-indigo-500/15 ring-1 ring-cyan-400/60'
                    : 'bg-slate-950/50 hover:bg-slate-800/80'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-semibold text-slate-100">
                      {voice.shortName}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        voice.gender === 'Female'
                          ? 'bg-pink-500/15 text-pink-300'
                          : 'bg-sky-500/15 text-sky-300'
                      }`}
                    >
                      {voice.gender}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">
                    {voice.voicePersonalities.length > 0
                      ? voice.voicePersonalities.join(', ')
                      : voice.friendlyName}
                  </div>
                </div>

                {isSelected ? (
                  <Check className="h-4 w-4 shrink-0 text-cyan-400" />
                ) : (
                  <User className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                )}
              </motion.button>
            );
          })
        )}
      </div>
    </div>
  );
}
