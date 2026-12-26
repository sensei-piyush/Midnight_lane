import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { WallApiError } from '../lib/api';
import { findModerationIssue, validateDisplayName } from '../lib/celebrations';
import type { AuthConfig, FieldErrors } from '../lib/types';
import { IconSparkles, IconStarFour } from './Icons';

export type AuthModalStep = 'auth' | 'name';

interface AuthModalProps {
  open: boolean;
  step: AuthModalStep;
  config: AuthConfig | null;
  onClose: () => void;
  /**
   * Resolves true when the account still needs a public display name
   * (typical for first-time Google sign-ins).
   */
  onSignIn: (email: string, password: string) => Promise<boolean>;
  onSignUp: (email: string, password: string, displayName: string) => Promise<boolean>;
  onSaveDisplayName: (name: string) => Promise<void>;
  onGoogle: () => void;
}

// Instant client feedback, except impersonation: the server decides that
// one (the allowlisted owner may legitimately use their own name).
function clientNameCheck(name: string) {
  const check = validateDisplayName(name);
  if (!check.ok && check.errors.name) {
    const issue = findModerationIssue(name, 'name');
    if (issue?.category === 'impersonation') {
      return { ok: true, value: check.value, errors: {} as FieldErrors };
    }
  }
  return check;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 5.04c1.7 0 3.22.74 4.42 2.16l3.28-3.16C17.7 2.2 15.08 1 12 1 7.61 1 3.8 3.52 1.8 7.18l3.8 2.95C6.5 7.3 9.03 5.04 12 5.04z"
      />
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.92-.08-1.6-.26-2.31H12v4.19h6.45c-.13 1.08-.83 2.7-2.39 3.79l3.72 2.88c2.24-2.06 3.72-5.1 3.72-8.55z"
      />
      <path
        fill="#FBBC05"
        d="M5.6 13.87a6.6 6.6 0 0 1 0-4.74L1.8 6.18A11 11 0 0 0 1 12c0 1.77.43 3.45 1.2 4.86l3.4-2.99z"
      />
      <path
        fill="#34A853"
        d="M12 23c3.08 0 5.66-1.02 7.55-2.77l-3.72-2.88c-1 .67-2.35 1.14-3.83 1.14-2.97 0-5.5-2.26-6.4-5.09l-3.8 2.94C3.8 20.48 7.61 23 12 23z"
      />
    </svg>
  );
}

export default function AuthModal({
  open,
  step,
  config,
  onClose,
  onSignIn,
  onSignUp,
  onSaveDisplayName,
  onGoogle,
}: AuthModalProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [errors, setErrors] = useState<FieldErrors & { email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMode('signin');
    setPassword('');
    setErrors({});
    setFormError(null);
    setNotice(null);
    setBusy(false);
    const timer = window.setTimeout(() => firstFieldRef.current?.focus(), 60);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleServerError = (error: unknown) => {
    if (error instanceof WallApiError) {
      setFormError(error.message);
      if (error.errors) setErrors(error.errors as FieldErrors & { email?: string; password?: string });
    } else {
      setFormError('Something went wrong signing you in. Please try again.');
    }
  };

  const handleAuthSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setErrors({});
    setFormError(null);
    setNotice(null);

    const nextErrors: typeof errors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address.';
    }
    if (password.length < 8) {
      nextErrors.password = 'Please use at least 8 characters.';
    }
    if (mode === 'signup') {
      const nameCheck = clientNameCheck(displayName);
      if (!nameCheck.ok) Object.assign(nextErrors, nameCheck.errors);
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setBusy(true);
    try {
      const needsName =
        mode === 'signin'
          ? await onSignIn(email.trim(), password)
          : await onSignUp(email.trim(), password, displayName.trim());
      if (!needsName) {
        setPassword('');
        onClose();
      }
    } catch (error) {
      handleServerError(error);
    } finally {
      setBusy(false);
    }
  };

  const handleNameSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setErrors({});
    setFormError(null);
    const nameCheck = clientNameCheck(displayName);
    if (!nameCheck.ok) {
      setErrors(nameCheck.errors);
      return;
    }
    setBusy(true);
    try {
      await onSaveDisplayName(nameCheck.value.name);
      setDisplayName('');
      setPassword('');
      onClose();
    } catch (error) {
      handleServerError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-overlay" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={onClose}>
      <div className="auth-panel" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="auth-close" onClick={onClose} aria-label="Close sign-in">
          ×
        </button>

        <span className="auth-mark" aria-hidden="true">
          <IconStarFour width={20} height={20} />
        </span>

        {step === 'name' ? (
          <>
            <h2 id="auth-title">Choose your public name</h2>
            <p className="auth-lede">
              This is the name everyone sees on the wall. Your email stays private — it only
              identifies your account.
            </p>
            <form onSubmit={handleNameSubmit} noValidate>
              {formError && (
                <div className="promise-form__alert" role="alert">
                  <IconSparkles width={16} height={16} aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              )}
              <div className={`field ${errors.name ? 'has-error' : ''}`}>
                <div className="field__head">
                  <label htmlFor="auth-display-name">Public name</label>
                  <span className="field__hint">First name or nickname</span>
                </div>
                <input
                  ref={firstFieldRef}
                  id="auth-display-name"
                  type="text"
                  className="text-input"
                  value={displayName}
                  maxLength={28}
                  autoComplete="off"
                  autoCapitalize="words"
                  spellCheck={false}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="e.g. Aanya"
                  aria-invalid={Boolean(errors.name)}
                />
                {errors.name && (
                  <p className="field__error" role="alert">
                    {errors.name}
                  </p>
                )}
              </div>
              <button type="submit" className="btn btn--gold auth-submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save and continue'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h2 id="auth-title">{mode === 'signin' ? 'Welcome back to the lane' : 'Join the wall'}</h2>
            <p className="auth-lede">
              Browsing is free for everyone. Sign in to read everyone's resolutions and hang your
              own — one promise per account, locked in for the year.
            </p>

            {config?.googleEnabled && (
              <>
                <button type="button" className="btn btn--outline auth-google" onClick={onGoogle}>
                  <GoogleMark />
                  Continue with Google
                </button>
                <p className="auth-divider" aria-hidden="true">
                  <span>or with email</span>
                </p>
              </>
            )}

            <div className="auth-tabs" role="tablist" aria-label="Sign in or create account">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                className={mode === 'signin' ? 'is-active' : ''}
                onClick={() => {
                  setMode('signin');
                  setErrors({});
                  setFormError(null);
                  setNotice(null);
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                className={mode === 'signup' ? 'is-active' : ''}
                onClick={() => {
                  setMode('signup');
                  setErrors({});
                  setFormError(null);
                  setNotice(null);
                }}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} noValidate>
              {formError && (
                <div className="promise-form__alert" role="alert">
                  <IconSparkles width={16} height={16} aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              )}
              {notice && (
                <div className="promise-form__success" role="status">
                  <span>{notice}</span>
                </div>
              )}

              <div className={`field ${errors.email ? 'has-error' : ''}`}>
                <div className="field__head">
                  <label htmlFor="auth-email">Email</label>
                  <span className="field__hint">Stays private</span>
                </div>
                <input
                  ref={firstFieldRef}
                  id="auth-email"
                  type="email"
                  className="text-input"
                  value={email}
                  autoComplete="email"
                  spellCheck={false}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  aria-invalid={Boolean(errors.email)}
                />
                {errors.email && (
                  <p className="field__error" role="alert">
                    {errors.email}
                  </p>
                )}
              </div>

              <div className={`field ${errors.password ? 'has-error' : ''}`}>
                <div className="field__head">
                  <label htmlFor="auth-password">Password</label>
                  <span className="field__hint">8+ characters</span>
                </div>
                <input
                  id="auth-password"
                  type="password"
                  className="text-input"
                  value={password}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  aria-invalid={Boolean(errors.password)}
                />
                {errors.password && (
                  <p className="field__error" role="alert">
                    {errors.password}
                  </p>
                )}
              </div>

              {mode === 'signup' && (
                <div className={`field ${errors.name ? 'has-error' : ''}`}>
                  <div className="field__head">
                    <label htmlFor="auth-name">Public name</label>
                    <span className="field__hint">Shown on the wall</span>
                  </div>
                  <input
                    id="auth-name"
                    type="text"
                    className="text-input"
                    value={displayName}
                    maxLength={28}
                    autoComplete="off"
                    autoCapitalize="words"
                    spellCheck={false}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="e.g. Aanya"
                    aria-invalid={Boolean(errors.name)}
                  />
                  <p className="field__helper">
                    {errors.name ?? 'Anyone can pick this — it does not have to match your email name.'}
                  </p>
                  {errors.name && (
                    <p className="field__error" role="alert">
                      {errors.name}
                    </p>
                  )}
                </div>
              )}

              <button type="submit" className="btn btn--gold auth-submit" disabled={busy}>
                {busy ? 'One moment…' : mode === 'signin' ? 'Sign in' : 'Create account'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
