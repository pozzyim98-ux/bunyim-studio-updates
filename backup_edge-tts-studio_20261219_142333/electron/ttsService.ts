import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type {
  DubProgressEvent,
  EdgeVoice,
  EnvironmentStatus,
  TtsSynthesizeRequest,
  TtsSynthesizeResult,
} from './types';

interface RawEdgeVoice {
  ShortName: string;
  FriendlyName: string;
  Gender: string;
  Locale: string;
  VoiceTag?: {
    ContentCategories?: string[];
    VoicePersonalities?: string[];
  };
}

export function getUtf8Env(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
  };
}

const activeProcesses = new Set<ChildProcess>();
let jobsCancelledFlag = false;

export function resetJobCancellation(): void {
  jobsCancelledFlag = false;
}

export function isJobCancelled(): boolean {
  return jobsCancelledFlag;
}

export function cancelAllActiveJobs(): void {
  jobsCancelledFlag = true;
  for (const child of Array.from(activeProcesses)) {
    const pid = child.pid;
    try {
      if (process.platform === 'win32' && pid) {
        execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined);
      } else {
        child.kill('SIGKILL');
      }
    } catch {
      // ignore already exited
    }
  }
  activeProcesses.clear();
}

export function runProcess(
  command: string,
  args: string[],
  timeoutMs = 120000,
  onStderrLine?: (line: string) => void
): Promise<{ stdout: string; stderr: string; code: number }> {
  if (jobsCancelledFlag) {
    return Promise.reject(new Error('Job cancelled by user.'));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: getUtf8Env(),
      windowsHide: true,
    });
    activeProcesses.add(child);

    let stdout = '';
    let stderr = '';
    let stderrLineBuf = '';
    let settled = false;

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            child.kill();
            if (!settled) {
              settled = true;
              activeProcesses.delete(child);
              reject(
                new Error(`Process "${command}" timed out after ${timeoutMs}ms`)
              );
            }
          }, timeoutMs)
        : null;

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf-8');
      if (onStderrLine) {
        stderrLineBuf += txt;
        const lines = stderrLineBuf.split(/\r?\n/);
        stderrLineBuf = lines.pop() ?? '';
        for (const l of lines) {
          if (l.startsWith('PROGRESS:')) {
            onStderrLine(l);
          } else {
            stderr += l + '\n';
          }
        }
      } else {
        stderr += txt;
      }
    });

    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      activeProcesses.delete(child);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      activeProcesses.delete(child);
      if (settled) return;
      settled = true;
      if (stderrLineBuf.trim()) {
        if (onStderrLine && stderrLineBuf.startsWith('PROGRESS:')) {
          onStderrLine(stderrLineBuf);
        } else {
          stderr += stderrLineBuf;
        }
      }
      if (jobsCancelledFlag) {
        reject(new Error('Job cancelled by user.'));
        return;
      }
      resolve({ stdout, stderr, code: code ?? 0 });
    });
  });
}

function resolveBinaryPath(exeName: string): string | null {
  const candidates = [
    path.resolve(__dirname, '..', 'bin', exeName),
    path.resolve(__dirname, '..', '..', 'bin', exeName),
    path.resolve(process.cwd(), 'bin', exeName),
    path.resolve(process.cwd(), '..', 'bin', exeName),
    process.resourcesPath ? path.join(process.resourcesPath, 'bin', exeName) : '',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fsSync.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function resolveFfmpegPath(): string | null {
  return resolveBinaryPath('ffmpeg.exe');
}

export function resolveFfprobePath(): string | null {
  return resolveBinaryPath('ffprobe.exe');
}

export function getManagedPythonDir(): string {
  const base =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'BUNYIM-STUDIO-PRO', 'python-runtime');
}

export function getManagedPythonExe(): string {
  return path.join(getManagedPythonDir(), 'python.exe');
}

function listCandidatePythons(): string[] {
  const localApp =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const raw = [
    getManagedPythonExe(),
    path.resolve(__dirname, '..', '..', '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.cwd(), '..', '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.cwd(), '.venv', 'Scripts', 'python.exe'),
    path.join(localApp, 'Programs', 'Python', 'Python313', 'python.exe'),
    path.join(localApp, 'Programs', 'Python', 'Python312', 'python.exe'),
    path.join(localApp, 'Programs', 'Python', 'Python311', 'python.exe'),
    path.join(localApp, 'Programs', 'Python', 'Python310', 'python.exe'),
    'C:\\Python312\\python.exe',
    'C:\\Python311\\python.exe',
    'C:\\Python310\\python.exe',
  ];
  const existing = raw.filter((p) => fsSync.existsSync(p));
  existing.push('python');
  return Array.from(new Set(existing));
}

let cachedPythonCmd: string | null = null;

export function clearCachedPythonCmd(): void {
  cachedPythonCmd = null;
}

export function getPythonCmd(): string {
  if (cachedPythonCmd) return cachedPythonCmd;
  for (const candidate of listCandidatePythons()) {
    if (candidate === 'python') return 'python';
    if (fsSync.existsSync(candidate)) {
      cachedPythonCmd = candidate;
      return candidate;
    }
  }
  return 'python';
}

function downloadHttpsToFile(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https://') ? https : http;
    const req = client.get(
      url,
      { headers: { 'User-Agent': 'BUNYIM-STUDIO-PRO' }, timeout: 60000 },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          resolve(downloadHttpsToFile(res.headers.location, destPath));
          return;
        }
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode} downloading ${url}`));
          return;
        }
        const stream = fsSync.createWriteStream(destPath);
        res.pipe(stream);
        stream.on('finish', () => stream.close(() => resolve()));
        stream.on('error', reject);
      }
    );
    req.on('error', reject);
  });
}

async function resolveBestPythonForCheck(): Promise<string | null> {
  const checkScript =
    'import importlib.util, json; print(json.dumps({"edge": importlib.util.find_spec("edge_tts") is not None, "whisper": importlib.util.find_spec("faster_whisper") is not None, "genai": importlib.util.find_spec("google.genai") is not None}))';

  let firstValidPython: string | null = null;
  for (const candidate of listCandidatePythons()) {
    try {
      const verRes = await runProcess(candidate, ['--version'], 5000);
      if (verRes.code !== 0 || !/python\s+3\./i.test(verRes.stdout + verRes.stderr)) {
        continue;
      }
      if (!firstValidPython) firstValidPython = candidate;
      const pkgRes = await runProcess(candidate, ['-c', checkScript], 8000);
      if (pkgRes.code === 0) {
        const pkgs = JSON.parse(pkgRes.stdout.trim()) as {
          edge: boolean;
          whisper: boolean;
        };
        if (pkgs.edge && pkgs.whisper) {
          cachedPythonCmd = candidate;
          return candidate;
        }
      }
    } catch {
      // try next candidate
    }
  }
  if (firstValidPython) {
    cachedPythonCmd = firstValidPython;
  }
  return firstValidPython;
}

export async function installAiEngines(
  emitProgress?: (evt: DubProgressEvent) => void
): Promise<EnvironmentStatus> {
  resetJobCancellation();
  clearCachedPythonCmd();

  let pyExe = await resolveBestPythonForCheck();
  let hasPip = false;
  if (pyExe) {
    try {
      const pipChk = await runProcess(pyExe, ['-m', 'pip', '--version'], 8000);
      hasPip = pipChk.code === 0;
    } catch {
      hasPip = false;
    }
  }

  if (!pyExe || !hasPip) {
    const runtimeDir = getManagedPythonDir();
    const managedExe = getManagedPythonExe();
    await fs.mkdir(runtimeDir, { recursive: true });

    if (!fsSync.existsSync(managedExe)) {
      emitProgress?.({
        jobId: 'ai-setup',
        stage: 'python',
        progress: 15,
        message: 'កំពុងទាញយក Python 3.11 Runtime (~10 MB)...',
      });
      const pyZip = path.join(runtimeDir, 'python-3.11.9-embed-amd64.zip');
      await downloadHttpsToFile(
        'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip',
        pyZip
      );
      await runProcess('tar.exe', ['-xf', pyZip, '-C', runtimeDir], 60000);
      await fs.rm(pyZip, { force: true });
    }

    // Enable site-packages inside embeddable Python (.pth)
    const pthPath = path.join(runtimeDir, 'python311._pth');
    if (fsSync.existsSync(pthPath)) {
      const pthText = await fs.readFile(pthPath, 'utf-8');
      if (pthText.includes('#import site')) {
        await fs.writeFile(
          pthPath,
          pthText.replace('#import site', 'import site'),
          'utf-8'
        );
      }
    }

    const pipChkManaged = await runProcess(
      managedExe,
      ['-m', 'pip', '--version'],
      8000
    ).catch(() => ({ code: 1 }));
    if (pipChkManaged.code !== 0) {
      emitProgress?.({
        jobId: 'ai-setup',
        stage: 'pip',
        progress: 35,
        message: 'កំពុងរៀបចំ pip installer...',
      });
      const getPipPath = path.join(runtimeDir, 'get-pip.py');
      await downloadHttpsToFile(
        'https://bootstrap.pypa.io/get-pip.py',
        getPipPath
      );
      const gpRes = await runProcess(managedExe, [getPipPath], 180000);
      await fs.rm(getPipPath, { force: true });
      if (gpRes.code !== 0) {
        throw new Error(gpRes.stderr.trim() || 'Failed to install pip.');
      }
    }
    pyExe = managedExe;
    cachedPythonCmd = managedExe;
  }

  emitProgress?.({
    jobId: 'ai-setup',
    stage: 'packages',
    progress: 55,
    message:
      'កំពុងដំឡើង AI Packages (edge-tts, faster-whisper, google-genai, numpy)...',
  });

  const pipRes = await runProcess(
    pyExe,
    [
      '-m',
      'pip',
      'install',
      '--upgrade',
      '--no-warn-script-location',
      'edge-tts',
      'faster-whisper',
      'google-genai',
      'numpy',
    ],
    600000
  );
  if (pipRes.code !== 0) {
    throw new Error(
      pipRes.stderr.trim() || pipRes.stdout.trim() || 'pip install failed.'
    );
  }

  clearCachedPythonCmd();
  emitProgress?.({
    jobId: 'ai-setup',
    stage: 'done',
    progress: 100,
    message: 'ដំឡើង AI Engine រួចរាល់ ១០០%!',
  });
  return checkEnvironment();
}

export async function checkEnvironment(): Promise<EnvironmentStatus> {
  const ffmpegPath = resolveFfmpegPath();
  let ffmpegAvailable = Boolean(ffmpegPath);

  if (!ffmpegAvailable) {
    try {
      const res = await runProcess('ffmpeg', ['-version'], 5000);
      ffmpegAvailable = res.code === 0;
    } catch {
      ffmpegAvailable = false;
    }
  }

  try {
    const pyCmd = (await resolveBestPythonForCheck()) || getPythonCmd();
    const pyRes = await runProcess(pyCmd, ['--version'], 5000);
    if (pyRes.code !== 0) {
      return {
        pythonAvailable: false,
        edgeTtsAvailable: false,
        ffmpegAvailable,
        fasterWhisperAvailable: false,
        googleGenaiAvailable: false,
        error: 'ម៉ាស៊ីននេះមិនទាន់មាន Python ទេ។ សូមចុច "ដំឡើង AI ស្វ័យប្រវត្តិ" ខាងលើ!',
      };
    }

    const pythonVersion = (pyRes.stdout || pyRes.stderr).trim();
    const checkScript = [
      'import importlib.util, json',
      'print(json.dumps({',
      '  "edge": importlib.util.find_spec("edge_tts") is not None,',
      '  "whisper": importlib.util.find_spec("faster_whisper") is not None,',
      '  "genai": importlib.util.find_spec("google.genai") is not None',
      '}))',
    ].join('\n');

    const pkgRes = await runProcess(pyCmd, ['-c', checkScript], 8000);
    let pkgs = { edge: false, whisper: false, genai: false };
    if (pkgRes.code === 0) {
      try {
        pkgs = JSON.parse(pkgRes.stdout.trim()) as typeof pkgs;
      } catch {
        // Keep defaults
      }
    }

    if (!pkgs.edge || !pkgs.whisper) {
      return {
        pythonAvailable: true,
        edgeTtsAvailable: pkgs.edge,
        ffmpegAvailable,
        fasterWhisperAvailable: pkgs.whisper,
        googleGenaiAvailable: pkgs.genai,
        pythonVersion,
        error:
          'ខ្វះ AI Engine (edge-tts / faster-whisper) — សូមចុច "ដំឡើង AI ស្វ័យប្រវត្តិ" ១ ដងដំបូង!',
      };
    }

    return {
      pythonAvailable: true,
      edgeTtsAvailable: true,
      ffmpegAvailable,
      fasterWhisperAvailable: pkgs.whisper,
      googleGenaiAvailable: pkgs.genai,
      pythonVersion,
    };
  } catch (error) {
    return {
      pythonAvailable: false,
      edgeTtsAvailable: false,
      ffmpegAvailable,
      fasterWhisperAvailable: false,
      googleGenaiAvailable: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const FALLBACK_VOICES: EdgeVoice[] = [
  {
    shortName: 'km-KH-PisethNeural',
    friendlyName: 'Microsoft Piseth Online (Natural) - Khmer (Cambodia)',
    gender: 'Male',
    locale: 'km-KH',
    contentCategories: ['General'],
    voicePersonalities: ['Friendly', 'Positive'],
  },
  {
    shortName: 'km-KH-SreymomNeural',
    friendlyName: 'Microsoft Sreymom Online (Natural) - Khmer (Cambodia)',
    gender: 'Female',
    locale: 'km-KH',
    contentCategories: ['General'],
    voicePersonalities: ['Friendly', 'Positive'],
  },
  {
    shortName: 'en-US-AriaNeural',
    friendlyName: 'Microsoft Aria Online (Natural) - English (United States)',
    gender: 'Female',
    locale: 'en-US',
    contentCategories: ['General'],
    voicePersonalities: ['Positive', 'Confident'],
  },
];

export async function listEdgeVoices(): Promise<EdgeVoice[]> {
  const script =
    'import asyncio, json, edge_tts; print(json.dumps(asyncio.run(edge_tts.list_voices()), ensure_ascii=False))';

  try {
    const result = await runProcess(getPythonCmd(), ['-c', script], 30000);
    if (result.code !== 0) {
      return FALLBACK_VOICES;
    }

    const rawVoices = JSON.parse(result.stdout) as RawEdgeVoice[];

    const mapped: EdgeVoice[] = rawVoices.map((v) => ({
      shortName: v.ShortName,
      friendlyName: v.FriendlyName,
      gender: v.Gender,
      locale: v.Locale,
      contentCategories: v.VoiceTag?.ContentCategories ?? [],
      voicePersonalities: v.VoiceTag?.VoicePersonalities ?? [],
    }));

    return mapped.sort((a, b) => {
      const rank = (locale: string) => {
        if (locale.startsWith('km-')) return 0;
        if (locale === 'en-US') return 1;
        if (locale.startsWith('en-')) return 2;
        return 3;
      };
      const diff = rank(a.locale) - rank(b.locale);
      return diff !== 0 ? diff : a.shortName.localeCompare(b.shortName);
    });
  } catch {
    return FALLBACK_VOICES;
  }
}

export function formatSignedValue(value: number, unit: '%' | 'Hz'): string {
  const rounded = Math.round(value);
  return `${rounded >= 0 ? '+' : ''}${rounded}${unit}`;
}

export function getWorkerScriptPath(): string {
  const candidates = [
    process.resourcesPath
      ? path.join(process.resourcesPath, 'python', 'dub_worker.py')
      : '',
    path.resolve(__dirname, '..', 'electron', 'python', 'dub_worker.py'),
    path.resolve(process.cwd(), 'electron', 'python', 'dub_worker.py'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fsSync.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('Could not locate dub_worker.py script.');
}

export async function synthesizeToFile(params: {
  text: string;
  voice: string;
  rate: number;
  pitch: number;
  volume: number;
  mp3OutPath: string;
  srtOutPath?: string;
}): Promise<void> {
  const trimmed = params.text.trim();
  if (!trimmed) {
    throw new Error('Text cannot be empty.');
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edge-tts-txt-'));
  const payloadPath = path.join(tempDir, 'synth.json');
  try {
    await fs.writeFile(
      payloadPath,
      JSON.stringify({
        text: trimmed,
        voice: params.voice,
        rate: formatSignedValue(params.rate, '%'),
        pitch: formatSignedValue(params.pitch, 'Hz'),
        volume: formatSignedValue(params.volume, '%'),
        mp3Path: params.mp3OutPath,
        srtPath: params.srtOutPath,
      }),
      'utf-8'
    );

    const res = await runProcess(
      getPythonCmd(),
      [getWorkerScriptPath(), 'synthesize-one', '--input', payloadPath],
      90000
    );
    if (res.code !== 0) {
      throw new Error(
        res.stderr.trim() || res.stdout.trim() || 'Edge TTS synthesis failed.'
      );
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

export async function synthesizeWithEdgeTts(
  request: TtsSynthesizeRequest
): Promise<TtsSynthesizeResult> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edge-tts-studio-'));
  const mp3Path = path.join(tempDir, 'output.mp3');
  const srtPath = path.join(tempDir, 'output.srt');
  const wavPath = path.join(tempDir, 'output.wav');

  try {
    await synthesizeToFile({
      text: request.text,
      voice: request.voice,
      rate: request.rate,
      pitch: request.pitch,
      volume: request.volume,
      mp3OutPath: mp3Path,
      srtOutPath: srtPath,
    });

    let finalPath = mp3Path;
    let mimeType = 'audio/mpeg';

    if (request.format === 'wav') {
      const ffmpegCmd = resolveFfmpegPath() ?? 'ffmpeg';
      const ffRes = await runProcess(
        ffmpegCmd,
        ['-y', '-i', mp3Path, '-ar', '44100', '-ac', '2', wavPath],
        45000
      );
      if (ffRes.code !== 0) {
        throw new Error(
          ffRes.stderr.trim() || 'FFmpeg failed while converting audio to WAV.'
        );
      }
      finalPath = wavPath;
      mimeType = 'audio/wav';
    }

    const audioBuffer = await fs.readFile(finalPath);
    let srtContent = '';
    try {
      srtContent = await fs.readFile(srtPath, 'utf-8');
    } catch {
      srtContent = '';
    }

    return {
      audioBase64: audioBuffer.toString('base64'),
      mimeType,
      format: request.format,
      srtContent,
      voice: request.voice,
      createdAt: new Date().toISOString(),
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
