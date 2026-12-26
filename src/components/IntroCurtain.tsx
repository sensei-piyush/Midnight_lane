import { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../lib/format';

/** A brief cinematic curtain on first load. Never blocks scrolling. */
export default function IntroCurtain() {
  const [gone, setGone] = useState(() => prefersReducedMotion());

  useEffect(() => {
    if (gone) return;
    const timer = window.setTimeout(() => setGone(true), 2200);
    return () => window.clearTimeout(timer);
  }, [gone]);

  if (gone) return null;

  return (
    <div className="intro" aria-hidden="true">
      <div className="intro__inner">
        <span className="intro__star">✦</span>
        <span className="intro__name">Midnight Lane</span>
        <span className="intro__line" />
        <span className="intro__sub">Walk gently into what’s next</span>
      </div>
    </div>
  );
}
