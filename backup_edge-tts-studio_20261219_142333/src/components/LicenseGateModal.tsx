import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { CyberNeuralBg } from './CyberNeuralBg';
import type { LicenseStatus } from '../../electron/types';

interface LicenseGateModalProps {
  status: LicenseStatus;
  canClose: boolean;
  onActivated: (next: LicenseStatus) => void;
  onOpenOwnerAdmin: () => void;
  onClose?: () => void;
}

const PLAN_BADGES = [
  { id: '1M', title: '1 ខែ', sub: '30 Days' },
  { id: '3M', title: '3 ខែ', sub: '90 Days' },
  { id: '1Y', title: '1 ឆ្នាំ', sub: '365 Days' },
  { id: 'LIFE', title: 'Lifetime', sub: 'ប្រើរហូត' },
];

export function LicenseGateModal({
  status,
  canClose,
  onActivated,
  onOpenOwnerAdmin,
  onClose,
}: LicenseGateModalProps) {
  const [keyInput, setKeyInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  const handleCopyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(status.deviceId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleActivate = async () => {
    if (!window.ttsApi) return;
    const clean = keyInput.trim();
    if (!clean) {
      setError('សូមបញ្ចូលពាក្យសម្ងាត់ (License Key) ជាមុនសិន!');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const next = await window.ttsApi.activateLicenseKey(clean);
      onActivated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative w-full max-w-lg overflow-hidden rounded-2xl border shadow-2xl"
      >
        <CyberNeuralBg contained />
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-3">
            <img
              src="./bunyim-logo.png"
              alt="BUNYIM STUDIO PRO"
              className="h-9 w-9 rounded-xl object-cover ring-1 ring-cyan-400/40"
            />
            <div>
              <h2 className="text-sm font-extrabold text-white">
                BUNYIM STUDIO PRO — License Activation
              </h2>
              <p className="text-[11px] text-slate-400">
                ប្រព័ន្ធការពារ និងបញ្ចូលពាក្យសម្ងាត់ប្រើប្រាស់កម្មវិធី
              </p>
            </div>
          </div>
          {canClose && onClose && (
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="space-y-4 p-5 text-xs">
          {/* Expired / Lock Alert */}
          {status.expired ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/50 bg-rose-500/15 p-3 text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <div className="font-bold">
                  {status.clockTampered
                    ? 'រកឃើញការកែម៉ោងកុំព្យូទ័រ!'
                    : 'អស់សុពលភាពប្រើប្រាស់ហើយ! (License Expired)'}
                </div>
                <div className="mt-0.5 text-[11px] text-rose-200/90">
                  {status.message}
                </div>
              </div>
            </div>
          ) : status.valid ? (
            <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-emerald-200">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <div>
                  <div className="font-bold">
                    កញ្ចប់បច្ចុប្បន្ន៖ {status.planLabel}
                  </div>
                  <div className="text-[11px] text-emerald-200/80">
                    {status.daysLeft === null
                      ? 'ប្រើបានរហូត (Lifetime)'
                      : `នៅសល់ ${status.daysLeft} ថ្ងៃ • Key: ${status.maskedKey}`}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-amber-200">
              <Lock className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                សូមបញ្ចូលពាក្យសម្ងាត់ (License Key) ដើម្បីបើកដំណើរការកម្មវិធី។
              </span>
            </div>
          )}

          {/* Available Plans */}
          <div className="grid grid-cols-4 gap-2">
            {PLAN_BADGES.map((p) => (
              <div
                key={p.id}
                className={`rounded-xl border p-2 text-center ${
                  status.plan === p.id && status.valid
                    ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300'
                }`}
              >
                <div className="font-bold text-white">{p.title}</div>
                <div className="text-[10px] text-slate-400">{p.sub}</div>
              </div>
            ))}
          </div>

          {/* Device ID box */}
          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2.5">
            <div>
              <div className="text-[10px] text-slate-400">
                លេខសម្គាល់ម៉ាស៊ីនរបស់អ្នក (Device ID — ផ្ញើទៅអ្នកលក់ដើម្បីទិញ Key)
              </div>
              <div className="font-mono text-sm font-bold text-cyan-300">
                {status.deviceId}
              </div>
            </div>
            <button
              onClick={() => void handleCopyDeviceId()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              {copiedId ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedId ? 'Copied' : 'Copy ID'}
            </button>
          </div>

          {/* Key Input */}
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-200">
              <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
              បញ្ចូលពាក្យសម្ងាត់ (License Key)
            </label>
            <input
              type="text"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleActivate();
              }}
              placeholder="BYP-1M-ALL-XXXXXX-XXXXXXXXXXXX"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-xs text-white outline-none focus:border-cyan-400"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-200">
              {error}
            </div>
          )}

          <button
            disabled={loading}
            onClick={() => void handleActivate()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-indigo-500 py-2.5 text-xs font-bold text-slate-950 hover:brightness-110 disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" />
            {loading
              ? 'កំពុងផ្ទៀងផ្ទាត់...'
              : status.expired
                ? 'បញ្ចូល Key ថ្មីដើម្បីបន្តប្រើប្រាស់'
                : 'បើកដំណើរការកម្មវិធី (Activate)'}
          </button>

          <div className="flex items-center justify-between border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-500">
            <span>ចង់ទិញ ឬបន្តពាក្យសម្ងាត់ (១ខែ / ៣ខែ / ១ឆ្នាំ / Lifetime) សូមទាក់ទងម្ចាស់កម្មវិធី។</span>
            <button
              onClick={onOpenOwnerAdmin}
              className="shrink-0 text-slate-400 underline-offset-2 hover:text-cyan-300 hover:underline"
            >
              Owner Admin
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
