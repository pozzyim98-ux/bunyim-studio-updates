import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  ClipboardPaste,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { DubCue } from '../../../electron/types';

interface GeminiWebModalProps {
  cues: DubCue[];
  lipSyncStrict: boolean;
  onApplyChunkTranslations: (
    updates: Array<{ id: string; translatedText: string }>
  ) => void;
  onClose: () => void;
}

const DEFAULT_LINE_BATCH = 300;

function estimateWordCount(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  const cjkChars = (clean.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || [])
    .length;
  const nonCjk = clean
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, ' ')
    .trim();
  const spaceWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  return Math.max(1, Math.round(cjkChars * 0.6 + spaceWords));
}

function packCuesByLineBatch(
  items: Array<{ globalIdx: number; cue: DubCue }>,
  linesPerBatch: number,
  maxCharsPerBatch = 10500
): Array<Array<{ globalIdx: number; cue: DubCue }>> {
  if (items.length === 0) return [];
  if (linesPerBatch <= 0) return [items];
  const out: Array<Array<{ globalIdx: number; cue: DubCue }>> = [];
  let cur: Array<{ globalIdx: number; cue: DubCue }> = [];
  let curChars = 0;

  for (const item of items) {
    const src = (item.cue.sourceText || item.cue.translatedText || '').trim();
    const cost = src.length + 14;
    if (
      cur.length > 0 &&
      (cur.length >= linesPerBatch || curChars + cost > maxCharsPerBatch)
    ) {
      out.push(cur);
      cur = [];
      curChars = 0;
    }
    cur.push(item);
    curChars += cost;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

function dedupRepeatedKhmerText(text: string): string {
  let out = text.replace(/\s+/g, ' ').trim();
  if (!out) return '';
  // Collapse 3+ consecutive repeats of the same space-separated word first
  out = out.replace(/(\S{2,})(?:\s+\1){2,}/g, '$1');
  // Collapse immediate repeated multi-word clauses ("A B A B" -> "A B")
  out = out.replace(/(\S+(?:\s+\S+){1,6})(?:\s*[,។]?\s+\1){1,}/g, '$1');
  // Collapse unspaced 5+ char repeated clause loops ("ខ្ញុំមិនដឹងខ្ញុំមិនដឹង" -> "ខ្ញុំមិនដឹង")
  out = out.replace(/(.{5,}?)\1{1,}/g, '$1');
  return out.replace(/\s+/g, ' ').trim();
}

const KHMER_DIGITS = '០១២៣៤៥៦៧៨៩';
function normalizeDigits(raw: string): string {
  return raw.replace(/[០-៩]/g, (ch) => {
    const idx = KHMER_DIGITS.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });
}

function buildGeminiPrompt(
  chunk: Array<{ globalIdx: number; cue: DubCue }>,
  lipSyncStrict: boolean
): string {
  const lines = chunk.map(({ globalIdx, cue }) => {
    const dur = Math.max(0.4, cue.endSec - cue.startSec).toFixed(1);
    const gender = cue.detectedGender === 'Female' ? 'ស្រី' : 'ប្រុស';
    const src = (cue.sourceText || cue.translatedText).replace(/\s+/g, ' ').trim();
    return `[${globalIdx}] (${gender}, ${dur}s) ${src}`;
  });

  const lipNote = lipSyncStrict
    ? '- ព្យាយាមរក្សាប្រវែងឃ្លាខ្មែរឱ្យល្មមនឹងវិនាទីនិយាយ (s) ដើម្បីបញ្ចូលសំឡេងស៊ីមាត់តួ។\n'
    : '';

  return [
    'អ្នកគឺជាអ្នកបកប្រែរឿងភាគ និងភាពយន្តអាជីព។ សូមបកប្រែប្រយោគខាងក្រោមទៅជា "ភាសាខ្មែរនិយាយធម្មជាតិ ច្បាស់ និយាយទៅស្តាប់ងាយយល់" សម្រាប់បញ្ចូលសំឡេងរឿង។',
    'ច្បាប់សំខាន់ៗ៖',
    '- ហាមបកប្រែឆ្គងតាមពាក្យម្ដងមួយពាក្យ (word-by-word)៖ ប្រើឃ្លានិយាយខ្មែរពិតប្រាកដដូចមនុស្សនិយាយគ្នាក្នុងរឿង។',
    '- ប្រសិនបើអត្ថបទដើម (Whisper ASR) មានខុសអក្ខរាវិរុទ្ធ ឬចាប់ពាក្យខុសខ្លះ សូមកែយល់តាមសាច់រឿងឱ្យត្រឹមត្រូវវិញ។',
    '- ប្រើសព្វនាមឱ្យត្រូវនឹងភេទតួអង្គ (ប្រុស/ស្រី) ដូចជា បង/អូន/ឯង/ខ្ញុំ/លោក/នាង តាមបរិបទឈុត។',
    '- ហាមសរសេរពាក្យ ឬឃ្លាដដែលៗជាន់គ្នាដាច់ខាត (កុំសរសេរពាក្យស្ទួនៗ និងហាមចម្លងប្រយោគដដែលពីជួរមុន)។',
    lipNote + '- ហាមលុប ឬរំលងលេខជួរណាមួយឡើយ។ បកប្រែឱ្យគ្រប់គ្រាន់គ្រប់អត្ថន័យ។',
    '- សូមតបត្រឡប់មកវិញ **តែបញ្ជីលេខដូចទម្រង់នេះប៉ុណ្ណោះ** (កុំបន្ថែមការពន្យល់ផ្សេង)៖',
    '[លេខ] អត្ថបទខ្មែរដែលបកប្រែរួច',
    '',
    'អត្ថបទត្រូវបកប្រែ៖',
    ...lines,
  ].join('\n');
}

function parseGeminiReplyLines(
  rawReply: string,
  expectedIndices: number[]
): Map<number, string> {
  const result = new Map<number, string>();
  const expectedSet = new Set(expectedIndices);

  // 1) Try JSON array if model answered in JSON
  const trimmed = rawReply.trim();
  const jsonStart = trimmed.indexOf('[');
  const jsonEnd = trimmed.lastIndexOf(']');
  if (
    jsonStart !== -1 &&
    jsonEnd > jsonStart &&
    trimmed.slice(jsonStart, jsonEnd + 1).includes('"translatedText"')
  ) {
    try {
      const arr = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as Array<{
        id?: string | number;
        index?: number;
        translatedText?: string;
      }>;
      arr.forEach((item, pos) => {
        const text = String(item.translatedText || '').trim();
        if (!text) return;
        const n = Number(item.index ?? pos + 1);
        if (expectedSet.has(n)) {
          result.set(n, text);
        }
      });
      if (result.size > 0) return result;
    } catch {
      // fall through to line parser
    }
  }

  // 2) Standard line parser supporting [1] ..., [១] ..., **1.** ..., 1) ...
  const normalized = normalizeDigits(rawReply)
    .replace(/\r\n/g, '\n')
    .replace(/^\s*```[^\n]*\n?/gm, '')
    .replace(/```\s*$/gm, '');

  const lines = normalized.split('\n');
  let activeIdx: number | null = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const matchBracket = line.match(
      /^(?:[-*•]\s*)?(?:\*\*)?\[(\d+)\](?:\*\*)?\s*[:：-]?\s*(.+)$/
    );
    const matchNumbered = !matchBracket
      ? line.match(/^(?:\*\*)?(\d+)[.)](?:\*\*)?\s+(.+)$/)
      : null;

    const m = matchBracket || matchNumbered;
    if (m) {
      const idx = Number(m[1]);
      let val = dedupRepeatedKhmerText(
        m[2]
          .replace(/^\((?:ប្រុស|ស្រី)[^)]*\)\s*/i, '')
          .replace(/^\*\*|\*\*$/g, '')
          .trim()
      );
      if (expectedSet.has(idx) && val) {
        activeIdx = idx;
        result.set(idx, val);
        continue;
      }
    }

    if (
      activeIdx !== null &&
      !line.startsWith('[') &&
      !/^(?:[-=*#]{2,}|note\b|សម្គាល់|បញ្ជាក់)/i.test(line)
    ) {
      const prev = result.get(activeIdx) || '';
      if (prev && !prev.includes(line)) {
        result.set(activeIdx, dedupRepeatedKhmerText(`${prev} ${line}`));
      }
    }
  }

  return result;
}

export function GeminiWebModal({
  cues,
  lipSyncStrict,
  onApplyChunkTranslations,
  onClose,
}: GeminiWebModalProps) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [batchLineLimit, setBatchLineLimit] =
    useState<number>(DEFAULT_LINE_BATCH);
  const [chunksIndex, setChunkIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [statusMsg, setStatusMsg] = useState(
    'ត្រៀមរួចរាល់ — នឹងបើក Gemini ហើយ Auto-Paste & Auto-Copy ខ្មែរចូល Studio ទាំងអស់ដោយស្វ័យប្រវត្តិ!'
  );
  const [liveReply, setLiveReply] = useState('');
  const [manualReply, setManualReply] = useState('');
  const [appliedIds, setAppliedIds] = useState<Set<string>>(() => new Set());
  const [retryQueue, setRetryQueue] = useState<
    Array<Array<{ globalIdx: number; cue: DubCue }>>
  >([]);
  const [completedAll, setCompletedAll] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const startedOnceRef = useRef(false);
  const autoAdvanceRef = useRef(autoAdvance);
  autoAdvanceRef.current = autoAdvance;
  const retriedOnceIdsRef = useRef<Set<string>>(new Set());
  const cancelledRef = useRef(false);
  const [frozenTargetCues, setFrozenTargetCues] = useState<
    Array<{ globalIdx: number; cue: DubCue }> | null
  >(null);

  const computedTargetCues = useMemo(() => {
    const base = cues.map((cue, idx) => ({ globalIdx: idx + 1, cue }));
    return onlyMissing
      ? base.filter((x) => !x.cue.translatedText.trim())
      : base;
  }, [cues, onlyMissing]);

  const targetCues = frozenTargetCues ?? computedTargetCues;

  const baseChunks = useMemo(
    () => packCuesByLineBatch(targetCues, batchLineLimit, 10500),
    [targetCues, batchLineLimit]
  );

  const chunks = useMemo(
    () => [...baseChunks, ...retryQueue],
    [baseChunks, retryQueue]
  );

  const activeChunk = chunks[chunksIndex] ?? [];
  const activeChunkWords = useMemo(
    () =>
      activeChunk.reduce(
        (sum, x) =>
          sum + estimateWordCount(x.cue.sourceText || x.cue.translatedText || ''),
        0
      ),
    [activeChunk]
  );
  const currentPrompt = useMemo(
    () => buildGeminiPrompt(activeChunk, lipSyncStrict),
    [activeChunk, lipSyncStrict]
  );

  const appliedCount = appliedIds.size;
  const progressPct = completedAll
    ? 100
    : targetCues.length > 0
      ? Math.min(99, Math.round((appliedCount / targetCues.length) * 100))
      : 0;

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      stopPolling();
    };
  }, []);

  const applyReplyForChunk = (
    replyText: string,
    chunkItems: Array<{ globalIdx: number; cue: DubCue }>,
    chunkPos: number,
    totalSnapshotChunks: Array<Array<{ globalIdx: number; cue: DubCue }>>
  ) => {
    if (cancelledRef.current) return;
    const expectedIds = chunkItems.map((x) => x.globalIdx);
    const parsedMap = parseGeminiReplyLines(replyText, expectedIds);
    const updates: Array<{ id: string; translatedText: string }> = [];
    const missed: Array<{ globalIdx: number; cue: DubCue }> = [];

    let prevTranslated = '';
    let prevSource = '';
    for (const item of chunkItems) {
      const rawTr = parsedMap.get(item.globalIdx);
      const tr = rawTr ? dedupRepeatedKhmerText(rawTr) : '';
      const curSource = (item.cue.sourceText || '').trim();
      const copiedPrevHallucination =
        Boolean(tr) &&
        tr.length >= 20 &&
        tr === prevTranslated &&
        curSource !== prevSource;

      if (tr && !copiedPrevHallucination) {
        updates.push({ id: item.cue.id, translatedText: tr });
        prevTranslated = tr;
        prevSource = curSource;
      } else if (!retriedOnceIdsRef.current.has(item.cue.id)) {
        retriedOnceIdsRef.current.add(item.cue.id);
        missed.push(item);
      }
    }

    if (updates.length === 0) {
      setStatusMsg(
        'មិនអាចអានលទ្ធផលពី Gemini ដោយស្វ័យប្រវត្តិបាន — សូម Copy ចម្លើយពី Gemini មក Paste ខាងក្រោម!'
      );
      setRunning(false);
      return;
    }

    onApplyChunkTranslations(updates);
    setAppliedIds((prev) => {
      const next = new Set(prev);
      for (const u of updates) next.add(u.id);
      return next;
    });

    // Queue any skipped lines into compact 80-line auto-repair batches so 100% finish
    let appendedBatches: Array<Array<{ globalIdx: number; cue: DubCue }>> = [];
    if (missed.length > 0 && autoAdvanceRef.current) {
      for (let i = 0; i < missed.length; i += 80) {
        appendedBatches.push(missed.slice(i, i + 80));
      }
      setRetryQueue((prev) => [...prev, ...appendedBatches]);
    }

    const nextTotalChunks = [...totalSnapshotChunks, ...appendedBatches];
    const nextIdx = chunkPos + 1;

    if (nextIdx < nextTotalChunks.length && autoAdvanceRef.current) {
      setChunkIndex(nextIdx);
      setStatusMsg(
        `បានបញ្ចូល ${updates.length}/${chunkItems.length} ជួរ (ផ្នែក ${chunkPos + 1}) — កំពុងបន្តផ្នែកទី ${nextIdx + 1}/${nextTotalChunks.length}...`
      );
      window.setTimeout(() => {
        if (!cancelledRef.current) {
          void sendChunkToGemini(nextIdx, nextTotalChunks);
        }
      }, 320);
    } else if (nextIdx >= nextTotalChunks.length) {
      setRunning(false);
      setCompletedAll(true);
      setFrozenTargetCues(null);
      setStatusMsg(
        `ជោគជ័យ 100%! បានបកប្រែ Gemini Web និងបញ្ចូលខ្មែរគ្រប់ជួរចូល Studio រួចរាល់!`
      );
      void window.ttsApi?.geminiWebClose();
    } else {
      setRunning(false);
      setStatusMsg(
        `បានបញ្ចូល ${updates.length}/${chunkItems.length} ជួរ! ចុច "បន្តផ្នែកបន្ទាប់" ដើម្បីធ្វើបន្ត។`
      );
    }
  };

  const sendChunkToGemini = async (
    chunkPos: number,
    overrideChunks?: Array<Array<{ globalIdx: number; cue: DubCue }>>
  ) => {
    const activeList = overrideChunks ?? chunks;
    const chunkItems = activeList[chunkPos];
    if (!window.ttsApi || !chunkItems || chunkItems.length === 0) return;

    cancelledRef.current = false;
    if (!frozenTargetCues && computedTargetCues.length > 0) {
      setFrozenTargetCues(computedTargetCues);
    }
    stopPolling();
    setRunning(true);
    setCompletedAll(false);
    setNeedsLogin(false);
    setLiveReply('');
    setStatusMsg(
      `កំពុងបើក Gemini និង Paste អត្ថបទផ្នែកទី ${chunkPos + 1}/${activeList.length} (${chunkItems.length} ជួរ)...`
    );

    const promptText = buildGeminiPrompt(chunkItems, lipSyncStrict);
    try {
      const res = await window.ttsApi.geminiWebSendPrompt(promptText, true);
      if (cancelledRef.current) return;
      if (res.needsLogin) {
        setNeedsLogin(true);
        setRunning(false);
        setStatusMsg(
          'សូម Login គណនី Google នៅក្នុងផ្ទាំង Gemini ដែលទើបបើក រួចចុចប៊ូតុង "Paste & បកប្រែម្តងទៀត" ខាងក្រោម!'
        );
        return;
      }

      if (!res.autoPasted) {
        setStatusMsg(
          'Prompt ត្រូវបាន Copy ចូល Clipboard រួចហើយ — សូម Ctrl+V ក្នុង Gemini ឬចុច "Paste ម្តងទៀត"។'
        );
      } else if (!res.autoSent) {
        setStatusMsg(
          'បាន Paste ចូល Gemini រួចហើយ! សូមចុចប៊ូតុង Send (ឬ Enter) ក្នុង Gemini — កម្មវិធីនឹងរង់ចាំ Copy ចូលវិញស្វ័យប្រវត្តិ!'
        );
      } else {
        setStatusMsg(
          `បានផ្ញើផ្នែកទី ${chunkPos + 1}/${activeList.length} ទៅ Gemini — កំពុងបកប្រែខ្មែរ...`
        );
      }

      pollTimerRef.current = window.setInterval(async () => {
        if (!window.ttsApi || cancelledRef.current) return;
        try {
          const poll = await window.ttsApi.geminiWebPollReply();
          if (cancelledRef.current) return;
          if (poll.needsLogin) {
            stopPolling();
            setNeedsLogin(true);
            setRunning(false);
            setStatusMsg(
              'សូម Login គណនី Google ក្នុងផ្ទាំង Gemini រួចចុច "Paste & បកប្រែម្តងទៀត"!'
            );
            return;
          }
          if (poll.text) {
            setLiveReply(poll.text);
          }
          if (poll.ready && poll.text) {
            stopPolling();
            applyReplyForChunk(poll.text, chunkItems, chunkPos, activeList);
          }
        } catch {
          // keep polling cleanly
        }
      }, 1000);
    } catch (err) {
      setRunning(false);
      setStatusMsg(
        `កំហុស Gemini Web: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  useEffect(() => {
    if (!startedOnceRef.current && chunks.length > 0) {
      startedOnceRef.current = true;
      const t = window.setTimeout(() => {
        void sendChunkToGemini(0);
      }, 180);
      return () => window.clearTimeout(t);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopyPrompt = async () => {
    await navigator.clipboard.writeText(currentPrompt);
    setStatusMsg('បាន Copy Prompt ចូល Clipboard រួចហើយ!');
  };

  const handleManualImport = () => {
    const raw = (manualReply || liveReply).trim();
    if (!raw || activeChunk.length === 0) return;
    stopPolling();
    applyReplyForChunk(raw, activeChunk, chunksIndex, chunks);
    setManualReply('');
  };

  const handlePasteFromClipboardAndImport = async () => {
    try {
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText || activeChunk.length === 0) {
        setStatusMsg('Clipboard ទទេ — សូម Copy ចម្លើយពី Gemini ជាមុនសិន។');
        return;
      }
      setManualReply(clipText);
      stopPolling();
      applyReplyForChunk(clipText, activeChunk, chunksIndex, chunks);
      setManualReply('');
    } catch {
      setStatusMsg('សូម Ctrl+V ចូលប្រអប់ខាងក្រោម រួចចុច "ចាប់យកអក្សរខ្មែរចូល Studio"។');
    }
  };

  const handleStopRunning = () => {
    cancelledRef.current = true;
    stopPolling();
    setRunning(false);
    setStatusMsg('បានផ្អាកការបកប្រែបណ្ដោះអាសន្ន — ចុច Auto-Paste ដើម្បីបន្តវិញ។');
  };

  const handleClose = () => {
    cancelledRef.current = true;
    stopPolling();
    void window.ttsApi?.geminiWebClose();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
      <div className="modal-3d relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-500 text-slate-950">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Gemini Web Auto-Translator (ឥតគិតថ្លៃ • ច្បាស់ស្តាប់យល់)
              </h2>
              <p className="text-[11px] text-slate-400">
                បើក Gemini ➔ Auto-Paste អត្ថបទ ➔ រង់ចាំបកខ្មែរ ➔ Auto-Copy ចូល Studio វិញ
              </p>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto pr-1 text-xs">
          {/* Status Banner & Real-Time Percentage Progress Bar */}
          <div
            className={`space-y-2 rounded-xl border px-3 py-2.5 ${
              needsLogin
                ? 'border-amber-500/50 bg-amber-950/40 text-amber-200'
                : completedAll
                  ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                  : 'border-cyan-500/40 bg-cyan-950/40 text-cyan-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {running ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-400" />
                ) : completedAll ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                )}
                <span className="leading-relaxed">{statusMsg}</span>
              </div>
              <span className="shrink-0 rounded-full border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-200">
                {progressPct}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-950/90 p-[2px]">
              <div
                style={{ width: `${Math.max(2, progressPct)}%` }}
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-emerald-400 transition-all duration-300"
              />
            </div>
          </div>

          {/* Options & Chunk Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-slate-200">
                <input
                  type="checkbox"
                  checked={onlyMissing}
                  disabled={running}
                  onChange={(e) => {
                    setOnlyMissing(e.target.checked);
                    setFrozenTargetCues(null);
                    setRetryQueue([]);
                    setChunkIndex(0);
                  }}
                  className="accent-cyan-400"
                />
                បកប្រែតែជួរអត់ទាន់មានខ្មែរ
              </label>

              <label className="flex items-center gap-1.5 text-slate-200">
                <input
                  type="checkbox"
                  checked={autoAdvance}
                  onChange={(e) => setAutoAdvance(e.target.checked)}
                  className="accent-cyan-400"
                />
                បន្តផ្នែកបន្ទាប់ស្វ័យប្រវត្តិ
              </label>

              <select
                value={batchLineLimit}
                disabled={running}
                onChange={(e) => {
                  setBatchLineLimit(Number(e.target.value));
                  setFrozenTargetCues(null);
                  setRetryQueue([]);
                  setChunkIndex(0);
                }}
                className="rounded-lg border border-cyan-500/40 bg-slate-900 px-2 py-1 text-[11px] font-medium text-cyan-200 outline-none shadow-sm"
                title="ចំនួនជួរដាក់ចូល Gemini ម្តង (300 ជួរ/ឃ្លា)"
              >
                <option value={300}>ម្ដង 300 ជួរ/ឃ្លា (លឿន • ច្បាស់ល្អ)</option>
                <option value={500}>ម្ដង 500 ជួរ/ឃ្លា</option>
                <option value={150}>ម្ដង 150 ជួរ/ឃ្លា (ច្បាស់បំផុត)</option>
                <option value={0}>ទាំងអស់ម្ដង ({targetCues.length} ជួរ)</option>
              </select>
            </div>

            <div className="text-[11px] font-semibold text-cyan-300">
              ផ្នែក {Math.min(chunksIndex + 1, Math.max(1, chunks.length))}/
              {Math.max(1, chunks.length)} ({activeChunk.length} ជួរ • ~{activeChunkWords} ពាក្យ) • បានចូល {appliedCount}/
              {targetCues.length} ជួរ ({progressPct}%)
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={chunks.length === 0}
              onClick={() => void sendChunkToGemini(chunksIndex)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-indigo-500 px-3.5 py-2 font-bold text-slate-950 hover:brightness-110 disabled:opacity-40"
            >
              {running ? (
                <RefreshCw className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              {needsLogin
                ? 'Paste & បកប្រែម្តងទៀត (ក្រោយ Login)'
                : 'Auto-Paste & បកប្រែផ្នែកនេះ'}
            </button>

            {running && (
              <button
                onClick={handleStopRunning}
                className="inline-flex items-center gap-1 rounded-xl bg-rose-500/25 px-3 py-2 font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/40"
              >
                <Square className="h-3.5 w-3.5" />
                ផ្អាក
              </button>
            )}

            <button
              onClick={() => void handleCopyPrompt()}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-2 font-medium text-slate-200 hover:bg-slate-700"
            >
              <Copy className="h-3.5 w-3.5 text-cyan-400" />
              Copy Prompt
            </button>

            <button
              onClick={() => void handlePasteFromClipboardAndImport()}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-2 font-medium text-emerald-200 hover:bg-slate-700"
              title="ប្រសិនបើបាន Copy ចម្លើយពី Gemini រួច ចុចទីនេះដើម្បីចូលក្នុង Studio ភ្លាម"
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-emerald-400" />
              Paste ចម្លើយពី Clipboard
            </button>

            {chunksIndex + 1 < chunks.length && !running && (
              <button
                onClick={() => {
                  const next = chunksIndex + 1;
                  setChunkIndex(next);
                  void sendChunkToGemini(next);
                }}
                className="ml-auto inline-flex items-center gap-1 rounded-xl bg-emerald-500/20 px-3 py-2 font-semibold text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/30"
              >
                បន្តផ្នែកទី {chunksIndex + 2}
              </button>
            )}
          </div>

          {/* Live Stream Output Preview */}
          {liveReply && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-slate-400">
                លទ្ធផលពី Gemini (Live):
              </div>
              <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-[11px] leading-relaxed text-emerald-200">
                {liveReply}
              </pre>
            </div>
          )}

          {/* Manual Fallback Box */}
          <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-300">
                ករណីចង់ Paste ចម្លើយពី Gemini ដោយដៃ (Fallback):
              </span>
              <button
                disabled={!(manualReply.trim() || liveReply.trim())}
                onClick={handleManualImport}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/25 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/35 disabled:opacity-40"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                ចាប់យកអក្សរខ្មែរចូល Studio
              </button>
            </div>
            <textarea
              value={manualReply}
              onChange={(e) => setManualReply(e.target.value)}
              rows={3}
              placeholder="ប្រសិនបើ Gemini មិនទាន់ចូលស្វ័យប្រវត្តិ សូម Copy ចម្លើយពី Gemini មក Paste ទីនេះ រួចចុចប៊ូតុងខាងលើ..."
              className="w-full rounded-lg border border-slate-800 bg-slate-900 p-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
