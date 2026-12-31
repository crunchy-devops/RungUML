import React, { useState } from 'react';
import {
  Check,
  Copy,
  Database,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  ApiTokenRecord,
  AuditEntry,
  DiagramDocument,
  PresenceMember,
  Role,
  WordcraftDocument,
  WorkspaceSecurityPolicy,
  WorkspaceUser,
} from '../types/rungum.ts';
import type { AuthenticatedUser } from './AuthModal.tsx';

interface AccessStoragePanelProps {
  currentUser: AuthenticatedUser | null;
  authToken: string | null;
  securityPolicy: WorkspaceSecurityPolicy;
  users: WorkspaceUser[];
  presence: PresenceMember[];
  tokens: ApiTokenRecord[];
  auditLog: AuditEntry[];
  diagrams: DiagramDocument[];
  documents: WordcraftDocument[];
  onRefreshWorkspace: () => Promise<void>;
  onCurrentUserUpdated: (user: AuthenticatedUser) => void;
  onTokenUpdated: (token: string, user: AuthenticatedUser) => void;
  onRequestSignIn: () => void;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function buildActivationLink(email: string, inviteCode: string): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}/?activate=${encodeURIComponent(inviteCode)}&email=${encodeURIComponent(email)}`;
}

export const AccessStoragePanel: React.FC<AccessStoragePanelProps> = ({
  currentUser,
  authToken,
  securityPolicy,
  users,
  presence,
  tokens,
  auditLog,
  diagrams,
  documents,
  onRefreshWorkspace,
  onCurrentUserUpdated,
  onTokenUpdated,
  onRequestSignIn,
}) => {
  const [tokenName, setTokenName] = useState('');
  const [tokenRole, setTokenRole] = useState<Role>('editor');
  const [freshRawToken, setFreshRawToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inspectCollection, setInspectCollection] = useState<'diagrams' | 'documents'>('diagrams');

  // Personal 2FA setup / disable / password change state
  const [setupData, setSetupData] = useState<{
    setupToken: string;
    qrDataUrl: string;
    manualKey: string;
    otpauthUrl: string;
  } | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disabling2fa, setDisabling2fa] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disableUseRecovery, setDisableUseRecovery] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy2fa, setBusy2fa] = useState(false);

  // Owner 2FA Invite Onboarding & Member Reset/Revoke state (cloned from modelisation-app WhitelistView)
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'reviewer' | 'viewer'>('editor');
  const [inviting, setInviting] = useState(false);
  const [inviteBanner, setInviteBanner] = useState<{
    email: string;
    role: Role;
    inviteCode: string;
    inviteExpiresAt: string;
    isReset: boolean;
  } | null>(null);
  const [confirmResetUserId, setConfirmResetUserId] = useState<string | null>(null);
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<string | null>(null);

  const isOwner = currentUser?.role === 'owner';
  const canCreateToken = currentUser?.role === 'owner' || currentUser?.role === 'editor';

  // Merge latest user stats from workspace directory
  const liveCurrentUser = users.find((u) => u.id === currentUser?.id) ?? currentUser;
  const enrolledCount = users.filter((u) => u.twoFactorEnabled && u.accountStatus === 'active').length;
  const pendingCount = users.filter((u) => u.accountStatus === 'pending_enrollment').length;

  const copyValue = async (id: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleRoleChange = async (userId: string, nextRole: Role) => {
    if (!authToken) return;
    setError(null);
    const res = await fetch(`/api/rbac/users/${userId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ role: nextRole }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error || 'Failed to update member role.');
      return;
    }
    await onRefreshWorkspace();
  };

  const handleToggleWorkspace2fa = async () => {
    if (!authToken || !isOwner) return;
    setError(null);
    const res = await fetch('/api/rbac/security-policy', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ require2faForEditors: !securityPolicy.require2faForEditors }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error || 'Failed to update workspace 2FA policy.');
      return;
    }
    await onRefreshWorkspace();
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isOwner || !inviteEmail.trim()) return;
    setError(null);
    setNotice(null);
    setInviting(true);
    try {
      const res = await fetch('/api/rbac/invite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          email: inviteEmail.trim(),
          name: inviteName.trim() || undefined,
          role: inviteRole,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        user?: WorkspaceUser;
        inviteCode?: string;
        inviteExpiresAt?: string;
        error?: string;
      };
      if (!res.ok || !body.user || !body.inviteCode || !body.inviteExpiresAt) {
        setError(body.error || 'Could not generate 2FA invitation.');
        return;
      }
      setInviteBanner({
        email: body.user.email,
        role: body.user.role,
        inviteCode: body.inviteCode,
        inviteExpiresAt: body.inviteExpiresAt,
        isReset: false,
      });
      setInviteEmail('');
      setInviteName('');
      await onRefreshWorkspace();
    } finally {
      setInviting(false);
    }
  };

  const handleResetMember2fa = async (userId: string) => {
    if (!authToken || !isOwner) return;
    setError(null);
    setBusy2fa(true);
    try {
      const res = await fetch(`/api/rbac/users/${userId}/reset-2fa`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = (await res.json().catch(() => ({}))) as {
        user?: WorkspaceUser;
        inviteCode?: string;
        inviteExpiresAt?: string;
        error?: string;
      };
      if (!res.ok || !body.user || !body.inviteCode || !body.inviteExpiresAt) {
        setError(body.error || 'Failed to reset member 2FA.');
        return;
      }
      setConfirmResetUserId(null);
      setInviteBanner({
        email: body.user.email,
        role: body.user.role,
        inviteCode: body.inviteCode,
        inviteExpiresAt: body.inviteExpiresAt,
        isReset: true,
      });
      await onRefreshWorkspace();
    } finally {
      setBusy2fa(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!authToken || !isOwner) return;
    setError(null);
    setBusy2fa(true);
    try {
      const res = await fetch(`/api/rbac/users/${userId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error || 'Failed to revoke member access.');
        return;
      }
      setConfirmRemoveUserId(null);
      await onRefreshWorkspace();
    } finally {
      setBusy2fa(false);
    }
  };

  const handleStart2faSetup = async () => {
    if (!authToken) return;
    setError(null);
    setNotice(null);
    setBusy2fa(true);
    try {
      const res = await fetch('/api/auth/2fa/setup', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = (await res.json().catch(() => ({}))) as {
        setupToken?: string;
        qrDataUrl?: string;
        manualKey?: string;
        otpauthUrl?: string;
        error?: string;
      };
      if (!res.ok || !body.setupToken || !body.qrDataUrl || !body.manualKey) {
        setError(body.error || 'Unable to start 2FA enrollment.');
        return;
      }
      setSetupData({
        setupToken: body.setupToken,
        qrDataUrl: body.qrDataUrl,
        manualKey: body.manualKey,
        otpauthUrl: body.otpauthUrl || '',
      });
      setRecoveryCodes(null);
      setVerifyCode('');
    } finally {
      setBusy2fa(false);
    }
  };

  const handleActivate2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !setupData || !verifyCode.trim()) return;
    setError(null);
    setBusy2fa(true);
    try {
      const res = await fetch('/api/auth/2fa/enable', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          setupToken: setupData.setupToken,
          code: verifyCode.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        enabled?: boolean;
        user?: AuthenticatedUser;
        recoveryCodes?: string[];
        error?: string;
      };
      if (!res.ok || !body.enabled || !body.user) {
        setError(body.error || 'Verification failed. Enter the current 6-digit code.');
        return;
      }
      setSetupData(null);
      setVerifyCode('');
      setRecoveryCodes(body.recoveryCodes ?? []);
      onCurrentUserUpdated(body.user);
      await onRefreshWorkspace();
    } finally {
      setBusy2fa(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setError(null);
    setBusy2fa(true);
    try {
      const res = await fetch('/api/auth/2fa/disable', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          password: disablePassword,
          code: disableCode.trim(),
          useRecoveryCode: disableUseRecovery,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        enabled?: boolean;
        user?: AuthenticatedUser;
        error?: string;
      };
      if (!res.ok || !body.user) {
        setError(body.error || 'Could not disable 2FA.');
        return;
      }
      setDisabling2fa(false);
      setDisablePassword('');
      setDisableCode('');
      setDisableUseRecovery(false);
      setRecoveryCodes(null);
      onCurrentUserUpdated(body.user);
      await onRefreshWorkspace();
    } finally {
      setBusy2fa(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setError(null);
    setNotice(null);
    setBusy2fa(true);
    try {
      const res = await fetch('/api/auth/password/change', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        user?: AuthenticatedUser;
        error?: string;
      };
      if (!res.ok || !body.token || !body.user) {
        setError(body.error || 'Unable to rotate password.');
        return;
      }
      onTokenUpdated(body.token, body.user);
      setChangingPassword(false);
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Password updated and previous sessions revoked.');
    } finally {
      setBusy2fa(false);
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !tokenName.trim()) return;
    setError(null);
    const res = await fetch('/api/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ name: tokenName.trim(), role: tokenRole }),
    });
    const body = (await res.json().catch(() => ({}))) as { rawToken?: string; error?: string };
    if (!res.ok) {
      setError(body.error || 'Failed to issue API token.');
      return;
    }
    setFreshRawToken(body.rawToken ?? null);
    setTokenName('');
    await onRefreshWorkspace();
  };

  const handleRevokeToken = async (id: string) => {
    if (!authToken) return;
    setError(null);
    const res = await fetch(`/api/tokens/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error || 'Failed to revoke API token.');
      return;
    }
    await onRefreshWorkspace();
  };

  const handleCopyFullInvite = async () => {
    if (!inviteBanner) return;
    const link = buildActivationLink(inviteBanner.email, inviteBanner.inviteCode);
    const message = [
      `rungUML 2FA Workspace Invitation`,
      `Account: ${inviteBanner.email} (${inviteBanner.role})`,
      `One-time invite code (valid until ${formatShortDate(inviteBanner.inviteExpiresAt)}): ${inviteBanner.inviteCode}`,
      `Direct activation link: ${link}`,
      `Open the link to set your personal password and scan the TOTP 2FA QR code (Google/Microsoft Authenticator, Authy, or 1Password).`,
    ].join('\n');
    await copyValue('invite-full', message);
  };

  const sampleJsonbPayload =
    inspectCollection === 'diagrams' ? diagrams[0] ?? null : documents[0] ?? null;

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8F9FA] dark:bg-[#0B0F17] p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div>
            <h1 className="text-2xl font-bold font-display text-slate-900 dark:text-white">
              Access Control, 2FA Onboarding &amp; JSONB Storage
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Manage multi-user 2FA invite codes, TOTP authenticators, RBAC permissions, live WebSocket sessions, and CLI tokens.
            </p>
          </div>
          {!currentUser && (
            <button
              type="button"
              onClick={onRequestSignIn}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0"
            >
              Sign In or Activate Invite
            </button>
          )}
        </div>

        {error && (
          <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {notice && (
          <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200">
            {notice}
          </div>
        )}

        {/* Two-Factor Authentication (TOTP 2FA) & Account Security Card */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Two-Factor Authentication (RFC 6238 TOTP)
              </h2>
            </div>
            <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{enrolledCount} enrolled</span>
              <span aria-hidden="true">·</span>
              <span>{pendingCount} pending invites</span>
              {liveCurrentUser && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      liveCurrentUser.twoFactorEnabled
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : 'text-amber-700 dark:text-amber-400 font-medium'
                    }
                  >
                    {liveCurrentUser.twoFactorEnabled ? 'Your 2FA Active' : 'Your 2FA Off'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left: Personal 2FA Enrollment / Disable / Password Rotation */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Your Account Authenticator
                </h3>
                {liveCurrentUser?.hasPasswordAccount && !changingPassword && (
                  <button
                    type="button"
                    onClick={() => {
                      setChangingPassword(true);
                      setDisabling2fa(false);
                    }}
                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    Rotate password
                  </button>
                )}
              </div>

              {!liveCurrentUser ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Sign in, claim the Owner role, or activate an Owner-issued 2FA invite link to pair Google Authenticator, Microsoft Authenticator, Authy, or 1Password.
                </p>
              ) : !liveCurrentUser.hasPasswordAccount ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  You are signed into a temporary live guest session. Register a password-protected account or activate a 2FA invite to enroll an authenticator app.
                </p>
              ) : liveCurrentUser.twoFactorEnabled ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0B0F17] text-xs space-y-1">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      Protected with AES-256-GCM encrypted TOTP ({liveCurrentUser.email})
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                      Enrolled {formatShortDate(liveCurrentUser.totpEnrolledAt)} ·{' '}
                      {liveCurrentUser.recoveryCodesRemaining ?? 0} backup codes remaining ·{' '}
                      {liveCurrentUser.loginCount ?? 1} sign-ins
                    </div>
                  </div>
                  {!disabling2fa ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDisabling2fa(true);
                        setChangingPassword(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                    >
                      <ShieldOff className="w-3.5 h-3.5" />
                      Disable 2FA
                    </button>
                  ) : (
                    <form
                      onSubmit={handleDisable2fa}
                      className="space-y-2.5 p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0B0F17]"
                    >
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        Confirm password and 2FA code to disable
                      </div>
                      <input
                        type="password"
                        required
                        value={disablePassword}
                        onChange={(e) => setDisablePassword(e.target.value)}
                        placeholder="Current account password"
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                      />
                      <input
                        type="text"
                        required
                        value={disableCode}
                        onChange={(e) =>
                          setDisableCode(disableUseRecovery ? e.target.value.toUpperCase() : e.target.value)
                        }
                        placeholder={disableUseRecovery ? 'Backup code (XXXX-XXXX)' : '6-digit TOTP code'}
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDisableUseRecovery((v) => !v);
                            setDisableCode('');
                          }}
                          className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {disableUseRecovery ? 'Use 6-digit TOTP' : 'Use backup code'}
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDisabling2fa(false)}
                            className="px-2.5 py-1 text-xs text-slate-500"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busy2fa}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md"
                          >
                            {busy2fa ? 'Disabling…' : 'Confirm Disable'}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
                </div>
              ) : !setupData ? (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Enroll a 30-second rotating 6-digit authenticator app with replay protection, AES-256-GCM secret encryption, and 6 salted single-use backup codes.
                  </p>
                  <button
                    type="button"
                    disabled={busy2fa}
                    onClick={handleStart2faSetup}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors"
                  >
                    {busy2fa ? 'Generating key…' : 'Set Up Authenticator 2FA'}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row gap-4 items-start">
                    <img
                      src={setupData.qrDataUrl}
                      alt="Scan QR code with your authenticator app"
                      className="w-36 h-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1.5 shrink-0"
                    />
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        1. Scan QR code or enter manual Base32 key
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        Open Google Authenticator, Authy, or 1Password and scan this QR code, or copy the grouped key below:
                      </p>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 px-2.5 py-1.5 text-[11px] font-mono bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 break-all">
                          {setupData.manualKey}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyValue('totp-key', setupData.manualKey.replace(/\s+/g, ''))}
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                        >
                          {copiedKey === 'totp-key' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedKey === 'totp-key' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <form
                    onSubmit={handleActivate2fa}
                    className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800"
                  >
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      value={verifyCode}
                      onChange={(e) => setVerifyCode(e.target.value)}
                      placeholder="Enter 6-digit code from app"
                      className="flex-1 min-w-[180px] px-3 py-1.5 text-xs font-mono tracking-widest bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={busy2fa}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md whitespace-nowrap"
                    >
                      {busy2fa ? 'Activating…' : 'Verify & Activate 2FA'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSetupData(null)}
                      className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </form>
                </div>
              )}

              {changingPassword && liveCurrentUser?.hasPasswordAccount && (
                <form
                  onSubmit={handleChangePassword}
                  className="space-y-2.5 p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0B0F17]"
                >
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Rotate Password (enforces 5-password anti-reuse &amp; revokes prior sessions)
                  </div>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Current password"
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (min 8 characters)"
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setChangingPassword(false)}
                      className="px-2.5 py-1 text-xs text-slate-500"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy2fa}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
                    >
                      {busy2fa ? 'Updating…' : 'Update Password'}
                    </button>
                  </div>
                </form>
              )}

              {recoveryCodes && recoveryCodes.length > 0 && (
                <div className="p-3.5 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                      Save your 6 single-use recovery codes (shown once)
                    </span>
                    <button
                      type="button"
                      onClick={() => copyValue('recovery-codes', recoveryCodes.join('\n'))}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800"
                    >
                      {copiedKey === 'recovery-codes' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'recovery-codes' ? 'Copied' : 'Copy All'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 font-mono text-xs text-emerald-950 dark:text-emerald-100 tabular-nums">
                    {recoveryCodes.map((rc) => (
                      <div key={rc} className="px-2 py-1 rounded bg-white/80 dark:bg-slate-900/70 text-center">
                        {rc}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Workspace-Wide Multi-User 2FA Policy */}
            <div className="space-y-4 lg:border-l lg:border-slate-200 lg:dark:border-slate-800 lg:pl-6">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Workspace Multi-User 2FA Policy
                </h3>
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {securityPolicy.require2faForEditors ? 'Enforced' : 'Optional'}
                </span>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                When enforced, interactive Editors and Owners must enroll TOTP 2FA before creating or editing diagrams, Wordcraft specs, or WebSocket sessions. Passwordless guest sessions are limited to read-only Viewer mode.
              </p>

              <div className="flex items-center justify-between gap-4 p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0B0F17]">
                <div className="flex items-center gap-2.5">
                  <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                  <div>
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      Require 2FA for Editors &amp; Owners
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isOwner
                        ? 'Owner control — applies immediately to REST & WebSocket writes'
                        : 'Only the workspace Owner can modify this policy'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!isOwner}
                  onClick={handleToggleWorkspace2fa}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    securityPolicy.require2faForEditors
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800'
                  }`}
                >
                  {securityPolicy.require2faForEditors ? 'Disable Policy' : 'Enforce 2FA'}
                </button>
              </div>

              <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Sliding-window rate limiting (6 attempts / 5 min) protects sign-in, 2FA verification, and invite activation endpoints automatically.
              </div>
            </div>
          </div>
        </section>

        {/* Owner Multi-User 2FA Invite Onboarding & Team Directory */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Team Directory, RBAC &amp; 2FA Invite Onboarding
              </h2>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {users.length} members · {enrolledCount} with 2FA
            </span>
          </div>

          {/* Owner Invite Bar */}
          {isOwner && (
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0E131D] space-y-4">
              <form onSubmit={handleInviteMember} className="flex flex-wrap items-end gap-2.5">
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Invite Member Email (Generates 7-Day 2FA Code)
                  </label>
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@company.dev"
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                  />
                </div>
                <div className="w-44">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Name (optional)
                  </label>
                  <input
                    type="text"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Samira Chen"
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-white"
                  />
                </div>
                <div className="w-32">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Role
                  </label>
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'editor' | 'reviewer' | 'viewer')}
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                  >
                    <option value="editor">Editor</option>
                    <option value="reviewer">Reviewer</option>
                    <option value="viewer">Viewer</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={inviting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {inviting ? 'Issuing…' : 'Create 2FA Invite'}
                </button>
              </form>

              {inviteBanner && (
                <div className="p-4 rounded-lg border border-blue-200 dark:border-blue-900 bg-white dark:bg-[#111827] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {inviteBanner.isReset
                        ? `2FA Reset & New Activation Link for ${inviteBanner.email}`
                        : `One-Time 2FA Invite Created for ${inviteBanner.email}`}
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      Expires {formatShortDate(inviteBanner.inviteExpiresAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Invite Code:</span>
                    <code className="px-2.5 py-1 rounded bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 font-mono font-semibold text-slate-900 dark:text-slate-100 tracking-wider">
                      {inviteBanner.inviteCode}
                    </code>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-slate-500 dark:text-slate-400 capitalize">Role: {inviteBanner.role}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        copyValue(
                          'invite-link',
                          buildActivationLink(inviteBanner.email, inviteBanner.inviteCode),
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap"
                    >
                      {copiedKey === 'invite-link' ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                      {copiedKey === 'invite-link' ? 'Activation Link Copied' : 'Copy Activation Link'}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyFullInvite}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {copiedKey === 'invite-full' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'invite-full' ? 'Full Message Copied' : 'Copy Full Invitation'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setInviteBanner(null)}
                      className="ml-auto text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Member Directory Table */}
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {users.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">
                No workspace accounts registered yet. Register the first account to claim the Owner role and issue 2FA team invitations.
              </div>
            ) : (
              users.map((u) => {
                const isSelf = u.id === currentUser?.id;
                const isConfirmReset = confirmResetUserId === u.id;
                const isConfirmRemove = confirmRemoveUserId === u.id;

                return (
                  <div key={u.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {u.name}
                        </span>
                        {isSelf && (
                          <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium shrink-0">
                            (you)
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span className="truncate">{u.email}</span>
                        <span aria-hidden="true">·</span>
                        {u.accountStatus === 'pending_enrollment' ? (
                          <span
                            className={
                              u.inviteExpired
                                ? 'text-red-600 dark:text-red-400 font-medium'
                                : 'text-amber-700 dark:text-amber-400 font-medium'
                            }
                          >
                            {u.inviteExpired ? 'Invite Expired' : 'Pending 2FA Activation'}
                          </span>
                        ) : u.twoFactorEnabled ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            2FA Active · {u.recoveryCodesRemaining} backup codes left
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">2FA Off</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{u.loginCount} sign-ins</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isOwner ? (
                        <select
                          value={u.role}
                          disabled={isSelf}
                          onChange={(e) => handleRoleChange(u.id, e.target.value as Role)}
                          aria-label={`Role for ${u.email}`}
                          className="px-2.5 py-1 text-xs font-medium bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 disabled:opacity-60"
                        >
                          <option value="owner">Owner</option>
                          <option value="editor">Editor</option>
                          <option value="reviewer">Reviewer</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      ) : (
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-300 capitalize">
                          {u.role}
                        </span>
                      )}

                      {isOwner && u.role !== 'owner' && !isSelf && (
                        <>
                          {isConfirmReset ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy2fa}
                                onClick={() => handleResetMember2fa(u.id)}
                                className="px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap"
                              >
                                Confirm Reset
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmResetUserId(null)}
                                className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : isConfirmRemove ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy2fa}
                                onClick={() => handleRemoveMember(u.id)}
                                className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                              >
                                Confirm Revoke
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUserId(null)}
                                className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmResetUserId(u.id);
                                  setConfirmRemoveUserId(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                <RefreshCw className="w-3 h-3" />
                                {u.accountStatus === 'pending_enrollment' ? 'New Invite' : 'Reset 2FA'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmRemoveUserId(u.id);
                                  setConfirmResetUserId(null);
                                }}
                                title="Revoke member access"
                                className="p-1.5 text-slate-400 hover:text-red-600 border border-transparent hover:border-red-200 dark:hover:border-red-900 rounded-md"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Active WebSocket Sessions + CLI Tokens */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Active WebSocket Sessions */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Active Collaborative Sessions</h2>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">{presence.length} connected</span>
            </div>
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {presence.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">Connecting to real-time WebSocket session hub…</div>
              ) : (
                presence.map((m) => (
                  <div key={m.clientId} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0"
                        style={{ backgroundColor: m.color }}
                      >
                        {m.name.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{m.name}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {m.role} · viewing {m.activeTab}
                          {m.cursorLine ? ` · Ln ${m.cursorLine}` : ''}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
                      {new Date(m.joinedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Scoped API Tokens */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Agentic CLI API Tokens</h2>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">{tokens.length} active</span>
            </div>

            <div className="p-5 space-y-4">
              {canCreateToken ? (
                <form onSubmit={handleCreateToken} className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={tokenName}
                    onChange={(e) => setTokenName(e.target.value)}
                    placeholder="Token label (e.g. ci-doc-publisher)"
                    className="flex-1 min-w-[170px] px-3 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                  <select
                    value={tokenRole}
                    onChange={(e) => setTokenRole(e.target.value as Role)}
                    className="px-2.5 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                  >
                    {isOwner && <option value="owner">Owner</option>}
                    <option value="editor">Editor</option>
                    <option value="reviewer">Reviewer</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0"
                  >
                    Generate Token
                  </button>
                </form>
              ) : (
                <p className="text-xs text-slate-500">Sign in as an Editor or Owner to issue scoped CLI API tokens.</p>
              )}

              {freshRawToken && (
                <div className="p-3 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 space-y-1.5">
                  <div className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                    Copy this token now — only its SHA-256 hash is stored on the server:
                  </div>
                  <div className="flex items-center justify-between gap-2 font-mono text-xs text-emerald-950 dark:text-emerald-100">
                    <span className="truncate">{freshRawToken}</span>
                    <button
                      type="button"
                      onClick={() => copyValue('api-token', freshRawToken)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 shrink-0"
                    >
                      {copiedKey === 'api-token' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'api-token' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}

              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                {tokens.length === 0 ? (
                  <div className="pt-3 text-xs text-slate-500">No CLI tokens issued yet.</div>
                ) : (
                  tokens.map((t) => (
                    <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{t.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {t.prefix}… · {t.role} · by {t.createdBy}
                        </div>
                      </div>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => handleRevokeToken(t.id)}
                          className="p-1 text-slate-400 hover:text-red-600"
                          title="Revoke token"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        </div>

        {/* JSONB Document Model Inspector */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">JSONB Document Store</h2>
            </div>
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-md p-0.5">
              {(['diagrams', 'documents'] as const).map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setInspectCollection(col)}
                  className={`px-2.5 py-1 text-xs rounded capitalize transition-colors ${
                    inspectCollection === col
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-medium'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {col}
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 space-y-3">
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Active local JSONB-compatible document store ({diagrams.length} diagrams · {documents.length} Wordcraft docs). PostgreSQL 16 GIN schema ready in <span className="font-mono">go-backend/migrations/001_init.sql</span>.
            </div>
            <pre className="max-h-60 overflow-auto p-3.5 rounded-md bg-[#0F172A] text-slate-200 font-mono text-[11px] leading-relaxed">
              <code>{JSON.stringify(sampleJsonbPayload, null, 2)}</code>
            </pre>
          </div>
        </section>

        {/* Audit Trail Table */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Workspace Audit Log</h2>
            <span className="text-xs text-slate-500 tabular-nums">{auditLog.length} events</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0E131D] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-2.5">Action</th>
                  <th className="px-5 py-2.5">Actor</th>
                  <th className="px-5 py-2.5">Role</th>
                  <th className="px-5 py-2.5">Summary</th>
                  <th className="px-5 py-2.5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                {auditLog.slice(0, 15).map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-2.5 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">{entry.action}</td>
                    <td className="px-5 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">{entry.actorEmail}</td>
                    <td className="px-5 py-2.5 text-slate-600 dark:text-slate-300 capitalize whitespace-nowrap">{entry.actorRole}</td>
                    <td className="px-5 py-2.5 text-slate-700 dark:text-slate-200">{entry.summary}</td>
                    <td className="px-5 py-2.5 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
