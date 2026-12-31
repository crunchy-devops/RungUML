import crypto from 'node:crypto';
import type { Role } from '../types/rungum.ts';

// Ephemeral fallback ensures no hardcoded signing key if SESSION_SECRET is unset
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

export const INVITE_VALIDITY_DAYS = 7;
export const INVITE_VALIDITY_MS = INVITE_VALIDITY_DAYS * 24 * 60 * 60 * 1000;
export const PASSWORD_HISTORY_LIMIT = 5;

const ROLE_WEIGHT: Record<Role, number> = {
  viewer: 1,
  reviewer: 2,
  editor: 3,
  owner: 4,
};

export function hasRequiredRole(userRole: Role, minRole: Role): boolean {
  return ROLE_WEIGHT[userRole] >= ROLE_WEIGHT[minRole];
}

export class RateLimitError extends Error {
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// Sliding-window rate limiter for login, 2FA verification, and enrollment attempts
const attemptBuckets = new Map<string, number[]>();
const RATE_WINDOW_MS = 5 * 60 * 1000;

export function checkRateLimit(bucketKey: string, maxAttempts: number, label: string): void {
  const now = Date.now();
  const recent = (attemptBuckets.get(bucketKey) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= maxAttempts) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    throw new RateLimitError(
      `Too many ${label} attempts. Please wait ${Math.ceil(retryAfterSec / 60)} minute(s) before trying again.`,
      retryAfterSec,
    );
  }
  attemptBuckets.set(bucketKey, recent);
}

export function recordFailedAttempt(bucketKey: string): void {
  const now = Date.now();
  const recent = (attemptBuckets.get(bucketKey) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  recent.push(now);
  attemptBuckets.set(bucketKey, recent);
}

export function clearFailedAttempts(bucketKey: string): void {
  attemptBuckets.delete(bucketKey);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function isPasswordReused(candidatePassword: string, currentHash?: string, history: string[] = []): boolean {
  if (currentHash && verifyPassword(candidatePassword, currentHash)) return true;
  return history.some((oldHash) => verifyPassword(candidatePassword, oldHash));
}

export function getServerEncryptionSecret(): string {
  return SESSION_SECRET;
}

export interface SessionPayload {
  purpose: 'session';
  sub: string;
  email: string;
  name: string;
  pv: number; // passwordVersion for instant session revocation on reset/removal/password rotation
  exp: number;
}

export interface MfaChallengePayload {
  purpose: 'mfa_challenge';
  jti: string;
  sub: string;
  email: string;
  name: string;
  pv: number;
  exp: number;
}

export interface MemberEnrollmentPayload {
  purpose: '2fa_enroll';
  sub: string;
  email: string;
  name: string;
  passwordHash: string;
  secEnc: string;
  pv: number;
  exp: number;
}

export interface SelfTwoFactorSetupPayload {
  purpose: '2fa_self_setup';
  sub: string;
  email: string;
  secEnc: string;
  pv: number;
  exp: number;
}

function signRawToken(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyRawToken<T extends { purpose?: string; exp?: number }>(token: string, expectedPurpose: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (parsed.purpose !== expectedPurpose || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signSessionToken(
  payload: { sub: string; email: string; name: string; pv?: number },
  ttlSeconds = 60 * 60 * 48,
): string {
  const fullPayload: SessionPayload = {
    purpose: 'session',
    sub: payload.sub,
    email: payload.email,
    name: payload.name,
    pv: payload.pv ?? 1,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  return signRawToken(fullPayload);
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parsed = verifyRawToken<SessionPayload>(token, 'session');
  if (!parsed || !parsed.sub) return null;
  return parsed;
}

export function signMfaChallengeToken(payload: { sub: string; email: string; name: string; pv: number }): {
  challengeToken: string;
  jti: string;
} {
  const jti = crypto.randomBytes(12).toString('hex');
  const fullPayload: MfaChallengePayload = {
    purpose: 'mfa_challenge',
    jti,
    sub: payload.sub,
    email: payload.email,
    name: payload.name,
    pv: payload.pv,
    exp: Math.floor(Date.now() / 1000) + 300, // 5 minute challenge window
  };
  return { challengeToken: signRawToken(fullPayload), jti };
}

export function verifyMfaChallengeToken(token: string): MfaChallengePayload | null {
  const parsed = verifyRawToken<MfaChallengePayload>(token, 'mfa_challenge');
  if (!parsed || !parsed.jti || !parsed.sub) return null;
  return parsed;
}

export function signMemberEnrollmentToken(payload: {
  sub: string;
  email: string;
  name: string;
  passwordHash: string;
  secEnc: string;
  pv: number;
}): string {
  const fullPayload: MemberEnrollmentPayload = {
    purpose: '2fa_enroll',
    ...payload,
    exp: Math.floor(Date.now() / 1000) + 15 * 60, // 15 minute enrollment window
  };
  return signRawToken(fullPayload);
}

export function verifyMemberEnrollmentToken(token: string): MemberEnrollmentPayload | null {
  const parsed = verifyRawToken<MemberEnrollmentPayload>(token, '2fa_enroll');
  if (!parsed || !parsed.sub || !parsed.secEnc) return null;
  return parsed;
}

export function signSelfTwoFactorSetupToken(payload: {
  sub: string;
  email: string;
  secEnc: string;
  pv: number;
}): string {
  const fullPayload: SelfTwoFactorSetupPayload = {
    purpose: '2fa_self_setup',
    ...payload,
    exp: Math.floor(Date.now() / 1000) + 15 * 60,
  };
  return signRawToken(fullPayload);
}

export function verifySelfTwoFactorSetupToken(token: string): SelfTwoFactorSetupPayload | null {
  const parsed = verifyRawToken<SelfTwoFactorSetupPayload>(token, '2fa_self_setup');
  if (!parsed || !parsed.sub || !parsed.secEnc) return null;
  return parsed;
}

export function generateApiToken(): { rawToken: string; prefix: string; tokenHash: string } {
  const rawToken = `rgm_${crypto.randomBytes(24).toString('base64url')}`;
  const prefix = rawToken.slice(0, 12);
  const tokenHash = hashApiToken(rawToken);
  return { rawToken, prefix, tokenHash };
}

export function hashApiToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
