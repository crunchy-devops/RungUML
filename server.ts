import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import type { DiagramType, PresenceMember, Role, WordcraftBlock } from './src/types/rungum.ts';
import {
  checkRateLimit,
  clearFailedAttempts,
  generateApiToken,
  getServerEncryptionSecret,
  hashApiToken,
  hashPassword,
  hasRequiredRole,
  INVITE_VALIDITY_MS,
  isPasswordReused,
  RateLimitError,
  recordFailedAttempt,
  signMemberEnrollmentToken,
  signMfaChallengeToken,
  signSelfTwoFactorSetupToken,
  signSessionToken,
  verifyMemberEnrollmentToken,
  verifyMfaChallengeToken,
  verifyPassword,
  verifySelfTwoFactorSetupToken,
  verifySessionToken,
} from './src/server/auth.ts';
import {
  buildOtpAuthUri,
  buildOtpQrDataUrl,
  consumeSaltedRecoveryCode,
  decryptTotpSecret,
  encryptTotpSecret,
  formatBase32ForDisplay,
  generateInviteCode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashInviteCode,
  verifyInviteCodeHash,
  verifyTotpCode,
} from './src/server/totp.ts';
import { compileDocumentMarkdown, executeCliCommand } from './src/server/cli-engine.ts';
import { checkCrowdSecIp, isCrowdSecEnabled, logAuthSecurityEvent } from './src/server/crowdsec.ts';
import { pickUserColor, store } from './src/server/store.ts';

interface AuthContext {
  userId: string;
  email: string;
  name: string;
  role: Role;
  twoFactorEnabled: boolean;
  via: 'session' | 'api_token';
}

interface AuthedRequest extends express.Request {
  auth?: AuthContext;
}

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Track consumed MFA challenge JTIs in memory to prevent replay
const consumedMfaChallenges = new Map<string, number>();

function markMfaChallengeConsumed(jti: string): boolean {
  const now = Date.now();
  for (const [key, exp] of consumedMfaChallenges.entries()) {
    if (exp <= now) consumedMfaChallenges.delete(key);
  }
  if (consumedMfaChallenges.has(jti)) return false;
  consumedMfaChallenges.set(jti, now + 6 * 60 * 1000);
  return true;
}

function getClientIp(req: express.Request): string {
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function sendRateLimitError(req: express.Request, res: express.Response, err: RateLimitError): void {
  logAuthSecurityEvent({
    ip: getClientIp(req),
    event: 'rate_limited',
    status: 429,
    route: req.path,
  });
  res.setHeader('Retry-After', String(err.retryAfterSeconds));
  res.status(429).json({ error: err.message, retryAfterSeconds: err.retryAfterSeconds });
}

function resolveAuthFromHeader(headerValue?: string): AuthContext | null {
  if (!headerValue || !headerValue.startsWith('Bearer ')) return null;
  const raw = headerValue.slice('Bearer '.length).trim();
  if (!raw) return null;

  if (raw.startsWith('rgm_')) {
    const tokenHash = hashApiToken(raw);
    const tokenRecord = store.findTokenByHash(tokenHash);
    if (!tokenRecord) return null;
    return {
      userId: `token:${tokenRecord.id}`,
      email: tokenRecord.createdBy,
      name: `CLI Token (${tokenRecord.name})`,
      role: tokenRecord.role,
      twoFactorEnabled: true,
      via: 'api_token',
    };
  }

  const payload = verifySessionToken(raw);
  if (!payload) return null;
  const user = store.findUserById(payload.sub);
  if (!user) return null;
  if (user.accountStatus === 'pending_enrollment') return null;
  if ((user.passwordVersion ?? 1) !== payload.pv) return null;
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    twoFactorEnabled: Boolean(user.twoFactorEnabled && user.totpSecretEnc),
    via: 'session',
  };
}

function requireRole(minRole: Role, options?: { bypass2faPolicy?: boolean }) {
  return (req: AuthedRequest, res: express.Response, next: express.NextFunction): void => {
    const auth = resolveAuthFromHeader(req.headers.authorization);
    if (!auth) {
      res.status(401).json({ error: 'Authentication required. Sign in to perform this action.' });
      return;
    }
    if (!hasRequiredRole(auth.role, minRole)) {
      res.status(403).json({
        error: `Insufficient permissions: role "${auth.role}" cannot perform actions requiring "${minRole}".`,
      });
      return;
    }
    if (
      !options?.bypass2faPolicy &&
      auth.via === 'session' &&
      (minRole === 'editor' || minRole === 'owner') &&
      store.getSecurityPolicy().require2faForEditors &&
      !auth.twoFactorEnabled
    ) {
      res.status(403).json({
        error: 'Workspace policy requires Two-Factor Authentication (2FA) before modifying workspace resources.',
        code: 'TWO_FACTOR_REQUIRED',
      });
      return;
    }
    req.auth = auth;
    next();
  };
}

// Track live WebSocket sessions for multi-user presence
interface ConnectedClient {
  socket: WebSocket;
  presence: PresenceMember;
}

const clients = new Map<string, ConnectedClient>();

function broadcastEvent(type: string, payload: unknown, excludeClientId?: string): void {
  const frame = JSON.stringify({ type, payload, timestamp: new Date().toISOString() });
  for (const [cid, client] of clients.entries()) {
    if (cid === excludeClientId) continue;
    if (client.socket.readyState === WebSocket.OPEN) {
      client.socket.send(frame);
    }
  }
}

function broadcastPresence(): void {
  const members = Array.from(clients.values()).map((c) => c.presence);
  broadcastEvent('presence:sync', members);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Lightweight health check for Docker & load-balancer probes
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'runguml-backend',
      crowdsecEnabled: isCrowdSecEnabled(),
      timestamp: new Date().toISOString(),
    });
  });

  // Internal CrowdSec LAPI bouncer verification endpoint (invoked by Nginx auth_request on /, /api/, and /ws)
  app.get('/api/internal/crowdsec-check', async (req, res) => {
    const clientIp = getClientIp(req);
    const verdict = await checkCrowdSecIp(clientIp);
    if (verdict.banned) {
      logAuthSecurityEvent({
        ip: clientIp,
        event: 'crowdsec_banned',
        status: 403,
        route: String(req.headers['x-original-uri'] || '/'),
      });
      res.status(403).json({ error: verdict.reason || 'Access denied by CrowdSec security policy.' });
      return;
    }
    res.status(204).end();
  });

  // Enforce CrowdSec decisions on direct /api/* requests when CrowdSec LAPI is configured
  app.use('/api', async (req, res, next) => {
    if (req.path === '/health' || req.path === '/internal/crowdsec-check') {
      next();
      return;
    }
    if (!isCrowdSecEnabled()) {
      next();
      return;
    }
    const clientIp = getClientIp(req);
    const verdict = await checkCrowdSecIp(clientIp);
    if (verdict.banned) {
      res.status(403).json({ error: verdict.reason || 'Access denied by CrowdSec security policy.' });
      return;
    }
    next();
  });

  // Public workspace snapshot (read-only view for immediate exploration)
  app.get('/api/workspace', (_req, res) => {
    res.json({
      ...store.getPublicState(),
      ownerClaimed: store.isOwnerClaimed(),
      presence: Array.from(clients.values()).map((c) => c.presence),
    });
  });

  // Auth: Register account (first user claims Owner, subsequent users default to Editor)
  app.post('/api/auth/register', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !email.includes('@') || email.length > 120) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (!name || name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    const existing = store.findUserByEmail(email);
    if (existing) {
      if (existing.accountStatus === 'pending_enrollment') {
        res.status(409).json({
          error: 'This email has a pending 2FA invitation. Switch to "Activate Invite" and use your 12-character invite code.',
        });
        return;
      }
      res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
      return;
    }

    const isFirstOwner = !store.isOwnerClaimed();
    const role: Role = isFirstOwner ? 'owner' : 'editor';
    const user = store.createUser({
      email,
      name,
      role,
      passwordHash: hashPassword(password),
      claimOwner: isFirstOwner,
    });

    store.appendAudit({
      actorEmail: user.email,
      actorRole: user.role,
      action: isFirstOwner ? 'auth.owner_claimed' : 'auth.registered',
      resourceType: 'rbac',
      resourceId: user.id,
      summary: isFirstOwner
        ? `${user.name} claimed workspace ownership (${user.email})`
        : `${user.name} joined workspace as ${user.role}`,
    });

    const token = signSessionToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      pv: user.passwordVersion ?? 1,
    });
    const publicUser = store.toPublicUser(user);
    broadcastEvent('rbac:updated', publicUser);
    res.status(201).json({ token, user: publicUser });
  });

  // Auth: Login with email + password (Step 1 — returns 2FA challenge if enrolled)
  app.post('/api/auth/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const bucketKey = `login:${getClientIp(req)}:${email || 'empty'}`;

    try {
      checkRateLimit(bucketKey, 6, 'sign-in');
    } catch (err) {
      if (err instanceof RateLimitError) {
        sendRateLimitError(req, res, err);
        return;
      }
      throw err;
    }

    const user = store.findUserByEmail(email);
    if (user && user.accountStatus === 'pending_enrollment') {
      res.status(403).json({
        error:
          'Your account is awaiting first-time 2FA activation. Open "Activate Invite" and enter your invite code or click your activation link.',
        code: 'PENDING_ENROLLMENT',
      });
      return;
    }

    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      recordFailedAttempt(bucketKey);
      logAuthSecurityEvent({
        ip: getClientIp(req),
        event: 'login_failed',
        status: 401,
        route: '/api/auth/login',
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    clearFailedAttempts(bucketKey);

    if (user.twoFactorEnabled && user.totpSecretEnc) {
      const { challengeToken } = signMfaChallengeToken({
        sub: user.id,
        email: user.email,
        name: user.name,
        pv: user.passwordVersion ?? 1,
      });
      res.json({
        requiresTwoFactor: true,
        challengeToken,
        email: user.email,
        recoveryCodesRemaining: Array.isArray(user.recoveryCodes) ? user.recoveryCodes.length : 0,
      });
      return;
    }

    const updated = store.recordLogin(user.id) ?? user;
    const token = signSessionToken({
      sub: updated.id,
      email: updated.email,
      name: updated.name,
      pv: updated.passwordVersion ?? 1,
    });
    res.json({ token, user: store.toPublicUser(updated) });
  });

  // Auth: Verify 2FA TOTP code or single-use recovery code (Step 2)
  app.post('/api/auth/login/verify-2fa', (req, res) => {
    const challengeToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const useRecoveryCode = Boolean(req.body?.useRecoveryCode);

    const challenge = verifyMfaChallengeToken(challengeToken);
    if (!challenge) {
      res.status(401).json({ error: 'Your 2FA verification session has expired. Please sign in again.' });
      return;
    }

    const bucketKey = `mfa:${getClientIp(req)}:${challenge.sub}`;
    try {
      checkRateLimit(bucketKey, 6, '2FA verification');
    } catch (err) {
      if (err instanceof RateLimitError) {
        sendRateLimitError(req, res, err);
        return;
      }
      throw err;
    }

    const user = store.findUserById(challenge.sub);
    if (!user || !user.twoFactorEnabled || !user.totpSecretEnc || (user.passwordVersion ?? 1) !== challenge.pv) {
      res.status(401).json({ error: 'Account 2FA configuration changed. Please sign in again.' });
      return;
    }

    const normalizedDigits = code.replace(/[\s-]+/g, '');
    const shouldTryRecovery = useRecoveryCode || !/^\d{6}$/.test(normalizedDigits);
    let verified = false;
    let usedRecoveryCode = false;

    if (!shouldTryRecovery) {
      const secret = decryptTotpSecret(user.totpSecretEnc, getServerEncryptionSecret());
      if (!secret) {
        res.status(500).json({ error: 'Unable to decrypt TOTP secret on server.' });
        return;
      }
      const check = verifyTotpCode(secret, code, user.totpLastStep ?? -1, 1);
      if (check.replayed) {
        recordFailedAttempt(bucketKey);
        logAuthSecurityEvent({
          ip: getClientIp(req),
          event: 'mfa_replay',
          status: 401,
          route: '/api/auth/login/verify-2fa',
        });
        res.status(401).json({
          error: 'This 6-digit code was already used. Wait for the next 30-second code in your authenticator app.',
        });
        return;
      }
      if (check.valid) {
        store.recordTotpStep(user.id, check.matchedStep);
        verified = true;
      }
    } else {
      const recoveryCheck = consumeSaltedRecoveryCode(user.recoveryCodes ?? [], code);
      if (recoveryCheck.matched) {
        store.setRemainingRecoveryCodes(user.id, recoveryCheck.remaining);
        verified = true;
        usedRecoveryCode = true;
      }
    }

    if (!verified) {
      recordFailedAttempt(bucketKey);
      logAuthSecurityEvent({
        ip: getClientIp(req),
        event: 'mfa_failed',
        status: 401,
        route: '/api/auth/login/verify-2fa',
      });
      res.status(401).json({
        error: shouldTryRecovery
          ? 'Invalid or already used backup recovery code.'
          : 'Invalid 6-digit authenticator code. Check your device clock and try again.',
      });
      return;
    }

    if (!markMfaChallengeConsumed(challenge.jti)) {
      res.status(401).json({ error: 'This 2FA challenge has already been completed. Please sign in again.' });
      return;
    }

    clearFailedAttempts(bucketKey);
    const updated = store.recordLogin(user.id) ?? user;

    if (usedRecoveryCode) {
      store.appendAudit({
        actorEmail: updated.email,
        actorRole: updated.role,
        action: 'auth.2fa_recovery_used',
        resourceType: 'rbac',
        resourceId: updated.id,
        summary: `${updated.email} signed in with a backup recovery code (${updated.recoveryCodes?.length ?? 0} remaining)`,
      });
    }

    const token = signSessionToken({
      sub: updated.id,
      email: updated.email,
      name: updated.name,
      pv: updated.passwordVersion ?? 1,
    });
    const publicUser = store.toPublicUser(updated);
    res.json({
      token,
      user: publicUser,
      usedRecoveryCode,
      recoveryCodesRemaining: publicUser.recoveryCodesRemaining,
    });
  });

  // Auth: Self-service invite enrollment Step 1 (cloned from modelisation-app)
  app.post('/api/auth/enroll/start', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const inviteCode = typeof req.body?.inviteCode === 'string' ? req.body.inviteCode.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

    if (!email || !inviteCode || !password) {
      res.status(400).json({ error: 'Email address, invite code, and personal password are required.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Personal password must be between 8 and 128 characters.' });
      return;
    }

    const bucketKey = `enroll:${getClientIp(req)}:${email}`;
    try {
      checkRateLimit(bucketKey, 6, 'invitation activation');
    } catch (err) {
      if (err instanceof RateLimitError) {
        sendRateLimitError(req, res, err);
        return;
      }
      throw err;
    }

    const user = store.findUserByEmail(email);
    if (!user || user.accountStatus !== 'pending_enrollment' || !user.inviteTokenHash) {
      recordFailedAttempt(bucketKey);
      logAuthSecurityEvent({
        ip: getClientIp(req),
        event: 'enroll_failed',
        status: 400,
        route: '/api/auth/enroll/start',
      });
      res.status(400).json({ error: 'Invalid invitation or this account is already activated.' });
      return;
    }
    if (user.inviteExpiresAt && Date.parse(user.inviteExpiresAt) <= Date.now()) {
      res.status(400).json({ error: 'This invite code has expired. Ask the workspace Owner to issue a fresh invite link.' });
      return;
    }
    if (!verifyInviteCodeHash(inviteCode, user.inviteTokenHash)) {
      recordFailedAttempt(bucketKey);
      logAuthSecurityEvent({
        ip: getClientIp(req),
        event: 'enroll_failed',
        status: 400,
        route: '/api/auth/enroll/start',
      });
      res.status(400).json({ error: 'Invalid invite code. Check the 12-character code (XXXX-XXXX-XXXX) and try again.' });
      return;
    }
    if (isPasswordReused(password, user.passwordHash, user.passwordHistory ?? [])) {
      res.status(400).json({ error: 'Please choose a new password you have not used recently.' });
      return;
    }

    clearFailedAttempts(bucketKey);
    const plainSecret = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUri(user.email, plainSecret, 'rungUML');
    const qrDataUrl = await buildOtpQrDataUrl(otpauthUrl);
    const secEnc = encryptTotpSecret(plainSecret, getServerEncryptionSecret());

    const enrollmentToken = signMemberEnrollmentToken({
      sub: user.id,
      email: user.email,
      name: displayName || user.name,
      passwordHash: hashPassword(password),
      secEnc,
      pv: user.passwordVersion ?? 1,
    });

    res.json({
      enrollmentToken,
      email: user.email,
      name: displayName || user.name,
      manualKey: formatBase32ForDisplay(plainSecret),
      otpauthUrl,
      qrDataUrl,
    });
  });

  // Auth: Self-service invite enrollment Step 2 (confirm 6-digit TOTP -> activate & return 6 recovery codes)
  app.post('/api/auth/enroll/confirm', (req, res) => {
    const enrollmentToken = typeof req.body?.enrollmentToken === 'string' ? req.body.enrollmentToken : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    const payload = verifyMemberEnrollmentToken(enrollmentToken);
    if (!payload) {
      res.status(400).json({ error: 'Enrollment token expired or invalid. Restart activation with your invite code.' });
      return;
    }

    const bucketKey = `enroll-confirm:${getClientIp(req)}:${payload.sub}`;
    try {
      checkRateLimit(bucketKey, 6, '2FA activation');
    } catch (err) {
      if (err instanceof RateLimitError) {
        sendRateLimitError(req, res, err);
        return;
      }
      throw err;
    }

    const user = store.findUserById(payload.sub);
    if (!user || user.accountStatus !== 'pending_enrollment' || (user.passwordVersion ?? 1) !== payload.pv) {
      res.status(400).json({ error: 'This account invitation is no longer pending. Please sign in or request a new invite.' });
      return;
    }

    const plainSecret = decryptTotpSecret(payload.secEnc, getServerEncryptionSecret());
    if (!plainSecret) {
      res.status(500).json({ error: 'Failed to read encrypted TOTP secret.' });
      return;
    }

    const verification = verifyTotpCode(plainSecret, code, -1, 1);
    if (!verification.valid) {
      recordFailedAttempt(bucketKey);
      logAuthSecurityEvent({
        ip: getClientIp(req),
        event: 'mfa_failed',
        status: 400,
        route: '/api/auth/enroll/confirm',
      });
      res.status(400).json({ error: 'Invalid 6-digit code. Scan the QR code again and enter the current authenticator code.' });
      return;
    }

    clearFailedAttempts(bucketKey);
    const { plaintext, hashed } = generateRecoveryCodes(6);
    const activated = store.completeMemberEnrollment({
      userId: user.id,
      name: payload.name,
      passwordHash: payload.passwordHash,
      totpSecretEnc: payload.secEnc,
      matchedStep: verification.matchedStep,
      recoveryCodes: hashed,
    });
    if (!activated) {
      res.status(500).json({ error: 'Failed to finalize account enrollment.' });
      return;
    }

    store.appendAudit({
      actorEmail: activated.email,
      actorRole: activated.role,
      action: 'auth.invite_enrolled_2fa',
      resourceType: 'rbac',
      resourceId: activated.id,
      summary: `${activated.name} (${activated.email}) completed self-service 2FA onboarding`,
    });

    const token = signSessionToken({
      sub: activated.id,
      email: activated.email,
      name: activated.name,
      pv: activated.passwordVersion ?? 1,
    });
    const publicUser = store.toPublicUser(activated);
    broadcastEvent('rbac:updated', publicUser);
    res.json({ token, user: publicUser, recoveryCodes: plaintext });
  });

  // Auth: Self-service 2FA setup for signed-in Owner/Member (Step 1)
  app.post('/api/auth/2fa/setup', requireRole('viewer', { bypass2faPolicy: true }), async (req: AuthedRequest, res) => {
    const user = store.findUserById(req.auth!.userId);
    if (!user || !user.passwordHash) {
      res.status(400).json({ error: '2FA enrollment requires a password-protected workspace account.' });
      return;
    }
    const plainSecret = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUri(user.email, plainSecret, 'rungUML');
    const qrDataUrl = await buildOtpQrDataUrl(otpauthUrl);
    const secEnc = encryptTotpSecret(plainSecret, getServerEncryptionSecret());
    const setupToken = signSelfTwoFactorSetupToken({
      sub: user.id,
      email: user.email,
      secEnc,
      pv: user.passwordVersion ?? 1,
    });

    res.json({
      setupToken,
      email: user.email,
      manualKey: formatBase32ForDisplay(plainSecret),
      otpauthUrl,
      qrDataUrl,
    });
  });

  // Auth: Confirm & enable self-service 2FA (Step 2)
  app.post('/api/auth/2fa/enable', requireRole('viewer', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const setupToken = typeof req.body?.setupToken === 'string' ? req.body.setupToken : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

    const payload = verifySelfTwoFactorSetupToken(setupToken);
    if (!payload || payload.sub !== req.auth!.userId) {
      res.status(400).json({ error: '2FA setup session expired. Click "Set Up Authenticator 2FA" again.' });
      return;
    }

    const user = store.findUserById(req.auth!.userId);
    if (!user || (user.passwordVersion ?? 1) !== payload.pv) {
      res.status(400).json({ error: 'Account credentials changed. Restart 2FA setup.' });
      return;
    }

    const plainSecret = decryptTotpSecret(payload.secEnc, getServerEncryptionSecret());
    if (!plainSecret) {
      res.status(500).json({ error: 'Unable to verify setup key.' });
      return;
    }

    const verification = verifyTotpCode(plainSecret, code, -1, 1);
    if (!verification.valid) {
      res.status(400).json({ error: 'Invalid 6-digit authenticator code. Verify your device time and try again.' });
      return;
    }

    const { plaintext, hashed } = generateRecoveryCodes(6);
    const publicUser = store.activateTwoFactor(user.id, payload.secEnc, verification.matchedStep, hashed);
    if (!publicUser) {
      res.status(500).json({ error: 'Failed to enable 2FA.' });
      return;
    }

    store.appendAudit({
      actorEmail: user.email,
      actorRole: user.role,
      action: 'auth.2fa_enabled',
      resourceType: 'rbac',
      resourceId: user.id,
      summary: `${user.email} enabled RFC 6238 TOTP 2FA`,
    });

    broadcastEvent('rbac:updated', publicUser);
    res.json({ enabled: true, user: publicUser, recoveryCodes: plaintext });
  });

  // Auth: Disable own 2FA (requires password + valid TOTP or recovery code)
  app.post('/api/auth/2fa/disable', requireRole('viewer', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const useRecoveryCode = Boolean(req.body?.useRecoveryCode);

    const user = store.findUserById(req.auth!.userId);
    if (!user || !user.passwordHash) {
      res.status(400).json({ error: 'Password-protected account required.' });
      return;
    }
    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Incorrect current password.' });
      return;
    }
    if (user.twoFactorEnabled && user.totpSecretEnc) {
      const normalizedDigits = code.replace(/[\s-]+/g, '');
      const tryingRecovery = useRecoveryCode || !/^\d{6}$/.test(normalizedDigits);
      if (tryingRecovery) {
        const check = consumeSaltedRecoveryCode(user.recoveryCodes ?? [], code);
        if (!check.matched) {
          res.status(401).json({ error: 'Invalid backup recovery code.' });
          return;
        }
      } else {
        const secret = decryptTotpSecret(user.totpSecretEnc, getServerEncryptionSecret());
        const check = secret ? verifyTotpCode(secret, code, user.totpLastStep ?? -1, 1) : { valid: false };
        if (!check.valid) {
          res.status(401).json({ error: 'Invalid 6-digit authenticator code.' });
          return;
        }
      }
    }

    const publicUser = store.disableTwoFactor(user.id);
    if (!publicUser) {
      res.status(500).json({ error: 'Failed to disable 2FA.' });
      return;
    }

    store.appendAudit({
      actorEmail: user.email,
      actorRole: user.role,
      action: 'auth.2fa_disabled',
      resourceType: 'rbac',
      resourceId: user.id,
      summary: `${user.email} disabled TOTP 2FA`,
    });

    broadcastEvent('rbac:updated', publicUser);
    res.json({ enabled: false, user: publicUser });
  });

  // Auth: Rotate own password (enforces 5-password anti-reuse history and revokes other sessions via pv++)
  app.post('/api/auth/password/change', requireRole('viewer', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }

    const user = store.findUserById(req.auth!.userId);
    if (!user || !user.passwordHash) {
      res.status(400).json({ error: 'Only password-protected accounts can rotate passwords.' });
      return;
    }
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (isPasswordReused(newPassword, user.passwordHash, user.passwordHistory ?? [])) {
      res.status(400).json({ error: 'Cannot reuse your current password or any of your last 5 passwords.' });
      return;
    }

    const updated = store.updatePassword(user.id, hashPassword(newPassword));
    if (!updated) {
      res.status(500).json({ error: 'Failed to rotate password.' });
      return;
    }

    store.appendAudit({
      actorEmail: updated.email,
      actorRole: updated.role,
      action: 'auth.password_rotated',
      resourceType: 'rbac',
      resourceId: updated.id,
      summary: `${updated.email} rotated account password (previous sessions revoked)`,
    });

    const token = signSessionToken({
      sub: updated.id,
      email: updated.email,
      name: updated.name,
      pv: updated.passwordVersion ?? 1,
    });
    res.json({ token, user: store.toPublicUser(updated) });
  });

  // Auth: Quick collaborator session (non-privileged: viewer, reviewer, or editor only; never owner)
  app.post('/api/auth/collaborator', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const requestedRole = req.body?.role as Role;
    const allowedQuickRoles: Role[] = ['editor', 'reviewer', 'viewer'];
    const policyRequires2fa = store.getSecurityPolicy().require2faForEditors;
    const role: Role = policyRequires2fa
      ? 'viewer'
      : allowedQuickRoles.includes(requestedRole)
      ? requestedRole
      : 'editor';

    if (!name || name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Enter a display name (2–60 characters) to join the live session.' });
      return;
    }

    const slugName = name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '') || 'guest';
    const email = `${slugName}.${crypto.randomBytes(2).toString('hex')}@session.runguml.local`;
    const user = store.createUser({ email, name, role });
    const token = signSessionToken(
      { sub: user.id, email: user.email, name: user.name, pv: user.passwordVersion ?? 1 },
      60 * 60 * 8,
    );
    const publicUser = store.toPublicUser(user);

    store.appendAudit({
      actorEmail: user.email,
      actorRole: user.role,
      action: 'session.joined',
      resourceType: 'rbac',
      resourceId: user.id,
      summary: `${user.name} started a live ${user.role} collaboration session`,
    });

    broadcastEvent('rbac:updated', publicUser);
    res.status(201).json({ token, user: publicUser });
  });

  // Auth: Current session info
  app.get('/api/auth/me', (req, res) => {
    const auth = resolveAuthFromHeader(req.headers.authorization);
    if (!auth) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    const user = store.findUserById(auth.userId);
    res.json({
      user: user
        ? store.toPublicUser(user)
        : {
            id: auth.userId,
            email: auth.email,
            name: auth.name,
            role: auth.role,
            color: pickUserColor(auth.email),
            accountStatus: 'active',
            twoFactorEnabled: auth.twoFactorEnabled,
            totpEnrolledAt: null,
            recoveryCodesRemaining: 0,
            inviteExpiresAt: null,
            inviteExpired: false,
            hasPasswordAccount: false,
            loginCount: 1,
            firstLoginAt: null,
            passwordVersion: 1,
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
          },
    });
  });

  // Diagrams CRUD
  app.get('/api/diagrams', (_req, res) => {
    res.json({ diagrams: store.listDiagrams() });
  });

  app.post('/api/diagrams', requireRole('editor'), (req: AuthedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const type = (req.body?.type || 'sequence') as DiagramType;
    const source = typeof req.body?.source === 'string' ? req.body.source : '';
    const tags = Array.isArray(req.body?.tags) ? req.body.tags.map(String).slice(0, 10) : [type];
    const description = typeof req.body?.description === 'string' ? req.body.description : '';

    if (!name || name.length > 120) {
      res.status(400).json({ error: 'Diagram name is required (max 120 characters).' });
      return;
    }
    const validTypes: DiagramType[] = ['sequence', 'class', 'component', 'activity', 'state', 'mindmap'];
    if (!validTypes.includes(type)) {
      res.status(400).json({ error: 'Invalid diagram type.' });
      return;
    }

    const created = store.createDiagram({
      name,
      type,
      source:
        source ||
        `@startuml\ntitle ${name}\nparticipant "Client" as C\nparticipant "Service" as S\nC -> S : Request\nS --> C : Response\n@enduml`,
      tags,
      description,
      actorEmail: req.auth!.email,
    });

    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'diagram.created',
      resourceType: 'diagram',
      resourceId: created.id,
      summary: `Created ${created.type} diagram "${created.name}"`,
    });

    broadcastEvent('diagram:created', created);
    res.status(201).json({ diagram: created });
  });

  app.put('/api/diagrams/:id', requireRole('editor'), (req: AuthedRequest, res) => {
    const id = req.params.id;
    const updated = store.updateDiagram(
      id,
      {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        type: req.body?.type as DiagramType | undefined,
        source: typeof req.body?.source === 'string' ? req.body.source : undefined,
        metadata: req.body?.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : undefined,
      },
      req.auth!.email,
    );
    if (!updated) {
      res.status(404).json({ error: 'Diagram not found.' });
      return;
    }
    broadcastEvent('diagram:updated', updated);
    res.json({ diagram: updated });
  });

  app.delete('/api/diagrams/:id', requireRole('editor'), (req: AuthedRequest, res) => {
    const existing = store.findDiagram(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Diagram not found.' });
      return;
    }
    store.deleteDiagram(existing.id);
    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'diagram.deleted',
      resourceType: 'diagram',
      resourceId: existing.id,
      summary: `Deleted diagram "${existing.name}"`,
    });
    broadcastEvent('diagram:deleted', { id: existing.id });
    res.json({ deleted: existing.id });
  });

  // Wordcraft Documents CRUD
  app.get('/api/documents', (_req, res) => {
    res.json({ documents: store.listDocuments() });
  });

  app.post('/api/documents', requireRole('editor'), (req: AuthedRequest, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const subtitle = typeof req.body?.subtitle === 'string' ? req.body.subtitle.trim() : '';
    if (!title || title.length > 160) {
      res.status(400).json({ error: 'Document title is required (max 160 characters).' });
      return;
    }
    const created = store.createDocument({
      title,
      subtitle,
      actorEmail: req.auth!.email,
      actorName: req.auth!.name,
    });
    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'document.created',
      resourceType: 'document',
      resourceId: created.id,
      summary: `Created Wordcraft document "${created.title}"`,
    });
    broadcastEvent('document:created', created);
    res.status(201).json({ document: created });
  });

  app.put('/api/documents/:id', requireRole('reviewer'), (req: AuthedRequest, res) => {
    const id = req.params.id;
    const isEditor = hasRequiredRole(req.auth!.role, 'editor');
    const isReviewer = hasRequiredRole(req.auth!.role, 'reviewer');

    // Reviewers may update document review status; content block edits require Editor+
    const hasContentChange =
      req.body?.title !== undefined ||
      req.body?.subtitle !== undefined ||
      req.body?.blocks !== undefined ||
      req.body?.metadata !== undefined;

    if (hasContentChange && !isEditor) {
      res.status(403).json({ error: 'Reviewers can update approval status, but editing document blocks requires Editor role.' });
      return;
    }
    if (
      hasContentChange &&
      req.auth!.via === 'session' &&
      store.getSecurityPolicy().require2faForEditors &&
      !req.auth!.twoFactorEnabled
    ) {
      res.status(403).json({
        error: 'Workspace policy requires Two-Factor Authentication (2FA) before editing document content.',
        code: 'TWO_FACTOR_REQUIRED',
      });
      return;
    }

    const patch: {
      title?: string;
      subtitle?: string;
      status?: 'draft' | 'in_review' | 'approved';
      blocks?: WordcraftBlock[];
      metadata?: { tags: string[]; authors: string[]; revisionNote: string };
    } = {};

    if (isEditor) {
      if (typeof req.body?.title === 'string') patch.title = req.body.title;
      if (typeof req.body?.subtitle === 'string') patch.subtitle = req.body.subtitle;
      if (Array.isArray(req.body?.blocks)) patch.blocks = req.body.blocks;
      if (req.body?.metadata && typeof req.body.metadata === 'object') patch.metadata = req.body.metadata;
    }
    if (isReviewer && ['draft', 'in_review', 'approved'].includes(req.body?.status)) {
      patch.status = req.body.status;
    }

    const updated = store.updateDocument(id, patch, req.auth!.email);
    if (!updated) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    broadcastEvent('document:updated', updated);
    res.json({ document: updated });
  });

  app.delete('/api/documents/:id', requireRole('editor'), (req: AuthedRequest, res) => {
    const existing = store.findDocument(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    store.deleteDocument(existing.id);
    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'document.deleted',
      resourceType: 'document',
      resourceId: existing.id,
      summary: `Deleted Wordcraft document "${existing.title}"`,
    });
    broadcastEvent('document:deleted', { id: existing.id });
    res.json({ deleted: existing.id });
  });

  app.get('/api/documents/:id/export/markdown', (req, res) => {
    const md = compileDocumentMarkdown(req.params.id);
    if (md === null) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.type('text/markdown; charset=utf-8').send(md);
  });

  // RBAC & Multi-User 2FA Management (Owner only)
  app.patch('/api/rbac/security-policy', requireRole('owner', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const require2faForEditors = Boolean(req.body?.require2faForEditors);
    const updated = store.setSecurityPolicy({ require2faForEditors });
    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'rbac.security_policy_updated',
      resourceType: 'rbac',
      resourceId: 'security-policy',
      summary: require2faForEditors
        ? 'Enforced mandatory 2FA policy for Editors & Owners'
        : 'Relaxed mandatory 2FA policy for Editors & Owners',
    });
    broadcastEvent('rbac:updated', updated);
    res.json({ securityPolicy: updated });
  });

  app.post('/api/rbac/invite', requireRole('owner', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const requestedRole = (req.body?.role || 'editor') as Role;
    const allowedInviteRoles: Role[] = ['editor', 'reviewer', 'viewer'];
    const role: Role = allowedInviteRoles.includes(requestedRole) ? requestedRole : 'editor';

    if (!email || !/^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(email) || email.length > 120) {
      res.status(400).json({ error: 'Please provide a valid email address to invite.' });
      return;
    }

    const existing = store.findUserByEmail(email);
    if (existing && existing.role === 'owner') {
      res.status(400).json({ error: 'Cannot invite or overwrite an existing workspace Owner account.' });
      return;
    }
    if (existing && existing.accountStatus === 'active') {
      res.status(409).json({
        error: `${email} is already an active member. Use "Reset 2FA" on their row to issue a new activation link.`,
      });
      return;
    }

    const inviteCode = generateInviteCode();
    const inviteTokenHash = hashInviteCode(inviteCode);
    const inviteExpiresAt = new Date(Date.now() + INVITE_VALIDITY_MS).toISOString();

    const member = store.inviteMember({
      email,
      name: name || undefined,
      role,
      inviteTokenHash,
      inviteExpiresAt,
    });

    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'rbac.member_invited',
      resourceType: 'rbac',
      resourceId: member.id,
      summary: `Invited ${member.email} as ${member.role} with 7-day 2FA onboarding code`,
    });

    const publicUser = store.toPublicUser(member);
    broadcastEvent('rbac:updated', publicUser);
    res.status(201).json({
      user: publicUser,
      inviteCode,
      inviteExpiresAt,
    });
  });

  app.post('/api/rbac/users/:id/reset-2fa', requireRole('owner', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const target = store.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (target.id === req.auth!.userId) {
      res.status(400).json({ error: 'Use your personal 2FA panel to disable or re-enroll your own authenticator.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(400).json({ error: 'Cannot force-reset another Owner account via member reset.' });
      return;
    }

    const inviteCode = generateInviteCode();
    const inviteTokenHash = hashInviteCode(inviteCode);
    const inviteExpiresAt = new Date(Date.now() + INVITE_VALIDITY_MS).toISOString();

    const resetUser = store.resetMemberTwoFactor({
      userId: target.id,
      inviteTokenHash,
      inviteExpiresAt,
    });
    if (!resetUser) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }

    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'rbac.member_2fa_reset',
      resourceType: 'rbac',
      resourceId: resetUser.id,
      summary: `Reset 2FA & revoked sessions for ${resetUser.email}; issued fresh 7-day invite code`,
    });

    const publicUser = store.toPublicUser(resetUser);
    broadcastEvent('rbac:updated', publicUser);
    res.json({
      user: publicUser,
      inviteCode,
      inviteExpiresAt,
    });
  });

  app.delete('/api/rbac/users/:id', requireRole('owner', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const target = store.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (target.id === req.auth!.userId || target.role === 'owner') {
      res.status(400).json({ error: 'Cannot remove an Owner account from the workspace.' });
      return;
    }
    const removed = store.removeMember(target.id);
    if (!removed) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }

    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'rbac.member_revoked',
      resourceType: 'rbac',
      resourceId: removed.id,
      summary: `Revoked workspace access for ${removed.email}`,
    });

    broadcastEvent('rbac:updated', { removedUserId: removed.id });
    res.json({ deleted: removed.id });
  });

  app.patch('/api/rbac/users/:id', requireRole('owner', { bypass2faPolicy: true }), (req: AuthedRequest, res) => {
    const role = req.body?.role as Role;
    if (!['owner', 'editor', 'reviewer', 'viewer'].includes(role)) {
      res.status(400).json({ error: 'Invalid role. Must be owner, editor, reviewer, or viewer.' });
      return;
    }
    const updated = store.updateUserRole(req.params.id, role);
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'rbac.role_updated',
      resourceType: 'rbac',
      resourceId: updated.id,
      summary: `Changed ${updated.email} role to ${role}`,
    });
    broadcastEvent('rbac:updated', updated);
    res.json({ user: updated });
  });

  // API Tokens for Agentic CLI
  app.post('/api/tokens', requireRole('editor'), (req: AuthedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const requestedRole = (req.body?.role || 'editor') as Role;
    if (!name || name.length > 60) {
      res.status(400).json({ error: 'Token name is required (max 60 characters).' });
      return;
    }
    // Never allow minting a token with a higher role than the caller holds
    const allowedRole: Role = hasRequiredRole(req.auth!.role, requestedRole) ? requestedRole : req.auth!.role;
    const { rawToken, prefix, tokenHash } = generateApiToken();

    const record = store.createToken({
      id: `tok-${crypto.randomBytes(4).toString('hex')}`,
      name,
      prefix,
      role: allowedRole,
      createdBy: req.auth!.email,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      tokenHash,
    });

    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'token.created',
      resourceType: 'token',
      resourceId: record.id,
      summary: `Issued CLI API token "${record.name}" (${record.role})`,
    });

    res.status(201).json({ token: record, rawToken });
  });

  app.delete('/api/tokens/:id', requireRole('owner'), (req: AuthedRequest, res) => {
    const removed = store.deleteToken(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'API token not found.' });
      return;
    }
    store.appendAudit({
      actorEmail: req.auth!.email,
      actorRole: req.auth!.role,
      action: 'token.revoked',
      resourceType: 'token',
      resourceId: req.params.id,
      summary: `Revoked API token ${req.params.id}`,
    });
    res.json({ deleted: req.params.id });
  });

  // Agentic CLI Execution Endpoint
  app.post('/api/cli/execute', (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    if (!command.trim() || command.length > 2000) {
      res.status(400).json({ error: 'Command string is required (max 2000 chars).' });
      return;
    }
    const auth = resolveAuthFromHeader(req.headers.authorization);
    // Unauthenticated callers can run read-only commands as viewer; mutations enforce Editor/Owner RBAC
    const ctx = {
      actorEmail: auth?.email ?? 'anonymous@viewer.local',
      actorName: auth?.name ?? 'Anonymous Viewer',
      actorRole: auth?.role ?? ('viewer' as Role),
      onMutate: (eventType: string, payload: unknown) => broadcastEvent(eventType, payload),
    };

    const result = executeCliCommand(command, ctx);
    res.status(result.exitCode === 403 ? 403 : 200).json(result);
  });

  // Serve Golang + PostgreSQL JSONB reference source files safely from /go-backend
  app.get('/api/go-reference', (_req, res) => {
    const baseDir = path.resolve(process.cwd(), 'go-backend');
    const allowList = ['go.mod', 'main.go', 'migrations/001_init.sql', 'cmd/runguml-cli/main.go'];
    const files: { path: string; language: string; content: string }[] = [];

    for (const rel of allowList) {
      const resolved = path.resolve(baseDir, rel);
      if (!resolved.startsWith(baseDir + path.sep)) continue;
      if (fs.existsSync(resolved)) {
        files.push({
          path: `go-backend/${rel}`,
          language: rel.endsWith('.sql') ? 'sql' : rel.endsWith('.go') ? 'go' : 'text',
          content: fs.readFileSync(resolved, 'utf8'),
        });
      }
    }
    res.json({ files });
  });

  const server = http.createServer(app);

  // WebSocket server mounted on /ws on the same port (3000)
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (socket) => {
    const clientId = `ws-${crypto.randomBytes(5).toString('hex')}`;
    const defaultPresence: PresenceMember = {
      clientId,
      userId: clientId,
      name: 'Observer',
      email: 'observer@runguml.local',
      role: 'viewer',
      color: pickUserColor(clientId),
      activeTab: 'diagrams',
      activeResourceId: null,
      joinedAt: new Date().toISOString(),
    };
    clients.set(clientId, { socket, presence: defaultPresence });

    socket.send(
      JSON.stringify({
        type: 'init',
        payload: {
          clientId,
          workspace: store.getPublicState(),
          presence: Array.from(clients.values()).map((c) => c.presence),
        },
      }),
    );
    broadcastPresence();

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; payload?: Record<string, unknown> };
        const client = clients.get(clientId);
        if (!client || !msg.type) return;

        if (msg.type === 'auth' && typeof msg.payload?.token === 'string') {
          const auth = resolveAuthFromHeader(`Bearer ${msg.payload.token}`);
          if (auth) {
            const dbUser = store.findUserById(auth.userId);
            client.presence = {
              ...client.presence,
              userId: auth.userId,
              name: auth.name,
              email: auth.email,
              role: auth.role,
              color: dbUser?.color ?? pickUserColor(auth.email),
            };
            broadcastPresence();
          }
          return;
        }

        if (msg.type === 'presence:update' && msg.payload) {
          if (typeof msg.payload.activeTab === 'string') {
            client.presence.activeTab = msg.payload.activeTab.slice(0, 32);
          }
          if (typeof msg.payload.activeResourceId === 'string' || msg.payload.activeResourceId === null) {
            client.presence.activeResourceId = msg.payload.activeResourceId as string | null;
          }
          if (typeof msg.payload.cursorLine === 'number') {
            client.presence.cursorLine = msg.payload.cursorLine;
          }
          broadcastPresence();
          return;
        }

        // Live collaborative diagram edit over WS (enforces RBAC and workspace 2FA policy)
        if (msg.type === 'diagram:patch' && msg.payload) {
          if (!hasRequiredRole(client.presence.role, 'editor')) {
            socket.send(JSON.stringify({ type: 'error', payload: { message: 'Read-only role cannot edit diagrams.' } }));
            return;
          }
          if (store.getSecurityPolicy().require2faForEditors) {
            const dbUser = store.findUserById(client.presence.userId);
            if (!dbUser?.twoFactorEnabled) {
              socket.send(
                JSON.stringify({
                  type: 'error',
                  payload: { message: 'Workspace policy requires 2FA before editing diagrams.' },
                }),
              );
              return;
            }
          }
          const id = String(msg.payload.id || '');
          const source = typeof msg.payload.source === 'string' ? msg.payload.source : undefined;
          const name = typeof msg.payload.name === 'string' ? msg.payload.name : undefined;
          const updated = store.updateDiagram(id, { source, name }, client.presence.email);
          if (updated) {
            broadcastEvent('diagram:updated', updated, clientId);
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    socket.on('close', () => {
      clients.delete(clientId);
      broadcastPresence();
    });
  });

  // Mount Vite middleware in dev or static dist in production (skip when fronted by Nginx container)
  const serveFrontend = process.env.SERVE_FRONTEND !== 'false';
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (serveFrontend) {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`rungUML collaborative server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start rungUML server:', err);
  process.exit(1);
});
