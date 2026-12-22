import { useState } from 'react';
import { motion } from 'framer-motion';
import { Download, Loader2, X } from 'lucide-react';
import { CyberNeuralBg } from './CyberNeuralBg';

interface UpdateModalProps {
  version: string;
  notes: string;
  downloadUrl: string;
  progressPct: number;
  progressText: string;
  onClose: () => void;
}

export function UpdateModal({
  version,
  notes,
  downloadUrl,
  progressPct,
  progressText,
  onClose,
}: UpdateModalProps) {
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUpdateAndRestart = async () => {
    if (!window.ttsApi) return;
    if (!downloadUrl || downloadUrl.includes('YOUR-SERVER')) {
      setError('This is a preview update popup (no real download URL hosted yet).');
      return;
    }
    setError(null);
    setUpdating(true);
    try {
      await window.ttsApi.downloadAndInstallUpdate(downloadUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setUpdating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative w-full max-w-md overflow-hidden rounded-2xl border p-5 shadow-2xl"
      >
        <CyberNeuralBg contained />
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
            <Download className="h-4 w-4 text-indigo-400" />
            <span>
              BUNYIM STUDIO PRO v{version} មាន Update ថ្មី!
            </span>
          </div>
          <button
            disabled={updating}
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 max-h-40 overflow-y-auto whitespace-pre-line rounded-xl border border-slate-800 bg-slate-950/80 px-3.5 py-3 text-xs leading-relaxed text-slate-300">
          {notes || '- Improve Speed\n- Fix Error'}
        </div>

        {error && (
          <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {updating && (
          <div className="mb-4 space-y-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 p-3 text-xs">
            <div className="flex items-center justify-between text-indigo-200">
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {progressText || 'Downloading update...'}
              </span>
              <span className="font-mono">{Math.round(progressPct)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-indigo-500 transition-all"
                style={{ width: `${Math.max(5, progressPct)}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 text-xs">
          <button
            disabled={updating}
            onClick={onClose}
            className="rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 font-medium text-slate-300 hover:bg-slate-700 disabled:opacity-40"
          >
            ពេលក្រោយ (Later)
          </button>
          <button
            disabled={updating}
            onClick={() => void handleUpdateAndRestart()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-500 to-violet-500 px-4 py-2 font-semibold text-white shadow-lg shadow-indigo-500/25 hover:brightness-110 disabled:opacity-50"
          >
            {updating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {updating ? 'Updating...' : 'Update & Restart'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
