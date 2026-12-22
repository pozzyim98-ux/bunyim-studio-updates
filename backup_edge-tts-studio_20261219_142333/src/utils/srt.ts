import type { DubCue, VideoOverlaySettings } from '../../electron/types';

export function localMediaUrl(filePath: string): string {
  const port =
    typeof window !== 'undefined' ? window.ttsApi?.localMediaPort : 0;
  if (port && port > 0) {
    return `http://127.0.0.1:${port}/media?path=${encodeURIComponent(filePath)}`;
  }
  return `localmedia://media?path=${encodeURIComponent(filePath)}`;
}

export function decodeSubtitleArrayBuffer(buf: ArrayBuffer): string {
  const u8 = new Uint8Array(buf);
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(u8.subarray(2));
  }
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(u8.subarray(2));
  }
  const clean =
    u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf
      ? u8.subarray(3)
      : u8;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(clean);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(clean);
    } catch {
      return new TextDecoder('latin1').decode(clean);
    }
  }
}

export function formatShortTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.0';
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${mins}:${String(whole).padStart(2, '0')}.${tenths}`;
}

function parseSrtTimestamp(raw: string): number {
  const token = raw.trim().split(/\s+/)[0]?.replace(',', '.') ?? '';
  const parts = token.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      return Math.max(0, h * 3600 + m * 60 + s);
    }
  } else if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s)) {
      return Math.max(0, m * 60 + s);
    }
  }
  return NaN;
}

function toSrtTimestamp(seconds: number): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(
    2,
    '0'
  )}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function cleanSubtitleText(raw: string): string {
  return raw
    .replace(/\{\\[^}]+\}/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u200b\u200c\u200d\ufeff]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSrtToCues(
  srtContent: string,
  defaultVoice: string
): DubCue[] {
  const normalized = srtContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const lines = normalized.split('\n');
  const rawCues: DubCue[] = [];
  const TIME_RE =
    /^\s*(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)/;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const match = TIME_RE.exec(line);
    if (!match) {
      i += 1;
      continue;
    }

    const startSec = parseSrtTimestamp(match[1]);
    const parsedEnd = parseSrtTimestamp(match[2]);
    if (!Number.isFinite(startSec)) {
      i += 1;
      continue;
    }
    const endSec = Number.isFinite(parsedEnd)
      ? Math.max(startSec + 0.35, parsedEnd)
      : startSec + 2.0;

    i += 1;
    const textLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (!cur) break;
      if (TIME_RE.test(cur)) break;
      // If next line is a pure cue index immediately followed by a timestamp line, stop before it
      if (
        /^\d+$/.test(cur) &&
        i + 1 < lines.length &&
        TIME_RE.test(lines[i + 1].trim())
      ) {
        break;
      }
      textLines.push(cur);
      i += 1;
    }

    const text = cleanSubtitleText(textLines.join(' '));
    if (!text) continue;

    // Deduplicate immediate consecutive identical SRT frames (e.g., OCR double-frames)
    const prev = rawCues[rawCues.length - 1];
    if (
      prev &&
      (prev.translatedText || prev.sourceText) === text &&
      startSec <= prev.endSec + 0.3
    ) {
      prev.endSec = Math.max(prev.endSec, endSec);
      continue;
    }

    const isKhmer = /[\u1780-\u17FF]/.test(text);
    rawCues.push({
      id: `srt-${Date.now()}-${rawCues.length + 1}`,
      index: rawCues.length + 1,
      startSec,
      endSec,
      sourceText: isKhmer ? '' : text,
      translatedText: isKhmer ? text : '',
      voice: defaultVoice,
      rate: 0,
      pitch: 0,
      status: 'idle',
    });
  }

  // Fallback for .ASS / .SSA subtitle scripts ("Dialogue: 0,0:00:01.00,0:00:03.50,Default,...,text")
  if (rawCues.length === 0 && /^Dialogue:/im.test(normalized)) {
    for (const rawLine of lines) {
      if (!/^Dialogue:/i.test(rawLine)) continue;
      const parts = rawLine.slice(9).split(',');
      if (parts.length < 10) continue;
      const startSec = parseSrtTimestamp(parts[1]);
      const parsedEnd = parseSrtTimestamp(parts[2]);
      if (!Number.isFinite(startSec)) continue;
      const endSec = Number.isFinite(parsedEnd)
        ? Math.max(startSec + 0.35, parsedEnd)
        : startSec + 2.0;
      const text = cleanSubtitleText(
        parts.slice(9).join(',').replace(/\\N|\\n/g, ' ')
      );
      if (!text) continue;
      const isKhmer = /[\u1780-\u17FF]/.test(text);
      rawCues.push({
        id: `ass-${Date.now()}-${rawCues.length + 1}`,
        index: rawCues.length + 1,
        startSec,
        endSec,
        sourceText: isKhmer ? '' : text,
        translatedText: isKhmer ? text : '',
        voice: defaultVoice,
        rate: 0,
        pitch: 0,
        status: 'idle',
      });
    }
  }
  return rawCues;
}

export function cuesToSrt(cues: DubCue[]): string {
  return cues
    .map((cue, idx) => {
      const txt = (cue.translatedText || cue.sourceText).trim();
      return `${idx + 1}\n${toSrtTimestamp(cue.startSec)} --> ${toSrtTimestamp(
        cue.endSec
      )}\n${txt}`;
    })
    .join('\n\n');
}

export const DEFAULT_OVERLAY_SETTINGS: VideoOverlaySettings = {
  keepOriginalAudio: true,
  originalAudioVolume: 35,
  isolateBgm: false,
  duckOriginalUnderSpeech: true,
  soundtrackVolume: 25,
  blurEnabled: false,
  blurX: 8,
  blurY: 80,
  blurWidth: 84,
  blurHeight: 12,
  blurStrength: 16,
  textOverlayEnabled: false,
  overlayText: '',
  overlayTextSize: 34,
  overlayTextColor: '#fde047',
  overlayTextY: 10,
  textOverlayMoving: false,
  watermarkEnabled: false,
  watermarkText: 'BUNYIM STUDIO PRO',
  watermarkOpacity: 55,
  watermarkMoving: false,
  logoEnabled: false,
  logoX: 5,
  logoY: 5,
  logoScale: 14,
  logoOpacity: 100,
  coverEnabled: false,
  coverX: 50,
  coverY: 50,
  coverZoom: 100,
  coverIntroSec: 0,
  burnSubtitles: true,
  subtitleFontSize: 42,
  subtitleColor: '#ffffff',
  subtitleMarginBottom: 56,
  aspectRatio: 'original',
  flipHorizontal: false,
  brightness: 0,
  contrast: 1,
  saturation: 1,
  hueRotate: 0,
  zoomScale: 100,
};
