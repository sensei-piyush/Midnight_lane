import { IconArrowUp, IconShield, IconStarFour } from './Icons';

interface SiteFooterProps {
  year: number;
}

export default function SiteFooter({ year }: SiteFooterProps) {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <div className="site-footer__brand">
          <a className="brand brand--footer" href="#journey" aria-label="Midnight Lane — back to the top">
            <span className="brand__mark" aria-hidden="true">
              <IconStarFour width={17} height={17} />
            </span>
            <span className="brand__text">
              <span className="brand__name">Midnight Lane</span>
              <span className="brand__sub">Walk gently into {year}</span>
            </span>
          </a>
          <p>
            A little road, a little snow, and a place to leave the promise you actually intend to
            keep.
          </p>
        </div>

        <nav className="site-footer__links" aria-label="Footer">
          <a href="#journey">The lane</a>
          <a href="#promise">Leave a promise</a>
          <a href="#wall">The wall</a>
          <a href="#about">About</a>
          <a href="/admin" className="site-footer__admin">
            <span className="admin-pulse-dot" aria-hidden="true" />
            <IconShield width={14} height={14} aria-hidden="true" />
            Admin Panel
          </a>
          <a href="#journey" className="site-footer__top">
            Back to the top
            <IconArrowUp width={14} height={14} aria-hidden="true" />
          </a>
        </nav>
      </div>

      <div className="container site-footer__base">
        <span>© {currentYear} Midnight Lane</span>
        <span className="site-footer__base-note">
          <IconStarFour width={9} height={9} aria-hidden="true" />
          Made for new beginnings
        </span>
      </div>
    </footer>
  );
}
