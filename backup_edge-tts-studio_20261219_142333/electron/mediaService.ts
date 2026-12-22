import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getLogFilePath, logEvent } from './logger';
import {
  clearTranscriptionCheckpointDir,
  getTranscriptionCheckpointDir,
} from './jobStore';
import { loadSettings } from './settingsStore';
import {
  formatSignedValue,
  getPythonCmd,
  getWorkerScriptPath,
  resolveFfmpegPath,
  resolveFfprobePath,
  runProcess,
  synthesizeToFile,
} from './ttsService';
import { resolvePersonaProfile } from './voicePersonas';
import type {
  AppSettings,
  ClonedVoiceProfile,
  CutPartsRequest,
  DetectSpeakersRequest,
  DubCue,
  DubProgressEvent,
  ExportDubbedVideoRequest,
  ExportEditorTimelineRequest,
  ExtractVoiceCloneRequest,
  MediaProbeInfo,
  OcrSubtitlesRequest,
  RecapRequest,
  SaveCoverThumbnailRequest,
  ServerHealthItem,
  ServerHealthReport,
  SubtitleStyleConfig,
  SynthesizeCueRequest,
  TranscribeRequest,
  TranslateCuesRequest,
  VideoOverlaySettings,
} from './types';

function getFfmpegCmd(): string {
  return resolveFfmpegPath() ?? 'ffmpeg';
}

function getFfprobeCmd(): string {
  return resolveFfprobePath() ?? 'ffprobe';
}

function getCueCacheDir(): string {
  return path.join(os.tmpdir(), 'edge-tts-studio-dub-cues');
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

function resolveKhmerFontPath(): string | null {
  const candidates = [
    'C:\\Windows\\Fonts\\KhmerOSsiemreap.ttf',
    'C:\\Windows\\Fonts\\Siemreap.ttf',
    'C:\\Windows\\Fonts\\Kh-Siemreap.ttf',
  ];
  for (const p of candidates) {
    if (fsSync.existsSync(p)) return p;
  }
  return null;
}

async function isMp4Faststart(filePath: string): Promise<boolean> {
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== '.mp4' && ext !== '.m4v' && ext !== '.mov') return true;
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(filePath, 'r');
    const stat = await handle.stat();
    const size = stat.size;
    let offset = 0;
    const hdr = Buffer.allocUnsafe(16);
    for (let box = 0; box < 48 && offset + 8 <= size; box++) {
      const { bytesRead } = await handle.read(hdr, 0, 16, offset);
      if (bytesRead < 8) break;
      const boxSize32 = hdr.readUInt32BE(0);
      const boxType = hdr.toString('ascii', 4, 8);
      if (boxType === 'moov') return true;
      if (boxType === 'mdat') return false;
      let nextSize = boxSize32;
      if (boxSize32 === 1 && bytesRead >= 16) {
        nextSize = Number(hdr.readBigUInt64BE(8));
      } else if (boxSize32 === 0) {
        break;
      }
      if (!Number.isFinite(nextSize) || nextSize < 8) break;
      offset += nextSize;
    }
    return true;
  } catch {
    return true;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

export async function probeMedia(filePath: string): Promise<MediaProbeInfo> {
  const args = [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ];
  const res = await runProcess(getFfprobeCmd(), args, 20000);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || 'ffprobe failed to inspect media.');
  }

  const parsed = JSON.parse(res.stdout) as {
    format?: { duration?: string; bit_rate?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      r_frame_rate?: string;
      sample_rate?: string;
      channels?: number;
      width?: number;
      height?: number;
      bit_rate?: string;
    }>;
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
  const hasAudio = Boolean(audioStream);
  const durationSec = Number(parsed.format?.duration ?? 0) || 0;
  const rawBitrate =
    Number(videoStream?.bit_rate ?? 0) ||
    Number(parsed.format?.bit_rate ?? 0) ||
    0;
  const bitrateKbps =
    rawBitrate > 0 ? Math.max(150, Math.round(rawBitrate / 1000)) : undefined;

  const ext = path.extname(filePath).toLowerCase();
  const browserContainer = ext === '.mp4' || ext === '.m4v' || ext === '.webm';
  const audioCodec = audioStream?.codec_name?.toLowerCase();
  const browserAudio =
    !hasAudio ||
    audioCodec === 'aac' ||
    audioCodec === 'mp3' ||
    audioCodec === 'opus' ||
    audioCodec === 'vorbis' ||
    audioCodec === 'flac';
  const faststartOk = browserContainer ? await isMp4Faststart(filePath) : true;
  const needsPreviewRemux =
    !browserContainer || !browserAudio || !faststartOk;

  return {
    filePath,
    fileName: path.basename(filePath),
    durationSec,
    width: videoStream?.width ?? 1280,
    height: videoStream?.height ?? 720,
    hasAudio,
    codecName: videoStream?.codec_name,
    audioCodec,
    pixFmt: videoStream?.pix_fmt,
    rFrameRate: videoStream?.r_frame_rate,
    sampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) : undefined,
    channels: audioStream?.channels,
    bitrateKbps,
    needsPreviewRemux,
  };
}

export async function extractVideoPoster(
  videoPath: string
): Promise<string | null> {
  try {
    const stat = await fs.stat(videoPath);
    const posterDir = path.join(os.tmpdir(), 'edge-tts-studio-preview', 'posters');
    await fs.mkdir(posterDir, { recursive: true });
    const key = `${path.parse(videoPath).name}-${stat.size}-${Math.round(
      stat.mtimeMs
    )}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const posterPath = path.join(posterDir, `${key}.jpg`);
    if (fsSync.existsSync(posterPath) && fsSync.statSync(posterPath).size > 0) {
      return posterPath;
    }

    const ffmpeg = getFfmpegCmd();
    const runShot = (seekSec: string) =>
      runProcess(
        ffmpeg,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          seekSec,
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          "scale='min(720,iw)':-2",
          '-q:v',
          '4',
          posterPath,
        ],
        8000
      );

    let res = await runShot('0.5');
    if (res.code !== 0 || !fsSync.existsSync(posterPath) || fsSync.statSync(posterPath).size === 0) {
      res = await runShot('0');
    }
    return res.code === 0 && fsSync.existsSync(posterPath) && fsSync.statSync(posterPath).size > 0
      ? posterPath
      : null;
  } catch {
    return null;
  }
}

export async function ensurePlayablePreview(
  videoPath: string,
  emitProgress?: (evt: DubProgressEvent) => void,
  forceTranscode = false
): Promise<string> {
  const probe = await probeMedia(videoPath);
  const isChromiumVideoCodec =
    probe.codecName === 'h264' ||
    probe.codecName === 'hevc' ||
    probe.codecName === 'vp9' ||
    probe.codecName === 'av1';
  const hasH264Yuv420 =
    probe.codecName === 'h264' &&
    (!probe.pixFmt || probe.pixFmt === 'yuv420p' || probe.pixFmt === 'yuvj420p');
  const isDirectlyPlayable =
    !forceTranscode && isChromiumVideoCodec && !probe.needsPreviewRemux;

  if (isDirectlyPlayable) {
    return videoPath;
  }

  const stat = await fs.stat(videoPath);
  const previewDir = path.join(os.tmpdir(), 'edge-tts-studio-preview');
  await fs.mkdir(previewDir, { recursive: true });
  const baseKey = `${path.parse(videoPath).name}-${stat.size}-${Math.round(
    stat.mtimeMs
  )}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  const faststartPath = path.join(previewDir, `${baseKey}-faststart.mp4`);
  const key = `${baseKey}${forceTranscode ? '-baseline' : ''}`;
  const proxyPath = path.join(previewDir, `${key}.mp4`);

  if (fsSync.existsSync(proxyPath)) {
    return proxyPath;
  }
  if (!forceTranscode && probe.needsPreviewRemux && isChromiumVideoCodec && fsSync.existsSync(faststartPath)) {
    return faststartPath;
  }

  // Fast 3-10s lossless remux path for non-faststart MP4s, MKV/MOV/TS, or non-AAC audio
  if (!forceTranscode && probe.needsPreviewRemux && (hasH264Yuv420 || isChromiumVideoCodec) && !fsSync.existsSync(faststartPath)) {
    emitProgress?.({
      jobId: 'preview-proxy',
      stage: 'transcode',
      progress: 35,
      message: 'កំពុងរៀបចំ Index វីដេអូ H.264 លឿន (+faststart)...',
    });
    const ffmpeg = getFfmpegCmd();
    let remux = await runFfmpegWithProgress(
      ffmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        videoPath,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        faststartPath,
      ],
      probe.durationSec,
      'Fast-indexing long video (+faststart)',
      emitProgress
    );
    if (remux.code !== 0 || !fsSync.existsSync(faststartPath) || fsSync.statSync(faststartPath).size === 0) {
      remux = await runFfmpegWithProgress(
        ffmpeg,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          videoPath,
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '96k',
          '-movflags',
          '+faststart',
          faststartPath,
        ],
        probe.durationSec,
        'Fast-indexing video + AAC (+faststart)',
        emitProgress
      );
    }
    if (remux.code === 0 && fsSync.existsSync(faststartPath) && fsSync.statSync(faststartPath).size > 0) {
      emitProgress?.({
        jobId: 'preview-proxy',
        stage: 'done',
        progress: 100,
        message: 'Preview ready.',
      });
      return faststartPath;
    }
  }

  emitProgress?.({
    jobId: 'preview-proxy',
    stage: 'transcode',
    progress: 25,
    message: `Converting ${probe.codecName || 'video'} preview to H.264 for smooth playback...`,
  });

  const isLongPreview = probe.durationSec > 1500;
  const previewScale = isLongPreview ? "scale='min(480,iw)':-2" : "scale='min(720,iw)':-2";
  const previewCrf = isLongPreview ? '29' : '26';
  const previewCq = isLongPreview ? '30' : '27';
  const hwEncoder = await detectHardwareH264Encoder();
  const codecArgs =
    hwEncoder === 'h264_nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p1', '-bf', '0', '-cq', previewCq, '-pix_fmt', 'yuv420p']
      : hwEncoder === 'h264_qsv'
        ? ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-async_depth', '8', '-bf', '0', '-global_quality', isLongPreview ? '31' : '28', '-pix_fmt', 'nv12']
        : hwEncoder === 'h264_amf'
          ? ['-c:v', 'h264_amf', '-quality', 'speed', '-bf', '0', '-pix_fmt', 'yuv420p']
          : ['-threads', '0', '-c:v', 'libx264', '-profile:v', 'main', '-level', '4.0', '-preset', 'ultrafast', '-bf', '0', '-crf', previewCrf, '-pix_fmt', 'yuv420p'];

  let ffRes = await runFfmpegWithProgress(
    getFfmpegCmd(),
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      videoPath,
      ...codecArgs,
      '-g',
      isLongPreview ? '120' : '60',
      '-keyint_min',
      isLongPreview ? '120' : '60',
      '-vf',
      previewScale,
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      proxyPath,
    ],
    probe.durationSec,
    'Preparing long-video H.264 preview',
    emitProgress
  );

  // Clean software fallback if hardware encoder failed on exotic source format
  if (ffRes.code !== 0 && hwEncoder) {
    ffRes = await runFfmpegWithProgress(
      getFfmpegCmd(),
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        videoPath,
        '-threads',
        '0',
        '-c:v',
        'libx264',
        '-profile:v',
        'main',
        '-level',
        '4.0',
        '-preset',
        'ultrafast',
        '-bf',
        '0',
        '-crf',
        previewCrf,
        '-pix_fmt',
        'yuv420p',
        '-g',
        isLongPreview ? '120' : '60',
        '-keyint_min',
        isLongPreview ? '120' : '60',
        '-vf',
        previewScale,
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-movflags',
        '+faststart',
        proxyPath,
      ],
      probe.durationSec,
      'Preparing long-video H.264 preview',
      emitProgress
    );
  }

  emitProgress?.({
    jobId: 'preview-proxy',
    stage: 'done',
    progress: 100,
    message: 'Preview ready.',
  });

  return ffRes.code === 0 && fsSync.existsSync(proxyPath)
    ? proxyPath
    : videoPath;
}

export async function transcribeVideo(
  request: TranscribeRequest,
  defaultVoice: string,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<DubCue[]> {
  const probe = await probeMedia(request.videoPath).catch(() => null);
  if (probe && !probe.hasAudio) {
    throw new Error(
      'វីដេអូនេះមិនមានសំឡេងនិយាយទេ — សូមប្រើប៊ូតុង "OCR អានអក្សរ" ជំនួសវិញ!'
    );
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dub-stt-'));
  const totalSec = probe?.durationSec && probe.durationSec > 0 ? probe.durationSec : 0;

  try {
    emitProgress?.({
      jobId: 'transcribe',
      stage: 'extract',
      progress: 6,
      message: 'កំពុងស្រង់សំឡេងរហ័ស 1-Pass (Fast Audio Extract)...',
    });

    // Single-pass FFmpeg audio segment extraction (240s chunks = 4 min each) instead of 11x slow video seeks!
    const useSegments = totalSec > 480;
    const segmentPattern = path.join(tempDir, 'speech_%03d.wav');
    const singleWav = path.join(tempDir, 'speech.wav');
    const ffArgs = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-err_detect',
      'ignore_err',
      '-fflags',
      '+genpts+igndts',
      '-i',
      request.videoPath,
      '-map',
      '0:a:0?',
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-af',
      'aresample=async=1',
      ...(useSegments
        ? ['-f', 'segment', '-segment_time', '240', '-reset_timestamps', '1', '-c:a', 'pcm_s16le', segmentPattern]
        : ['-c:a', 'pcm_s16le', singleWav]),
    ];

    const ffRes = await runProcess(getFfmpegCmd(), ffArgs, 0);
    if (ffRes.code !== 0) {
      const cleanErr = extractFfmpegErrorTail(
        ffRes.stderr,
        'Failed to extract audio from video.'
      );
      if (/Output file.*does not contain any stream|matches no streams/i.test(cleanErr)) {
        throw new Error(
          'រកមិនឃើញ Track សំឡេងក្នុងវីដេអូនេះទេ — សូមប្រើ "OCR អានអក្សរ" ជំនួសវិញ!'
        );
      }
      throw new Error(cleanErr);
    }

    const worker = getWorkerScriptPath();
    const manifestPath = path.join(tempDir, 'manifest.json');
    const manifestItems: Array<{ audio: string; offsetSec: number; durationSec: number }> = [];

    if (useSegments) {
      const files = (await fs.readdir(tempDir))
        .filter((f) => /^speech_\d+\.wav$/i.test(f))
        .sort();
      let accumSec = 0;
      for (const f of files) {
        const full = path.join(tempDir, f);
        const info = await probeMedia(full).catch(() => null);
        const d = info?.durationSec && info.durationSec > 0 ? info.durationSec : 240;
        manifestItems.push({ audio: full, offsetSec: accumSec, durationSec: d });
        accumSec += d;
      }
    } else if (fsSync.existsSync(singleWav)) {
      manifestItems.push({ audio: singleWav, offsetSec: 0, durationSec: totalSec });
    }

    if (manifestItems.length === 0) {
      throw new Error('Failed to prepare audio slices for Whisper STT.');
    }

    await fs.writeFile(manifestPath, JSON.stringify(manifestItems), 'utf-8');
    const checkpointDir = await getTranscriptionCheckpointDir(
      request.videoPath,
      request.modelSize,
      request.sourceLang
    );

    const pyArgs = [
      worker,
      'transcribe',
      '--manifest',
      manifestPath,
      '--checkpoint-dir',
      checkpointDir,
      '--total-duration',
      String(totalSec > 0 ? totalSec : 0),
      '--language',
      request.sourceLang,
      '--model',
      request.modelSize,
      '--default-voice',
      defaultVoice,
    ];
    if (request.autoDetectSpeakers !== false) {
      pyArgs.push('--detect-speakers');
    }
    if (request.lipSyncAlign !== false) {
      pyArgs.push('--lip-sync-align');
    }

    // Single persistent Python + WhisperModel session streams live segment progress across entire movie!
    const pyRes = await runProcess(getPythonCmd(), pyArgs, 0, (line) => {
      const rest = line.slice(9);
      const sep = rest.indexOf('|');
      const pct = Number(sep >= 0 ? rest.slice(0, sep) : rest);
      const msg = sep >= 0 ? rest.slice(sep + 1) : '';
      if (emitProgress && Number.isFinite(pct) && msg) {
        emitProgress({
          jobId: 'transcribe',
          stage: 'whisper',
          progress: Math.max(1, Math.min(99, pct)),
          message: msg,
        });
      }
    });

    if (pyRes.code !== 0) {
      const errTxt = pyRes.stderr.trim();
      logEvent('ERROR', 'transcribe', 'Whisper process failed', errTxt);
      if (/ModuleNotFoundError|No module named/i.test(errTxt)) {
        throw new Error(
          'ម៉ាស៊ីននេះមិនទាន់ដំឡើង AI Engine (faster-whisper / edge-tts) ទេ! សូមចុចប៊ូតុងពណ៌លឿង "ដំឡើង AI ស្វ័យប្រវត្តិ (Install AI)" នៅខាងលើស្ដាំដើម្បីដំឡើងដោយស្វ័យប្រវត្តិ។'
        );
      }
      throw new Error(errTxt || 'Whisper transcription failed.');
    }

    await clearTranscriptionCheckpointDir(request.videoPath).catch(() => {});

    const parsed = JSON.parse(pyRes.stdout) as {
      cues: Array<{
        id: string;
        index: number;
        startSec: number;
        endSec: number;
        sourceText: string;
        voice?: string;
        pitch?: number;
        speakerLabel?: string;
        detectedGender?: 'Male' | 'Female';
        detectedPitchHz?: number;
      }>;
    };

    const allCues: DubCue[] = parsed.cues.map((c, idx) => ({
      id: `${Date.now()}-${idx + 1}`,
      index: idx + 1,
      startSec: Number(c.startSec.toFixed(3)),
      endSec: Number(c.endSec.toFixed(3)),
      sourceText: c.sourceText,
      translatedText: '',
      voice: c.voice || defaultVoice,
      rate: 0,
      pitch: c.pitch ?? 0,
      speakerLabel: c.speakerLabel,
      detectedGender: c.detectedGender,
      detectedPitchHz: c.detectedPitchHz,
      status: 'idle',
    }));

    emitProgress?.({
      jobId: 'transcribe',
      stage: 'done',
      progress: 100,
      message: `Transcribed ${allCues.length} lines with AI speaker detection.`,
    });

    return allCues;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function detectSpeakers(
  request: DetectSpeakersRequest,
  defaultVoice: string,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<DubCue[]> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dub-spk-'));
  const wavPath = path.join(tempDir, 'speech.wav');
  const inputPath = path.join(tempDir, 'cues.json');

  try {
    emitProgress?.({
      jobId: 'detect-speakers',
      stage: 'extract',
      progress: 30,
      message: 'Analyzing character voices (Male / Female) & mouth timing...',
    });

    const ffRes = await runProcess(
      getFfmpegCmd(),
      ['-y', '-i', request.videoPath, '-vn', '-ac', '1', '-ar', '16000', wavPath],
      0
    );
    if (ffRes.code !== 0) {
      throw new Error(ffRes.stderr.trim() || 'Failed to extract audio.');
    }

    await fs.writeFile(
      inputPath,
      JSON.stringify({
        cues: request.cues,
        lipSyncAlign: request.lipSyncAlign !== false,
        defaultVoice,
      }),
      'utf-8'
    );

    const pyRes = await runProcess(
      getPythonCmd(),
      [
        getWorkerScriptPath(),
        'detect-speakers',
        '--audio',
        wavPath,
        '--input',
        inputPath,
      ],
      120000
    );
    if (pyRes.code !== 0) {
      throw new Error(pyRes.stderr.trim() || 'Speaker detection failed.');
    }

    const parsed = JSON.parse(pyRes.stdout) as { cues: DubCue[] };
    emitProgress?.({
      jobId: 'detect-speakers',
      stage: 'done',
      progress: 100,
      message: 'Speaker genders & mouth timing updated.',
    });
    return parsed.cues;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function translateCues(
  request: TranslateCuesRequest,
  settings: AppSettings,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<
  Array<{ id: string; translatedText: string; detectedGender?: 'Male' | 'Female' }>
> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dub-tl-'));
  const inputPath = path.join(tempDir, 'payload.json');

  try {
    emitProgress?.({
      jobId: 'translate',
      stage: 'translate',
      progress: 5,
      message: `កំពុងត្រៀមបកប្រែ ${request.cues.length} ជួរ (${request.engine})...`,
    });

    const payload = {
      cues: request.cues,
      sourceLang: request.sourceLang,
      targetLang: request.targetLang,
      engine: request.engine,
      customContext: request.customContext ?? '',
      lipSync: Boolean(request.lipSync),
      geminiApiKey: settings.geminiApiKey,
      geminiModel: settings.geminiModel,
      openaiApiKey: settings.openaiApiKey,
      openaiBaseUrl: settings.openaiBaseUrl,
      openaiModel: settings.openaiModel,
      translationServer: settings.translationServer ?? 'auto',
      chinaMirrorUrl: settings.chinaMirrorUrl ?? '',
    };

    await fs.writeFile(inputPath, JSON.stringify(payload), 'utf-8');
    const res = await runProcess(
      getPythonCmd(),
      [getWorkerScriptPath(), 'translate', '--input', inputPath],
      0,
      (line) => {
        if (!line.startsWith('PROGRESS:')) return;
        const body = line.slice(9);
        const sep = body.indexOf('|');
        const pct = Number(sep >= 0 ? body.slice(0, sep) : body);
        const msg = sep >= 0 ? body.slice(sep + 1).trim() : '';
        if (Number.isFinite(pct)) {
          emitProgress?.({
            jobId: 'translate',
            stage: 'translate',
            progress: Math.max(5, Math.min(99, pct)),
            message: msg || `កំពុងបកប្រែខ្មែរ... ${Math.round(pct)}%`,
          });
        }
      }
    );

    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || 'Translation failed.');
    }

    const parsed = JSON.parse(res.stdout) as {
      results: Array<{ id: string; translatedText: string }>;
    };
    emitProgress?.({
      jobId: 'translate',
      stage: 'done',
      progress: 100,
      message: `បកប្រែរួចរាល់ ${parsed.results.length} ជួរ!`,
    });
    return parsed.results;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

function buildAtempoFilter(ratio: number): string {
  const filters: string[] = [];
  let r = ratio;
  while (r > 2.0) {
    filters.push('atempo=2.0');
    r /= 2.0;
  }
  while (r < 0.5) {
    filters.push('atempo=0.5');
    r /= 0.5;
  }
  filters.push(`atempo=${r.toFixed(4)}`);
  return filters.join(',');
}

export async function isolateVideoBgm(
  videoPath: string,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<string> {
  const probe = await probeMedia(videoPath);
  if (!probe.hasAudio) {
    throw new Error('វីដេអូនេះមិនមាន Audio Track ដើមសម្រាប់បំបែក BGM ទេ!');
  }

  const stat = await fs.stat(videoPath);
  const bgmDir = path.join(os.tmpdir(), 'edge-tts-studio-bgm');
  await fs.mkdir(bgmDir, { recursive: true });
  const key = `${path.parse(videoPath).name}-${stat.size}-${Math.round(
    stat.mtimeMs
  )}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  const outMp3 = path.join(bgmDir, `${key}_bgm.mp3`);

  if (fsSync.existsSync(outMp3)) {
    return outMp3;
  }

  emitProgress?.({
    jobId: 'bgm',
    stage: 'isolate',
    progress: 40,
    message: 'កំពុងដកសំឡេងនិយាយដើម ទុកតែភ្លេង BGM...',
  });

  // Force stereo layout first so mono/surround source tracks never crash stereotools
  const vocalRemoveFilter =
    'aformat=channel_layouts=stereo,stereotools=mlev=0.05:slev=1.25,highpass=f=45,equalizer=f=1200:t=q:w=1.5:g=-6,equalizer=f=2800:t=q:w=1.8:g=-6';

  let ffRes = await runProcess(
    getFfmpegCmd(),
    ['-hide_banner', '-loglevel', 'error', '-y', '-i', videoPath, '-vn', '-af', vocalRemoveFilter, '-ac', '2', '-b:a', '160k', outMp3],
    0
  );
  if (ffRes.code !== 0) {
    // Safe fallback filter if source audio codec/layout rejects stereotools
    const fallbackFilter =
      'highpass=f=45,equalizer=f=1200:t=q:w=1.5:g=-10,equalizer=f=2800:t=q:w=1.8:g=-10';
    ffRes = await runProcess(
      getFfmpegCmd(),
      ['-hide_banner', '-loglevel', 'error', '-y', '-i', videoPath, '-vn', '-af', fallbackFilter, '-ac', '2', '-b:a', '160k', outMp3],
      0
    );
  }
  if (ffRes.code !== 0) {
    throw new Error(extractFfmpegErrorTail(ffRes.stderr, 'Failed to isolate BGM track.'));
  }

  emitProgress?.({
    jobId: 'bgm',
    stage: 'done',
    progress: 100,
    message: 'BGM track isolated (vocals removed).',
  });

  return outMp3;
}

export async function extractVoiceClone(
  request: ExtractVoiceCloneRequest
): Promise<ClonedVoiceProfile> {
  const cloneDir = path.join(os.tmpdir(), 'edge-tts-studio-clones');
  await fs.mkdir(cloneDir, { recursive: true });

  const id = `clone-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const refWav = path.join(cloneDir, `${id}.wav`);

  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  if (typeof request.startSec === 'number' && request.startSec > 0) {
    args.push('-ss', String(request.startSec));
  }
  args.push('-i', request.sourcePath);
  if (
    typeof request.endSec === 'number' &&
    typeof request.startSec === 'number' &&
    request.endSec > request.startSec
  ) {
    args.push('-t', String(Math.min(12, request.endSec - request.startSec)));
  } else {
    args.push('-t', '12');
  }
  args.push(
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-af',
    'highpass=f=75,lowpass=f=7500,silenceremove=start_periods=1:start_duration=0:start_threshold=-40dB,loudnorm=I=-18:TP=-2',
    refWav
  );

  const ffRes = await runProcess(getFfmpegCmd(), args, 60000);
  if (ffRes.code !== 0) {
    throw new Error(
      extractFfmpegErrorTail(ffRes.stderr, 'Failed to extract voice clip.')
    );
  }

  const pyRes = await runProcess(
    getPythonCmd(),
    [getWorkerScriptPath(), 'analyze-voice-ref', '--audio', refWav],
    30000
  );
  if (pyRes.code !== 0) {
    throw new Error(pyRes.stderr.trim() || 'Failed to analyze actor voice.');
  }

  const analyzed = JSON.parse(pyRes.stdout) as {
    pitchHz: number;
    gender: 'Male' | 'Female';
    baseEdgeVoice: string;
    pitchOffsetHz: number;
    formantShift: number;
    warmthDb: number;
    presenceDb?: number;
    rateOffset: number;
    humanize?: boolean;
  };

  return {
    id,
    name:
      request.name?.trim() ||
      `Clone ${analyzed.gender === 'Female' ? 'ស្រី' : 'ប្រុស'} (${Math.round(
        analyzed.pitchHz
      )}Hz)`,
    gender: analyzed.gender,
    baseEdgeVoice: analyzed.baseEdgeVoice,
    pitchHz: analyzed.pitchHz,
    pitchOffsetHz: analyzed.pitchOffsetHz,
    formantShift: analyzed.formantShift,
    warmthDb: analyzed.warmthDb,
    presenceDb: analyzed.presenceDb ?? 0,
    rateOffset: analyzed.rateOffset,
    humanize: analyzed.humanize ?? true,
    refAudioPath: refWav,
    sourceLabel: path.basename(request.sourcePath),
    createdAt: new Date().toISOString(),
  };
}

export async function autoCloneCharacters(
  videoPath: string,
  cues: DubCue[],
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<{ profiles: ClonedVoiceProfile[]; cues: DubCue[] }> {
  const byLabel = new Map<string, DubCue[]>();
  for (const cue of cues) {
    const label =
      cue.speakerLabel ||
      (cue.detectedGender === 'Female' || cue.voice.includes('Sreymom')
        ? 'ស្រី ១'
        : 'ប្រុស ១');
    const arr = byLabel.get(label) ?? [];
    arr.push(cue);
    byLabel.set(label, arr);
  }

  const profiles: ClonedVoiceProfile[] = [];
  const labelToProfile = new Map<string, ClonedVoiceProfile>();
  // Sort speakers by dialogue count descending so Lead Hero / Heroine come first
  const labels = Array.from(byLabel.keys()).sort(
    (a, b) => (byLabel.get(b)?.length ?? 0) - (byLabel.get(a)?.length ?? 0)
  );
  let maleIdx = 0;
  let femaleIdx = 0;

  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    const group = byLabel.get(label) ?? [];
    // Pick cleanest mid-length line (1.4s..7s) as reference actor sample
    const best =
      group
        .slice()
        .sort((a, b) => {
          const da = a.endSec - a.startSec;
          const db = b.endSec - b.startSec;
          const scoreA = da >= 1.4 && da <= 7 ? da : 0.1;
          const scoreB = db >= 1.4 && db <= 7 ? db : 0.1;
          return scoreB - scoreA;
        })[0] ?? group[0];

    if (!best) continue;
    const isFemaleGuess =
      best.detectedGender === 'Female' ||
      best.voice.includes('Sreymom') ||
      label.includes('ស្រី');
    const roleName = isFemaleGuess
      ? femaleIdx++ === 0
        ? 'តួឯកស្រី'
        : femaleIdx === 2
          ? 'តួរងស្រី'
          : 'តួអាក្រក់ (ស្រី)'
      : maleIdx++ === 0
        ? 'តួឯកប្រុស'
        : maleIdx === 2
          ? 'តួរងប្រុស'
          : 'តួអាក្រក់ (ប្រុស)';

    emitProgress?.({
      jobId: 'auto-clone',
      stage: 'clone',
      progress: Math.round(((i + 0.5) / Math.max(1, labels.length)) * 100),
      message: `Cloning actor voice "${roleName}" from video...`,
    });

    const profile = await extractVoiceClone({
      sourcePath: videoPath,
      startSec: best.startSec,
      endSec: best.endSec,
      name: roleName,
    });
    profiles.push(profile);
    labelToProfile.set(label, profile);
  }

  const updatedCues = cues.map((cue) => {
    const label =
      cue.speakerLabel ||
      (cue.detectedGender === 'Female' || cue.voice.includes('Sreymom')
        ? 'ស្រី ១'
        : 'ប្រុស ១');
    const profile = labelToProfile.get(label);
    if (!profile) return cue;
    return {
      ...cue,
      cloneProfileId: profile.id,
      voice: profile.baseEdgeVoice,
      pitch: profile.pitchOffsetHz,
      speakerLabel: profile.name,
    };
  });

  emitProgress?.({
    jobId: 'auto-clone',
    stage: 'done',
    progress: 100,
    message: `Cloned ${profiles.length} character voice(s) from video.`,
  });

  return { profiles, cues: updatedCues };
}

async function fitCueAudioTiming(
  cue: DubCue,
  rawMp3: string,
  finalMp3: string,
  autoFit: boolean,
  lipSyncStrict = false,
  maxDurationSec?: number,
  maxTempo = 1.42,
  cloneProfile?: ClonedVoiceProfile
): Promise<DubCue> {
  // 1) Gently trim only true leading/trailing digital dead air (-48dB + keep breath margin & smooth fade so Khmer tails never clip)
  const trimmedOnlyMp3 = `${rawMp3}.trimonly.mp3`;
  const morphedMp3 = `${rawMp3}.morph.mp3`;
  const activeProfile = cloneProfile ?? resolvePersonaProfile(cue.voice);

  let workingMp3 = rawMp3;
  const trimRes = await runProcess(
    getFfmpegCmd(),
    [
      '-y',
      '-i',
      rawMp3,
      '-filter:a',
      'silenceremove=start_periods=1:start_duration=0.015:start_threshold=-48dB:start_silence=0.025:detection=peak,areverse,silenceremove=start_periods=1:start_duration=0.015:start_threshold=-48dB:start_silence=0.055:detection=peak,afade=t=in:st=0:d=0.020,areverse,afade=t=in:st=0:d=0.012,apad=pad_dur=0.040',
      '-vn',
      trimmedOnlyMp3,
    ],
    20000
  );
  if (trimRes.code === 0 && fsSync.existsSync(trimmedOnlyMp3)) {
    const trimmedProbe = await probeMedia(trimmedOnlyMp3).catch(() => null);
    if (trimmedProbe && trimmedProbe.durationSec > 0.15) {
      await fs.rm(rawMp3, { force: true });
      workingMp3 = trimmedOnlyMp3;
    } else {
      await fs.rm(trimmedOnlyMp3, { force: true });
    }
  }

  // 2) Apply Cloned Voice / Persona Timbre cleanly (avoid robotic double pitch-shifting!)
  if (activeProfile) {
    const morphFilters: string[] = [];
    // Only apply gentle formant shift for non-cloned personas; cloned voices use clean 24kHz spectral transfer below
    if (!cloneProfile) {
      const baseHz = activeProfile.gender === 'Male' ? 125 : 215;
      const pitchFactor = Math.max(
        0.92,
        Math.min(1.08, 1 + (activeProfile.pitchOffsetHz || 0) / baseHz)
      );
      const timbreFactor = Math.max(
        0.93,
        Math.min(1.07, (activeProfile.formantShift + pitchFactor) / 2)
      );
      if (Math.abs(timbreFactor - 1.0) > 0.015) {
        const inv = 1.0 / timbreFactor;
        morphFilters.push(
          `aresample=44100,asetrate=44100*${timbreFactor.toFixed(4)},aresample=44100,${buildAtempoFilter(inv)}`
        );
      }
    }
    if (Math.abs(activeProfile.warmthDb) >= 0.4) {
      const warm = Math.max(-3.2, Math.min(3.2, activeProfile.warmthDb));
      morphFilters.push(
        `equalizer=f=185:t=q:w=1.2:g=${warm.toFixed(1)}`
      );
    }
    if (Math.abs(activeProfile.presenceDb ?? 0) >= 0.4) {
      const pres = Math.max(-2.8, Math.min(2.8, activeProfile.presenceDb ?? 0));
      morphFilters.push(
        `equalizer=f=3100:t=q:w=1.3:g=${pres.toFixed(1)}`
      );
    }
    if (activeProfile.humanize !== false) {
      morphFilters.push(
        'highpass=f=78,acompressor=threshold=-21dB:ratio=2.4:attack=12:release=140:makeup=2.2,alimiter=limit=0.95'
      );
    }
    if (morphFilters.length > 0) {
      const morphRes = await runProcess(
        getFfmpegCmd(),
        ['-y', '-i', workingMp3, '-filter:a', morphFilters.join(','), '-vn', morphedMp3],
        25000
      );
      if (morphRes.code === 0 && fsSync.existsSync(morphedMp3)) {
        await fs.rm(workingMp3, { force: true });
        workingMp3 = morphedMp3;
      } else {
        await fs.rm(morphedMp3, { force: true });
      }
    }
  }

  // 3) Real Spectral-Envelope / External Neural Voice Conversion for Cloned Profiles
  if (cloneProfile && cloneProfile.refAudioPath && fsSync.existsSync(cloneProfile.refAudioPath)) {
    let usedExternalVc = false;
    try {
      const settings = await loadSettings().catch(() => null);
      const vcUrl = settings?.voiceCloneApiUrl?.trim();
      if (vcUrl) {
        const [srcB64, refB64] = await Promise.all([
          fs.readFile(workingMp3).then((b) => b.toString('base64')),
          fs.readFile(cloneProfile.refAudioPath).then((b) => b.toString('base64')),
        ]);
        const resp = await fetch(vcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: (cue.translatedText || cue.sourceText).trim(),
            sourceAudioBase64: srcB64,
            refAudioBase64: refB64,
            profileName: cloneProfile.name,
            gender: cloneProfile.gender,
          }),
        });
        if (resp.ok) {
          const ct = resp.headers.get('content-type') || '';
          const extOut = `${rawMp3}.extvc.mp3`;
          if (ct.includes('application/json')) {
            const j = (await resp.json()) as { audioBase64?: string };
            if (j.audioBase64) {
              await fs.writeFile(extOut, Buffer.from(j.audioBase64, 'base64'));
              await fs.rm(workingMp3, { force: true });
              workingMp3 = extOut;
              usedExternalVc = true;
            }
          } else {
            const arr = Buffer.from(await resp.arrayBuffer());
            if (arr.length > 400) {
              await fs.writeFile(extOut, arr);
              await fs.rm(workingMp3, { force: true });
              workingMp3 = extOut;
              usedExternalVc = true;
            }
          }
        }
      }
    } catch {
      // Fallback cleanly to built-in spectral vocal-tract conversion below
    }

    if (!usedExternalVc) {
      let refWav = cloneProfile.refAudioPath;
      if (!refWav.toLowerCase().endsWith('.wav')) {
        const convRef = `${refWav}.24k.wav`;
        if (!fsSync.existsSync(convRef)) {
          await runProcess(
            getFfmpegCmd(),
            ['-y', '-i', refWav, '-vn', '-ac', '1', '-ar', '24000', convRef],
            20000
          ).catch(() => undefined);
        }
        if (fsSync.existsSync(convRef)) refWav = convRef;
      }

      if (fsSync.existsSync(refWav)) {
        const srcWav = `${rawMp3}.src24k.wav`;
        const vcWav = `${rawMp3}.vc24k.wav`;
        const vcMp3 = `${rawMp3}.vc.mp3`;
        const toWav = await runProcess(
          getFfmpegCmd(),
          ['-y', '-i', workingMp3, '-vn', '-ac', '1', '-ar', '24000', srcWav],
          20000
        );
        if (toWav.code === 0 && fsSync.existsSync(srcWav)) {
          const cvRes = await runProcess(
            getPythonCmd(),
            [
              getWorkerScriptPath(),
              'convert-voice-timbre',
              '--src',
              srcWav,
              '--ref',
              refWav,
              '--out',
              vcWav,
              '--strength',
              '0.56',
            ],
            25000
          );
          if (cvRes.code === 0 && fsSync.existsSync(vcWav)) {
            const toMp3 = await runProcess(
              getFfmpegCmd(),
              ['-y', '-i', vcWav, '-b:a', '128k', vcMp3],
              20000
            );
            if (toMp3.code === 0 && fsSync.existsSync(vcMp3)) {
              await fs.rm(workingMp3, { force: true });
              workingMp3 = vcMp3;
            }
          }
        }
        await fs.rm(srcWav, { force: true }).catch(() => undefined);
        await fs.rm(vcWav, { force: true }).catch(() => undefined);
      }
    }
  }

  const info = await probeMedia(workingMp3);
  const rawSlot = Math.max(0.45, cue.endSec - cue.startSec);
  const slotDuration = maxDurationSec
    ? Math.max(0.45, Math.min(rawSlot, maxDurationSec))
    : rawSlot;

  let appliedTempo = 1.0;
  let finalDuration = info.durationSec;

  // Smooth pitch-preserving tempo compression ensures every Khmer word completes cleanly with zero mid-word cutoff
  const safeMaxTempo = Math.min(1.5, Math.max(1.15, maxTempo));
  if (autoFit && info.durationSec > slotDuration + 0.06) {
    appliedTempo = Math.min(safeMaxTempo, info.durationSec / slotDuration);
  } else if (
    lipSyncStrict &&
    info.durationSec < slotDuration - 0.18 &&
    info.durationSec / slotDuration >= 0.78
  ) {
    appliedTempo = Math.max(0.9, info.durationSec / slotDuration);
  }

  if (Math.abs(appliedTempo - 1.0) > 0.03) {
    const tempoFilter = `${buildAtempoFilter(appliedTempo)},apad=pad_dur=0.035`;
    const ffRes = await runProcess(
      getFfmpegCmd(),
      ['-y', '-i', workingMp3, '-filter:a', tempoFilter, '-vn', finalMp3],
      30000
    );
    if (ffRes.code === 0 && fsSync.existsSync(finalMp3)) {
      await fs.rm(workingMp3, { force: true });
      const fittedInfo = await probeMedia(finalMp3).catch(() => null);
      finalDuration =
        fittedInfo?.durationSec && fittedInfo.durationSec > 0
          ? fittedInfo.durationSec
          : Math.max(0.3, info.durationSec / appliedTempo);
    } else {
      await fs.rename(workingMp3, finalMp3);
      appliedTempo = 1.0;
    }
  } else {
    await fs.rename(workingMp3, finalMp3);
  }

  return {
    ...cue,
    audioPath: finalMp3,
    audioDurationSec: finalDuration,
    appliedTempo: Number(appliedTempo.toFixed(2)),
    status: 'ready',
    error: undefined,
  };
}

function computeLipSyncRateBoost(
  cue: DubCue,
  nextCueStartSec: number | undefined,
  lipSyncStrict: boolean
): number {
  if (!lipSyncStrict) return 0;
  const text = (cue.translatedText || cue.sourceText).trim();
  if (!text) return 0;
  const rawSlot = Math.max(0.35, cue.endSec - cue.startSec);
  const slot =
    nextCueStartSec !== undefined
      ? Math.max(0.35, Math.min(rawSlot, nextCueStartSec - cue.startSec - 0.04))
      : rawSlot;
  // Mild pre-boost (<= +16%) avoids stacking with post-FFmpeg atempo so Khmer words stay crystal clear
  const estNaturalSec = Math.max(0.45, text.length / 12.2);
  const ratio = estNaturalSec / slot;
  if (ratio <= 1.1) return 0;
  return Math.min(16, Math.max(4, Math.round((ratio - 1.05) * 40)));
}

export async function synthesizeCue(
  request: SynthesizeCueRequest
): Promise<DubCue> {
  const {
    cue,
    autoFit,
    lipSyncStrict = false,
    maxDurationSec,
    maxTempo = lipSyncStrict ? 1.45 : 1.38,
    cloneProfile,
  } = request;
  const textToSpeak = (cue.translatedText || cue.sourceText).trim();
  if (!textToSpeak) {
    return { ...cue, status: 'error', error: 'Empty line text' };
  }

  const cacheDir = getCueCacheDir();
  await fs.mkdir(cacheDir, { recursive: true });

  const safeId = cue.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const rawMp3 = path.join(cacheDir, `${safeId}-raw.mp3`);
  const finalMp3 = path.join(cacheDir, `${safeId}-${Date.now()}.mp3`);
  const activeProfile = cloneProfile ?? resolvePersonaProfile(cue.voice);
  const lipBoost = computeLipSyncRateBoost(
    cue,
    maxDurationSec ? cue.startSec + maxDurationSec : undefined,
    lipSyncStrict
  );

  await synthesizeToFile({
    text: textToSpeak,
    voice: activeProfile ? activeProfile.baseEdgeVoice : cue.voice,
    rate: Math.max(-45, Math.min(75, cue.rate + (activeProfile?.rateOffset ?? 0) + lipBoost)),
    // Clamp Edge TTS pitch to a human range so dialogue sounds warm & natural rather than distorted
    pitch: Math.max(-10, Math.min(10, cue.pitch)),
    volume: 0,
    mp3OutPath: rawMp3,
  });

  return fitCueAudioTiming(
    cue,
    rawMp3,
    finalMp3,
    autoFit,
    lipSyncStrict,
    maxDurationSec,
    maxTempo,
    activeProfile
  );
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, items.length)) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

export async function synthesizeCuesBatch(
  cues: DubCue[],
  autoFit: boolean,
  lipSyncStrict = false,
  emitProgress?: (evt: DubProgressEvent) => void,
  cloneProfiles: ClonedVoiceProfile[] = []
): Promise<DubCue[]> {
  if (cues.length === 0) return [];

  const profileMap = new Map(cloneProfiles.map((p) => [p.id, p]));
  const cacheDir = getCueCacheDir();
  await fs.mkdir(cacheDir, { recursive: true });

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dub-batch-tts-'));
  const CHUNK_SIZE = 120;
  const allUpdated: DubCue[] = [];

  try {
    for (let start = 0; start < cues.length; start += CHUNK_SIZE) {
      const slice = cues.slice(start, start + CHUNK_SIZE);
      const basePct = 5 + (start / cues.length) * 90;
      const spanPct = (slice.length / cues.length) * 90;
      emitProgress?.({
        jobId: 'tts-batch',
        stage: 'tts',
        progress: Math.min(95, Math.round(basePct)),
        message: `កំពុងបង្កើតសំឡេងខ្មែរ (${Math.min(
          start + slice.length,
          cues.length
        )}/${cues.length} ជួរ)...`,
      });

      const items = slice
        .map((cue, localIdx) => {
          const text = (cue.translatedText || cue.sourceText).trim();
          const safeId = cue.id.replace(/[^a-zA-Z0-9_-]/g, '_');
          const profile =
            (cue.cloneProfileId
              ? profileMap.get(cue.cloneProfileId)
              : undefined) ?? resolvePersonaProfile(cue.voice);
          const nextCue = cues[start + localIdx + 1];
          const lipBoost = computeLipSyncRateBoost(
            cue,
            nextCue?.startSec,
            lipSyncStrict
          );
          const totalRate = Math.max(
            -45,
            Math.min(75, cue.rate + (profile?.rateOffset ?? 0) + lipBoost)
          );
          return {
            id: cue.id,
            text,
            voice: profile ? profile.baseEdgeVoice : cue.voice,
            rate: formatSignedValue(totalRate, '%'),
            pitch: formatSignedValue(cue.pitch, 'Hz'),
            volume: '+0%',
            mp3Path: path.join(cacheDir, `${safeId}-raw-${Date.now()}.mp3`),
          };
        })
        .filter((it) => it.text.length > 0);

      const resultMap = new Map<
        string,
        { id: string; ok: boolean; mp3Path: string | null; error: string | null }
      >();

      if (items.length > 0) {
        const inputPath = path.join(tempDir, `batch_${start}.json`);
        await fs.writeFile(inputPath, JSON.stringify({ items }), 'utf-8');
        const res = await runProcess(
          getPythonCmd(),
          [getWorkerScriptPath(), 'synthesize-batch', '--input', inputPath],
          300000,
          (line) => {
            if (!line.startsWith('PROGRESS:')) return;
            const body = line.slice(9);
            const sep = body.indexOf('|');
            const subPct = Number(sep >= 0 ? body.slice(0, sep) : body);
            if (Number.isFinite(subPct)) {
              const overall = Math.min(
                97,
                Math.round(basePct + (subPct / 100) * spanPct * 0.7)
              );
              const doneEstimate = Math.min(
                cues.length,
                start + Math.round((subPct / 100) * slice.length)
              );
              emitProgress?.({
                jobId: 'tts-batch',
                stage: 'tts',
                progress: overall,
                message: `កំពុងបង្កើតសំឡេងខ្មែរ (${doneEstimate}/${cues.length} ជួរ) • ${overall}%`,
              });
            }
          }
        );

        if (res.code !== 0) {
          throw new Error(
            res.stderr.trim() || 'Batch Edge TTS synthesis failed.'
          );
        }

        const parsed = JSON.parse(res.stdout) as {
          results: Array<{
            id: string;
            ok: boolean;
            mp3Path: string | null;
            error: string | null;
          }>;
        };
        for (const r of parsed.results) {
          resultMap.set(r.id, r);
        }
      }

      const fittedSlice = await mapWithConcurrency(
        slice,
        12,
        async (cue, localIdx) => {
          const r = resultMap.get(cue.id);
          if (!r || !r.ok || !r.mp3Path || !fsSync.existsSync(r.mp3Path)) {
            return {
              ...cue,
              status: 'error' as const,
              error: r?.error ?? 'No speakable text',
            };
          }
          const globalIdx = start + localIdx;
          const nextCue = cues[globalIdx + 1];
          const maxDur = nextCue
            ? Math.max(0.4, nextCue.startSec - cue.startSec - 0.04)
            : undefined;
          const safeId = cue.id.replace(/[^a-zA-Z0-9_-]/g, '_');
          const finalMp3 = path.join(cacheDir, `${safeId}-${Date.now()}.mp3`);
          const profile =
            (cue.cloneProfileId
              ? profileMap.get(cue.cloneProfileId)
              : undefined) ?? resolvePersonaProfile(cue.voice);
          const fitted = await fitCueAudioTiming(
            cue,
            r.mp3Path,
            finalMp3,
            autoFit,
            lipSyncStrict,
            maxDur,
            lipSyncStrict ? 1.45 : 1.38,
            profile
          );
          if (localIdx === slice.length - 1 || (localIdx + 1) % 3 === 0) {
            const pct = Math.min(
              99,
              Math.round(basePct + spanPct * (0.7 + ((localIdx + 1) / slice.length) * 0.3))
            );
            emitProgress?.({
              jobId: 'tts-batch',
              stage: 'tts',
              progress: pct,
              message: `កំពុងតម្រឹមសំឡេងខ្មែរ (${Math.min(
                cues.length,
                start + localIdx + 1
              )}/${cues.length} ជួរ) • ${pct}%`,
            });
          }
          return fitted;
        }
      );

      allUpdated.push(...fittedSlice);
    }

    const aligned = await verifyAndAlignDubCues(allUpdated);

    emitProgress?.({
      jobId: 'tts-batch',
      stage: 'done',
      progress: 100,
      message: `Completed ${aligned.length} voice lines (synced audio + subtitles).`,
    });

    return aligned;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

/**
 * Verifies audio durations vs subtitle slots, eliminates duplicate/overlapping dialogue lines,
 * and keeps Khmer voice start/end timestamps synchronized with burned subtitles and timeline clips.
 */
export async function verifyAndAlignDubCues(cues: DubCue[]): Promise<DubCue[]> {
  if (cues.length === 0) return [];
  const MIN_GAP_SEC = 0.065;
  const sorted = [...cues].sort((a, b) => a.startSec - b.startSec);
  const seenIds = new Set<string>();
  const deduped: DubCue[] = [];

  for (const cue of sorted) {
    if (seenIds.has(cue.id)) continue;
    const prev = deduped[deduped.length - 1];
    const curTxt = (cue.translatedText || cue.sourceText).trim();
    const prevTxt = prev ? (prev.translatedText || prev.sourceText).trim() : '';
    if (
      prev &&
      curTxt &&
      prevTxt === curTxt &&
      Math.abs(prev.startSec - cue.startSec) < 0.25
    ) {
      continue;
    }
    seenIds.add(cue.id);
    deduped.push(cue);
  }

  const out: DubCue[] = [];
  let prevEndSec = -1;
  for (let i = 0; i < deduped.length; i++) {
    const cue = deduped[i];
    let durSec = cue.audioDurationSec ?? 0;
    if (durSec <= 0 && cue.audioPath && fsSync.existsSync(cue.audioPath)) {
      const probed = await probeMedia(cue.audioPath).catch(() => null);
      if (probed?.durationSec && probed.durationSec > 0) {
        durSec = probed.durationSec;
      }
    }
    const rawStart = Math.max(0, cue.startSec);
    const safeStart =
      prevEndSec >= 0 ? Math.max(rawStart, prevEndSec + MIN_GAP_SEC) : rawStart;
    const effectiveDur = durSec > 0 ? durSec : Math.max(0.4, cue.endSec - rawStart);
    const actualAudioEnd = safeStart + effectiveDur;
    const safeEnd = Math.max(
      cue.endSec + (safeStart - rawStart),
      actualAudioEnd
    );

    const updated: DubCue = {
      ...cue,
      index: i + 1,
      startSec: Number(safeStart.toFixed(3)),
      endSec: Number(safeEnd.toFixed(3)),
      ...(durSec > 0 ? { audioDurationSec: Number(durSec.toFixed(3)) } : {}),
    };
    out.push(updated);
    prevEndSec = actualAudioEnd;
  }
  return out;
}

export async function saveTempPngAsset(
  dataUrl: string,
  prefix = 'asset'
): Promise<string> {
  const dir = path.join(os.tmpdir(), 'bunyim-assets');
  await fs.mkdir(dir, { recursive: true });
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'asset';
  const outPath = path.join(dir, `${safePrefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}.png`);
  const base64Body = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  await fs.writeFile(outPath, Buffer.from(base64Body, 'base64'));
  return outPath;
}

function formatAssTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function hexToAssWithAlpha(hex: string, opacityPct = 100): string {
  const clean = hex.replace('#', '').padEnd(6, 'F').slice(0, 6);
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  // ASS alpha: 00 = opaque, FF = transparent
  const alphaByte = Math.round(
    (1 - Math.max(0, Math.min(100, opacityPct)) / 100) * 255
  );
  const alphaHex = alphaByte.toString(16).padStart(2, '0').toUpperCase();
  return `&H${alphaHex}${b}${g}${r}`;
}

async function writeAssSubtitlesFile(
  outPath: string,
  cues: DubCue[],
  width: number,
  height: number,
  fontSize: number,
  colorHex: string,
  marginBottom: number,
  style?: SubtitleStyleConfig
): Promise<void> {
  const fontName = style?.fontFamily || 'Khmer OS Siemreap';
  const finalSize = style?.fontSize ?? fontSize;
  const primaryCol = hexToAssWithAlpha(style?.primaryColor ?? colorHex, 100);
  const outlineCol = hexToAssWithAlpha(style?.outlineColor ?? '#000000', 100);
  const backCol = hexToAssWithAlpha(
    style?.backColor ?? '#000000',
    style?.backOpacity ?? 55
  );
  const outlineW = style?.outlineWidth ?? 2.5;
  const shadowD = style?.shadowDepth ?? 1;
  const boldFlag = style?.bold ? -1 : 0;
  const borderStyle = (style?.backOpacity ?? 0) > 65 ? 3 : 1;
  const finalMarginV = style?.marginBottom ?? marginBottom;

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${fontName},${finalSize},${primaryCol},&H000000FF,${outlineCol},${backCol},${boldFlag},0,0,0,100,100,0,0,${borderStyle},${outlineW},${shadowD},2,24,24,${finalMarginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const lines = cues
    .filter((c) => (c.translatedText || c.sourceText).trim().length > 0)
    .map((c) => {
      const txt = (c.translatedText || c.sourceText)
        .replace(/\r?\n/g, '\\N')
        .trim();
      return `Dialogue: 0,${formatAssTime(c.startSec)},${formatAssTime(c.endSec)},Default,,0,0,0,,${txt}`;
    });

  await fs.writeFile(outPath, [...header, ...lines].join('\n'), 'utf-8');
}

function extractFfmpegErrorTail(stderr: string, fallback: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return fallback;
  return lines.slice(-14).join('\n').slice(-1400);
}

async function pruneStaleTempExports(): Promise<void> {
  try {
    const tmp = os.tmpdir();
    const entries = await fs.readdir(tmp);
    const cutoff = Date.now() - 2 * 3600 * 1000;
    for (const name of entries) {
      if (
        name.startsWith('bunyim-export-') ||
        name.startsWith('dub-export-') ||
        name.startsWith('dub-batch-tts-')
      ) {
        const p = path.join(tmp, name);
        const st = await fs.stat(p).catch(() => null);
        if (st && st.mtimeMs < cutoff) {
          await fs.rm(p, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

async function createExportTempDir(_outputPath: string): Promise<string> {
  await pruneStaleTempExports();
  return fs.mkdtemp(path.join(os.tmpdir(), 'bunyim-export-'));
}

async function buildHierarchicalDubStem(
  readyCues: DubCue[],
  tempDir: string,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<string | null> {
  if (readyCues.length === 0) return null;

  const syncedCues = await verifyAndAlignDubCues(readyCues);
  const scheduled = syncedCues
    .filter((cue) => cue.audioPath && fsSync.existsSync(cue.audioPath))
    .map((cue) => ({
      cue,
      startMs: Math.max(0, Math.round(cue.startSec * 1000)),
    }));
  if (scheduled.length === 0) return null;

  const STEM_BATCH = 70;
  const stemEntries: Array<{ file: string; offsetMs: number }> = [];

  for (let start = 0; start < scheduled.length; start += STEM_BATCH) {
    const slice = scheduled.slice(start, start + STEM_BATCH);
    const stemOut = path.join(tempDir, `stem_${start}.m4a`);
    const filterFile = path.join(tempDir, `stem_${start}.txt`);
    const batchOffsetMs = Math.max(0, slice[0].startMs);

    const args = ['-y'];
    const labels: string[] = [];
    const filters: string[] = [];

    slice.forEach((entry, idx) => {
      if (!entry.cue.audioPath) return;
      args.push('-i', entry.cue.audioPath);
      const delayMs = Math.max(0, entry.startMs - batchOffsetMs);
      const lbl = `c${idx}`;
      filters.push(
        `[${idx}:a]adelay=${delayMs}|${delayMs},aresample=44100[${lbl}]`
      );
      labels.push(`[${lbl}]`);
    });

    if (labels.length === 0) continue;

    if (labels.length === 1) {
      filters.push(`${labels[0]}aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[out]`);
    } else {
      filters.push(
        `${labels.join('')}amix=inputs=${
          labels.length
        }:duration=longest:normalize=0,alimiter=limit=0.95,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[out]`
      );
    }

    await fs.writeFile(filterFile, filters.join(';\n'), 'utf-8');
    args.push(
      '-filter_complex_script',
      filterFile,
      '-map',
      '[out]',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-ac',
      '2',
      stemOut
    );

    emitProgress?.({
      jobId: 'export',
      stage: 'mix-stems',
      progress: 20 + Math.round((start / scheduled.length) * 25),
      message: `Mixing Khmer voice stems (${Math.min(
        start + slice.length,
        scheduled.length
      )}/${scheduled.length})...`,
    });

    const res = await runProcess(getFfmpegCmd(), args, 0);
    if (res.code !== 0) {
      throw new Error(
        extractFfmpegErrorTail(res.stderr, 'Failed to mix dubbed audio stem.')
      );
    }
    stemEntries.push({ file: stemOut, offsetMs: batchOffsetMs });
  }

  if (stemEntries.length === 0) return null;

  // Merge stems hierarchically in small groups and remove consumed stems immediately
  let currentLevel = stemEntries;
  let round = 0;
  while (currentLevel.length > 1 || (currentLevel.length === 1 && currentLevel[0].offsetMs > 0 && round === 0)) {
    const nextLevel: Array<{ file: string; offsetMs: number }> = [];
    const MERGE_GROUP = 12;
    for (let i = 0; i < currentLevel.length; i += MERGE_GROUP) {
      const group = currentLevel.slice(i, i + MERGE_GROUP);
      if (
        group.length === 1 &&
        (group[0].offsetMs === 0 || i > 0 || round > 0)
      ) {
        nextLevel.push(group[0]);
        continue;
      }
      const groupOffsetMs = Math.min(...group.map((g) => g.offsetMs));
      const mergedOut = path.join(tempDir, `merged_r${round}_${i}.m4a`);
      const mergeFilterFile = path.join(tempDir, `merge_r${round}_${i}.txt`);
      const mergeArgs = ['-y'];
      const mergeLabels: string[] = [];
      const mergeFilters: string[] = [];

      group.forEach((g, idx) => {
        mergeArgs.push('-i', g.file);
        const baseSubtract = i === 0 && round === 0 ? 0 : groupOffsetMs;
        const relDelay = Math.max(0, g.offsetMs - baseSubtract);
        const lbl = `s${idx}`;
        if (relDelay > 0) {
          mergeFilters.push(`[${idx}:a]adelay=${relDelay}|${relDelay},aresample=44100[${lbl}]`);
        } else {
          mergeFilters.push(`[${idx}:a]aresample=44100[${lbl}]`);
        }
        mergeLabels.push(`[${lbl}]`);
      });

      const effectiveOffset = i === 0 && round === 0 ? 0 : groupOffsetMs;
      if (mergeLabels.length === 1) {
        mergeFilters.push(
          `${mergeLabels[0]}aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[out]`
        );
      } else {
        mergeFilters.push(
          `${mergeLabels.join('')}amix=inputs=${
            mergeLabels.length
          }:duration=longest:normalize=0,alimiter=limit=0.95,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[out]`
        );
      }

      await fs.writeFile(mergeFilterFile, mergeFilters.join(';\n'), 'utf-8');
      mergeArgs.push(
        '-filter_complex_script',
        mergeFilterFile,
        '-map',
        '[out]',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-ac',
        '2',
        mergedOut
      );

      const mergeRes = await runProcess(getFfmpegCmd(), mergeArgs, 0);
      if (mergeRes.code !== 0) {
        throw new Error(
          extractFfmpegErrorTail(mergeRes.stderr, 'Failed to merge audio stems.')
        );
      }
      for (const g of group) {
        await fs.rm(g.file, { force: true }).catch(() => undefined);
      }
      nextLevel.push({ file: mergedOut, offsetMs: effectiveOffset });
    }
    currentLevel = nextLevel;
    round++;
    if (currentLevel.length === 1 && currentLevel[0].offsetMs === 0) break;
  }

  return currentLevel[0]?.file ?? null;
}

function resolveTargetDimensions(
  origW: number,
  origH: number,
  aspectRatio: VideoOverlaySettings['aspectRatio'],
  resolution: VideoOverlaySettings['renderResolution']
): { width: number; height: number; forceScale: boolean } {
  const shortSideMap: Record<string, number> = {
    '480p': 480,
    '720p': 720,
    '1080p': 1080,
    '4k': 2160,
  };
  const targetShort =
    resolution && resolution !== 'original' ? shortSideMap[resolution] : 0;

  if (aspectRatio === 'original') {
    if (!targetShort) {
      return { width: origW, height: origH, forceScale: false };
    }
    const isPortrait = origH > origW;
    if (isPortrait) {
      const w = targetShort;
      const h = Math.round((origH / origW) * w / 2) * 2;
      return { width: w, height: h, forceScale: true };
    } else {
      const h = targetShort;
      const w = Math.round((origW / origH) * h / 2) * 2;
      return { width: w, height: h, forceScale: true };
    }
  }

  const baseShort = targetShort || 1080;
  if (aspectRatio === '9:16') {
    return {
      width: baseShort,
      height: Math.round((baseShort * 16) / 9 / 2) * 2,
      forceScale: true,
    };
  }
  if (aspectRatio === '16:9') {
    return {
      width: Math.round((baseShort * 16) / 9 / 2) * 2,
      height: baseShort,
      forceScale: true,
    };
  }
  if (aspectRatio === '4:5') {
    return {
      width: baseShort,
      height: Math.round((baseShort * 5) / 4 / 2) * 2,
      forceScale: true,
    };
  }
  // 1:1
  return { width: baseShort, height: baseShort, forceScale: true };
}

type HardwareH264Encoder = 'h264_nvenc' | 'h264_qsv' | 'h264_amf' | null;
let cachedHwEncoder: HardwareH264Encoder | undefined = undefined;

async function detectHardwareH264Encoder(): Promise<HardwareH264Encoder> {
  if (cachedHwEncoder !== undefined) return cachedHwEncoder;
  for (const codec of ['h264_nvenc', 'h264_qsv', 'h264_amf'] as const) {
    try {
      const res = await runProcess(
        getFfmpegCmd(),
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=160x120:d=0.2',
          '-c:v',
          codec,
          '-f',
          'null',
          '-',
        ],
        6000
      );
      if (res.code === 0) {
        cachedHwEncoder = codec;
        return codec;
      }
    } catch {
      // try next hardware encoder
    }
  }
  cachedHwEncoder = null;
  return null;
}

function buildCompactVideoCodecArgs(params: {
  hwEncoder: HardwareH264Encoder;
  quality: 'fast' | 'compact' | 'high';
  resolution?: VideoOverlaySettings['renderResolution'];
  sourceBitrateKbps?: number;
}): string[] {
  const { hwEncoder, quality, resolution, sourceBitrateKbps } = params;
  const resCapMap: Record<string, number> = {
    '480p': 750,
    '720p': 1300,
    '1080p': 2200,
    '4k': 6800,
    original: Math.max(800, Math.min(1550, Math.round((sourceBitrateKbps ?? 1500) * 0.85))),
  };
  const capKbps = resCapMap[resolution ?? 'original'] ?? 1500;
  const srcKbps = sourceBitrateKbps && sourceBitrateKbps > 0 ? sourceBitrateKbps : capKbps;
  const compactKbps = Math.max(420, Math.min(Math.round(srcKbps * 0.9), capKbps));
  const bufKbps = compactKbps * 2;

  if (hwEncoder === 'h264_nvenc') {
    const cq = quality === 'high' ? '22' : quality === 'fast' ? '28' : '27';
    return [
      '-c:v',
      'h264_nvenc',
      '-preset',
      quality === 'fast' ? 'p1' : 'p2',
      ...(quality === 'fast' ? ['-tune', 'ull', '-bf', '0'] : []),
      '-cq',
      cq,
      ...(quality === 'compact' ? ['-maxrate', `${compactKbps}k`, '-bufsize', `${bufKbps}k`] : []),
      '-pix_fmt',
      'yuv420p',
    ];
  }
  if (hwEncoder === 'h264_qsv') {
    const gq = quality === 'high' ? '22' : quality === 'fast' ? '29' : '28';
    return [
      '-threads',
      '0',
      '-c:v',
      'h264_qsv',
      '-preset',
      'veryfast',
      '-async_depth',
      quality === 'fast' ? '8' : '4',
      '-look_ahead',
      '0',
      ...(quality === 'fast' ? ['-bf', '0'] : []),
      '-global_quality',
      gq,
      ...(quality === 'compact' ? ['-maxrate', `${compactKbps}k`, '-bufsize', `${bufKbps}k`] : []),
      '-pix_fmt',
      'nv12',
    ];
  }
  if (hwEncoder === 'h264_amf') {
    const qp = quality === 'high' ? '22' : quality === 'fast' ? '28' : '27';
    return [
      '-c:v',
      'h264_amf',
      '-quality',
      'speed',
      ...(quality === 'fast' ? ['-bf', '0'] : []),
      '-rc',
      'cqp',
      '-qp_i',
      qp,
      '-qp_p',
      qp,
      ...(quality === 'compact' ? ['-maxrate', `${compactKbps}k`, '-bufsize', `${bufKbps}k`] : []),
      '-pix_fmt',
      'yuv420p',
    ];
  }

  if (quality === 'high') {
    return ['-threads', '0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p'];
  }
  if (quality === 'fast') {
    return ['-threads', '0', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'fastdecode', '-bf', '0', '-crf', '27', '-pix_fmt', 'yuv420p'];
  }
  // 'compact' (Default): super fast multi-core encode + smaller MP4 file size
  return [
    '-threads',
    '0',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '27',
    '-maxrate',
    `${compactKbps}k`,
    '-bufsize',
    `${bufKbps}k`,
    '-pix_fmt',
    'yuv420p',
  ];
}

function runFfmpegWithProgress(
  command: string,
  args: string[],
  durationSec: number,
  label: string,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let lastEmit = 0;

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8');
      stderr += text;
      const now = Date.now();
      if (emitProgress && durationSec > 0 && now - lastEmit >= 350) {
        const mTime = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
        if (mTime) {
          const curSec =
            Number(mTime[1]) * 3600 + Number(mTime[2]) * 60 + Number(mTime[3]);
          const ratio = Math.max(0, Math.min(1, curSec / durationSec));
          const pct = Math.min(99, 60 + Math.round(ratio * 38));
          const mSpeed = /speed=\s*([\d.]+x)/.exec(text);
          const speedNote = mSpeed ? ` (${mSpeed[1]} speed)` : '';
          lastEmit = now;
          emitProgress({
            jobId: 'export',
            stage: 'render',
            progress: pct,
            message: `${label} • ${pct}%${speedNote}`,
          });
        }
      }
    });

    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ stdout, stderr, code: code ?? 0 });
    });
  });
}

export async function exportDubbedVideo(
  request: ExportDubbedVideoRequest,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<string> {
  const { videoPath, outputPath, cues, overlays } = request;
  const probe = await probeMedia(videoPath);

  emitProgress?.({
    jobId: 'export',
    stage: 'prepare',
    progress: 10,
    message: 'Preparing FFmpeg video & audio graph...',
  });

  const tempDir = await createExportTempDir(outputPath);
  const assPath = path.join(tempDir, 'subtitles.ass');
  const finalFilterScript = path.join(tempDir, 'final_filter.txt');

  try {
    const dims = resolveTargetDimensions(
      probe.width,
      probe.height,
      overlays.aspectRatio,
      overlays.renderResolution
    );
    const targetW = dims.width;
    const targetH = dims.height;

    const alignedAllCues = await verifyAndAlignDubCues(cues);
    const readyCues = alignedAllCues.filter(
      (c) => c.audioPath && fsSync.existsSync(c.audioPath)
    );
    const dubbedWavPath = await buildHierarchicalDubStem(
      readyCues,
      tempDir,
      emitProgress
    );

    const args: string[] = ['-y', '-i', videoPath];
    let nextInputIdx = 1;

    let dubInputIdx: number | null = null;
    if (dubbedWavPath && fsSync.existsSync(dubbedWavPath)) {
      args.push('-i', dubbedWavPath);
      dubInputIdx = nextInputIdx++;
    }

    let soundtrackIdx: number | null = null;
    if (overlays.soundtrackPath && fsSync.existsSync(overlays.soundtrackPath)) {
      args.push('-stream_loop', '-1', '-i', overlays.soundtrackPath);
      soundtrackIdx = nextInputIdx++;
    }

    let logoIdx: number | null = null;
    if (
      overlays.logoEnabled &&
      overlays.logoPath &&
      fsSync.existsSync(overlays.logoPath)
    ) {
      args.push('-i', overlays.logoPath);
      logoIdx = nextInputIdx++;
    }

    let bgImageIdx: number | null = null;
    if (
      overlays.backgroundMode === 'image' &&
      overlays.backgroundImagePath &&
      fsSync.existsSync(overlays.backgroundImagePath)
    ) {
      args.push('-i', overlays.backgroundImagePath);
      bgImageIdx = nextInputIdx++;
    }

    let pipIdx: number | null = null;
    if (
      overlays.pipOverlayEnabled &&
      overlays.pipVideoPath &&
      fsSync.existsSync(overlays.pipVideoPath)
    ) {
      args.push('-stream_loop', '-1', '-i', overlays.pipVideoPath);
      pipIdx = nextInputIdx++;
    }

    let avatarIdx: number | null = null;
    if (
      overlays.avatarEnabled &&
      overlays.avatarImagePath &&
      fsSync.existsSync(overlays.avatarImagePath)
    ) {
      args.push('-i', overlays.avatarImagePath);
      avatarIdx = nextInputIdx++;
    }

    const stickerInputs: Array<{ idx: number; item: NonNullable<VideoOverlaySettings['stickers']>[number] }> = [];
    for (const st of overlays.stickers ?? []) {
      if (st.imagePath && fsSync.existsSync(st.imagePath)) {
        args.push('-i', st.imagePath);
        stickerInputs.push({ idx: nextInputIdx++, item: st });
      }
    }

    const filterParts: string[] = [];
    let vLabel = '0:v';

    if (dims.forceScale) {
      const bgMode = overlays.backgroundMode ?? 'black';
      if (bgMode === 'blur') {
        filterParts.push(
          `[${vLabel}]split=2[bg_src][fg_src];` +
            `[bg_src]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},boxblur=22:3[bg_b];` +
            `[fg_src]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease[fg_s];` +
            `[bg_b][fg_s]overlay=(W-w)/2:(H-h)/2,setsar=1[v_canvas]`
        );
      } else if (bgMode === 'image' && bgImageIdx !== null) {
        filterParts.push(
          `[${bgImageIdx}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}[bg_img];` +
            `[${vLabel}]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease[fg_s];` +
            `[bg_img][fg_s]overlay=(W-w)/2:(H-h)/2,setsar=1[v_canvas]`
        );
      } else {
        const padCol =
          bgMode === 'color' && overlays.backgroundColor
            ? `0x${overlays.backgroundColor.replace('#', '').padEnd(6, '0').slice(0, 6)}`
            : 'black';
        filterParts.push(
          `[${vLabel}]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:${padCol},setsar=1[v_canvas]`
        );
      }
      vLabel = 'v_canvas';
    }

    if (overlays.flipHorizontal) {
      filterParts.push(`[${vLabel}]hflip[v_flip]`);
      vLabel = 'v_flip';
    }

    const zoomPct = overlays.zoomScale ?? 100;
    if (zoomPct > 100.5) {
      const z = (zoomPct / 100).toFixed(3);
      filterParts.push(
        `[${vLabel}]crop=iw/${z}:ih/${z}:(iw-iw/${z})/2:(ih-ih/${z})/2,scale=${targetW}:${targetH}[v_zoom]`
      );
      vLabel = 'v_zoom';
    }

    if (
      Math.abs(overlays.brightness) > 0.01 ||
      Math.abs(overlays.contrast - 1) > 0.01 ||
      Math.abs(overlays.saturation - 1) > 0.01
    ) {
      filterParts.push(
        `[${vLabel}]eq=brightness=${overlays.brightness.toFixed(
          2
        )}:contrast=${overlays.contrast.toFixed(
          2
        )}:saturation=${overlays.saturation.toFixed(2)}[v_eq]`
      );
      vLabel = 'v_eq';
    }

    const hueDeg = overlays.hueRotate ?? 0;
    if (Math.abs(hueDeg) >= 1) {
      filterParts.push(`[${vLabel}]hue=h=${Math.round(hueDeg)}[v_hue]`);
      vLabel = 'v_hue';
    }

    const eff = overlays.effectId ?? 'none';
    if (eff === 'dreamy') {
      filterParts.push(`[${vLabel}]gblur=sigma=0.65,eq=brightness=0.03:saturation=1.16[v_eff]`);
      vLabel = 'v_eff';
    } else if (eff === 'vintage') {
      filterParts.push(
        `[${vLabel}]colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131,eq=contrast=1.08[v_eff]`
      );
      vLabel = 'v_eff';
    } else if (eff === 'neon') {
      filterParts.push(`[${vLabel}]eq=contrast=1.20:saturation=1.48,hue=h=10[v_eff]`);
      vLabel = 'v_eff';
    } else if (eff === 'cinema') {
      filterParts.push(`[${vLabel}]eq=contrast=1.14:saturation=0.92,vignette=PI/4.5[v_eff]`);
      vLabel = 'v_eff';
    } else if (eff === 'warm_glow') {
      filterParts.push(`[${vLabel}]eq=brightness=0.04:contrast=1.06:saturation=1.22,hue=h=-10[v_eff]`);
      vLabel = 'v_eff';
    }

    if ((overlays.sharpness ?? 0) > 0.05) {
      const sh = Math.min(1.5, Math.max(0.1, overlays.sharpness ?? 0)).toFixed(2);
      filterParts.push(`[${vLabel}]unsharp=5:5:${sh}:5:5:0.0[v_sharp]`);
      vLabel = 'v_sharp';
    }

    if ((overlays.vignette ?? 0) > 0.05) {
      const angleDiv = Math.max(1.8, 5.2 - Math.min(1, overlays.vignette ?? 0) * 3.1).toFixed(2);
      filterParts.push(`[${vLabel}]vignette=PI/${angleDiv}[v_vig]`);
      vLabel = 'v_vig';
    }

    if (overlays.blurEnabled && overlays.blurWidth > 0 && overlays.blurHeight > 0) {
      // Clamp to even yuv420p bounds and strictly bound luma/chroma boxblur radii so FFmpeg never exits -22
      const rawX = Math.max(0, Math.round((overlays.blurX / 100) * targetW) & ~1);
      const rawY = Math.max(0, Math.round((overlays.blurY / 100) * targetH) & ~1);
      const bx = Math.min(Math.max(0, targetW - 16), rawX);
      const by = Math.min(Math.max(0, targetH - 16), rawY);
      const bw = Math.max(16, Math.min(targetW - bx, Math.round((overlays.blurWidth / 100) * targetW)) & ~1);
      const bh = Math.max(16, Math.min(targetH - by, Math.round((overlays.blurHeight / 100) * targetH)) & ~1);
      const minSide = Math.min(bw, bh);
      const lumaR = Math.max(1, Math.min(Math.round(overlays.blurStrength), Math.floor(minSide / 2) - 1));
      const chromaR = Math.max(1, Math.min(Math.floor(lumaR / 2), Math.floor(minSide / 4) - 1));
      filterParts.push(
        `[${vLabel}]split=2[v_base_b][v_crop_src];` +
          `[v_crop_src]crop=${bw}:${bh}:${bx}:${by},boxblur=${lumaR}:2:${chromaR}:2[v_blurred];` +
          `[v_base_b][v_blurred]overlay=${bx}:${by}[v_blur]`
      );
      vLabel = 'v_blur';
    }

    if (logoIdx !== null) {
      const logoW = Math.max(24, Math.round((overlays.logoScale / 100) * targetW));
      const lx = Math.round((overlays.logoX / 100) * targetW);
      const ly = Math.round((overlays.logoY / 100) * targetH);
      const logoAlpha = Math.max(
        0.05,
        Math.min(1, (overlays.logoOpacity ?? 100) / 100)
      );
      const alphaOpt =
        logoAlpha < 0.99
          ? `,format=rgba,colorchannelmixer=aa=${logoAlpha.toFixed(2)}`
          : '';
      filterParts.push(
        `[${logoIdx}:v]scale=${logoW}:-1${alphaOpt}[v_logo_s];` +
          `[${vLabel}][v_logo_s]overlay=${lx}:${ly}[v_logo]`
      );
      vLabel = 'v_logo';
    }

    if (pipIdx !== null) {
      const pipW = Math.max(64, Math.round(((overlays.pipScale ?? 28) / 100) * targetW)) & ~1;
      const px = Math.round(((overlays.pipX ?? 68) / 100) * targetW);
      const py = Math.round(((overlays.pipY ?? 10) / 100) * targetH);
      const pipAlpha = Math.max(0.1, Math.min(1, (overlays.pipOpacity ?? 100) / 100));
      const pipAlphaOpt =
        pipAlpha < 0.99 ? `,format=rgba,colorchannelmixer=aa=${pipAlpha.toFixed(2)}` : '';
      filterParts.push(
        `[${pipIdx}:v]scale=${pipW}:-2${pipAlphaOpt}[v_pip_s];` +
          `[${vLabel}][v_pip_s]overlay=${px}:${py}:eof_action=pass[v_pip]`
      );
      vLabel = 'v_pip';
    }

    if (avatarIdx !== null) {
      const avW = Math.max(64, Math.round(((overlays.avatarScale ?? 20) / 100) * targetW)) & ~1;
      const ax = Math.round(((overlays.avatarX ?? 76) / 100) * targetW);
      const ay = Math.round(((overlays.avatarY ?? 64) / 100) * targetH);
      filterParts.push(
        `[${avatarIdx}:v]scale=${avW}:-1,format=rgba[v_av_s];` +
          `[${vLabel}][v_av_s]overlay=${ax}:${ay}[v_avatar]`
      );
      vLabel = 'v_avatar';
    }

    for (let sIdx = 0; sIdx < stickerInputs.length; sIdx++) {
      const { idx, item } = stickerInputs[sIdx];
      const sw = Math.max(32, Math.round(((item.scale || 14) / 100) * targetW)) & ~1;
      const sx = Math.round(((item.x || 50) / 100) * targetW - sw / 2);
      const sy = Math.round(((item.y || 50) / 100) * targetH - sw / 2);
      const stStart = Math.max(0, item.startSec ?? 0).toFixed(2);
      const stEnd = Math.max(Number(stStart) + 0.2, item.endSec ?? probe.durationSec).toFixed(2);
      filterParts.push(
        `[${idx}:v]scale=${sw}:-1,format=rgba[v_stk_s${sIdx}];` +
          `[${vLabel}][v_stk_s${sIdx}]overlay=${sx}:${sy}:enable='between(t,${stStart},${stEnd})'[v_stk${sIdx}]`
      );
      vLabel = `v_stk${sIdx}`;
    }

    const khmerFont = resolveKhmerFontPath();
    const fontOpt = khmerFont
      ? `fontfile='${escapeFilterPath(khmerFont)}':`
      : '';

    if (overlays.textOverlayEnabled && overlays.overlayText.trim()) {
      const ty = Math.round((overlays.overlayTextY / 100) * targetH);
      const txExpr = overlays.textOverlayMoving
        ? `mod(t*70\\,w-text_w)`
        : `(w-text_w)/2`;
      const tyExpr = overlays.textOverlayMoving
        ? `${ty}+sin(t*1.4)*24`
        : `${ty}`;
      filterParts.push(
        `[${vLabel}]drawtext=${fontOpt}text='${escapeDrawtext(
          overlays.overlayText.trim()
        )}':fontsize=${overlays.overlayTextSize}:fontcolor=${
          overlays.overlayTextColor
        }:borderw=2:bordercolor=black:x=${txExpr}:y=${tyExpr}[v_txt]`
      );
      vLabel = 'v_txt';
    }

    for (let tIdx = 0; tIdx < (overlays.textOverlays?.length ?? 0); tIdx++) {
      const tItem = overlays.textOverlays![tIdx];
      if (!tItem.text.trim()) continue;
      const tStart = Math.max(0, tItem.startSec ?? 0).toFixed(2);
      const tEnd = Math.max(Number(tStart) + 0.2, tItem.endSec ?? probe.durationSec).toFixed(2);
      const tx = `w*${(Math.max(5, Math.min(95, tItem.x)) / 100).toFixed(3)}-text_w/2`;
      const ty = Math.round((Math.max(5, Math.min(95, tItem.y)) / 100) * targetH);
      filterParts.push(
        `[${vLabel}]drawtext=${fontOpt}text='${escapeDrawtext(tItem.text.trim())}':fontsize=${Math.max(14, tItem.fontSize || 34)}:fontcolor=${tItem.color || '#ffffff'}:borderw=2:bordercolor=black:x=${tx}:y=${ty}:enable='between(t,${tStart},${tEnd})'[v_tx${tIdx}]`
      );
      vLabel = `v_tx${tIdx}`;
    }

    if (overlays.watermarkEnabled && overlays.watermarkText.trim()) {
      const alpha = Math.max(0.05, Math.min(1, overlays.watermarkOpacity / 100));
      const xExpr = overlays.watermarkMoving
        ? `mod(t*60\\,w-text_w)`
        : `w-text_w-24`;
      const yExpr = overlays.watermarkMoving ? `h*0.18+sin(t*1.5)*40` : `24`;
      filterParts.push(
        `[${vLabel}]drawtext=${fontOpt}text='${escapeDrawtext(
          overlays.watermarkText.trim()
        )}':fontsize=24:fontcolor=white@${alpha.toFixed(
          2
        )}:x=${xExpr}:y=${yExpr}[v_wm]`
      );
      vLabel = 'v_wm';
    }

    if (overlays.burnSubtitles && alignedAllCues.length > 0) {
      await writeAssSubtitlesFile(
        assPath,
        alignedAllCues,
        targetW,
        targetH,
        overlays.subtitleFontSize,
        overlays.subtitleColor,
        overlays.subtitleMarginBottom,
        overlays.subtitleStyle
      );
      filterParts.push(
        `[${vLabel}]ass='${escapeFilterPath(assPath)}'[v_sub]`
      );
      vLabel = 'v_sub';
    }

    const exportQuality = overlays.exportQuality ?? 'compact';
    const canStreamCopy =
      vLabel === '0:v' &&
      !dims.forceScale &&
      probe.codecName === 'h264' &&
      exportQuality !== 'high';

    if (!canStreamCopy && vLabel === '0:v') {
      filterParts.push('[0:v]null[v_out]');
      vLabel = 'v_out';
    }

    // Audio Graph (O(1) size even for unlimited length movies!)
    const audioMixLabels: string[] = [];
    const targetDurStr = Math.max(0.5, probe.durationSec).toFixed(3);

    if (dubInputIdx !== null) {
      // Pad dubbed stem to full movie duration so sidechaincompress & -shortest NEVER cut off trailing video/credits
      const dubNorm = `[${dubInputIdx}:a]aresample=44100,apad=whole_dur=${targetDurStr},atrim=0:${targetDurStr}`;
      if (probe.hasAudio && overlays.keepOriginalAudio && overlays.duckOriginalUnderSpeech) {
        filterParts.push(`${dubNorm},asplit=2[a_dub_mix][a_dub_sc]`);
        audioMixLabels.push('[a_dub_mix]');
      } else {
        filterParts.push(`${dubNorm}[a_dub_mix]`);
        audioMixLabels.push('[a_dub_mix]');
      }
    }

    if (probe.hasAudio && overlays.keepOriginalAudio) {
      const baseVol = Math.max(0, Math.min(1.5, overlays.originalAudioVolume / 100));
      let origFilter = `volume=${baseVol.toFixed(2)},aresample=44100,apad=whole_dur=${targetDurStr},atrim=0:${targetDurStr}`;
      if (overlays.audioCleanEnabled) {
        origFilter = `highpass=f=85,afftdn=nf=-22,${origFilter}`;
      }
      if (overlays.isolateBgm) {
        origFilter = `aformat=channel_layouts=stereo,stereotools=mlev=0.05:slev=1.25,highpass=f=45,equalizer=f=1200:t=q:w=1.5:g=-6,equalizer=f=2800:t=q:w=1.8:g=-6,${origFilter}`;
      }
      if (dubInputIdx !== null && overlays.duckOriginalUnderSpeech) {
        filterParts.push(`[0:a]${origFilter}[a_orig_pre]`);
        filterParts.push(
          `[a_orig_pre][a_dub_sc]sidechaincompress=threshold=0.015:ratio=4.5:attack=25:release=260[a_orig]`
        );
      } else {
        filterParts.push(`[0:a]${origFilter}[a_orig]`);
      }
      audioMixLabels.push('[a_orig]');
    }

    if (soundtrackIdx !== null) {
      const musicVol = Math.max(0, Math.min(1.5, overlays.soundtrackVolume / 100));
      filterParts.push(
        `[${soundtrackIdx}:a]atrim=0:${targetDurStr},volume=${musicVol.toFixed(2)},aresample=44100,apad=whole_dur=${targetDurStr}[a_music]`
      );
      audioMixLabels.push('[a_music]');
    }

    if (audioMixLabels.length === 0) {
      filterParts.push(
        `anullsrc=r=44100:cl=stereo:d=${targetDurStr}[a_out]`
      );
    } else if (audioMixLabels.length === 1) {
      filterParts.push(`${audioMixLabels[0]}aresample=44100,apad=whole_dur=${targetDurStr},atrim=0:${targetDurStr}[a_out]`);
    } else {
      filterParts.push(
        `${audioMixLabels.join('')}amix=inputs=${
          audioMixLabels.length
        }:duration=longest:normalize=0,alimiter=limit=0.95,apad=whole_dur=${targetDurStr},atrim=0:${targetDurStr}[a_out]`
      );
    }

    await fs.writeFile(finalFilterScript, filterParts.join(';\n'), 'utf-8');

    const audioBitrate = exportQuality === 'high' ? '160k' : '96k';
    const hasCoverImage = Boolean(
      overlays.coverEnabled &&
        overlays.coverImagePath &&
        fsSync.existsSync(overlays.coverImagePath)
    );
    const hasPromoVideo = Boolean(
      overlays.promoEnabled &&
        overlays.promoVideoPath &&
        fsSync.existsSync(overlays.promoVideoPath)
    );
    const needsPostMerge = hasCoverImage || hasPromoVideo;
    const renderedMainPath = needsPostMerge
      ? path.join(tempDir, 'rendered_no_cover.mp4')
      : outputPath;

    const baseOutputArgs = [
      '-c:a',
      'aac',
      '-b:a',
      audioBitrate,
      '-movflags',
      '+faststart',
      '-shortest',
      renderedMainPath,
    ];

    const hwEncoder = canStreamCopy ? null : await detectHardwareH264Encoder();
    const renderLabel = canStreamCopy
      ? 'Turbo stream-copying H.264 video'
      : hwEncoder
        ? `Hardware (${hwEncoder}) fast-rendering MP4`
        : 'Rendering compact MP4';

    const mapVideoArg = canStreamCopy ? '0:v' : `[${vLabel}]`;
    const runExportWithCodec = async (videoCodecArgs: string[]) => {
      const fullArgs = [
        '-filter_threads',
        '0',
        '-filter_complex_threads',
        '0',
        ...args,
        '-filter_complex_script',
        finalFilterScript,
        '-map',
        mapVideoArg,
        '-map',
        '[a_out]',
        ...videoCodecArgs,
        ...baseOutputArgs,
      ];
      return runFfmpegWithProgress(
        getFfmpegCmd(),
        fullArgs,
        probe.durationSec,
        renderLabel,
        emitProgress
      );
    };

    const initialVideoArgs = canStreamCopy
      ? ['-c:v', 'copy']
      : buildCompactVideoCodecArgs({
          hwEncoder,
          quality: exportQuality,
          resolution: overlays.renderResolution,
          sourceBitrateKbps: probe.bitrateKbps,
        });

    emitProgress?.({
      jobId: 'export',
      stage: 'render',
      progress: 60,
      message: `${renderLabel}...`,
    });

    let ffRes = await runExportWithCodec(initialVideoArgs);
    if (ffRes.code !== 0 && hwEncoder && !canStreamCopy) {
      // Fallback transparently to software libx264 if hardware encoder rejects pixel formats
      ffRes = await runExportWithCodec(
        buildCompactVideoCodecArgs({
          hwEncoder: null,
          quality: exportQuality,
          resolution: overlays.renderResolution,
          sourceBitrateKbps: probe.bitrateKbps,
        })
      );
    }
    if (ffRes.code !== 0) {
      const cleanExportErr = extractFfmpegErrorTail(
        ffRes.stderr,
        'FFmpeg export failed.'
      );
      logEvent('ERROR', 'export', 'Video export failed', cleanExportErr);
      throw new Error(cleanExportErr);
    }

    let assembledVideoPath = renderedMainPath;

    // Prepend Cover Intro Card (1-5s) and/or Promotional Video (start / end / both)
    const sequenceParts: string[] = [];
    let coverThumbPath: string | null = null;

    if (hasCoverImage && overlays.coverImagePath) {
      emitProgress?.({
        jobId: 'export',
        stage: 'cover',
        progress: 91,
        message: 'កំពុងរៀបចំ Cover Image Thumbnail...',
      });
      coverThumbPath = path.join(tempDir, 'cover_thumb.jpg');
      const coverDims = resolveTargetDimensions(
        targetW,
        targetH,
        overlays.coverAspect ?? overlays.aspectRatio,
        overlays.renderResolution
      );
      const thumbW = coverDims.width & ~1;
      const thumbH = coverDims.height & ~1;
      const zoomFactor = Math.max(1, Math.min(2, (overlays.coverZoom ?? 100) / 100));
      const panX = Math.max(0, Math.min(100, overlays.coverX ?? 50)) / 100;
      const panY = Math.max(0, Math.min(100, overlays.coverY ?? 50)) / 100;
      const scaledW = Math.round(thumbW * zoomFactor) & ~1;
      const scaledH = Math.round(thumbH * zoomFactor) & ~1;
      const coverFilter =
        `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=increase,` +
        `crop=${thumbW}:${thumbH}:(iw-${thumbW})*${panX.toFixed(3)}:(ih-${thumbH})*${panY.toFixed(3)}`;

      const thumbRes = await runProcess(
        getFfmpegCmd(),
        ['-y', '-i', overlays.coverImagePath, '-vf', coverFilter, '-q:v', '2', coverThumbPath],
        30000
      );
      if (thumbRes.code !== 0 || !fsSync.existsSync(coverThumbPath)) {
        throw new Error(
          extractFfmpegErrorTail(thumbRes.stderr, 'Failed to process Cover Image.')
        );
      }

      const introSec = Math.max(0, Math.min(5, Math.round(overlays.coverIntroSec ?? 0)));
      if (introSec > 0) {
        const introMp4 = path.join(tempDir, 'cover_intro.mp4');
        const mainProbe = await probeMedia(renderedMainPath).catch(() => null);
        const fpsStr =
          mainProbe?.rFrameRate && !mainProbe.rFrameRate.endsWith('/0')
            ? mainProbe.rFrameRate
            : '30';
        const mkIntro = await runProcess(
          getFfmpegCmd(),
          [
            '-y',
            '-loop',
            '1',
            '-framerate',
            fpsStr,
            '-t',
            String(introSec),
            '-i',
            coverThumbPath,
            '-f',
            'lavfi',
            '-t',
            String(introSec),
            '-i',
            'anullsrc=channel_layout=stereo:sample_rate=44100',
            '-vf',
            `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black`,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-bf',
            '0',
            '-crf',
            '18',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            audioBitrate,
            introMp4,
          ],
          45000
        );
        if (mkIntro.code === 0 && fsSync.existsSync(introMp4)) {
          sequenceParts.push(introMp4);
        }
      }
    }

    let preparedPromoPath: string | null = null;
    if (hasPromoVideo && overlays.promoVideoPath) {
      emitProgress?.({
        jobId: 'export',
        stage: 'promo',
        progress: 93,
        message: 'កំពុងភ្ជាប់ Promotional Video ជាមួយរឿង...',
      });
      const promoDur = Math.max(0, Number(overlays.promoDurationSec ?? 0));
      if (promoDur > 0) {
        preparedPromoPath = path.join(tempDir, 'promo_trimmed.mp4');
        const promoProbe = await probeMedia(overlays.promoVideoPath).catch(() => null);
        const promoArgs = ['-y', '-i', overlays.promoVideoPath, '-t', promoDur.toFixed(2)];
        if (promoProbe && !promoProbe.hasAudio) {
          promoArgs.push(
            '-f',
            'lavfi',
            '-t',
            promoDur.toFixed(2),
            '-i',
            'anullsrc=channel_layout=stereo:sample_rate=44100'
          );
        }
        promoArgs.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '18',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          audioBitrate,
          preparedPromoPath
        );
        const trRes = await runProcess(getFfmpegCmd(), promoArgs, 120000);
        if (trRes.code !== 0 || !fsSync.existsSync(preparedPromoPath)) {
          preparedPromoPath = overlays.promoVideoPath;
        }
      } else {
        preparedPromoPath = overlays.promoVideoPath;
      }
    }

    const promoPlace = overlays.promoPlacement ?? 'start';
    if (preparedPromoPath && (promoPlace === 'start' || promoPlace === 'both')) {
      sequenceParts.push(preparedPromoPath);
    }
    sequenceParts.push(renderedMainPath);
    if (preparedPromoPath && (promoPlace === 'end' || promoPlace === 'both')) {
      sequenceParts.push(preparedPromoPath);
    }

    if (sequenceParts.length > 1) {
      const seqOut = coverThumbPath
        ? path.join(tempDir, 'merged_with_promo.mp4')
        : outputPath;
      await mergeVideos(sequenceParts, seqOut);
      assembledVideoPath = seqOut;
    }

    if (coverThumbPath) {
      emitProgress?.({
        jobId: 'export',
        stage: 'cover',
        progress: 96,
        message: 'កំពុងភ្ជាប់ Cover Thumbnail ចូល MP4...',
      });
      const attachRes = await runProcess(
        getFfmpegCmd(),
        [
          '-y',
          '-i',
          assembledVideoPath,
          '-i',
          coverThumbPath,
          '-map',
          '0:v',
          '-map',
          '0:a',
          '-map',
          '1:v',
          '-c',
          'copy',
          '-c:v:1',
          'mjpeg',
          '-disposition:v:1',
          'attached_pic',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        120000
      );
      if (attachRes.code !== 0) {
        throw new Error(
          extractFfmpegErrorTail(attachRes.stderr, 'Failed to embed Cover thumbnail in MP4.')
        );
      }
    }

    const outStats = await fs.stat(outputPath).catch(() => null);
    if (!outStats || outStats.size < 1024) {
      const errMsg = 'Output video file is missing or empty after export.';
      logEvent('ERROR', 'export', errMsg, { outputPath });
      throw new Error(errMsg);
    }
    const outProbe = await probeMedia(outputPath).catch(() => null);
    if (!outProbe || outProbe.durationSec <= 0) {
      const errMsg =
        'Output video failed playback verification (unreadable container/duration).';
      logEvent('ERROR', 'export', errMsg, { outputPath, outProbe });
      throw new Error(errMsg);
    }

    logEvent('INFO', 'export', 'Export verified successfully', {
      outputPath,
      sizeBytes: outStats.size,
      durationSec: outProbe.durationSec,
    });

    emitProgress?.({
      jobId: 'export',
      stage: 'done',
      progress: 100,
      message: `Exported ${path.basename(outputPath)}`,
    });

    return outputPath;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function cutVideoParts(
  request: CutPartsRequest,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<string[]> {
  const probe = await probeMedia(request.videoPath);
  const totalParts = Math.max(
    1,
    Math.ceil(probe.durationSec / request.secondsPerPart)
  );
  const startPart = Math.max(1, request.startPart);
  const endPart = Math.min(totalParts, request.endPart ?? totalParts);

  const baseName = path.parse(request.videoPath).name;
  await fs.mkdir(request.outputDir, { recursive: true });

  const outputs: string[] = [];
  const totalCount = Math.max(1, endPart - startPart + 1);

  for (let part = startPart; part <= endPart; part++) {
    const startSec = (part - 1) * request.secondsPerPart;
    const outFile = path.join(
      request.outputDir,
      `${baseName}_Part_${String(part).padStart(2, '0')}.mp4`
    );

    emitProgress?.({
      jobId: 'cut-parts',
      stage: 'slicing',
      progress: Math.round(((part - startPart) / totalCount) * 100),
      message: `Cutting Part ${part} of ${endPart}...`,
    });

    const ffRes = await runProcess(
      getFfmpegCmd(),
      [
        '-y',
        '-ss',
        String(startSec),
        '-i',
        request.videoPath,
        '-t',
        String(request.secondsPerPart),
        '-c',
        'copy',
        '-avoid_negative_ts',
        'make_zero',
        outFile,
      ],
      180000
    );

    if (ffRes.code !== 0) {
      throw new Error(ffRes.stderr.trim() || `Failed to cut part ${part}`);
    }
    outputs.push(outFile);
  }

  emitProgress?.({
    jobId: 'cut-parts',
    stage: 'done',
    progress: 100,
    message: `Created ${outputs.length} video parts.`,
  });

  return outputs;
}

export async function mergeVideos(
  videoPaths: string[],
  outputPath: string
): Promise<string> {
  if (videoPaths.length === 0) {
    throw new Error('No videos selected to merge.');
  }
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  if (videoPaths.length === 1) {
    await fs.copyFile(videoPaths[0], outputPath);
    return outputPath;
  }

  const probes = await Promise.all(
    videoPaths.map((p) => probeMedia(p).catch(() => null))
  );
  const first = probes[0];
  const homogeneous =
    Boolean(first) &&
    probes.every(
      (p) =>
        p &&
        p.codecName === first!.codecName &&
        p.width === first!.width &&
        p.height === first!.height &&
        p.pixFmt === first!.pixFmt &&
        p.rFrameRate === first!.rFrameRate &&
        p.hasAudio === first!.hasAudio &&
        p.audioCodec === first!.audioCodec &&
        p.sampleRate === first!.sampleRate &&
        p.channels === first!.channels
    );

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dub-merge-'));
  const listFile = path.join(tempDir, 'concat.txt');

  try {
    if (homogeneous) {
      const lines = videoPaths.map(
        (p) => `file '${p.replace(/'/g, "'\\''")}'`
      );
      await fs.writeFile(listFile, lines.join('\n'), 'utf-8');

      const ffRes = await runProcess(
        getFfmpegCmd(),
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-fflags',
          '+genpts',
          '-i',
          listFile,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        600000
      );

      if (ffRes.code === 0 && fsSync.existsSync(outputPath)) {
        const verifyProbe = await probeMedia(outputPath).catch(() => null);
        if (verifyProbe && verifyProbe.durationSec > 0) {
          return outputPath;
        }
      }
    }

    // Quality-preserving normalized concat fallback when parts differ in codec, size, or audio format
    const maxW = Math.max(640, ...probes.map((p) => p?.width || 1280)) & ~1;
    const maxH = Math.max(360, ...probes.map((p) => p?.height || 720)) & ~1;
    const hwEncoder = await detectHardwareH264Encoder().catch(() => null);
    const args = ['-y'];
    const segLabels: string[] = [];
    const filterParts: string[] = [];

    videoPaths.forEach((p, idx) => {
      args.push('-i', p);
      filterParts.push(
        `[${idx}:v]scale=${maxW}:${maxH}:force_original_aspect_ratio=decrease,pad=${maxW}:${maxH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[v${idx}]`
      );
      if (probes[idx]?.hasAudio) {
        filterParts.push(
          `[${idx}:a]aresample=44100:async=1,aformat=sample_fmts=fltp:channel_layouts=stereo[a${idx}]`
        );
      } else {
        const dur = Math.max(0.5, probes[idx]?.durationSec || 1);
        filterParts.push(
          `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${dur.toFixed(3)}[a${idx}]`
        );
      }
      segLabels.push(`[v${idx}][a${idx}]`);
    });

    filterParts.push(
      `${segLabels.join('')}concat=n=${videoPaths.length}:v=1:a=1[vout][aout]`
    );
    const filterScript = path.join(tempDir, 'merge_norm.txt');
    await fs.writeFile(filterScript, filterParts.join(';\n'), 'utf-8');

    const codecArgs = buildCompactVideoCodecArgs({
      hwEncoder,
      quality: 'high',
      sourceBitrateKbps: Math.max(...probes.map((p) => p?.bitrateKbps || 2500)),
    });
    const normRes = await runProcess(
      getFfmpegCmd(),
      [
        ...args,
        '-filter_complex_script',
        filterScript,
        '-map',
        '[vout]',
        '-map',
        '[aout]',
        ...codecArgs,
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        outputPath,
      ],
      0
    );

    if (normRes.code !== 0 || !fsSync.existsSync(outputPath)) {
      throw new Error(
        extractFfmpegErrorTail(normRes.stderr, 'Failed to merge videos.')
      );
    }
    return outputPath;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function generateMovieRecap(
  request: RecapRequest,
  settings: AppSettings
): Promise<DubCue[]> {
  const probe = await probeMedia(request.videoPath);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dub-recap-'));
  const inputJson = path.join(tempDir, 'recap.json');

  try {
    // Extract up to 14 evenly spaced keyframes for visual recap analysis
    const interval = Math.max(
      request.sampleEverySec,
      Math.ceil(probe.durationSec / 14)
    );
    const framePattern = path.join(tempDir, 'frame_%03d.jpg');
    await runProcess(
      getFfmpegCmd(),
      [
        '-y',
        '-i',
        request.videoPath,
        '-vf',
        `fps=1/${interval},scale=640:-1`,
        '-frames:v',
        '14',
        framePattern,
      ],
      120000
    );

    const files = await fs.readdir(tempDir);
    const framePaths = files
      .filter((f) => f.endsWith('.jpg'))
      .sort()
      .map((f) => path.join(tempDir, f));

    const payload = {
      tone: request.tone,
      durationSec: probe.durationSec,
      frames: framePaths,
      transcriptText: request.transcriptText ?? '',
      engine: request.engine,
      geminiApiKey: settings.geminiApiKey,
      geminiModel: settings.geminiModel,
      openaiApiKey: settings.openaiApiKey,
      openaiBaseUrl: settings.openaiBaseUrl,
      openaiModel: settings.openaiModel,
      translationServer: settings.translationServer ?? 'auto',
      chinaMirrorUrl: settings.chinaMirrorUrl ?? '',
    };

    await fs.writeFile(inputJson, JSON.stringify(payload), 'utf-8');
    const res = await runProcess(
      getPythonCmd(),
      [getWorkerScriptPath(), 'recap', '--input', inputJson],
      180000
    );

    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || 'Movie recap generation failed.');
    }

    const parsed = JSON.parse(res.stdout) as {
      cues: Array<{
        id?: string;
        startSec: number;
        endSec: number;
        sourceText?: string;
        translatedText: string;
      }>;
    };

    return parsed.cues.map((c, i) => ({
      id: c.id || `recap-${Date.now()}-${i + 1}`,
      index: i + 1,
      startSec: Number(c.startSec) || 0,
      endSec: Number(c.endSec) || Math.min(probe.durationSec, (i + 1) * 5),
      sourceText: c.sourceText ?? '',
      translatedText: c.translatedText ?? '',
      voice: request.voice,
      rate: 5,
      pitch: 0,
      status: 'idle',
    }));
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function ocrVideoSubtitles(
  request: OcrSubtitlesRequest,
  settings: AppSettings,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<DubCue[]> {
  const probe = await probeMedia(request.videoPath);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dub-ocr-'));
  const inputJson = path.join(tempDir, 'ocr.json');

  try {
    const fps = request.sampleFps ?? Math.min(1.0, 36 / Math.max(10, probe.durationSec));
    const topPct = Math.max(0, Math.min(85, request.subtitleRegionTopPct ?? 66));
    const heightPct = 100 - topPct;

    emitProgress?.({
      jobId: 'ocr',
      stage: 'frames',
      progress: 25,
      message: 'Extracting subtitle frames with FFmpeg...',
    });

    const framePattern = path.join(tempDir, 'sub_%04d.jpg');
    const ffRes = await runProcess(
      getFfmpegCmd(),
      [
        '-y',
        '-i',
        request.videoPath,
        '-vf',
        `fps=${fps.toFixed(3)},crop=iw:ih*${(heightPct / 100).toFixed(2)}:0:ih*${(
          topPct / 100
        ).toFixed(2)},scale=720:-1`,
        '-frames:v',
        '40',
        framePattern,
      ],
      120000
    );

    if (ffRes.code !== 0) {
      throw new Error(ffRes.stderr.trim() || 'FFmpeg frame extraction failed.');
    }

    const files = (await fs.readdir(tempDir))
      .filter((f) => f.endsWith('.jpg'))
      .sort();

    const frames = files.map((file, idx) => ({
      path: path.join(tempDir, file),
      timestampSec: Number((idx / fps).toFixed(2)),
    }));

    emitProgress?.({
      jobId: 'ocr',
      stage: 'vision',
      progress: 60,
      message: `Reading hardcoded subtitles (${frames.length} frames)...`,
    });

    await fs.writeFile(
      inputJson,
      JSON.stringify({
        frames,
        geminiApiKey: settings.geminiApiKey,
        geminiModel: settings.geminiModel,
      }),
      'utf-8'
    );

    const pyRes = await runProcess(
      getPythonCmd(),
      [getWorkerScriptPath(), 'ocr-subtitles', '--input', inputJson],
      240000
    );
    if (pyRes.code !== 0) {
      throw new Error(pyRes.stderr.trim() || 'Subtitle OCR failed.');
    }

    const parsed = JSON.parse(pyRes.stdout) as {
      cues: Array<{
        startSec: number;
        endSec: number;
        sourceText: string;
        translatedText: string;
      }>;
    };

    const baseCues: DubCue[] = parsed.cues.map((c, i) => ({
      id: `ocr-${Date.now()}-${i + 1}`,
      index: i + 1,
      startSec: c.startSec,
      endSec: c.endSec,
      sourceText: c.sourceText,
      translatedText: c.translatedText,
      voice: settings.defaultVoice,
      rate: 0,
      pitch: 0,
      status: 'idle',
    }));

    if (baseCues.length === 0) return [];

    emitProgress?.({
      jobId: 'ocr',
      stage: 'speakers',
      progress: 85,
      message: 'Detecting Male/Female voices for OCR cues...',
    });

    const withSpeakers = await detectSpeakers(
      { videoPath: request.videoPath, cues: baseCues, lipSyncAlign: true },
      settings.defaultVoice
    );

    emitProgress?.({
      jobId: 'ocr',
      stage: 'done',
      progress: 100,
      message: `Extracted ${withSpeakers.length} subtitle lines.`,
    });

    return withSpeakers;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function getSystemDiagnostics(): Promise<{
  ffmpegOk: boolean;
  ffprobeOk: boolean;
  ffmpegPath: string;
  pythonCmd: string;
  edgeTtsOk: boolean;
  fasterWhisperOk: boolean;
  hwEncoder: string | null;
  cpuCount: number;
  totalRamGb: number;
  freeRamGb: number;
  freeDiskGb: number | null;
  logFilePath: string;
}> {
  const ffmpegPath = getFfmpegCmd();
  const ffprobePath = getFfprobeCmd();
  const pythonCmd = getPythonCmd();

  const [ffChk, fpChk, pyChk, hwEncoder, diskStat] = await Promise.all([
    runProcess(ffmpegPath, ['-version'], 5000)
      .then((r) => r.code === 0)
      .catch(() => false),
    runProcess(ffprobePath, ['-version'], 5000)
      .then((r) => r.code === 0)
      .catch(() => false),
    runProcess(
      pythonCmd,
      [
        '-c',
        'import importlib.util, json; print(json.dumps({"edge": bool(importlib.util.find_spec("edge_tts")), "whisper": bool(importlib.util.find_spec("faster_whisper"))}))',
      ],
      6000
    ).catch(() => ({ code: 1, stdout: '', stderr: '' })),
    detectHardwareH264Encoder().catch(() => null),
    fs.statfs(os.tmpdir()).catch(() => null),
  ]);

  let edgeTtsOk = false;
  let fasterWhisperOk = false;
  if (pyChk.code === 0 && pyChk.stdout.trim()) {
    try {
      const parsed = JSON.parse(pyChk.stdout.trim()) as {
        edge?: boolean;
        whisper?: boolean;
      };
      edgeTtsOk = Boolean(parsed.edge);
      fasterWhisperOk = Boolean(parsed.whisper);
    } catch {
      // ignore parse failure
    }
  }

  const totalRamGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const freeRamGb = Number((os.freemem() / 1024 ** 3).toFixed(1));
  const freeDiskGb = diskStat
    ? Number(((diskStat.bavail * diskStat.bsize) / 1024 ** 3).toFixed(1))
    : null;

  return {
    ffmpegOk: ffChk,
    ffprobeOk: fpChk,
    ffmpegPath,
    pythonCmd,
    edgeTtsOk,
    fasterWhisperOk,
    hwEncoder,
    cpuCount: os.cpus().length,
    totalRamGb,
    freeRamGb,
    freeDiskGb,
    logFilePath: getLogFilePath(),
  };
}

export async function saveCoverThumbnail(
  request: SaveCoverThumbnailRequest
): Promise<string> {
  if (!request.imagePath || !fsSync.existsSync(request.imagePath)) {
    throw new Error('Cover image file does not exist.');
  }
  const aspect = request.aspectRatio ?? '16:9';
  const dims =
    aspect === '9:16'
      ? { width: 1080, height: 1920 }
      : aspect === '1:1'
        ? { width: 1080, height: 1080 }
        : aspect === '4:5'
          ? { width: 1080, height: 1350 }
          : { width: 1920, height: 1080 };

  const zoomFactor = Math.max(1, Math.min(2, (request.coverZoom ?? 100) / 100));
  const panX = Math.max(0, Math.min(100, request.coverX ?? 50)) / 100;
  const panY = Math.max(0, Math.min(100, request.coverY ?? 50)) / 100;
  const scaledW = Math.round(dims.width * zoomFactor) & ~1;
  const scaledH = Math.round(dims.height * zoomFactor) & ~1;
  const vf =
    `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=increase,` +
    `crop=${dims.width}:${dims.height}:(iw-${dims.width})*${panX.toFixed(3)}:(ih-${dims.height})*${panY.toFixed(3)}`;

  await fs.mkdir(path.dirname(request.outputPath), { recursive: true });
  const res = await runProcess(
    getFfmpegCmd(),
    ['-y', '-i', request.imagePath, '-vf', vf, '-q:v', '2', request.outputPath],
    30000
  );
  if (res.code !== 0 || !fsSync.existsSync(request.outputPath)) {
    throw new Error(
      extractFfmpegErrorTail(res.stderr, 'Failed to save cover thumbnail.')
    );
  }
  return request.outputPath;
}

async function pingEndpointMs(url: string, timeoutMs = 4500): Promise<{ ok: boolean; ms: number | null }> {
  const start = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const elapsed = Date.now() - start;
    return { ok: res.ok || res.status === 200, ms: elapsed };
  } catch {
    return { ok: false, ms: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkTranslationServers(
  chinaMirrorUrl?: string
): Promise<ServerHealthReport> {
  const customClean = (chinaMirrorUrl ?? '').trim().replace(/\/+$/, '');
  const chinaEndpoint =
    customClean ||
    'https://api.mymemory.translated.net/get?q=hello&langpair=en|km&de=bunyimstudio@gmail.com';
  const globalEndpoint =
    'https://clients5.google.com/translate_a/single?client=dict-chrome-ex&sl=en&tl=km&dt=t&q=hello';
  const gtxEndpoint =
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=km&dt=t&q=hello';
  const ttsEndpoint =
    'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=6A5AA1D4EAFF4E9FB37E23D68491D6F4';

  const [c5, gtx, cn, tts] = await Promise.all([
    pingEndpointMs(globalEndpoint),
    pingEndpointMs(gtxEndpoint),
    pingEndpointMs(chinaEndpoint),
    pingEndpointMs(ttsEndpoint),
  ]);

  const globalBestMs =
    c5.ok && gtx.ok
      ? Math.min(c5.ms ?? 9999, gtx.ms ?? 9999)
      : c5.ok
        ? c5.ms
        : gtx.ok
          ? gtx.ms
          : null;
  const globalOk = c5.ok || gtx.ok;

  const servers: ServerHealthItem[] = [
    {
      id: 'global',
      label: 'Global Fast Server (International)',
      region: 'Global / US-SG',
      ok: globalOk,
      latencyMs: globalBestMs,
      endpoint: c5.ok ? 'clients5.google.com' : 'translate.googleapis.com',
    },
    {
      id: 'china',
      label: 'China / Mirror Server Route 🇨🇳',
      region: 'China / Asia Mirror',
      ok: cn.ok,
      latencyMs: cn.ms,
      endpoint: customClean ? customClean : 'lingva / mymemory mirror',
    },
    {
      id: 'tts',
      label: 'Edge Neural Khmer Voice Cloud',
      region: 'Microsoft Edge CDN',
      ok: tts.ok,
      latencyMs: tts.ms,
      endpoint: 'speech.platform.bing.com',
    },
  ];

  const recommended =
    !globalOk && cn.ok
      ? 'china'
      : globalOk && (!cn.ok || (globalBestMs ?? 9999) <= (cn.ms ?? 9999))
        ? 'global'
        : 'auto';

  return {
    servers,
    recommended,
    checkedAt: new Date().toISOString(),
  };
}

export async function exportEditorTimeline(
  request: ExportEditorTimelineRequest,
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<string> {
  if (!request.clips || request.clips.length === 0) {
    throw new Error('No video clips on the CapCut timeline to export.');
  }

  const tempDir = await createExportTempDir(request.outputPath);
  const { overlays, cues, extraAudioClips, filterId, outputPath } = request;

  try {
    emitProgress?.({
      jobId: 'editor-export',
      stage: 'clips',
      progress: 10,
      message: `កំពុងរៀបចំ ${request.clips.length} Clip លើ Timeline...`,
    });

    const firstProbe = await probeMedia(request.clips[0].filePath);
    const dims = resolveTargetDimensions(
      firstProbe.width,
      firstProbe.height,
      overlays.aspectRatio,
      overlays.renderResolution
    );
    const targetW = dims.width & ~1;
    const targetH = dims.height & ~1;
    const hwEncoder = await detectHardwareH264Encoder().catch(() => null);
    const exportQuality = overlays.exportQuality ?? 'high';
    const codecArgs = buildCompactVideoCodecArgs({
      hwEncoder,
      quality: exportQuality,
      resolution: overlays.renderResolution,
      sourceBitrateKbps: firstProbe.bitrateKbps,
    });

    const renderedParts: string[] = [];

    for (let i = 0; i < request.clips.length; i++) {
      const clip = request.clips[i];
      const clipProbe = await probeMedia(clip.filePath);
      const startSec = Math.max(0, clip.inSec);
      const endSec = Math.min(clipProbe.durationSec || clip.sourceDurationSec, Math.max(startSec + 0.2, clip.outSec));
      const clipDur = Math.max(0.2, endSec - startSec);
      const speed = Math.max(0.5, Math.min(2.5, clip.speed || 1));

      const clipDims = resolveTargetDimensions(
        clipProbe.width,
        clipProbe.height,
        clip.cropAspect && clip.cropAspect !== 'original' ? clip.cropAspect : overlays.aspectRatio,
        overlays.renderResolution
      );
      const partOut = path.join(tempDir, `clip_${i}.mp4`);
      const vfParts: string[] = [
        `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease`,
        `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black`,
        'setsar=1',
        'fps=30',
        'format=yuv420p',
      ];
      if (clipDims.forceScale && clip.cropAspect && clip.cropAspect !== 'original') {
        vfParts.unshift(
          `crop=min(iw\\,ih*${clipDims.width}/${clipDims.height}):min(ih\\,iw*${clipDims.height}/${clipDims.width})`
        );
      }
      if (clip.flipHorizontal) {
        vfParts.push('hflip');
      }
      if (Math.abs(speed - 1) > 0.02) {
        vfParts.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
      }

      const clipArgs: string[] = [
        '-y',
        '-ss',
        startSec.toFixed(3),
        '-t',
        clipDur.toFixed(3),
        '-i',
        clip.filePath,
      ];

      let audioFilter = '';
      if (clipProbe.hasAudio && !clip.muted && (clip.volume ?? 100) > 0) {
        const vol = Math.max(0, Math.min(1.5, (clip.volume ?? 100) / 100));
        audioFilter =
          Math.abs(speed - 1) > 0.02
            ? `${buildAtempoFilter(speed)},volume=${vol.toFixed(2)},aresample=44100`
            : `volume=${vol.toFixed(2)},aresample=44100`;
      } else {
        const outDur = clipDur / speed;
        clipArgs.push(
          '-f',
          'lavfi',
          '-t',
          outDur.toFixed(3),
          '-i',
          'anullsrc=channel_layout=stereo:sample_rate=44100'
        );
        audioFilter = 'aresample=44100';
      }

      const audioMap = clipProbe.hasAudio && !clip.muted && (clip.volume ?? 100) > 0 ? '0:a' : '1:a';
      const filterStr = `[0:v]${vfParts.join(',')}[cv];[${audioMap}]${audioFilter},aformat=sample_fmts=fltp:channel_layouts=stereo[ca]`;

      clipArgs.push(
        '-filter_complex',
        filterStr,
        '-map',
        '[cv]',
        '-map',
        '[ca]',
        ...codecArgs,
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        partOut
      );

      emitProgress?.({
        jobId: 'editor-export',
        stage: 'clips',
        progress: 12 + Math.round(((i + 1) / request.clips.length) * 32),
        message: `កំពុងផ្គុំ Clip ${i + 1}/${request.clips.length}...`,
      });

      const res = await runProcess(getFfmpegCmd(), clipArgs, 0);
      if (res.code !== 0) {
        throw new Error(extractFfmpegErrorTail(res.stderr, `Failed to process clip ${i + 1}.`));
      }
      renderedParts.push(partOut);
    }

    // Apply transitions or seamless concat
    let baseTimelineMp4 = renderedParts[0];
    if (renderedParts.length > 1) {
      const hasTransitions = request.clips.some(
        (c, idx) => idx > 0 && c.transition && c.transition.type !== 'none'
      );
      baseTimelineMp4 = path.join(tempDir, 'timeline_merged.mp4');
      if (hasTransitions && renderedParts.length <= 8) {
        const partProbes = await Promise.all(renderedParts.map((p) => probeMedia(p)));
        const trArgs = ['-y'];
        renderedParts.forEach((p) => trArgs.push('-i', p));
        const trFilters: string[] = [];
        let curV = '[0:v]';
        let curA = '[0:a]';
        let offset = Math.max(0.2, partProbes[0].durationSec);
        for (let i = 1; i < renderedParts.length; i++) {
          const tr = request.clips[i]?.transition;
          const trType = tr && tr.type !== 'none' ? tr.type : 'fade';
          const trDur = Math.min(
            Math.max(0.2, tr?.durationSec ?? 0.5),
            Math.min(partProbes[i].durationSec * 0.4, offset * 0.4)
          );
          const xfadeOffset = Math.max(0.05, offset - trDur);
          const nextV = i === renderedParts.length - 1 ? '[vout]' : `[vx${i}]`;
          const nextA = i === renderedParts.length - 1 ? '[aout]' : `[ax${i}]`;
          trFilters.push(
            `${curV}[${i}:v]xfade=transition=${trType}:duration=${trDur.toFixed(3)}:offset=${xfadeOffset.toFixed(3)}${nextV}`
          );
          trFilters.push(
            `${curA}[${i}:a]acrossfade=d=${trDur.toFixed(3)}${nextA}`
          );
          curV = nextV;
          curA = nextA;
          offset = xfadeOffset + Math.max(0.2, partProbes[i].durationSec);
        }
        const trScript = path.join(tempDir, 'xfade.txt');
        await fs.writeFile(trScript, trFilters.join(';\n'), 'utf-8');
        const xRes = await runProcess(
          getFfmpegCmd(),
          [
            ...trArgs,
            '-filter_complex_script',
            trScript,
            '-map',
            '[vout]',
            '-map',
            '[aout]',
            ...codecArgs,
            '-c:a',
            'aac',
            '-b:a',
            '160k',
            baseTimelineMp4,
          ],
          0
        );
        if (xRes.code !== 0) {
          await mergeVideos(renderedParts, baseTimelineMp4);
        }
      } else {
        await mergeVideos(renderedParts, baseTimelineMp4);
      }
    }

    // Map CapCut Filter Preset onto video overlays seamlessly before delegating final composite to exportDubbedVideo!
    const presetOverlays: VideoOverlaySettings = { ...overlays };
    if (filterId === 'golden_sunset') {
      presetOverlays.brightness = Number((presetOverlays.brightness + 0.04).toFixed(2));
      presetOverlays.contrast = Number((presetOverlays.contrast * 1.1).toFixed(2));
      presetOverlays.saturation = Number((presetOverlays.saturation * 1.25).toFixed(2));
      presetOverlays.hueRotate = (presetOverlays.hueRotate ?? 0) - 8;
    } else if (filterId === 'vivid') {
      presetOverlays.contrast = Number((presetOverlays.contrast * 1.15).toFixed(2));
      presetOverlays.saturation = Number((presetOverlays.saturation * 1.32).toFixed(2));
    } else if (filterId === 'warm_vintage') {
      presetOverlays.brightness = Number((presetOverlays.brightness + 0.03).toFixed(2));
      presetOverlays.saturation = Number((presetOverlays.saturation * 0.85).toFixed(2));
      presetOverlays.hueRotate = (presetOverlays.hueRotate ?? 0) - 12;
    } else if (filterId === 'cool_night') {
      presetOverlays.contrast = Number((presetOverlays.contrast * 1.08).toFixed(2));
      presetOverlays.hueRotate = (presetOverlays.hueRotate ?? 0) + 15;
    } else if (filterId === 'noir_bw') {
      presetOverlays.saturation = 0.02;
      presetOverlays.contrast = Number((presetOverlays.contrast * 1.18).toFixed(2));
    } else if (filterId === 'cinematic_teal') {
      presetOverlays.contrast = Number((presetOverlays.contrast * 1.12).toFixed(2));
      presetOverlays.saturation = Number((presetOverlays.saturation * 1.08).toFixed(2));
      presetOverlays.hueRotate = (presetOverlays.hueRotate ?? 0) + 12;
    } else if (filterId === 'khmer_drama') {
      presetOverlays.brightness = Number((presetOverlays.brightness + 0.03).toFixed(2));
      presetOverlays.contrast = Number((presetOverlays.contrast * 1.14).toFixed(2));
      presetOverlays.saturation = Number((presetOverlays.saturation * 1.24).toFixed(2));
    }

    // Mix all extra Audio Track clips with exact timeline offset, trim & clean/denoise
    const validExtraAudio = extraAudioClips.filter(
      (ac) => ac.filePath && fsSync.existsSync(ac.filePath)
    );
    if (validExtraAudio.length > 0 && !presetOverlays.soundtrackPath) {
      if (validExtraAudio.length === 1 && (validExtraAudio[0].startSec ?? 0) <= 0.05 && !(validExtraAudio[0].trimStartSec ?? 0) && !validExtraAudio[0].cleanAudio) {
        presetOverlays.soundtrackPath = validExtraAudio[0].filePath;
        presetOverlays.soundtrackVolume = validExtraAudio[0].volume;
      } else {
        const bgmMixPath = path.join(tempDir, 'extra_audio_mix.m4a');
        const bgmArgs: string[] = ['-y'];
        const bgmFilters: string[] = [];
        const bgmLabels: string[] = [];
        validExtraAudio.forEach((ac, idx) => {
          bgmArgs.push('-i', ac.filePath);
          const delayMs = Math.max(0, Math.round((ac.startSec ?? 0) * 1000));
          const vol = Math.max(0, Math.min(1.5, (ac.volume ?? 100) / 100)).toFixed(2);
          const tStart = Math.max(0, ac.trimStartSec ?? 0);
          const tEnd = tStart + Math.max(0.2, ac.durationSec || 60);
          const cleanChain = ac.cleanAudio ? ',highpass=f=85,afftdn=nf=-22' : '';
          bgmFilters.push(
            `[${idx}:a]atrim=${tStart.toFixed(2)}:${tEnd.toFixed(2)},asetpts=PTS-STARTPTS${cleanChain},volume=${vol},adelay=${delayMs}|${delayMs},aresample=44100[ea${idx}]`
          );
          bgmLabels.push(`[ea${idx}]`);
        });
        if (bgmLabels.length === 1) {
          bgmFilters.push(`${bgmLabels[0]}aformat=sample_fmts=fltp:channel_layouts=stereo[eaout]`);
        } else {
          bgmFilters.push(
            `${bgmLabels.join('')}amix=inputs=${bgmLabels.length}:duration=longest:normalize=0,alimiter=limit=0.95,aformat=sample_fmts=fltp:channel_layouts=stereo[eaout]`
          );
        }
        const bgmScript = path.join(tempDir, 'extra_audio_mix.txt');
        await fs.writeFile(bgmScript, bgmFilters.join(';\n'), 'utf-8');
        const bgmRes = await runProcess(
          getFfmpegCmd(),
          [...bgmArgs, '-filter_complex_script', bgmScript, '-map', '[eaout]', '-c:a', 'aac', '-b:a', '128k', bgmMixPath],
          120000
        );
        if (bgmRes.code === 0 && fsSync.existsSync(bgmMixPath)) {
          presetOverlays.soundtrackPath = bgmMixPath;
          presetOverlays.soundtrackVolume = 100;
        }
      }
    }

    return await exportDubbedVideo(
      {
        videoPath: baseTimelineMp4,
        outputPath,
        cues,
        overlays: presetOverlays,
      },
      emitProgress
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
