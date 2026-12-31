import crypto from 'node:crypto';
import QRCode from 'qrcode';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// Ambiguity-free alphabet (excludes 0, O, 1, I) matching modelisation-app 2FA module
const SAFE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

export interface HashedRecoveryCode {
  salt: string;
  hash: string;
}

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** 20 bytes = 160-bit RFC 6238 secret (32 Base32 characters). */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/** Formats a Base32 secret into 4-character readable groups for manual authenticator entry. */
export function formatBase32ForDisplay(secret: string): string {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  return clean.replace(/(.{4})(?=.)/g, '$1 ');
}

export function buildOtpAuthUri(email: string, secretBase32: string, issuer = 'rungUML'): string {
  const cleanIssuer = issuer.trim();
  const label = `${encodeURIComponent(cleanIssuer)}:${encodeURIComponent(email.trim())}`;
  const query = new URLSearchParams({
    secret: secretBase32.replace(/\s+/g, '').toUpperCase(),
    issuer: cleanIssuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

export async function buildOtpQrDataUrl(otpauthUrl: string): Promise<string> {
  return QRCode.toDataURL(otpauthUrl, {
    width: 220,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
}

export function generateTotpForCounter(secretBase32: string, counter: number): string {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binary % 10 ** TOTP_DIGITS;
  return otp.toString().padStart(TOTP_DIGITS, '0');
}

export function generateCurrentTotp(secretBase32: string, nowMs = Date.now()): string {
  const step = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  return generateTotpForCounter(secretBase32, step);
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code with ±1 window (30s skew tolerance)
 * and distinguishes replayed steps from invalid codes.
 */
export function verifyTotpCode(
  secretBase32: string,
  submittedCode: string,
  lastUsedStep = -1,
  window = 1,
  nowMs = Date.now(),
): { valid: boolean; matchedStep: number; replayed?: boolean } {
  const normalized = submittedCode.replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(normalized)) {
    return { valid: false, matchedStep: -1 };
  }

  const key = base32Decode(secretBase32);
  if (key.length < 10) {
    return { valid: false, matchedStep: -1 };
  }

  const currentStep = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  const submittedBuf = Buffer.from(normalized, 'utf8');

  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = generateTotpForCounter(secretBase32, step);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (submittedBuf.length === expectedBuf.length && crypto.timingSafeEqual(submittedBuf, expectedBuf)) {
      if (step <= lastUsedStep) {
        return { valid: false, matchedStep: -1, replayed: true };
      }
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false, matchedStep: -1 };
}

// Symmetric AES-256-GCM encryption for TOTP secrets at rest
function deriveEncryptionKey(secretMaterial: string): Buffer {
  return crypto.createHash('sha256').update(`runguml-totp-aes256gcm-v1:${secretMaterial}`).digest();
}

export function encryptTotpSecret(plainSecret: string, secretMaterial: string): string {
  const key = deriveEncryptionKey(secretMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainSecret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptTotpSecret(cipherText: string, secretMaterial: string): string | null {
  try {
    const key = deriveEncryptionKey(secretMaterial);
    let ivB64: string;
    let tagB64: string;
    let dataB64: string;

    if (cipherText.startsWith('v1:')) {
      const parts = cipherText.split(':');
      if (parts.length !== 4) return null;
      [, ivB64, tagB64, dataB64] = parts;
    } else {
      // Backwards-compatible fallback for legacy dot-delimited records
      const parts = cipherText.split('.');
      if (parts.length !== 3) return null;
      [ivB64, tagB64, dataB64] = parts;
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Generates single-use backup recovery codes (ambiguity-free XXXX-XXXX format). */
export function generateRecoveryCodes(count = 6): { plaintext: string[]; hashed: HashedRecoveryCode[] } {
  const plaintext: string[] = [];
  const hashed: HashedRecoveryCode[] = [];
  for (let i = 0; i < count; i++) {
    let partA = '';
    let partB = '';
    for (let j = 0; j < 4; j++) {
      partA += SAFE_CODE_ALPHABET[crypto.randomInt(0, SAFE_CODE_ALPHABET.length)];
      partB += SAFE_CODE_ALPHABET[crypto.randomInt(0, SAFE_CODE_ALPHABET.length)];
    }
    const formatted = `${partA}-${partB}`;
    plaintext.push(formatted);
    hashed.push(hashSaltedRecoveryCode(formatted));
  }
  return { plaintext, hashed };
}

export function hashSaltedRecoveryCode(code: string): HashedRecoveryCode {
  const normalized = normalizeRecoveryCode(code);
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHmac('sha256', salt).update(`runguml-recovery:v1:${normalized}`).digest('hex');
  return { salt, hash };
}

export function consumeSaltedRecoveryCode(
  stored: HashedRecoveryCode[],
  submittedCode: string,
): { matched: boolean; remaining: HashedRecoveryCode[] } {
  const normalized = normalizeRecoveryCode(submittedCode);
  if (normalized.length < 6) {
    return { matched: false, remaining: stored };
  }
  for (let i = 0; i < stored.length; i++) {
    const entry = stored[i];
    const candidate = crypto.createHmac('sha256', entry.salt).update(`runguml-recovery:v1:${normalized}`).digest('hex');
    const a = Buffer.from(candidate, 'hex');
    const b = Buffer.from(entry.hash, 'hex');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      const remaining = [...stored.slice(0, i), ...stored.slice(i + 1)];
      return { matched: true, remaining };
    }
  }
  return { matched: false, remaining: stored };
}

/** Generates a one-time 12-char invite code formatted XXXX-XXXX-XXXX. */
export function generateInviteCode(): string {
  const groups: string[] = [];
  for (let g = 0; g < 3; g++) {
    let group = '';
    for (let i = 0; i < 4; i++) {
      group += SAFE_CODE_ALPHABET[crypto.randomInt(0, SAFE_CODE_ALPHABET.length)];
    }
    groups.push(group);
  }
  return groups.join('-');
}

export function hashInviteCode(code: string): string {
  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return crypto.createHash('sha256').update(`runguml-invite:v1:${normalized}`).digest('hex');
}

export function verifyInviteCodeHash(submittedCode: string, storedHash: string): boolean {
  const candidate = hashInviteCode(submittedCode);
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
