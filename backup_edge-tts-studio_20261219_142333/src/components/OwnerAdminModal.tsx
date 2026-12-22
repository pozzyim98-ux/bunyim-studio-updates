import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  Copy,
  Download,
  FolderOpen,
  KeyRound,
  Loader2,
  Lock,
  Package,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { CyberNeuralBg } from './CyberNeuralBg';
import type { LicensePlan, LicenseStatus } from '../../electron/types';

interface OwnerAdminModalProps {
  currentDeviceId: string;
  onLicenseChanged: (next: LicenseStatus) => void;
  onSimulateUpdatePopup: (payload: {
    version: string;
    notes: string;
    downloadUrl: string;
  }) => void;
  onClose: () => void;
}

export function OwnerAdminModal({
  currentDeviceId,
  onLicenseChanged,
  onSimulateUpdatePopup,
  onClose,
}: OwnerAdminModalProps) {
  const [masterPw, setMasterPw] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [tab, setTab] = useState<'keygen' | 'release'>('keygen');

  // KeyGen states
  const [plan, setPlan] = useState<LicensePlan>('1M');
  const [lockMode, setLockMode] = useState<'all' | 'device'>('all');
  const [targetDeviceId, setTargetDeviceId] = useState(currentDeviceId);
  const [generatedKey, setGeneratedKey] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);

  // Release & Updater states
  const [manifestUrl, setManifestUrl] = useState('');
  const [relVersion, setRelVersion] = useState('1.0.1');
  const [relNotes, setRelNotes] = useState('- Improve Speed\n- Fix Error');
  const [relDownloadUrl, setRelDownloadUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [releaseResult, setReleaseResult] = useState<{
    portableDir: string;
    zipPath: string;
    updateZipPath: string;
    manifestPath: string;
  } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!unlocked || !window.ttsApi) return;
    void window.ttsApi.getAppConfig().then((cfg) => {
      const mUrl = cfg.updateManifestUrl || '';
      setManifestUrl(mUrl);
      const parts = cfg.version.split('.').map((n) => parseInt(n, 10) || 0);
      let nextVer = '1.0.1';
      if (parts.length === 3) {
        nextVer = `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
        setRelVersion(nextVer);
      }
      if (mUrl && !relDownloadUrl) {
        const base = mUrl.replace(/\/[^/]+$/, '');
        setRelDownloadUrl(`${base}/BUNYIM-STUDIO-PRO-update-v${nextVer}.zip`);
      }
    });
  }, [unlocked]);

  const handleUnlock = async () => {
    if (!window.ttsApi) return;
    setAuthErr(null);
    const ok = await window.ttsApi.ownerVerifyPassword(masterPw);
    if (ok) {
      setUnlocked(true);
    } else {
      setAuthErr('លេខសម្ងាត់ម្ចាស់កម្មវិធី (Owner Password) មិនត្រឹមត្រូវទេ!');
    }
  };

  const handleGenerateKey = async () => {
    if (!window.ttsApi) return;
    setMsg(null);
    const key = await window.ttsApi.ownerGenerateLicenseKey({
      masterPassword: masterPw,
      plan,
      targetDeviceId: lockMode === 'device' ? targetDeviceId : undefined,
    });
    setGeneratedKey(key);
  };

  const handleCopyKey = async () => {
    if (!generatedKey) return;
    await navigator.clipboard.writeText(generatedKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  };

  const handleActivateSelf = async () => {
    if (!window.ttsApi || !generatedKey) return;
    const next = await window.ttsApi.activateLicenseKey(generatedKey);
    onLicenseChanged(next);
    setMsg(`Activated on this PC: ${next.planLabel}`);
  };

  const handleClearTestLock = async () => {
    if (!window.ttsApi) return;
    const next = await window.ttsApi.clearLicenseForTest(masterPw);
    onLicenseChanged(next);
    onClose();
  };

  const handleSaveManifestUrl = async () => {
    if (!window.ttsApi) return;
    setBusy('save-url');
    try {
      await window.ttsApi.saveUpdateManifestUrl(masterPw, manifestUrl);
      setMsg('Saved Update Manifest URL into bunyim-config.json!');
    } finally {
      setBusy(null);
    }
  };

  const derivedDownloadUrl =
    relDownloadUrl.trim() ||
    (manifestUrl.trim()
      ? `${manifestUrl.trim().replace(/\/[^/]+$/, '')}/BUNYIM-STUDIO-PRO-update-v${relVersion}.zip`
      : '');

  const handleBuildRelease = async (patchOnly: boolean) => {
    if (!window.ttsApi) return;
    setBusy(patchOnly ? 'patch' : 'build');
    setMsg(null);
    try {
      const res = await window.ttsApi.buildReleaseBundle({
        masterPassword: masterPw,
        version: relVersion,
        notes: relNotes,
        downloadUrl: derivedDownloadUrl,
        patchOnly,
      });
      setReleaseResult(res);
      setMsg(
        patchOnly
          ? `បង្កើត Update Patch (~1 MB) v${relVersion} និង update.json រួចរាល់!`
          : `Customer Portable Package (.zip) & Update Patch v${relVersion} created!`
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="modal-3d relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
      >
        <CyberNeuralBg contained />
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">
              Owner Admin Control (BUNYIM STUDIO PRO)
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {!unlocked ? (
            <div className="mx-auto max-w-sm space-y-3 py-6">
              <div className="text-center text-slate-300">
                បញ្ចូល Owner Master Password ដើម្បីបង្កើតពាក្យសម្ងាត់លក់ និងគ្រប់គ្រង Update
              </div>
              <input
                type="password"
                value={masterPw}
                onChange={(e) => setMasterPw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleUnlock();
                }}
                placeholder="Enter Owner Master Password..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-amber-400"
              />
              {authErr && (
                <div className="text-center text-rose-300">{authErr}</div>
              )}
              <button
                onClick={() => void handleUnlock()}
                className="w-full rounded-xl bg-amber-500 py-2 font-bold text-slate-950 hover:bg-amber-400"
              >
                Unlock Owner Panel
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Tabs */}
              <div className="flex gap-2 border-b border-slate-800 pb-2">
                <button
                  onClick={() => setTab('keygen')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold ${
                    tab === 'keygen'
                      ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  License KeyGen (១ខែ / ៣ខែ / ១ឆ្នាំ / Lifetime)
                </button>
                <button
                  onClick={() => setTab('release')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold ${
                    tab === 'release'
                      ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/50'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Package className="h-3.5 w-3.5" />
                  Customer Bundle & Auto-Update
                </button>
              </div>

              {msg && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-200">
                  {msg}
                </div>
              )}

              {tab === 'keygen' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        { id: '1M', label: '1 ខែ (30d)' },
                        { id: '3M', label: '3 ខែ (90d)' },
                        { id: '1Y', label: '1 ឆ្នាំ (365d)' },
                        { id: 'LIFE', label: 'Lifetime' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        onClick={() => setPlan(item.id)}
                        className={`rounded-xl border py-2.5 font-semibold transition ${
                          plan === item.id
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex gap-3">
                      <label className="flex cursor-pointer items-center gap-1.5 text-slate-200">
                        <input
                          type="radio"
                          checked={lockMode === 'all'}
                          onChange={() => setLockMode('all')}
                          className="accent-cyan-400"
                        />
                        Any PC (ដាក់ម៉ាស៊ីនណាក៏បាន ១ដង)
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-slate-200">
                        <input
                          type="radio"
                          checked={lockMode === 'device'}
                          onChange={() => setLockMode('device')}
                          className="accent-cyan-400"
                        />
                        Lock to Customer Device ID
                      </label>
                    </div>

                    {lockMode === 'device' && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={targetDeviceId}
                          onChange={(e) => setTargetDeviceId(e.target.value)}
                          placeholder="BYM-XXXX-XXXX"
                          className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-cyan-300 outline-none"
                        />
                        <button
                          onClick={() => setTargetDeviceId(currentDeviceId)}
                          className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-300 hover:bg-slate-700"
                        >
                          Use This PC
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => void handleGenerateKey()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-blue-500 py-2.5 font-bold text-slate-950 hover:brightness-110"
                  >
                    <Sparkles className="h-4 w-4" />
                    Generate {plan} License Key
                  </button>

                  {generatedKey && (
                    <div className="space-y-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="break-all font-mono text-sm font-bold text-white">
                          {generatedKey}
                        </span>
                        <button
                          onClick={() => void handleCopyKey()}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-cyan-200 hover:bg-slate-700"
                        >
                          {copiedKey ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedKey ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <button
                        onClick={() => void handleActivateSelf()}
                        className="rounded-lg bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/30"
                      >
                        Activate This Key on My PC
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-slate-800 pt-3">
                    <span className="text-[11px] text-slate-400">
                      Test what buyers see when license is missing/expired:
                    </span>
                    <button
                      onClick={() => void handleClearTestLock()}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-rose-200 hover:bg-rose-500/25"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Clear License (Show Lock Screen)
                    </button>
                  </div>
                </div>
              )}

              {tab === 'release' && (
                <div className="space-y-4">
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <label className="block font-semibold text-slate-200">
                      Remote Update Manifest URL (`update.json`)
                    </label>
                    <p className="text-[11px] text-slate-400">
                      Host your `update.json` on GitHub Raw, Gist, Cloudflare R2, or your server. Customer builds check this URL automatically on startup.
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={manifestUrl}
                        onChange={(e) => setManifestUrl(e.target.value)}
                        placeholder="https://raw.githubusercontent.com/you/repo/main/update.json"
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-slate-100 outline-none focus:border-indigo-400"
                      />
                      <button
                        disabled={!!busy}
                        onClick={() => void handleSaveManifestUrl()}
                        className="rounded-lg bg-indigo-500 px-3 py-2 font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                      >
                        Save URL
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="font-semibold text-slate-200">
                      Build 1-Click Update Patch (~1 MB មិនបាច់ដំឡើងកម្មវិធីម្ដងទៀត)
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-400">
                      បង្កើតត្រឹមតែឯកសារ Patch តូច (~1 MB) និង <code className="text-cyan-300">update.json</code> → Upload ទៅ Link ខាងលើ → អ្នកប្រើគ្រាន់តែចុច <strong className="text-emerald-300">Update & Restart</strong> ក្នុងកម្មវិធីចាស់គឺរួច!
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-slate-400">
                          Release Version
                        </label>
                        <input
                          type="text"
                          value={relVersion}
                          onChange={(e) => {
                            const v = e.target.value;
                            setRelVersion(v);
                            if (manifestUrl.trim()) {
                              const base = manifestUrl.trim().replace(/\/[^/]+$/, '');
                              setRelDownloadUrl(
                                `${base}/BUNYIM-STUDIO-PRO-update-v${v}.zip`
                              );
                            }
                          }}
                          placeholder="1.0.1"
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-slate-400">
                          Update Zip Download URL (for update.json)
                        </label>
                        <input
                          type="text"
                          value={relDownloadUrl}
                          onChange={(e) => setRelDownloadUrl(e.target.value)}
                          placeholder={`https://.../BUNYIM-STUDIO-PRO-update-v${relVersion}.zip`}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">
                        Update Notes (Shown inside popup)
                      </label>
                      <textarea
                        rows={3}
                        value={relNotes}
                        onChange={(e) => setRelNotes(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={!!busy}
                        onClick={() => void handleBuildRelease(true)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 px-3 py-2 font-bold text-slate-950 hover:brightness-110 disabled:opacity-45"
                      >
                        {busy === 'patch' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        {busy === 'patch'
                          ? 'Building ~1 MB Patch...'
                          : '⚡ បង្កើត Update Patch (~1 MB)'}
                      </button>

                      <button
                        disabled={!!busy}
                        onClick={() => void handleBuildRelease(false)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-45"
                        title="សម្រាប់ភ្ញៀវថ្មីមិនទាន់មានកម្មវិធី (Full Portable ZIP)"
                      >
                        {busy === 'build' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Package className="h-4 w-4 text-amber-300" />
                        )}
                        Full Portable ZIP
                      </button>

                      <button
                        onClick={() => {
                          onSimulateUpdatePopup({
                            version: relVersion,
                            notes: relNotes,
                            downloadUrl:
                              relDownloadUrl.trim() ||
                              releaseResult?.updateZipPath ||
                              '',
                          });
                          onClose();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/50 bg-indigo-500/20 px-3 py-2 font-semibold text-indigo-200 hover:bg-indigo-500/30"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Test Update Popup
                      </button>
                    </div>

                    {releaseResult && (
                      <div className="space-y-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-[11px]">
                        <div className="font-semibold text-emerald-200">
                          រួចរាល់! សូម Upload តែ ២ ឯកសារខាងក្រោមនេះ៖
                        </div>
                        <div className="break-all font-mono text-cyan-200">
                          1. Update Patch (~1 MB): {releaseResult.updateZipPath}
                        </div>
                        <div className="break-all font-mono text-slate-300">
                          2. Update Manifest: {releaseResult.manifestPath}
                        </div>
                        {releaseResult.zipPath !== releaseResult.updateZipPath && (
                          <div className="break-all font-mono text-slate-400">
                            Full Portable ZIP: {releaseResult.zipPath}
                          </div>
                        )}
                        <button
                          onClick={() =>
                            void window.ttsApi?.openPathInExplorer(
                              releaseResult.updateZipPath
                            )
                          }
                          className="mt-1 inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-amber-200 hover:bg-slate-700"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          បើក Folder ឯកសារ Update
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
