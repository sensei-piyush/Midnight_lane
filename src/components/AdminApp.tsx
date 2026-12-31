import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  adminLogout,
  adminPasswordLogin,
  adminRefresh,
  fetchAdminResolutions,
  fetchAdminUsers,
  fetchAudit,
  fetchOverview,
  fetchSettings,
  patchAdminResolution,
  patchAdminUser,
  patchSettings,
  removeAdminResolution,
} from '../lib/admin';
import type {
  AdminOverview,
  AdminResolution,
  AdminUser,
  AuditEntry,
  SiteSettings,
} from '../lib/admin';
import {
  WallApiError,
  exchangeGoogleCode,
  exchangeGoogleSession,
  fetchAuthConfig,
  signInRequest,
  signOutRequest,
} from '../lib/api';
import { celebrationList } from '../lib/celebrations';
import type { AuthConfig, AuthUser } from '../lib/types';
import { IconStarFour } from './Icons';

type Tab = 'overview' | 'users' | 'resolutions' | 'moderation' | 'activity' | 'settings';
type Stage = 'checking' | 'gate' | 'dashboard';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'resolutions', label: 'Resolutions' },
  { id: 'moderation', label: 'Moderation' },
  { id: 'activity', label: 'Activity' },
  { id: 'settings', label: 'Settings' },
];

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// Every fresh visit to /admin starts at the gate. Neither a remembered
// user session nor the password cookie auto-enters the dashboard — the
// owner password (or owner email sign-in) must be entered in this load.

type ConfirmRequest = {
  title: string;
  message?: string;
  confirmLabel: string;
  danger?: boolean;
  inputLabel?: string;
  defaultValue?: string;
};

type ConfirmResult = { value: string; reason: string };

function statusPill(status: string | null | undefined) {
  const key = status ?? 'published';
  return <span className={`admin-pill admin-pill--${key}`}>{key}</span>;
}

export default function AdminApp() {
  const [stage, setStage] = useState<Stage>('checking');
  const [adminUser, setAdminUser] = useState<AuthUser | null>(null);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [gateError, setGateError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [resolutions, setResolutions] = useState<AdminResolution[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [settings, setSettings] = useState<SiteSettings | null>(null);

  const [tab, setTab] = useState<Tab>('overview');
  const [userSearch, setUserSearch] = useState('');
  const [resolutionSearch, setResolutionSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ name: '', text: '', celebration: 'cozy' });
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const [confirmValue, setConfirmValue] = useState('');
  const [confirmReason, setConfirmReason] = useState('');
  const confirmResolveRef = useRef<((result: ConfirmResult | null) => void) | null>(null);

  const askConfirm = useCallback(
    (req: ConfirmRequest) =>
      new Promise<ConfirmResult | null>((resolve) => {
        confirmResolveRef.current = resolve;
        setConfirmValue(req.defaultValue ?? '');
        setConfirmReason('');
        setConfirmReq(req);
      }),
    [],
  );

  const closeConfirm = useCallback((result: ConfirmResult | null) => {
    confirmResolveRef.current?.(result);
    confirmResolveRef.current = null;
    setConfirmReq(null);
  }, []);

  useEffect(() => {
    if (!confirmReq) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeConfirm(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmReq, closeConfirm]);

  const loadAll = useCallback(async () => {
    const [nextOverview, nextUsers, nextResolutions, nextAudit, nextSettings] = await Promise.all([
      fetchOverview(),
      fetchAdminUsers(),
      fetchAdminResolutions(),
      fetchAudit(),
      fetchSettings(),
    ]);
    setOverview(nextOverview);
    setUsers(nextUsers);
    setResolutions(nextResolutions);
    setAuditEntries(nextAudit);
    setSettings(nextSettings);
  }, []);

  const enterDashboard = useCallback(
    async (profile: AuthUser) => {
      setAdminUser(profile);
      setStage('dashboard');
      try {
        await loadAll();
      } catch (error) {
        setActionError(
          error instanceof WallApiError ? error.message : 'Could not load the dashboard data.',
        );
      }
    },
    [loadAll],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cfg = await fetchAuthConfig();
      if (cancelled) return;
      setConfig(cfg);

      const hash = new URLSearchParams(window.location.hash.slice(1));
      const accessToken = hash.get('access_token');
      const code = new URLSearchParams(window.location.search).get('code');
      if (code || accessToken) {
        let seenCode = false;
        if (code) {
          try {
            seenCode = sessionStorage.getItem('ml-oauth-code') === code;
            if (!seenCode) sessionStorage.setItem('ml-oauth-code', code);
          } catch {
            seenCode = false;
          }
        }
        if (!seenCode) {
          try {
            if (code) await exchangeGoogleCode(code);
            else await exchangeGoogleSession(accessToken as string, hash.get('refresh_token'));
          } catch (error) {
            if (!cancelled) {
              setGateError(
                error instanceof WallApiError
                  ? error.message
                  : 'Google sign-in could not be finished. Please try again with the owner email.',
              );
            }
          }
        }
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('code');
        cleanUrl.hash = '';
        window.history.replaceState(null, '', cleanUrl.toString());
      }

      // Deliberately no auto-entry: even a valid owner session from the
      // public site must re-enter through the gate on every visit.
      if (!cancelled) setStage('gate');
    })();
    return () => {
      cancelled = true;
    };
  }, [enterDashboard]);

  const handleGateLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setGateError(null);
    try {
      const me = await signInRequest(email.trim(), password);
      if (!me.isAdmin) {
        setGateError('Owner Access Only — this control center is reserved for Piyush. This account is not on the owner allowlist.');
        return;
      }
      await enterDashboard(me.user);
    } catch (error) {
      setGateError(
        error instanceof WallApiError ? error.message : 'Could not sign in. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setGateError(null);
    try {
      const me = await adminPasswordLogin(ownerPassword);
      if (!me.isAdmin || !me.user) {
        setGateError('Incorrect owner password.');
        return;
      }
      setOwnerPassword('');
      await enterDashboard(me.user);
    } catch (error) {
      setGateError(
        error instanceof WallApiError ? error.message : 'Could not sign in. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const beginGoogle = () => {
    const next = encodeURIComponent('/admin');
    const returnTo = encodeURIComponent(window.location.origin);
    window.location.href = `/api/auth/google?next=${next}&return_to=${returnTo}`;
  };

  const handleSignOut = async () => {
    await adminLogout();
    await signOutRequest();
    setStage('gate');
    setAdminUser(null);
  };

  // Keep the password session alive only while the panel stays open.
  useEffect(() => {
    if (stage !== 'dashboard' || adminUser?.id !== 'owner') return;
    const timer = window.setInterval(async () => {
      const ok = await adminRefresh();
      if (!ok) {
        setGateError('Session expired — enter the owner password again.');
        setStage('gate');
      }
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [stage, adminUser?.id]);

  const flash = (message: string) => {
    setNotice(message);
    setActionError(null);
    window.setTimeout(() => setNotice(null), 4200);
  };

  const withAction = async (action: () => Promise<void>, success: string) => {
    setActionError(null);
    try {
      await action();
      await loadAll();
      flash(success);
    } catch (error) {
      if (error instanceof Error && error.message === 'cancelled') return;
      setActionError(
        error instanceof WallApiError ? error.message : 'That action could not be completed.',
      );
    }
  };

  const downloadCsv = (filename: string, rows: (string | number)[][]) => {
    const escape = (value: string | number) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const csv = rows.map((row) => row.map(escape).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportUsersCsv = () =>
    downloadCsv('midnight-lane-users.csv', [
      ['id', 'email', 'display_name', 'status', 'warnings', 'created_at', 'last_activity_at', 'resolution_status'],
      ...users.map((user) => [
        user.id, user.email, user.displayName, user.status, user.warnings,
        user.createdAt ?? '', user.lastActivityAt ?? '', user.resolutionStatus ?? '',
      ]),
    ]);

  const exportResolutionsCsv = () =>
    downloadCsv('midnight-lane-resolutions.csv', [
      ['id', 'user_id', 'email', 'name', 'celebration', 'text', 'cheers', 'status', 'locked', 'created_at'],
      ...resolutions.map((item) => [
        item.id, item.userId ?? '', item.userEmail ?? '', item.name, item.celebration,
        item.text, item.cheers, item.status ?? '', item.locked ? 'true' : 'false', item.createdAt,
      ]),
    ]);

  const exportAuditCsv = () =>
    downloadCsv('midnight-lane-activity.csv', [
      ['id', 'action', 'target_user_id', 'admin_id', 'admin_email', 'reason', 'created_at'],
      ...auditEntries.map((entry) => [
        entry.id, entry.action, entry.targetUserId ?? '', entry.adminId ?? '',
        entry.adminEmail ?? '', entry.reason, entry.createdAt,
      ]),
    ]);

  /* ------------------------------ actions ------------------------------ */

  const warnUser = (user: AdminUser) =>
    withAction(async () => {
      const answer = await askConfirm({
        title: `Warn ${user.displayName || user.email}?`,
        message: 'They keep their account; this warning is recorded on their profile and in the activity log.',
        confirmLabel: 'Warn account',
      });
      if (!answer) throw new Error('cancelled');
      await patchAdminUser(user.id, { action: 'warn', reason: answer.reason });
    }, 'Warning issued.');

  const setUserStatus = (user: AdminUser, status: 'active' | 'restricted' | 'banned') =>
    withAction(async () => {
      const verb = status === 'banned' ? 'Ban' : status === 'restricted' ? 'Restrict' : 'Activate';
      const answer = await askConfirm({
        title: `${verb} ${user.displayName || user.email}?`,
        message:
          status === 'banned'
            ? 'They will not be able to sign in until you unban them.'
            : status === 'restricted'
              ? 'They can sign in and read, but cannot post or cheer.'
              : 'Their account returns to full standing.',
        confirmLabel: `${verb} account`,
        danger: status === 'banned',
      });
      if (!answer) throw new Error('cancelled');
      await patchAdminUser(user.id, { status, reason: answer.reason });
    }, 'Account updated.');

  const renameUser = (user: AdminUser) =>
    withAction(async () => {
      const answer = await askConfirm({
        title: 'Change public name',
        message: `Current: ${user.displayName || '(none)'} — ${user.email}`,
        confirmLabel: 'Save name',
        inputLabel: 'New public display name',
        defaultValue: user.displayName,
      });
      if (!answer) throw new Error('cancelled');
      if (!answer.value.trim()) throw new WallApiError('Please enter a name.', 422);
      await patchAdminUser(user.id, {
        displayName: answer.value.trim(),
        reason: answer.reason,
      });
    }, 'Display name updated.');

  const setResolutionStatus = (resolution: AdminResolution, status: string) =>
    withAction(async () => {
      const labels: Record<string, string> = {
        published: 'Approve and publish',
        pending: 'Send back to pending',
        rejected: 'Reject',
      };
      const answer = await askConfirm({
        title: `${labels[status] ?? 'Update'} this resolution?`,
        message: `“${resolution.text.slice(0, 80)}” — ${resolution.name}`,
        confirmLabel: labels[status] ?? 'Update',
        danger: status === 'rejected',
      });
      if (!answer) throw new Error('cancelled');
      await patchAdminResolution(resolution.id, { status, reason: answer.reason });
    }, 'Resolution updated.');

  const removeResolution = (resolution: AdminResolution) =>
    withAction(async () => {
      const answer = await askConfirm({
        title: 'Remove this resolution?',
        message: `“${resolution.text.slice(0, 80)}” comes off the wall. The original is preserved in the audit log.`,
        confirmLabel: 'Remove resolution',
        danger: true,
      });
      if (!answer) throw new Error('cancelled');
      await removeAdminResolution(resolution.id, answer.reason);
    }, 'Resolution removed.');

  const toggleLock = (resolution: AdminResolution) =>
    withAction(async () => {
      await patchAdminResolution(resolution.id, { locked: !resolution.locked });
    }, resolution.locked ? 'Resolution unlocked.' : 'Resolution locked.');

  const saveEdit = (resolution: AdminResolution) =>
    withAction(async () => {
      const answer = await askConfirm({
        title: 'Save correction?',
        message: 'This updates the public resolution. The original wording stays preserved in the audit log.',
        confirmLabel: 'Save correction',
      });
      if (!answer) throw new Error('cancelled');
      await patchAdminResolution(resolution.id, {
        name: editDraft.name,
        text: editDraft.text,
        celebration: editDraft.celebration,
        reason: answer.reason,
      });
      setEditingId(null);
    }, 'Resolution corrected.');

  /* ------------------------------ derived ------------------------------ */

  const filteredUsers = useMemo(() => {
    const query = userSearch.trim().toLowerCase();
    if (!query) return users;
    return users.filter(
      (user) =>
        user.email.toLowerCase().includes(query) ||
        user.displayName.toLowerCase().includes(query) ||
        user.id.toLowerCase().includes(query),
    );
  }, [users, userSearch]);

  const filteredResolutions = useMemo(() => {
    const query = resolutionSearch.trim().toLowerCase();
    if (!query) return resolutions;
    return resolutions.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        item.text.toLowerCase().includes(query) ||
        (item.userEmail ?? '').toLowerCase().includes(query) ||
        (item.userId ?? '').toLowerCase().includes(query),
    );
  }, [resolutions, resolutionSearch]);

  const pending = resolutions.filter((item) => item.status === 'pending');
  const rejected = resolutions.filter((item) => item.status === 'rejected');

  /* ------------------------------- render ------------------------------ */

  if (stage === 'checking') {
    return (
      <div className="admin-gate-shell">
        <p className="admin-checking">Opening the control center…</p>
      </div>
    );
  }

  if (stage === 'gate') {
    return (
      <div className="admin-gate-shell">
        <div className="admin-gate">
          <span className="auth-mark" aria-hidden="true">
            <IconStarFour width={20} height={20} />
          </span>
          <h1>Owner Access Only</h1>
          <p>
            This control center is reserved for Piyush. The panel is public so everyone knows
            where the controls live — but only the owner account on the server allowlist, or
            the owner password, can get past this door.
          </p>

          {gateError && (
            <div className="promise-form__alert" role="alert">
              <span>{gateError}</span>
            </div>
          )}

          {config?.googleEnabled && (
            <button type="button" className="btn btn--outline admin-google" onClick={beginGoogle}>
              Continue with Google
            </button>
          )}

          <form onSubmit={handleGateLogin} noValidate>
            <div className="field">
              <div className="field__head">
                <label htmlFor="admin-email">Owner email</label>
              </div>
              <input
                id="admin-email"
                type="email"
                className="text-input"
                value={email}
                autoComplete="email"
                onChange={(event) => setEmail(event.target.value)}
                placeholder="piyush@example.com"
              />
            </div>
            <div className="field">
              <div className="field__head">
                <label htmlFor="admin-password">Password</label>
              </div>
              <input
                id="admin-password"
                type="password"
                className="text-input"
                value={password}
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
              />
            </div>
            <button type="submit" className="btn btn--gold admin-submit" disabled={busy}>
              {busy ? 'Checking…' : 'Enter control center'}
            </button>
          </form>

          <p className="auth-divider" aria-hidden="true">
            <span>or owner password</span>
          </p>
          <form onSubmit={handlePasswordLogin} noValidate>
            <div className="field">
              <div className="field__head">
                <label htmlFor="admin-owner-password">Owner password</label>
                <span className="field__hint">Piyush only</span>
              </div>
              <input
                id="admin-owner-password"
                type="password"
                className="text-input"
                value={ownerPassword}
                autoComplete="current-password"
                onChange={(event) => setOwnerPassword(event.target.value)}
                placeholder="••••••••••"
              />
            </div>
            <button type="submit" className="btn btn--outline admin-submit" disabled={busy}>
              {busy ? 'Checking…' : 'Enter with owner password'}
            </button>
          </form>

          <a className="admin-back" href="/">
            ← Back to Midnight Lane
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-topbar__brand">
          <IconStarFour width={18} height={18} aria-hidden="true" />
          <div>
            <strong>Midnight Lane</strong>
            <span>Owner control center</span>
          </div>
        </div>
        <div className="admin-topbar__actions">
          <span className="admin-topbar__who">
            {adminUser?.displayName || adminUser?.email}
          </span>
          <a className="btn btn--small btn--glass" href="/">
            View site
          </a>
          <button type="button" className="btn btn--small btn--glass" onClick={() => void handleSignOut()}>
            Sign out
          </button>
        </div>
      </header>

      <nav className="admin-tabs" aria-label="Admin sections">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={tab === item.id ? 'is-active' : ''}
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {notice && (
        <div className="promise-form__success admin-notice" role="status">
          <span>{notice}</span>
        </div>
      )}
      {actionError && (
        <div className="promise-form__alert admin-notice" role="alert">
          <span>{actionError}</span>
        </div>
      )}

      {confirmReq && (
        <div
          className="admin-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-confirm-title"
          onClick={() => closeConfirm(null)}
        >
          <div className="admin-modal-panel" onClick={(event) => event.stopPropagation()}>
            <h2 id="admin-confirm-title">{confirmReq.title}</h2>
            {confirmReq.message && <p className="admin-modal-message">{confirmReq.message}</p>}

            {confirmReq.inputLabel && (
              <div className="field">
                <div className="field__head">
                  <label htmlFor="admin-confirm-value">{confirmReq.inputLabel}</label>
                </div>
                <input
                  id="admin-confirm-value"
                  type="text"
                  className="text-input"
                  value={confirmValue}
                  autoFocus
                  maxLength={28}
                  onChange={(event) => setConfirmValue(event.target.value)}
                />
              </div>
            )}

            <div className="field">
              <div className="field__head">
                <label htmlFor="admin-confirm-reason">Reason</label>
                <span className="field__hint">Saved to the audit log · optional</span>
              </div>
              <textarea
                id="admin-confirm-reason"
                className="text-input"
                rows={2}
                value={confirmReason}
                autoFocus={!confirmReq.inputLabel}
                onChange={(event) => setConfirmReason(event.target.value)}
                placeholder="Why is this change being made?"
              />
            </div>

            <div className="admin-modal-actions">
              <button
                type="button"
                className="btn btn--glass"
                onClick={() => closeConfirm(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={confirmReq.danger ? 'btn btn--outline admin-danger' : 'btn btn--gold'}
                onClick={() =>
                  closeConfirm({ value: confirmValue, reason: confirmReason.trim() })
                }
              >
                {confirmReq.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'overview' && overview && (
        <section className="admin-section">
          <div className="admin-stats">
            {[
              ['Registered users', overview.totalUsers],
              ['Resolutions', overview.totalResolutions],
              ['Published', overview.published],
              ['Pending', overview.pending],
              ['Rejected', overview.rejected],
              ['Banned accounts', overview.bannedUsers],
              ['Flames lit', overview.totalCheers],
            ].map(([label, value]) => (
              <div className="admin-stat" key={label as string}>
                <strong>{value}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <div className="admin-actions">
            <button type="button" className="btn btn--small btn--outline" onClick={exportUsersCsv}>
              Export users CSV
            </button>
            <button type="button" className="btn btn--small btn--outline" onClick={exportResolutionsCsv}>
              Export resolutions CSV
            </button>
            <button type="button" className="btn btn--small btn--outline" onClick={exportAuditCsv}>
              Export activity CSV
            </button>
          </div>
          <h2 className="admin-h2">Recent activity</h2>
          <div className="admin-card">
            {overview.recentActivity.length === 0 ? (
              <p className="admin-empty">Nothing here yet — actions will appear as they happen.</p>
            ) : (
              overview.recentActivity.map((entry) => (
                <div className="admin-row" key={entry.id}>
                  <span className="admin-row__main">{entry.action.replaceAll('_', ' ')}</span>
                  <span className="admin-row__meta">{fmtDate(entry.createdAt)}</span>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {tab === 'users' && (
        <section className="admin-section">
          <div className="admin-toolbar">
            <input
              className="text-input admin-search"
              value={userSearch}
              onChange={(event) => setUserSearch(event.target.value)}
              placeholder="Search by email, public name or user ID…"
              aria-label="Search users"
            />
            <span className="admin-count">{filteredUsers.length} accounts</span>
          </div>
          <div className="admin-list">
            {filteredUsers.map((user) => {
              const expanded = selectedUserId === user.id;
              const userResolution = resolutions.find((item) => item.userId === user.id);
              const history = auditEntries.filter((entry) => entry.targetUserId === user.id);
              return (
                <article className="admin-card" key={user.id}>
                  <div className="admin-row">
                    <div className="admin-row__who">
                      <span className="admin-avatar" aria-hidden="true">
                        {(user.displayName || '?').slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <strong>{user.displayName || '(no name yet)'}</strong>
                        <span>{user.email}</span>
                      </div>
                    </div>
                    <div className="admin-row__badges">
                      {statusPill(user.status)}
                      {user.isAdmin && <span className="admin-pill admin-pill--owner">owner</span>}
                      {user.warnings > 0 && (
                        <span className="admin-pill admin-pill--warned">{user.warnings} warned</span>
                      )}
                    </div>
                  </div>
                  <p className="admin-meta">
                    ID <code>{user.id}</code> · Joined {fmtDate(user.createdAt)} · Last active{' '}
                    {fmtDate(user.lastActivityAt)} ·{' '}
                    {userResolution ? `Resolution: ${userResolution.status}` : 'No resolution yet'}
                  </p>
                  <div className="admin-actions">
                    <button
                      type="button"
                      className="btn btn--small btn--outline"
                      onClick={() => setSelectedUserId(expanded ? null : user.id)}
                    >
                      {expanded ? 'Hide details' : 'View details'}
                    </button>
                    <button type="button" className="btn btn--small btn--glass" onClick={() => void warnUser(user)}>
                      Warn
                    </button>
                    {user.status !== 'restricted' ? (
                      <button type="button" className="btn btn--small btn--glass" onClick={() => void setUserStatus(user, 'restricted')}>
                        Restrict
                      </button>
                    ) : (
                      <button type="button" className="btn btn--small btn--glass" onClick={() => void setUserStatus(user, 'active')}>
                        Unrestrict
                      </button>
                    )}
                    {user.status !== 'banned' ? (
                      <button type="button" className="btn btn--small btn--outline admin-danger" onClick={() => void setUserStatus(user, 'banned')}>
                        Ban
                      </button>
                    ) : (
                      <button type="button" className="btn btn--small btn--gold" onClick={() => void setUserStatus(user, 'active')}>
                        Unban
                      </button>
                    )}
                    <button type="button" className="btn btn--small btn--glass" onClick={() => void renameUser(user)}>
                      Rename
                    </button>
                  </div>
                  {expanded && (
                    <div className="admin-detail">
                      {userResolution ? (
                        <p>
                          <strong>Resolution ({userResolution.status}):</strong> “{userResolution.text}”
                        </p>
                      ) : (
                        <p>No resolution submitted by this account.</p>
                      )}
                      <h3>Moderation history</h3>
                      {history.length === 0 ? (
                        <p className="admin-empty">No recorded actions for this account.</p>
                      ) : (
                        history.map((entry) => (
                          <p className="admin-meta" key={entry.id}>
                            {entry.action} · {fmtDate(entry.createdAt)}
                            {entry.reason ? ` · “${entry.reason}”` : ''}
                          </p>
                        ))
                      )}
                    </div>
                  )}
                </article>
              );
            })}
            {filteredUsers.length === 0 && <p className="admin-empty">No accounts match that search.</p>}
          </div>
        </section>
      )}

      {tab === 'resolutions' && (
        <section className="admin-section">
          <div className="admin-toolbar">
            <input
              className="text-input admin-search"
              value={resolutionSearch}
              onChange={(event) => setResolutionSearch(event.target.value)}
              placeholder="Search by name, email, user ID or text…"
              aria-label="Search resolutions"
            />
            <span className="admin-count">{filteredResolutions.length} submissions</span>
          </div>
          <div className="admin-list">
            {filteredResolutions.map((resolution) => (
              <article className="admin-card" key={resolution.id}>
                <div className="admin-row">
                  <strong>{resolution.name}</strong>
                  <div className="admin-row__badges">
                    {statusPill(resolution.status ?? 'published')}
                    {resolution.locked && <span className="admin-pill admin-pill--locked">locked</span>}
                  </div>
                </div>
                {editingId === resolution.id ? (
                  <div className="admin-edit">
                    <input
                      className="text-input"
                      value={editDraft.name}
                      maxLength={28}
                      onChange={(event) => setEditDraft({ ...editDraft, name: event.target.value })}
                      aria-label="Display name"
                    />
                    <textarea
                      className="text-input"
                      rows={3}
                      maxLength={180}
                      value={editDraft.text}
                      onChange={(event) => setEditDraft({ ...editDraft, text: event.target.value })}
                      aria-label="Resolution text"
                    />
                    <select
                      className="text-input"
                      value={editDraft.celebration}
                      onChange={(event) => setEditDraft({ ...editDraft, celebration: event.target.value })}
                      aria-label="Celebration"
                    >
                      {celebrationList.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <div className="admin-actions">
                      <button type="button" className="btn btn--small btn--gold" onClick={() => void saveEdit(resolution)}>
                        Save correction
                      </button>
                      <button type="button" className="btn btn--small btn--glass" onClick={() => setEditingId(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="admin-resolution-text">“{resolution.text}”</p>
                )}
                <p className="admin-meta">
                  {resolution.celebration} · {resolution.cheers} flames · {fmtDate(resolution.createdAt)}
                  <br />
                  {resolution.userEmail ?? 'Legacy submission (no account)'}
                  {resolution.userId ? (
                    <>
                      {' '}
                      · <code>{resolution.userId}</code>
                    </>
                  ) : null}
                </p>
                <div className="admin-actions">
                  {resolution.status === 'pending' && (
                    <button type="button" className="btn btn--small btn--gold" onClick={() => void setResolutionStatus(resolution, 'published')}>
                      Approve
                    </button>
                  )}
                  {resolution.status !== 'rejected' && (
                    <button type="button" className="btn btn--small btn--glass" onClick={() => void setResolutionStatus(resolution, 'rejected')}>
                      Reject
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--small btn--outline"
                    onClick={() => {
                      setEditingId(resolution.id);
                      setEditDraft({
                        name: resolution.name,
                        text: resolution.text,
                        celebration: resolution.celebration,
                      });
                    }}
                  >
                    Correct
                  </button>
                  <button type="button" className="btn btn--small btn--glass" onClick={() => void toggleLock(resolution)}>
                    {resolution.locked ? 'Unlock' : 'Lock'}
                  </button>
                  <button type="button" className="btn btn--small btn--outline admin-danger" onClick={() => void removeResolution(resolution)}>
                    Remove
                  </button>
                </div>
              </article>
            ))}
            {filteredResolutions.length === 0 && <p className="admin-empty">No submissions match that search.</p>}
          </div>
        </section>
      )}

      {tab === 'moderation' && (
        <section className="admin-section">
          <h2 className="admin-h2">Waiting for review ({pending.length})</h2>
          <div className="admin-list">
            {pending.map((resolution) => (
              <article className="admin-card" key={resolution.id}>
                <div className="admin-row">
                  <strong>{resolution.name}</strong>
                  {statusPill(resolution.status)}
                </div>
                <p className="admin-resolution-text">“{resolution.text}”</p>
                <p className="admin-meta">
                  {resolution.userEmail ?? 'Legacy submission'} · {fmtDate(resolution.createdAt)}
                </p>
                <div className="admin-actions">
                  <button type="button" className="btn btn--small btn--gold" onClick={() => void setResolutionStatus(resolution, 'published')}>
                    Approve
                  </button>
                  <button type="button" className="btn btn--small btn--outline" onClick={() => void setResolutionStatus(resolution, 'rejected')}>
                    Reject
                  </button>
                  <button type="button" className="btn btn--small btn--outline admin-danger" onClick={() => void removeResolution(resolution)}>
                    Remove
                  </button>
                </div>
              </article>
            ))}
            {pending.length === 0 && <p className="admin-empty">The queue is clear. Nothing is waiting.</p>}
          </div>

          <h2 className="admin-h2">Rejected submissions ({rejected.length})</h2>
          <div className="admin-list">
            {rejected.map((resolution) => (
              <article className="admin-card" key={resolution.id}>
                <div className="admin-row">
                  <strong>{resolution.name}</strong>
                  {statusPill(resolution.status)}
                </div>
                <p className="admin-resolution-text">“{resolution.text}”</p>
                <p className="admin-meta">
                  {resolution.userEmail ?? 'Legacy submission'} · {fmtDate(resolution.createdAt)}
                </p>
                <div className="admin-actions">
                  <button type="button" className="btn btn--small btn--gold" onClick={() => void setResolutionStatus(resolution, 'published')}>
                    Publish after all
                  </button>
                  <button type="button" className="btn btn--small btn--outline admin-danger" onClick={() => void removeResolution(resolution)}>
                    Remove
                  </button>
                </div>
              </article>
            ))}
            {rejected.length === 0 && <p className="admin-empty">No rejected submissions on record.</p>}
          </div>

          <h2 className="admin-h2">Restricted & banned accounts</h2>
          <div className="admin-list">
            {users
              .filter((user) => user.status !== 'active')
              .map((user) => (
                <article className="admin-card" key={user.id}>
                  <div className="admin-row">
                    <strong>{user.displayName || user.email}</strong>
                    {statusPill(user.status)}
                  </div>
                  <p className="admin-meta">{user.email}</p>
                  <div className="admin-actions">
                    <button type="button" className="btn btn--small btn--gold" onClick={() => void setUserStatus(user, 'active')}>
                      Restore account
                    </button>
                  </div>
                </article>
              ))}
            {users.every((user) => user.status === 'active') && (
              <p className="admin-empty">Every account is in good standing.</p>
            )}
          </div>
        </section>
      )}

      {tab === 'activity' && (
        <section className="admin-section">
          <h2 className="admin-h2">Activity log</h2>
          <div className="admin-card">
            {auditEntries.length === 0 ? (
              <p className="admin-empty">No activity recorded yet.</p>
            ) : (
              auditEntries.map((entry) => (
                <div className="admin-row admin-row--stack" key={entry.id}>
                  <span className="admin-row__main">{entry.action.replaceAll('_', ' ')}</span>
                  <span className="admin-row__meta">
                    {fmtDate(entry.createdAt)}
                    {entry.adminEmail ? ` · by ${entry.adminEmail}` : ''}
                    {entry.targetUserId ? ` · target ${entry.targetUserId.slice(0, 8)}…` : ''}
                  </span>
                  {entry.reason ? <span className="admin-row__meta">“{entry.reason}”</span> : null}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {tab === 'settings' && settings && (
        <section className="admin-section">
          <h2 className="admin-h2">System settings</h2>
          <div className="admin-card">
            <label className="admin-check">
              <input
                type="checkbox"
                checked={settings.submissionsEnabled}
                onChange={(event) =>
                  setSettings({ ...settings, submissionsEnabled: event.target.checked })
                }
              />
              <span>
                <strong>Submissions open</strong>
                <small>When off, nobody can hang a new promise.</small>
              </span>
            </label>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={settings.profanityFilter}
                onChange={(event) =>
                  setSettings({ ...settings, profanityFilter: event.target.checked })
                }
              />
              <span>
                <strong>Moderation filter</strong>
                <small>Reject swear words, explicit content, hate speech and spam automatically.</small>
              </span>
            </label>
            <div className="field">
              <div className="field__head">
                <label htmlFor="admin-mode">Moderation mode</label>
              </div>
              <select
                id="admin-mode"
                className="text-input"
                value={settings.moderationMode}
                onChange={(event) =>
                  setSettings({
                    ...settings,
                    moderationMode: event.target.value as SiteSettings['moderationMode'],
                  })
                }
              >
                <option value="auto">Publish clean submissions automatically</option>
                <option value="review">Hold every submission for owner review</option>
              </select>
            </div>
            <button
              type="button"
              className="btn btn--gold"
              onClick={() =>
                void withAction(async () => {
                  await patchSettings(settings);
                }, 'Settings saved.')
              }
            >
              Save settings
            </button>
            <p className="admin-meta admin-settings-note">
              Owner allowlist (who can use this panel) is configured on the server via
              <code> ADMIN_EMAILS</code> / <code>ADMIN_USER_IDS</code> in <code>.env</code> — it
              can never be changed from the browser.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
