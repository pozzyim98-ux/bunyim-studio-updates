import { app } from 'electron';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LicensePlan, LicenseStatus } from './types';

// Internal cryptographic signing secret for BUNYIM STUDIO PRO offline license verification
const LICENSE_HMAC_SECRET = 'BYP-98c4a12f-BUNYIM-STUDIO-PRO-2026-KHM-SECRET';
const STORE_AES_KEY_SALT = 'BYP-AES-GCM-SALT-2026';
const DEFAULT_OWNER_HASH = crypto
  .createHash('sha256')
  .update('BUNYIM@2026')
  .digest('hex');

const PLAN_META: Record<LicensePlan, { days: number | null; label: string }> = {
  '1M': { days: 30, label: '1 ខែ (30 Days)' },
  '3M': { days: 90, label: '3 ខែ (90 Days)' },
  '1Y': { days: 365, label: '1 ឆ្នាំ (365 Days)' },
  LIFE: { days: null, label: 'Lifetime (ប្រើរហូត)' },
};

interface StoredLicenseRecord {
  plan: LicensePlan;
  licenseKey: string;
  activatedAt: number; // epoch ms
  expiresAt: number | null; // epoch ms or null for LIFE
  lastSeenAt: number; // monotonic anti-clock-rollback guard
  redeemedNonces: string[];
  deviceId: string;
}

let cachedDeviceId: string | null = null;

function readWindowsMachineGuid(): string {
  try {
    if (process.platform === 'win32') {
      const out = execSync(
        'reg query HKLM\\SOFTWARE\\Microsoft\\Cryptography /v MachineGuid',
        { encoding: 'utf-8', windowsHide: true, timeout: 4000 }
      );
      const m = /MachineGuid\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
      if (m && m[1]) return m[1].trim();
    }
  } catch {
    // fallback below
  }
  const cpus = os.cpus();
  return `${os.hostname()}-${os.platform()}-${os.arch()}-${cpus[0]?.model ?? 'cpu'}`;
}

export function getDeviceId(): string {
  if (cachedDeviceId) return cachedDeviceId;
  const raw = readWindowsMachineGuid();
  const h = crypto
    .createHash('sha256')
    .update(raw)
    .digest('hex')
    .toUpperCase();
  cachedDeviceId = `BYM-${h.slice(0, 4)}-${h.slice(4, 8)}`;
  return cachedDeviceId;
}

function hashDeviceScope(deviceId: string): string {
  return crypto
    .createHash('sha256')
    .update(deviceId.trim().toUpperCase())
    .digest('hex')
    .toUpperCase()
    .slice(0, 8);
}

function signTokenPayload(payload: string): string {
  return crypto
    .createHmac('sha256', LICENSE_HMAC_SECRET)
    .update(payload)
    .digest('hex')
    .toUpperCase()
    .slice(0, 12);
}

export function verifyOwnerPassword(password: string): boolean {
  const candidate = crypto
    .createHash('sha256')
    .update(password.trim())
    .digest('hex');
  try {
    return crypto.timingSafeEqual(
      Buffer.from(candidate, 'hex'),
      Buffer.from(DEFAULT_OWNER_HASH, 'hex')
    );
  } catch {
    return false;
  }
}

export function generateLicenseKeyInternal(
  plan: LicensePlan,
  targetDeviceId?: string
): string {
  const scope =
    targetDeviceId && targetDeviceId.trim()
      ? hashDeviceScope(targetDeviceId)
      : 'ALL';
  const nonce = crypto.randomBytes(3).toString('hex').toUpperCase();
  const core = `${plan}-${scope}-${nonce}`;
  const sig = signTokenPayload(core);
  return `BYP-${core}-${sig}`;
}

function verifyLicenseKeyFormat(
  rawKey: string,
  currentDeviceId: string
): { valid: boolean; plan?: LicensePlan; nonce?: string; error?: string } {
  const clean = rawKey.trim().toUpperCase();
  const parts = clean.split('-');
  if (parts.length !== 5 || parts[0] !== 'BYP') {
    return {
      valid: false,
      error: 'ទម្រង់ពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ (ត្រូវផ្តើមដោយ BYP-...)',
    };
  }
  const [, tierRaw, scope, nonce, sig] = parts;
  if (
    tierRaw !== '1M' &&
    tierRaw !== '3M' &&
    tierRaw !== '1Y' &&
    tierRaw !== 'LIFE'
  ) {
    return { valid: false, error: 'ប្រភេទកញ្ចប់ License មិនត្រឹមត្រូវទេ។' };
  }
  const core = `${tierRaw}-${scope}-${nonce}`;
  const expectedSig = signTokenPayload(core);
  if (sig !== expectedSig) {
    return {
      valid: false,
      error: 'ពាក្យសម្ងាត់មិនត្រឹមត្រូវ ឬត្រូវបានក្លែងបន្លំ!',
    };
  }
  const myScope = hashDeviceScope(currentDeviceId);
  if (scope !== 'ALL' && scope !== myScope) {
    return {
      valid: false,
      error: `ពាក្យសម្ងាត់នេះសម្រាប់ម៉ាស៊ីនផ្សេង (Device ID របស់អ្នកគឺ ${currentDeviceId})`,
    };
  }
  return { valid: true, plan: tierRaw, nonce: `${nonce}-${sig}` };
}

function getLicenseFilePath(): string {
  return path.join(app.getPath('userData'), 'bunyim-license.enc');
}

function deriveStorageAesKey(deviceId: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`${STORE_AES_KEY_SALT}:${deviceId}:${LICENSE_HMAC_SECRET}`)
    .digest();
}

async function readStoredLicense(
  deviceId: string
): Promise<StoredLicenseRecord | null> {
  const filePath = getLicenseFilePath();
  if (!fsSync.existsSync(filePath)) return null;
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as { iv: string; tag: string; data: string };
    const key = deriveStorageAesKey(deviceId);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'hex'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'hex')),
      decipher.final(),
    ]).toString('utf-8');
    const rec = JSON.parse(plain) as StoredLicenseRecord;
    if (rec.deviceId !== deviceId) return null;
    return rec;
  } catch {
    return null;
  }
}

async function writeStoredLicense(
  deviceId: string,
  record: StoredLicenseRecord
): Promise<void> {
  const filePath = getLicenseFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const key = deriveStorageAesKey(deviceId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(record), 'utf-8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  await fs.writeFile(
    filePath,
    JSON.stringify({
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
    }),
    'utf-8'
  );
}

function maskKey(key: string): string {
  const clean = key.trim();
  if (clean.length <= 12) return clean;
  return `${clean.slice(0, 8)}••••${clean.slice(-4)}`;
}

export async function getLicenseStatus(): Promise<LicenseStatus> {
  const deviceId = getDeviceId();
  const record = await readStoredLicense(deviceId);

  if (!record || !record.licenseKey) {
    return {
      valid: false,
      expired: false,
      deviceId,
      message: 'សូមបញ្ចូលពាក្យសម្ងាត់ (License Key) ដើម្បីចូលប្រើកម្មវិធី។',
    };
  }

  const now = Date.now();
  // Anti-clock-rollback guard (allow up to 15 min timezone/NTP jitter)
  if (now < record.lastSeenAt - 15 * 60 * 1000) {
    return {
      valid: false,
      expired: true,
      clockTampered: true,
      deviceId,
      plan: record.plan,
      planLabel: PLAN_META[record.plan]?.label,
      maskedKey: maskKey(record.licenseKey),
      message:
        'រកឃើញការប្តូរម៉ោងកុំព្យូទ័រថយក្រោយ! សូមកែម៉ោងឱ្យត្រឹមត្រូវ ឬបញ្ចូលពាក្យសម្ងាត់ថ្មី។',
    };
  }

  // Update monotonic timestamp cleanly
  if (now > record.lastSeenAt + 30_000) {
    record.lastSeenAt = now;
    await writeStoredLicense(deviceId, record).catch(() => undefined);
  }

  if (record.plan === 'LIFE' || record.expiresAt === null) {
    return {
      valid: true,
      expired: false,
      deviceId,
      plan: record.plan,
      planLabel: PLAN_META[record.plan].label,
      activatedAt: new Date(record.activatedAt).toISOString(),
      expiresAt: null,
      daysLeft: null,
      maskedKey: maskKey(record.licenseKey),
      message: 'Lifetime License Active',
    };
  }

  if (now >= record.expiresAt) {
    return {
      valid: false,
      expired: true,
      deviceId,
      plan: record.plan,
      planLabel: PLAN_META[record.plan].label,
      activatedAt: new Date(record.activatedAt).toISOString(),
      expiresAt: new Date(record.expiresAt).toISOString(),
      daysLeft: 0,
      maskedKey: maskKey(record.licenseKey),
      message: `កញ្ចប់ ${PLAN_META[record.plan].label} របស់អ្នកបានផុតកំណត់ហើយ! សូមទិញពាក្យសម្ងាត់ថ្មីដើម្បីបន្តប្រើប្រាស់។`,
    };
  }

  const msLeft = record.expiresAt - now;
  const daysLeft = Math.max(1, Math.ceil(msLeft / 86_400_000));
  return {
    valid: true,
    expired: false,
    deviceId,
    plan: record.plan,
    planLabel: PLAN_META[record.plan].label,
    activatedAt: new Date(record.activatedAt).toISOString(),
    expiresAt: new Date(record.expiresAt).toISOString(),
    daysLeft,
    maskedKey: maskKey(record.licenseKey),
    message: `នៅសល់ ${daysLeft} ថ្ងៃ`,
  };
}

export async function activateLicenseKey(
  rawKey: string
): Promise<LicenseStatus> {
  const deviceId = getDeviceId();
  const check = verifyLicenseKeyFormat(rawKey, deviceId);
  if (!check.valid || !check.plan || !check.nonce) {
    throw new Error(check.error || 'Invalid license key.');
  }

  const existing = await readStoredLicense(deviceId);
  const usedSet = new Set(existing?.redeemedNonces ?? []);

  // Prevent re-using the exact same expired key again!
  if (usedSet.has(check.nonce) && check.plan !== 'LIFE') {
    throw new Error(
      'ពាក្យសម្ងាត់នេះត្រូវបានប្រើរួចហើយ! សូមទិញពាក្យសម្ងាត់ថ្មីដើម្បីបន្តប្រើប្រាស់។'
    );
  }

  const now = Date.now();
  const meta = PLAN_META[check.plan];
  let expiresAt: number | null = null;
  if (meta.days !== null) {
    const activeBase =
      existing &&
      existing.expiresAt &&
      existing.expiresAt > now &&
      now >= existing.lastSeenAt - 15 * 60 * 1000
        ? existing.expiresAt
        : now;
    expiresAt = activeBase + meta.days * 86_400_000;
  }

  usedSet.add(check.nonce);
  const nextRecord: StoredLicenseRecord = {
    plan: check.plan,
    licenseKey: rawKey.trim().toUpperCase(),
    activatedAt: now,
    expiresAt,
    lastSeenAt: now,
    redeemedNonces: Array.from(usedSet).slice(-100),
    deviceId,
  };

  await writeStoredLicense(deviceId, nextRecord);
  return getLicenseStatus();
}

export async function clearLicenseRecord(): Promise<LicenseStatus> {
  const filePath = getLicenseFilePath();
  await fs.rm(filePath, { force: true }).catch(() => undefined);
  return getLicenseStatus();
}
