import fs from 'node:fs';
import path from 'node:path';

export interface CrowdSecDecision {
  id?: number;
  origin?: string;
  type?: string;
  scope?: string;
  value?: string;
  duration?: string;
  scenario?: string;
}

export interface CrowdSecCheckResult {
  banned: boolean;
  reason?: string;
  scenario?: string;
  duration?: string;
}

const CACHE_TTL_MS = 10_000;
const MAX_CACHE_ENTRIES = 2000;
const decisionCache = new Map<string, { result: CrowdSecCheckResult; expiresAt: number }>();

function normalizeIp(raw: string): string {
  const first = raw.split(',')[0].trim();
  // Strip IPv4-mapped IPv6 prefix ::ffff:
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

function isLocalOrInvalidIp(ip: string): boolean {
  if (!ip || ip === 'unknown') return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  // Basic IPv4 / IPv6 character check to prevent query injection
  return !/^[0-9a-fA-F:.]+$/.test(ip);
}

export function isCrowdSecEnabled(): boolean {
  return Boolean(process.env.CROWDSEC_LAPI_URL?.trim() && process.env.CROWDSEC_BOUNCER_KEY?.trim());
}

/**
 * Queries CrowdSec Local API (LAPI) `/v1/decisions?ip=<ip>` with a short in-memory cache.
 * Works seamlessly behind ngrok tunnels where external client IPs arrive via X-Forwarded-For.
 */
export async function checkCrowdSecIp(rawIp: string): Promise<CrowdSecCheckResult> {
  const lapiUrl = process.env.CROWDSEC_LAPI_URL?.trim().replace(/\/+$/, '');
  const bouncerKey = process.env.CROWDSEC_BOUNCER_KEY?.trim();
  if (!lapiUrl || !bouncerKey) {
    return { banned: false };
  }

  const ip = normalizeIp(rawIp);
  if (isLocalOrInvalidIp(ip)) {
    return { banned: false };
  }

  const now = Date.now();
  const cached = decisionCache.get(ip);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${lapiUrl}/v1/decisions?ip=${encodeURIComponent(ip)}`, {
      method: 'GET',
      headers: {
        'X-Api-Key': bouncerKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { banned: false };
    }

    const body = (await res.json().catch(() => null)) as CrowdSecDecision[] | null;
    const activeBan = Array.isArray(body)
      ? body.find((d) => !d.type || d.type.toLowerCase() === 'ban')
      : undefined;

    const result: CrowdSecCheckResult = activeBan
      ? {
          banned: true,
          reason: `Blocked by CrowdSec (${activeBan.scenario || 'security policy'})`,
          scenario: activeBan.scenario,
          duration: activeBan.duration,
        }
      : { banned: false };

    if (decisionCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = decisionCache.keys().next().value;
      if (oldestKey) decisionCache.delete(oldestKey);
    }
    decisionCache.set(ip, { result, expiresAt: now + CACHE_TTL_MS });
    return result;
  } catch {
    // Fail open if CrowdSec LAPI is temporarily restarting so valid users aren't locked out
    return { banned: false };
  }
}

/**
 * Writes a sanitized single-line security event for CrowdSec log acquisition
 * (never logs passwords, TOTP codes, invite codes, or Bearer tokens).
 */
export function logAuthSecurityEvent(params: {
  ip: string;
  event: 'login_failed' | 'mfa_failed' | 'mfa_replay' | 'enroll_failed' | 'rate_limited' | 'crowdsec_banned';
  status: number;
  route: string;
}): void {
  const logPath = process.env.AUTH_LOG_PATH?.trim();
  if (!logPath) return;

  try {
    const dir = path.dirname(logPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const cleanIp = normalizeIp(params.ip).replace(/[\r\n\s]+/g, '') || 'unknown';
    const cleanRoute = params.route.replace(/[\r\n\s]+/g, '').slice(0, 80);
    const line = `${new Date().toISOString()} runguml-auth ip=${cleanIp} event=${params.event} status=${params.status} route=${cleanRoute}\n`;
    fs.appendFileSync(logPath, line, { encoding: 'utf8' });
  } catch {
    // Never interrupt request handling if log volume is read-only or unavailable
  }
}
