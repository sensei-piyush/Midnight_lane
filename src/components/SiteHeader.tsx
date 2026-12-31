import { IconArrowUpRight, IconShield, IconStarFour } from './Icons';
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
  return (
    <header className="site-header">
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
          <span className="header-user">
            <span className="header-user__chip" title={authUser.email}>
              <span className="header-user__avatar" aria-hidden="true">
                {(authUser.displayName || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="header-user__name">{authUser.displayName || 'Signed in'}</span>
            </span>
            <button type="button" className="btn btn--small btn--glass" onClick={onSignOut}>
              Sign out
            </button>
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
