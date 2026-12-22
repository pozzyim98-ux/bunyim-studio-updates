import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AudioLines,
  Check,
  FileAudio,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { CyberNeuralBg } from '../CyberNeuralBg';
import type { ClonedVoiceProfile, DubCue } from '../../../electron/types';

interface VoiceCloneModalProps {
  videoPath: string | null;
  videoDurationSec: number;
  cues: DubCue[];
  selectedCueIds: Set<string>;
  profiles: ClonedVoiceProfile[];
  onProfilesChange: (next: ClonedVoiceProfile[]) => void;
  onAssignProfile: (
    profileId: string,
    scope: 'selected' | 'all',
    profileObj?: ClonedVoiceProfile
  ) => void;
  onAutoCloned: (result: {
    profiles: ClonedVoiceProfile[];
    cues: DubCue[];
  }) => void;
  onClose: () => void;
}

const DRAMA_ROLE_PRESETS = [
  'តួឯកប្រុស',
  'តួឯកស្រី',
  'តួរងប្រុស',
  'តួរងស្រី',
  'តួអាក្រក់ (ប្រុស)',
  'តួអាក្រក់ (ស្រី)',
  'តួចាស់/មេដឹកនាំ',
  'តួផ្សេងៗ',
];

export function VoiceCloneModal({
  videoPath,
  videoDurationSec,
  cues,
  selectedCueIds,
  profiles,
  onProfilesChange,
  onAssignProfile,
  onAutoCloned,
  onClose,
}: VoiceCloneModalProps) {
  const [name, setName] = useState(
    DRAMA_ROLE_PRESETS[profiles.length % DRAMA_ROLE_PRESETS.length]
  );
  const [sourceMode, setSourceMode] = useState<'cue' | 'range' | 'audio'>(
    cues.length > 0 ? 'cue' : 'range'
  );
  const [selectedCueId, setSelectedCueId] = useState<string>(
    cues[0]?.id ?? ''
  );
  const [startSec, setStartSec] = useState<number>(0);
  const [endSec, setEndSec] = useState<number>(
    Math.min(12, Math.max(3, videoDurationSec || 12))
  );
  const [audioFilePath, setAudioFilePath] = useState<string>('');
  const [busy, setBusy] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [testingCloneId, setTestingCloneId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const stopPreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingId(null);
  };

  const handlePlayRef = async (profile: ClonedVoiceProfile) => {
    if (playingId === profile.id) {
      stopPreview();
      return;
    }
    stopPreview();
    try {
      if (!window.ttsApi) return;
      const b64 = await window.ttsApi.readMediaBase64(profile.refAudioPath);
      const mime = profile.refAudioPath.toLowerCase().endsWith('.mp3')
        ? 'audio/mpeg'
        : 'audio/wav';
      const audio = new Audio(`data:${mime};base64,${b64}`);
      audioRef.current = audio;
      setPlayingId(profile.id);
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      await audio.play();
    } catch (err) {
      setPlayingId(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestCloneKhmer = async (profile: ClonedVoiceProfile) => {
    if (!window.ttsApi || testingCloneId) return;
    stopPreview();
    setError(null);
    setTestingCloneId(profile.id);
    try {
      const sampleCue: DubCue = {
        id: `test-clone-${Date.now()}`,
        index: 1,
        startSec: 0,
        endSec: 4.5,
        sourceText: '',
        translatedText: `សួស្តី! នេះគឺជាសំឡេង ${profile.name} ដែលបានចម្លងរួចរាល់ហើយ។`,
        voice: profile.baseEdgeVoice,
        rate: 0,
        pitch: profile.pitchOffsetHz,
        cloneProfileId: profile.id,
        status: 'idle',
      };
      const out = await window.ttsApi.synthesizeCue({
        cue: sampleCue,
        autoFit: false,
        lipSyncStrict: false,
        cloneProfile: profile,
      });
      if (!out.audioPath) {
        throw new Error(out.error || 'Failed to synthesize cloned Khmer sample.');
      }
      const b64 = await window.ttsApi.readMediaBase64(out.audioPath);
      const audio = new Audio(`data:audio/mpeg;base64,${b64}`);
      audioRef.current = audio;
      setPlayingId(`test-${profile.id}`);
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      await audio.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingCloneId(null);
    }
  };

  const handlePickAudio = async () => {
    if (!window.ttsApi) return;
    const picked = await window.ttsApi.pickAudioFile();
    if (picked) {
      setAudioFilePath(picked);
      setSourceMode('audio');
    }
  };

  const handleExtractClone = async () => {
    if (!window.ttsApi) return;
    setError(null);
    let sourcePath = '';
    let sSec: number | undefined;
    let eSec: number | undefined;

    if (sourceMode === 'audio') {
      if (!audioFilePath) {
        setError('Please pick a reference audio file first.');
        return;
      }
      sourcePath = audioFilePath;
    } else if (sourceMode === 'cue') {
      if (!videoPath) {
        setError('Open a video first.');
        return;
      }
      const cue = cues.find((c) => c.id === selectedCueId) ?? cues[0];
      if (!cue) {
        setError('No cue available.');
        return;
      }
      sourcePath = videoPath;
      sSec = cue.startSec;
      eSec = Math.max(cue.endSec, cue.startSec + 1.5);
    } else {
      if (!videoPath) {
        setError('Open a video first.');
        return;
      }
      if (endSec <= startSec) {
        setError('End second must be greater than start second.');
        return;
      }
      sourcePath = videoPath;
      sSec = startSec;
      eSec = endSec;
    }

    setBusy('extract');
    try {
      if (!window.ttsApi) return;
      const profile = await window.ttsApi.extractVoiceClone({
        sourcePath,
        startSec: sSec,
        endSec: eSec,
        name: name.trim() || `Clone ${profiles.length + 1}`,
      });
      onProfilesChange([profile, ...profiles]);
      const applyScope = selectedCueIds.size > 0 ? 'selected' : 'all';
      if (cues.length > 0) {
        onAssignProfile(profile.id, applyScope, profile);
      }
      setStatusNotice(
        `បានចម្លង & ភ្ជាប់ "${profile.name}" (${profile.gender} • ${profile.pitchHz.toFixed(
          0
        )}Hz) ទៅជួរ${applyScope === 'selected' ? `ដែលបានធីក (${selectedCueIds.size})` : `ទាំងអស់ (${cues.length})`} រួចរាល់!`
      );
      setName(`តួអង្គ ${profiles.length + 2}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleAutoCloneAll = async () => {
    if (!window.ttsApi || !videoPath || cues.length === 0) {
      setError('Load a video and transcribe cues before auto-cloning.');
      return;
    }
    setError(null);
    setBusy('auto');
    try {
      const res = await window.ttsApi.autoCloneCharacters(videoPath, cues);
      onAutoCloned(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleUpdateProfile = (
    id: string,
    patch: Partial<ClonedVoiceProfile>
  ) => {
    onProfilesChange(
      profiles.map((p) => (p.id === id ? { ...p, ...patch } : p))
    );
  };

  const handleDeleteProfile = (id: string) => {
    if (playingId === id) stopPreview();
    onProfilesChange(profiles.filter((p) => p.id !== id));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
      >
        <CyberNeuralBg contained />
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-fuchsia-500/20 text-fuchsia-300">
              <AudioLines className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Voice Clone Studio / ចម្លងសំឡេងពីវីដេអូផ្ទាល់
              </h2>
              <p className="text-[11px] text-slate-400">
                Extract reference voice timbre (pitch, formant, warmth) directly from Chinese dialogue or audio files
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
          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-200">
              {error}
            </div>
          )}
          {statusNotice && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-200">
              {statusNotice}
            </div>
          )}

          {/* Auto Clone All Characters Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-fuchsia-500/30 bg-gradient-to-r from-fuchsia-500/15 via-indigo-500/10 to-slate-900 p-3.5">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 font-semibold text-fuchsia-200">
                <Users className="h-4 w-4 text-fuchsia-400" />
                AI Auto-Clone All Characters / ចាប់និងចម្លងសំឡេងតួអង្គស្វ័យប្រវត្តិ
              </div>
              <p className="text-[11px] text-slate-300">
                Automatically groups speakers in the video ({cues.length} cues), extracts voice references, and binds cloned profiles to matching rows.
              </p>
            </div>
            {busy === 'auto' ? (
              <button
                onClick={() => void window.ttsApi?.cancelAllJobs()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-400"
              >
                <Square className="h-3.5 w-3.5" />
                បោះបង់ (Cancel)
              </button>
            ) : (
              <button
                disabled={!!busy || !videoPath || cues.length === 0}
                onClick={() => void handleAutoCloneAll()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-fuchsia-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-fuchsia-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Auto-Clone Characters
              </button>
            )}
          </div>

          {/* Extract Single Voice Clone Box */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-200">
                Create Custom Voice Profile / បង្កើតសំឡេងចម្លងតួអង្គពិតៗ
              </div>
              <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
                <button
                  onClick={() => setSourceMode('cue')}
                  disabled={cues.length === 0}
                  className={`rounded-md px-2.5 py-1 transition ${
                    sourceMode === 'cue'
                      ? 'bg-cyan-500/20 font-semibold text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200 disabled:opacity-40'
                  }`}
                >
                  From Subtitle Line
                </button>
                <button
                  onClick={() => setSourceMode('range')}
                  disabled={!videoPath}
                  className={`rounded-md px-2.5 py-1 transition ${
                    sourceMode === 'range'
                      ? 'bg-cyan-500/20 font-semibold text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200 disabled:opacity-40'
                  }`}
                >
                  Video Time Range
                </button>
                <button
                  onClick={() => setSourceMode('audio')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    sourceMode === 'audio'
                      ? 'bg-cyan-500/20 font-semibold text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Upload Audio
                </button>
              </div>
            </div>

            {/* Quick Character Role Presets */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-400">
                ជ្រើសតួនាទីតួអង្គ:
              </span>
              {DRAMA_ROLE_PRESETS.map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => setName(role)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                    name === role
                      ? 'bg-fuchsia-500 text-white shadow'
                      : 'border border-slate-700 bg-slate-900 text-slate-300 hover:border-fuchsia-400/60 hover:text-white'
                  }`}
                >
                  {role}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label className="mb-1 block text-slate-400">Profile Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="តួប្រុស / Hero"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 outline-none focus:border-fuchsia-400"
                />
              </div>

              <div className="sm:col-span-7">
                {sourceMode === 'cue' && (
                  <div>
                    <label className="mb-1 block text-slate-400">
                      Select Dialogue Cue to Clone
                    </label>
                    <select
                      value={selectedCueId}
                      onChange={(e) => setSelectedCueId(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 outline-none focus:border-fuchsia-400"
                    >
                      {cues.slice(0, 200).map((c) => (
                        <option key={c.id} value={c.id}>
                          #{c.index + 1} [{c.startSec.toFixed(1)}s - {c.endSec.toFixed(1)}s]{' '}
                          {(c.sourceText || c.translatedText || '').slice(0, 50)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {sourceMode === 'range' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-slate-400">
                        Start (sec)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        value={startSec}
                        onChange={(e) => setStartSec(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 outline-none focus:border-fuchsia-400"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">
                        End (sec)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0.5}
                        value={endSec}
                        onChange={(e) => setEndSec(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 outline-none focus:border-fuchsia-400"
                      />
                    </div>
                  </div>
                )}

                {sourceMode === 'audio' && (
                  <div>
                    <label className="mb-1 block text-slate-400">
                      Reference Audio (WAV / MP3 / M4A)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        readOnly
                        value={audioFilePath}
                        placeholder="Choose a clean speech sample (3-15s)..."
                        className="flex-1 truncate rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-300 outline-none"
                      />
                      <button
                        onClick={() => void handlePickAudio()}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-slate-200 hover:bg-slate-700"
                      >
                        <FileAudio className="h-3.5 w-3.5" />
                        Browse
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-end sm:col-span-2">
                <button
                  disabled={!!busy}
                  onClick={() => void handleExtractClone()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-45"
                >
                  {busy === 'extract' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  Clone
                </button>
              </div>
            </div>
          </div>

          {/* Saved Cloned Profiles List */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold text-slate-200">
                Cloned Voice Library ({profiles.length})
              </span>
              <span className="text-[11px] text-slate-400">
                Checked cues: {selectedCueIds.size}
              </span>
            </div>

            {profiles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-slate-400">
                No cloned voice profiles yet. Click{' '}
                <span className="text-fuchsia-300">Auto-Clone Characters</span> or extract a voice sample above (or click <span className="text-cyan-300">Ref</span> on any subtitle row).
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white">
                            {p.name}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              p.gender === 'Male'
                                ? 'bg-sky-500/20 text-sky-300'
                                : 'bg-pink-500/20 text-pink-300'
                            }`}
                          >
                            {p.gender} • {p.pitchHz.toFixed(0)} Hz
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {p.sourceLabel || 'Video Reference'} • Base:{' '}
                          {p.baseEdgeVoice.includes('Piseth') ? 'Piseth' : 'Sreymom'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          disabled={testingCloneId === p.id}
                          onClick={() => void handleTestCloneKhmer(p)}
                          title="សាកស្តាប់សំឡេងខ្មែរដែលបាន Clone នេះភ្លាម"
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                            playingId === `test-${p.id}`
                              ? 'border-cyan-400 bg-cyan-500/25 text-cyan-200'
                              : 'border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25'
                          } disabled:opacity-45`}
                        >
                          {testingCloneId === p.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          ស្តាប់ខ្មែរ
                        </button>
                        <button
                          onClick={() => void handlePlayRef(p)}
                          title="Play original reference audio"
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                            playingId === p.id
                              ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                              : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          {playingId === p.id ? (
                            <Square className="h-3 w-3" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          ដើម
                        </button>
                        <button
                          onClick={() => handleDeleteProfile(p.id)}
                          title="Delete profile"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Fine Tune Timbre Controls */}
                    <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg border border-slate-800/80 bg-slate-900/70 p-2 text-[10px]">
                      <div>
                        <div className="flex justify-between text-slate-400">
                          <span>Pitch</span>
                          <span className="text-cyan-300">
                            {p.pitchOffsetHz >= 0 ? `+${p.pitchOffsetHz}` : p.pitchOffsetHz}Hz
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-40}
                          max={40}
                          step={1}
                          value={p.pitchOffsetHz}
                          onChange={(e) =>
                            handleUpdateProfile(p.id, {
                              pitchOffsetHz: Number(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-slate-400">
                          <span>Formant</span>
                          <span className="text-fuchsia-300">
                            {p.formantShift.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.85}
                          max={1.18}
                          step={0.01}
                          value={p.formantShift}
                          onChange={(e) =>
                            handleUpdateProfile(p.id, {
                              formantShift: Number(e.target.value),
                            })
                          }
                          className="w-full accent-fuchsia-400"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-slate-400">
                          <span>Warmth</span>
                          <span className="text-amber-300">
                            {p.warmthDb >= 0 ? `+${p.warmthDb}` : p.warmthDb}dB
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-6}
                          max={6}
                          step={0.5}
                          value={p.warmthDb}
                          onChange={(e) =>
                            handleUpdateProfile(p.id, {
                              warmthDb: Number(e.target.value),
                            })
                          }
                          className="w-full accent-amber-400"
                        />
                      </div>
                    </div>

                    {/* Assign buttons */}
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        disabled={selectedCueIds.size === 0}
                        onClick={() => {
                          onAssignProfile(p.id, 'selected', p);
                          setStatusNotice(`បានភ្ជាប់ "${p.name}" ទៅជួរដែលបានធីក (${selectedCueIds.size})!`);
                        }}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Check className="h-3 w-3" />
                        Apply to Selected ({selectedCueIds.size})
                      </button>
                      <button
                        disabled={cues.length === 0}
                        onClick={() => {
                          onAssignProfile(p.id, 'all', p);
                          setStatusNotice(`បានភ្ជាប់ "${p.name}" ទៅជួរទាំងអស់ (${cues.length})!`);
                        }}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                      >
                        Apply to All ({cues.length})
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-800 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-4 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            Done
          </button>
        </div>
      </motion.div>
    </div>
  );
}
