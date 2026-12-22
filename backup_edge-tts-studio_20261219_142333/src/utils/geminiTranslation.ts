import type { DubCue, ElectronTtsApi } from '../../electron/types';

const KHMER_DIGITS = '០១២៣៤៥៦៧៨៩';

export function normalizeKhmerDigits(raw: string): string {
  return raw.replace(/[០-៩]/g, (ch) => {
    const idx = KHMER_DIGITS.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });
}

export function dedupRepeatedKhmerText(text: string): string {
  let out = text.replace(/\s+/g, ' ').trim();
  if (!out) return '';
  out = out.replace(/(\S{2,})(?:\s+\1){2,}/g, '$1');
  out = out.replace(/(\S+(?:\s+\S+){1,6})(?:\s*[,។]?\s+\1){1,}/g, '$1');
  out = out.replace(/(.{5,}?)\1{1,}/g, '$1');
  return out.replace(/\s+/g, ' ').trim();
}

export function packCuesByLineBatch(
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

export function buildGeminiPrompt(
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
    '- ហាមនិយាយកាត់ពាក្យ ឬរំលងន័យដើមឡើយ ត្រូវប្រែឱ្យចប់ប្រយោគពេញលេញ ដើម្បីអានចេញជាសំឡេងមិនកំបុត។',
    '- ហាមសរសេរពាក្យ ឬឃ្លាដដែលៗជាន់គ្នាដាច់ខាត (កុំសរសេរពាក្យស្ទួនៗ និងហាមចម្លងប្រយោគដដែលពីជួរមុន)។',
    lipNote + '- ហាមលុប ឬរំលងលេខជួរណាមួយឡើយ។ បកប្រែឱ្យគ្រប់គ្រាន់គ្រប់អត្ថន័យ។',
    '- សូមតបត្រឡប់មកវិញ **តែបញ្ជីលេខដូចទម្រង់នេះប៉ុណ្ណោះ** (កុំបន្ថែមការពន្យល់ផ្សេង)៖',
    '[លេខ] អត្ថបទខ្មែរដែលបកប្រែរួច',
    '',
    'អត្ថបទត្រូវបកប្រែ៖',
    ...lines,
  ].join('\n');
}

export function parseGeminiReplyLines(
  rawReply: string,
  expectedIndices: number[]
): Map<number, string> {
  const result = new Map<number, string>();
  const expectedSet = new Set(expectedIndices);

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
      // fall through
    }
  }

  const normalized = normalizeKhmerDigits(rawReply)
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
      const val = dedupRepeatedKhmerText(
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

/**
 * Translates missing cues inline via the app's existing Gemini Web bridge without opening config modals.
 */
export async function translateCuesViaGeminiWebInline(params: {
  ttsApi: ElectronTtsApi;
  cues: DubCue[];
  lipSyncStrict: boolean;
  isCancelled: () => boolean;
  onBatchApplied: (
    updates: Array<{ id: string; translatedText: string }>,
    doneCount: number,
    totalCount: number,
    statusMessage: string
  ) => void;
}): Promise<Map<string, string>> {
  const { ttsApi, cues, lipSyncStrict, isCancelled, onBatchApplied } = params;
  const targets = cues
    .map((cue, idx) => ({ globalIdx: idx + 1, cue }))
    .filter((x) => !x.cue.translatedText.trim());

  const translatedMap = new Map<string, string>();
  if (targets.length === 0) return translatedMap;

  const chunks = packCuesByLineBatch(targets, 180, 9500);
  const retriedOnce = new Set<string>();
  const queue: Array<Array<{ globalIdx: number; cue: DubCue }>> = [...chunks];

  try {
    let chunkCursor = 0;
    while (chunkCursor < queue.length) {
      if (isCancelled()) throw new Error('បានបញ្ឈប់ការងារតាមសំណើ។');
      const chunkItems = queue[chunkCursor];
      chunkCursor += 1;

      const prompt = buildGeminiPrompt(chunkItems, lipSyncStrict);
      const sendRes = await ttsApi.geminiWebSendPrompt(prompt, true);
      if (sendRes.needsLogin) {
        throw new Error(
          'Gemini Web ត្រូវការ Login គណនី Google ជាមុន — សូម Login ក្នុងផ្ទាំង Gemini ដែលទើបបើក រួចចុច One Click បន្តម្ដងទៀត!'
        );
      }

      const startedWait = Date.now();
      let replyText = '';
      while (Date.now() - startedWait < 120000) {
        if (isCancelled()) throw new Error('បានបញ្ឈប់ការងារតាមសំណើ។');
        await new Promise((r) => setTimeout(r, 950));
        const poll = await ttsApi.geminiWebPollReply();
        if (poll.needsLogin) {
          throw new Error(
            'Gemini Web ត្រូវការ Login គណនី Google ជាមុន — សូម Login រួចចុច One Click បន្ត!'
          );
        }
        if (poll.ready && poll.text) {
          replyText = poll.text;
          break;
        }
      }

      if (!replyText) {
        throw new Error(
          `Gemini Web មិនទាន់ឆ្លើយតបផ្នែកទី ${chunkCursor}/${queue.length} ទាន់ពេល — អាចចុច One Click បន្តពីកន្លែងដែលបានធ្វើរួច!`
        );
      }

      const expectedIds = chunkItems.map((x) => x.globalIdx);
      const parsedMap = parseGeminiReplyLines(replyText, expectedIds);
      const updates: Array<{ id: string; translatedText: string }> = [];
      const missed: Array<{ globalIdx: number; cue: DubCue }> = [];

      let prevTranslated = '';
      let prevSource = '';
      for (const item of chunkItems) {
        const rawTr = parsedMap.get(item.globalIdx);
        const tr = rawTr ? dedupRepeatedKhmerText(rawTr) : '';
        const curSrc = (item.cue.sourceText || '').trim();
        const copiedPrev =
          Boolean(tr) && tr.length >= 20 && tr === prevTranslated && curSrc !== prevSource;
        if (tr && !copiedPrev) {
          updates.push({ id: item.cue.id, translatedText: tr });
          translatedMap.set(item.cue.id, tr);
          prevTranslated = tr;
          prevSource = curSrc;
        } else if (!retriedOnce.has(item.cue.id)) {
          retriedOnce.add(item.cue.id);
          missed.push(item);
        }
      }

      if (missed.length > 0 && missed.length <= 100) {
        for (let i = 0; i < missed.length; i += 60) {
          queue.push(missed.slice(i, i + 60));
        }
      }

      onBatchApplied(
        updates,
        translatedMap.size,
        targets.length,
        `Gemini Web បកប្រែបាន ${translatedMap.size}/${targets.length} ជួរ...`
      );
    }
  } finally {
    await ttsApi.geminiWebClose().catch(() => undefined);
  }

  return translatedMap;
}
