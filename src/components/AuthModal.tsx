import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import type { AccountStatus, Role } from '../types/rungum.ts';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  color: string;
  accountStatus?: AccountStatus;
  twoFactorEnabled: boolean;
  totpEnrolledAt?: string | null;
  recoveryCodesRemaining?: number;
  hasPasswordAccount: boolean;
  loginCount?: number;
  firstLoginAt?: string | null;
}

interface AuthModalProps {
  open: boolean;
  ownerClaimed: boolean;
  require2faForEditors: boolean;
  initialActivation?: { email: string; code: string } | null;
  onConsumeInitialActivation?: () => void;
  onClose: () => void;
  onAuthenticated: (token: string, user: AuthenticatedUser) => void;
}

type EntryMode = 'login' | 'activate' | 'register' | 'collaborator';
type FlowStep = 'entry' | 'verify_2fa' | 'enroll_qr' | 'recovery_codes';

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  ownerClaimed,
  require2faForEditors,
  initialActivation,
  onConsumeInitialActivation,
  onClose,
  onAuthenticated,
}) => {
  const [step, setStep] = useState<FlowStep>('entry');
  const [mode, setMode] = useState<EntryMode>('login');

  // Shared entry fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [quickRole, setQuickRole] = useState<'editor' | 'reviewer' | 'viewer'>(
    require2faForEditors ? 'viewer' : 'editor',
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Step 2: 2FA sign-in challenge state
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [challengeEmail, setChallengeEmail] = useState('');
  const [challengeRecoveryLeft, setChallengeRecoveryLeft] = useState<number>(0);
  const [totpCode, setTotpCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);

  // Step 3/4: Invite self-service 2FA enrollment state
  const [enrollmentData, setEnrollmentData] = useState<{
    enrollmentToken: string;
    email: string;
    name: string;
    qrDataUrl: string;
    manualKey: string;
  } | null>(null);
  const [enrollCode, setEnrollCode] = useState('');

  // Step 5: One-time recovery codes reveal before entering workspace
  const [pendingSession, setPendingSession] = useState<{
    token: string;
    user: AuthenticatedUser;
    recoveryCodes: string[];
  } | null>(null);

  // Auto-open Activate Invite step when arriving via ?activate=XXXX-XXXX-XXXX&email=...
  useEffect(() => {
    if (open && initialActivation) {
      setStep('entry');
      setMode('activate');
      setEmail(initialActivation.email);
      setInviteCode(initialActivation.code.toUpperCase());
      setPassword('');
      setConfirmPassword('');
      setError(null);
      onConsumeInitialActivation?.();
    }
  }, [open, initialActivation, onConsumeInitialActivation]);

  if (!open) return null;

  const copyText = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const resetAll = () => {
    setStep('entry');
    setChallengeToken(null);
    setChallengeEmail('');
    setChallengeRecoveryLeft(0);
    setTotpCode('');
    setUseRecoveryCode(false);
    setEnrollmentData(null);
    setEnrollCode('');
    setPendingSession(null);
    setError(null);
    setShowPassword(false);
  };

  const handleClose = () => {
    // If user already completed enrollment and is viewing recovery codes, finish login on close
    if (step === 'recovery_codes' && pendingSession) {
      onAuthenticated(pendingSession.token, pendingSession.user);
    }
    resetAll();
    onClose();
  };

  const handleEntrySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'activate') {
      if (password.length < 8) {
        setError('Your personal password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await fetch('/api/auth/enroll/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim(),
            inviteCode: inviteCode.trim(),
            name: name.trim() || undefined,
            password,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          enrollmentToken?: string;
          email?: string;
          name?: string;
          qrDataUrl?: string;
          manualKey?: string;
          error?: string;
        };
        if (!res.ok || !body.enrollmentToken || !body.qrDataUrl || !body.manualKey) {
          setError(body.error || 'Could not start 2FA activation.');
          return;
        }
        setEnrollmentData({
          enrollmentToken: body.enrollmentToken,
          email: body.email || email.trim(),
          name: body.name || name.trim(),
          qrDataUrl: body.qrDataUrl,
          manualKey: body.manualKey,
        });
        setEnrollCode('');
        setStep('enroll_qr');
      } catch {
        setError('Unable to reach authentication server.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const endpoint =
        mode === 'collaborator'
          ? '/api/auth/collaborator'
          : mode === 'register'
          ? '/api/auth/register'
          : '/api/auth/login';

      const payload =
        mode === 'collaborator'
          ? { name, role: require2faForEditors ? 'viewer' : quickRole }
          : mode === 'register'
          ? { name, email, password }
          : { email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        requiresTwoFactor?: boolean;
        challengeToken?: string;
        email?: string;
        recoveryCodesRemaining?: number;
        token?: string;
        user?: AuthenticatedUser;
        code?: string;
        error?: string;
      };

      if (!res.ok) {
        if (body.code === 'PENDING_ENROLLMENT') {
          setMode('activate');
        }
        setError(body.error || 'Authentication failed.');
        return;
      }

      if (body.requiresTwoFactor && body.challengeToken) {
        setChallengeToken(body.challengeToken);
        setChallengeEmail(body.email || email);
        setChallengeRecoveryLeft(body.recoveryCodesRemaining ?? 0);
        setTotpCode('');
        setUseRecoveryCode(false);
        setStep('verify_2fa');
        return;
      }

      if (!body.token || !body.user) {
        setError('Invalid authentication response.');
        return;
      }
      onAuthenticated(body.token, body.user);
      resetAll();
      onClose();
    } catch {
      setError('Unable to connect to authentication server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeToken || !totpCode.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login/verify-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeToken,
          code: totpCode.trim(),
          useRecoveryCode,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        user?: AuthenticatedUser;
        error?: string;
      };
      if (!res.ok || !body.token || !body.user) {
        setError(body.error || 'Invalid 2FA verification code.');
        return;
      }
      onAuthenticated(body.token, body.user);
      resetAll();
      onClose();
    } catch {
      setError('Unable to verify 2FA code with server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollmentData || !enrollCode.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/enroll/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enrollmentToken: enrollmentData.enrollmentToken,
          code: enrollCode.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        user?: AuthenticatedUser;
        recoveryCodes?: string[];
        error?: string;
      };
      if (!res.ok || !body.token || !body.user) {
        setError(body.error || 'Invalid 6-digit code. Check your authenticator app and try again.');
        return;
      }
      setPendingSession({
        token: body.token,
        user: body.user,
        recoveryCodes: body.recoveryCodes ?? [],
      });
      setStep('recovery_codes');
    } catch {
      setError('Unable to confirm 2FA enrollment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteRecoveryStep = () => {
    if (!pendingSession) return;
    onAuthenticated(pendingSession.token, pendingSession.user);
    resetAll();
    onClose();
  };

  const modalTitle =
    step === 'verify_2fa'
      ? 'Two-Factor Verification'
      : step === 'enroll_qr'
      ? 'Pair Authenticator App (Step 2 of 2)'
      : step === 'recovery_codes'
      ? 'Save Your Backup Recovery Codes'
      : 'rungUML Workspace Access';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 id="auth-modal-title" className="text-base font-semibold font-display text-slate-900 dark:text-white">
            {modalTitle}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close sign in dialog"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* STEP 2: 2FA Verification Challenge */}
        {step === 'verify_2fa' && (
          <div className="p-5 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Verify sign-in for {challengeEmail}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {useRecoveryCode
                    ? `Enter one of your single-use backup recovery codes (${challengeRecoveryLeft} remaining).`
                    : 'Enter the 6-digit rotating code from Google Authenticator, Microsoft Authenticator, Authy, or 1Password.'}
                </p>
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <form onSubmit={handleVerifyTwoFactor} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {useRecoveryCode ? 'Backup Recovery Code' : '6-Digit Authenticator Code'}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  inputMode={useRecoveryCode ? 'text' : 'numeric'}
                  value={totpCode}
                  onChange={(e) => setTotpCode(useRecoveryCode ? e.target.value.toUpperCase() : e.target.value)}
                  placeholder={useRecoveryCode ? 'ABCD-EFGH' : '123456'}
                  className="w-full px-3 py-2.5 text-center font-mono text-base tracking-widest bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors"
              >
                {submitting ? 'Verifying…' : 'Verify & Sign In'}
              </button>
            </form>

            <div className="flex items-center justify-between pt-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setStep('entry');
                  setError(null);
                }}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                onClick={() => {
                  setUseRecoveryCode((v) => !v);
                  setTotpCode('');
                  setError(null);
                }}
                className="text-blue-600 dark:text-blue-400 hover:underline"
              >
                {useRecoveryCode
                  ? 'Use 6-digit authenticator code'
                  : `Use backup code (${challengeRecoveryLeft} left)`}
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: Invite Self-Service QR Scan & TOTP Confirm */}
        {step === 'enroll_qr' && enrollmentData && (
          <div className="p-5 space-y-4">
            <div className="flex items-start gap-3">
              <Smartphone className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Scan QR code for {enrollmentData.email}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Open your authenticator app, scan this QR code (or copy the manual Base32 key), then enter the 6-digit code to activate your account.
                </p>
              </div>
            </div>

            <div className="flex flex-col items-center gap-3 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0B0F17]">
              <img
                src={enrollmentData.qrDataUrl}
                alt="2FA Authenticator QR Code"
                className="w-40 h-40 rounded-lg border border-slate-200 bg-white p-1.5"
              />
              <div className="w-full space-y-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 text-center">
                  Manual Setup Key (Base32)
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-2.5 py-1.5 text-[11px] font-mono text-center bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 break-all">
                    {enrollmentData.manualKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText('enroll-key', enrollmentData.manualKey.replace(/\s+/g, ''))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                  >
                    {copiedKey === 'enroll-key' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === 'enroll-key' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <form onSubmit={handleConfirmEnrollment} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Confirm 6-Digit Authenticator Code
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  value={enrollCode}
                  onChange={(e) => setEnrollCode(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3 py-2.5 text-center font-mono text-base tracking-widest bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStep('entry');
                    setError(null);
                  }}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-2 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors"
                >
                  {submitting ? 'Activating 2FA…' : 'Activate Account & 2FA'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* STEP 5: One-Time Recovery Codes Reveal */}
        {step === 'recovery_codes' && pendingSession && (
          <div className="p-5 space-y-4">
            <div className="flex items-start gap-3">
              <KeyRound className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  2FA Activated — Save Your 6 Recovery Codes
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Each backup code can be used once if you lose access to your authenticator device. These codes are salted and hashed on the server and will not be shown again.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 space-y-3">
              <div className="grid grid-cols-2 gap-2 font-mono text-xs text-emerald-950 dark:text-emerald-100 tabular-nums">
                {pendingSession.recoveryCodes.map((rc) => (
                  <div
                    key={rc}
                    className="px-2.5 py-1.5 rounded bg-white/90 dark:bg-slate-900/80 border border-emerald-200 dark:border-emerald-900 text-center font-medium"
                  >
                    {rc}
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => copyText('enroll-recovery', pendingSession.recoveryCodes.join('\n'))}
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/50 dark:hover:bg-slate-800"
              >
                {copiedKey === 'enroll-recovery' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'enroll-recovery' ? 'All recovery codes copied' : 'Copy all recovery codes'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleCompleteRecoveryStep}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors"
            >
              I have saved my codes — Enter workspace
            </button>
          </div>
        )}

        {/* STEP 1: Entry Forms (Sign In / Activate Invite / Register / Live Session) */}
        {step === 'entry' && (
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-4 bg-slate-100 dark:bg-slate-800/80 rounded-lg p-1 text-[11px] gap-0.5">
              {(
                [
                  { id: 'login', label: 'Sign In' },
                  { id: 'activate', label: 'Invite 2FA' },
                  { id: 'register', label: ownerClaimed ? 'Register' : 'Owner' },
                  { id: 'collaborator', label: 'Live Guest' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setMode(tab.id);
                    setError(null);
                  }}
                  className={`py-1.5 px-1 rounded-md transition-colors whitespace-nowrap truncate ${
                    mode === tab.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-medium shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {mode === 'login'
                ? 'Sign in with your rungUML email and password. Accounts enrolled in TOTP 2FA will prompt for a 6-digit code or backup recovery code.'
                : mode === 'activate'
                ? 'Invited by the workspace Owner? Enter your email, 12-character invite code (XXXX-XXXX-XXXX), and choose your personal password to pair your 2FA authenticator.'
                : mode === 'register'
                ? ownerClaimed
                  ? 'Create a password-protected workspace account (scrypt-hashed server-side). You can enroll TOTP 2FA immediately afterward.'
                  : 'Claim the initial workspace Owner account to unlock RBAC administration, 2FA invite codes, and workspace security policies.'
                : require2faForEditors
                ? 'Mandatory 2FA is active for editing. Live Guest sessions join as Viewer; sign in or activate a 2FA invite to edit.'
                : 'Start a quick real-time collaboration session to edit diagrams, review Wordcraft specs, or test RBAC roles.'}
            </p>

            {error && (
              <div className="p-2.5 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <form onSubmit={handleEntrySubmit} className="space-y-3">
              {(mode === 'collaborator' || mode === 'register') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full px-3 py-2 text-sm bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}

              {mode === 'collaborator' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Session Role
                  </label>
                  <select
                    value={require2faForEditors ? 'viewer' : quickRole}
                    disabled={require2faForEditors}
                    onChange={(e) => setQuickRole(e.target.value as 'editor' | 'reviewer' | 'viewer')}
                    className="w-full px-3 py-2 text-sm bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white disabled:opacity-60"
                  >
                    {!require2faForEditors && (
                      <option value="editor">Editor — Author diagrams, Wordcraft docs &amp; CLI</option>
                    )}
                    {!require2faForEditors && (
                      <option value="reviewer">Reviewer — Approve specs &amp; export bundles</option>
                    )}
                    <option value="viewer">Viewer — Read-only &amp; export access</option>
                  </select>
                </div>
              )}

              {mode !== 'collaborator' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="architect@company.dev"
                    className="w-full px-3 py-2 text-sm bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}

              {mode === 'activate' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      12-Character Invite Code
                    </label>
                    <input
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                      placeholder="XXXX-XXXX-XXXX"
                      className="w-full px-3 py-2 font-mono text-sm tracking-wider bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Display Name (optional)
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Leave blank to keep invited name"
                      className="w-full px-3 py-2 text-sm bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </>
              )}

              {mode !== 'collaborator' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {mode === 'activate' ? 'Choose Personal Password (min 8 chars)' : 'Password (min 8 characters)'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-3 pr-9 py-2 text-sm bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'activate' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Confirm Personal Password
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 text-sm bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors"
              >
                {submitting
                  ? 'Processing…'
                  : mode === 'activate'
                  ? 'Continue to 2FA QR Setup'
                  : mode === 'collaborator'
                  ? 'Start Live Session'
                  : mode === 'register'
                  ? ownerClaimed
                    ? 'Create Account'
                    : 'Claim Owner Account'
                  : 'Continue'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
