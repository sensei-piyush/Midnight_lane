import { useEffect } from 'react';
import type { ComponentType } from 'react';
import type { AuthUser } from '../lib/types';
import {
  IconArrowUpRight,
  IconFeather,
  IconGear,
  IconHome,
  IconRoute,
  IconShield,
  IconSignOut,
  IconStarFour,
  IconUser,
  IconWall,
} from './Icons';

interface SideNavProps {
  open: boolean;
  year: number;
  soundOn: boolean;
  authUser: AuthUser | null;
  onClose: () => void;
  onToggleSound: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

type NavIcon = ComponentType<{ width?: number | string; height?: number | string }>;

const NAV_LINKS: {
  href: string;
  label: string;
  sub: string;
  Icon: NavIcon;
}[] = [
  { href: '#journey', label: 'Home', sub: 'Start of the lane', Icon: IconHome },
  { href: '#journey', label: 'The Lane', sub: 'Walk into the new year', Icon: IconRoute },
  { href: '#promise', label: 'Leave a Promise', sub: 'Hang your light', Icon: IconFeather },
  { href: '#wall', label: 'The Wall', sub: 'Read everyone’s promises', Icon: IconWall },
  { href: '#about', label: 'About', sub: 'Meet the creator', Icon: IconUser },
];

export default function SideNav({
  open,
  year,
  soundOn,
  authUser,
  onClose,
  onToggleSound,
  onSignIn,
  onSignOut,
}: SideNavProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  return (
    <div className={`side-nav ${open ? 'is-open' : ''}`} aria-hidden={!open}>
      <button
        type="button"
        className="side-nav__scrim"
        aria-label="Close menu"
        tabIndex={open ? 0 : -1}
        onClick={onClose}
      />
      <aside className="side-nav__panel" aria-label="Site menu">
        <div className="side-nav__head">
          <span className="brand__mark" aria-hidden="true">
            <IconStarFour width={17} height={17} />
          </span>
          <span className="brand__text">
            <span className="brand__name">Midnight Lane</span>
            <span className="brand__sub">New Year’s {year}</span>
          </span>
          <button
            type="button"
            className="side-nav__close"
            aria-label="Close menu"
            tabIndex={open ? 0 : -1}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <nav className="side-nav__links" aria-label="Primary">
          {NAV_LINKS.map((link, index) => {
            const NavGlyph = link.Icon;
            return (
              <a
                key={`${link.label}-${index}`}
                href={link.href}
                className="side-nav__link"
                style={{ '--stagger': index } as React.CSSProperties}
                tabIndex={open ? 0 : -1}
                onClick={onClose}
              >
                <span className="side-nav__icon" aria-hidden="true">
                  <NavGlyph width={23} height={23} />
                </span>
                <span className="side-nav__link-main">
                  <span className="side-nav__link-label">{link.label}</span>
                  <span className="side-nav__link-sub">{link.sub}</span>
                </span>
                <span className="side-nav__chev" aria-hidden="true">
                  <IconArrowUpRight width={15} height={15} />
                </span>
              </a>
            );
          })}
          <a
            href="/admin"
            className="side-nav__link side-nav__link--admin"
            style={{ '--stagger': NAV_LINKS.length } as React.CSSProperties}
            tabIndex={open ? 0 : -1}
            onClick={onClose}
          >
            <span className="side-nav__icon side-nav__icon--shield" aria-hidden="true">
              <IconShield width={23} height={23} />
            </span>
            <span className="side-nav__link-main">
              <span className="side-nav__link-label">
                <span className="admin-pulse-dot" aria-hidden="true" /> Admin Panel
              </span>
              <span className="side-nav__link-sub">Owner only — Piyush</span>
            </span>
            <span className="side-nav__chev" aria-hidden="true">
              <IconGear width={15} height={15} />
            </span>
          </a>
        </nav>

        <div className="side-nav__foot">
          <button
            type="button"
            className={`sound-toggle side-nav__sound ${soundOn ? 'is-on' : ''}`}
            onClick={onToggleSound}
            aria-pressed={soundOn}
            tabIndex={open ? 0 : -1}
          >
            <span className="sound-toggle__bars" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            <span>Ambient sound {soundOn ? 'on' : 'off'}</span>
          </button>

          {authUser ? (
            <div className="side-nav__account">
              <span className="header-user__chip" title={authUser.email}>
                <span className="header-user__avatar" aria-hidden="true">
                  {(authUser.displayName || '?').slice(0, 1).toUpperCase()}
                </span>
                <span className="header-user__name">{authUser.displayName || 'Signed in'}</span>
              </span>
              <button
                type="button"
                className="btn btn--small btn--glass side-nav__signout"
                tabIndex={open ? 0 : -1}
                onClick={() => {
                  onClose();
                  onSignOut();
                }}
              >
                <IconSignOut width={15} height={15} aria-hidden="true" />
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn--gold side-nav__signin"
              tabIndex={open ? 0 : -1}
              onClick={() => {
                onClose();
                onSignIn();
              }}
            >
              Sign in / Create account
              <IconArrowUpRight width={16} height={16} aria-hidden="true" />
            </button>
          )}

          <p className="side-nav__note">
            Browsing is free for everyone. Sign in to read the wall and leave your light.
          </p>
        </div>
      </aside>
    </div>
  );
}
