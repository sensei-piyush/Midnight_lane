import type { JSX, SVGProps } from 'react';
import type { CelebrationGlyphName } from '../lib/types';

type IconProps = SVGProps<SVGSVGElement>;

const base = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

export function IconHome(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3.4 10.7 12 3.6l8.6 7.1" />
      <path d="M5.6 9.5V20h12.8V9.5" />
      <path d="M9.8 20v-5.1h4.4V20" />
      <path d="M9.2 3.2v2.6" />
    </svg>
  );
}

export function IconFriends(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="9" cy="8.2" r="3.1" />
      <path d="M3.3 19.4c.4-3.1 2.6-4.8 5.7-4.8s5.3 1.7 5.7 4.8" />
      <circle cx="17.1" cy="9.2" r="2.4" />
      <path d="M16.4 14.6c2.5-.2 4 1.2 4.4 3.6" />
    </svg>
  );
}

export function IconHeart(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 20.2s-7.6-4.4-7.6-10.1A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.6 2.5c0 5.7-7.6 10.1-7.6 10.1Z" />
    </svg>
  );
}

export function IconSparkles(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M11 3.8c.8 4.7 2.8 6.7 7.5 7.5-4.7.8-6.7 2.8-7.5 7.5-.8-4.7-2.8-6.7-7.5-7.5 4.7-.8 6.7-2.8 7.5-7.5Z" />
      <path d="M18.6 15.2c.3 1.7 1 2.4 2.7 2.7-1.7.3-2.4 1-2.7 2.7-.3-1.7-1-2.4-2.7-2.7 1.7-.3 2.4-1 2.7-2.7Z" />
      <path d="M5.2 15.6c.2 1.2.7 1.7 1.9 1.9-1.2.2-1.7.7-1.9 1.9-.2-1.2-.7-1.7-1.9-1.9 1.2-.2 1.7-.7 1.9-1.9Z" />
    </svg>
  );
}

export function IconMoon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M20.2 15.1A8.4 8.4 0 0 1 8.9 3.8a8.5 8.5 0 1 0 11.3 11.3Z" />
      <path d="M17.2 4.1v2.4M16 5.3h2.4" />
    </svg>
  );
}

export function IconFlame(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 2.9c1.2 3 4.2 4.6 4.2 8.5a4.2 4.2 0 0 1-8.4 0c0-1.4.4-2.5 1.1-3.6.3 1.3 1 2 1.9 2.4-.2-2.7.2-5.2 1.2-7.3Z" />
      <path d="M8.8 17.3h6.4" />
      <path d="M10.1 20.4h3.8" />
    </svg>
  );
}

export function IconArrowDown(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 4.5v15" />
      <path d="m6.2 13.7 5.8 5.8 5.8-5.8" />
    </svg>
  );
}

export function IconArrowRight(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4.5 12h15" />
      <path d="m13.7 6.2 5.8 5.8-5.8 5.8" />
    </svg>
  );
}

export function IconArrowUpRight(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M7 17 17 7" />
      <path d="M8.5 7H17v8.5" />
    </svg>
  );
}

export function IconArrowUp(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 19.5v-15" />
      <path d="m6.2 10.3 5.8-5.8 5.8 5.8" />
    </svg>
  );
}

export function IconStarFour(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false" {...props}>
      <path d="M12 1.8c1.1 6.5 3.7 9.1 10.2 10.2C15.7 13.1 13.1 15.7 12 22.2 10.9 15.7 8.3 13.1 1.8 12 8.3 10.9 10.9 8.3 12 1.8Z" />
    </svg>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m4.8 12.6 4.6 4.6L19.4 7.2" />
    </svg>
  );
}

export function IconRefresh(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M19.5 8.4V4.2l-1.8 1.8a7.8 7.8 0 1 0 1.9 7.6" />
      <path d="M19.5 4.2h-4.2" />
    </svg>
  );
}

export function IconShield(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 3.2 5 5.6v5.2c0 4.6 3 7.9 7 9.4 4-1.5 7-4.8 7-9.4V5.6L12 3.2Z" />
      <path d="m9.3 11.8 2 2 3.6-3.9" />
    </svg>
  );
}

const GLYPH_ICONS: Record<CelebrationGlyphName, (props: IconProps) => JSX.Element> = {
  home: IconHome,
  friends: IconFriends,
  heart: IconHeart,
  sparkles: IconSparkles,
  moon: IconMoon,
};

export function CelebrationGlyph({
  glyph,
  ...props
}: IconProps & { glyph: CelebrationGlyphName }) {
  const Glyph = GLYPH_ICONS[glyph] ?? IconSparkles;
  return <Glyph {...props} />;
}
