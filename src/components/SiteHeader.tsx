import { useEffect, useRef } from 'react';
import { IconArrowUpRight, IconShield, IconSignOut, IconStarFour } from './Icons';
import type { AuthUser } from '../lib/types';

interface SiteHeaderProps {
  year: number;
  soundOn: boolean;
  onToggleSound: () => void;
  authUser: AuthUser | null;
  onOpenMenu: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export default function SiteHeader({
  year,
  soundOn,
  onToggleSound,
  authUser,
  onOpenMenu,
  onSignIn,
  onSignOut,
}: SiteHeaderProps) {
  const userMenuRef = useRef<HTMLSpanElement>(null);

  // Close the profile popover on outside click / Escape.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!userMenuRef.current?.contains(event.target as Node)) {
        userMenuRef.current?.removeAttribute('data-open');
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') userMenuRef.current?.removeAttribute('data-open');
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const toggleUserMenu = () => {
    const el = userMenuRef.current;
    if (!el) return;
    if (el.hasAttribute('data-open')) el.removeAttribute('data-open');
    else el.setAttribute('data-open', '');
  };

  return (
    <header className="site-header">
      <div className="site-header__left">
        <button
          type="button"
          className="nav-burger"
          aria-label="Open menu"
          aria-haspopup="dialog"
          onClick={onOpenMenu}
        >
          <span aria-hidden="true" />
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </button>

        <a className="brand" href="#journey" aria-label="Midnight Lane — back to the lane">
          <span className="brand__mark" aria-hidden="true">
            <IconStarFour width={17} height={17} />
          </span>
          <span className="brand__text">
            <span className="brand__name">Midnight Lane</span>
            <span className="brand__sub">New Year’s {year}</span>
          </span>
        </a>
      </div>

      <nav className="site-nav" aria-label="Primary">
        <a href="#journey">The lane</a>
        <a href="#promise">Leave a promise</a>
        <a href="#wall">The wall</a>
        <a href="#about">About</a>
      </nav>

      <div className="site-header__actions">
        <a className="admin-header-btn" href="/admin" aria-label="Admin Panel — owner access only">
          <span className="admin-pulse-dot" aria-hidden="true" />
          <IconShield width={15} height={15} aria-hidden="true" />
          <span className="admin-header-btn__label">Admin Panel</span>
        </a>

        <button
          type="button"
          className={`sound-toggle ${soundOn ? 'is-on' : ''}`}
          onClick={onToggleSound}
          aria-pressed={soundOn}
          aria-label={soundOn ? 'Turn ambient sound off' : 'Turn ambient sound on'}
          title={soundOn ? 'Turn ambient sound off' : 'Turn ambient sound on'}
        >
          <span className="sound-toggle__bars" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span className="sound-toggle__label">{soundOn ? 'Sound on' : 'Sound off'}</span>
        </button>

        {authUser ? (
          <span className="header-user" ref={userMenuRef}>
            <button
              type="button"
              className="header-user__chip header-user__chip--button"
              title={authUser.email}
              aria-haspopup="menu"
              aria-label={`Account: ${authUser.displayName || 'Signed in'}. Open account menu`}
              onClick={toggleUserMenu}
            >
              <span className="header-user__avatar" aria-hidden="true">
                {(authUser.displayName || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="header-user__name">{authUser.displayName || 'Signed in'}</span>
            </button>
            <span className="header-user__pop" role="menu" aria-label="Account menu">
              <span className="header-user__pop-email">{authUser.email}</span>
              <button
                type="button"
                className="header-user__pop-signout"
                role="menuitem"
                onClick={() => {
                  userMenuRef.current?.removeAttribute('data-open');
                  onSignOut();
                }}
              >
                <IconSignOut width={15} height={15} aria-hidden="true" />
                Sign out
              </button>
            </span>
          </span>
        ) : (
          <button type="button" className="btn btn--small btn--glass site-header__cta" onClick={onSignIn}>
            <span className="site-header__cta-long">Sign in</span>
            <span className="site-header__cta-short">Sign in</span>
            <IconArrowUpRight width={16} height={16} />
          </button>
        )}
      </div>
    </header>
  );
}
