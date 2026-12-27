import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { celebrationList, findCelebration } from '../lib/celebrations';
import { prefersReducedMotion } from '../lib/format';
import type {
  CelebrationGlyphName,
  Resolution,
  WallFilter,
  WallSummary,
} from '../lib/types';
import PromiseCard from './PromiseCard';
import Reveal from './Reveal';
import Snowfall from './Snowfall';
import {
  CelebrationGlyph,
  IconArrowDown,
  IconArrowUpRight,
  IconRefresh,
  IconSparkles,
  IconStarFour,
} from './Icons';

interface ResolutionWallProps {
  year: number;
  wall: WallSummary | null;
  status: 'loading' | 'ready' | 'error' | 'locked';
  error: string | null;
  myIds: string[];
  cheeredIds: string[];
  highlightId: string | null;
  onCheer: (id: string) => Promise<unknown>;
  onNotify: (message: string) => void;
  onRetry: () => void;
  onSignIn: () => void;
  /** Hard gate: without a signed-in account the wall never renders data. */
  requiresAuth: boolean;
  authLoading: boolean;
}

const PAGE_SIZE = 12;
const LOAD_STEP = 9;

interface FilterItem {
  id: WallFilter;
  label: string;
  count: number;
  glyph?: CelebrationGlyphName;
  accent?: string;
}

export default function ResolutionWall({
  year,
  wall,
  status,
  error,
  myIds,
  cheeredIds,
  highlightId,
  onCheer,
  onNotify,
  onRetry,
  onSignIn,
  requiresAuth,
  authLoading,
}: ResolutionWallProps) {
  const [filter, setFilter] = useState<WallFilter>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const all = useMemo(() => wall?.resolutions ?? [], [wall]);

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const item of all) {
      result[item.celebration] = (result[item.celebration] ?? 0) + 1;
    }
    return result;
  }, [all]);

  const mineCount = useMemo(
    () => all.filter((item) => myIds.includes(item.id)).length,
    [all, myIds],
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return all;
    if (filter === 'mine') return all.filter((item) => myIds.includes(item.id));
    return all.filter((item) => item.celebration === filter);
  }, [all, filter, myIds]);

  const visible = filtered.slice(0, visibleCount);

  const filters = useMemo<FilterItem[]>(() => {
    const items: FilterItem[] = [{ id: 'all', label: 'All promises', count: all.length }];
    if (mineCount > 0) items.push({ id: 'mine', label: 'Mine', count: mineCount });
    for (const celebration of celebrationList) {
      items.push({
        id: celebration.id,
        label: celebration.label,
        count: counts[celebration.id] ?? 0,
        glyph: celebration.glyph,
        accent: celebration.accent,
      });
    }
    return items;
  }, [all.length, counts, mineCount]);

  // A freshly submitted promise always gets the spotlight.
  useEffect(() => {
    if (!highlightId) return;
    setFilter('all');
    setVisibleCount((previous) => Math.max(previous, PAGE_SIZE));

    const timer = window.setTimeout(() => {
      const card = document.getElementById(`promise-card-${highlightId}`);
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const comfortablyVisible = rect.top >= 84 && rect.bottom <= window.innerHeight - 24;
      if (!comfortablyVisible) {
        card.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'center',
        });
      }
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [highlightId]);

  const handleFilter = (next: WallFilter) => {
    setFilter(next);
    setVisibleCount(PAGE_SIZE);
  };

  const handleCheer = async (resolution: Resolution) => {
    if (cheeredIds.includes(resolution.id)) return;
    try {
      await onCheer(resolution.id);
    } catch (cheerError) {
      onNotify(
        cheerError instanceof Error
          ? cheerError.message
          : 'Could not light that flame right now. Please try again.',
      );
    }
  };

  const loading = (status === 'loading' && !wall) || authLoading;
  const failed = status === 'error' && !wall;
  // Signed-out visitors never see wall data — not even offline-fallback
  // cache. The lock wins over whatever the local wall state holds.
  const locked = requiresAuth || status === 'locked';

  let emptyTitle = 'The wall is quiet tonight.';
  let emptyCopy = 'Be the first to leave a light for the year ahead.';
  if (filter === 'mine') {
    emptyTitle = 'You haven’t left a promise yet.';
    emptyCopy = 'The lane is listening. Write the one thing you want to carry into the year.';
  } else if (filter !== 'all') {
    const celebration = findCelebration(filter);
    emptyTitle = `No ${celebration.label.toLowerCase()} promises yet.`;
    emptyCopy = 'Every kind of night deserves a promise. Be the first to hang one in this corner.';
  }

  const remaining = filtered.length - visible.length;

  return (
    <section id="wall" className="wall" aria-labelledby="wall-heading">
      <div className="wall__sky" aria-hidden="true">
        <span className="wall__stars wall__stars--one" />
        <span className="wall__stars wall__stars--two" />
        <span className="wall__aurora wall__aurora--a" />
        <span className="wall__aurora wall__aurora--b" />
        <span className="wall__moon" />
      </div>
      <Snowfall className="wall__snow" density={0.55} opacity={0.5} speed={0.85} wind={-6} />

      <div className="container wall__inner">
        <Reveal className="wall__head">
          <div className="wall__head-copy">
            <p className="kicker">
              <span className="kicker__index">03</span>
              The wall of promises
            </p>
            <h2 id="wall-heading" className="section-title">
              Small promises.
              <br />
              <em>Extraordinary year.</em>
            </h2>
          </div>
          <div className="wall__head-aside">
            <p className="section-lede">
              Real words from people walking into {year}. Read them, borrow one, or leave a light
              of your own.
            </p>
            <div className="wall__stats">
              <div className="wall__stat">
                <strong>{wall && !locked && !authLoading ? wall.total : '—'}</strong>
                <span>promises glowing</span>
              </div>
              <div className="wall__stat">
                <strong>{wall && !locked && !authLoading ? wall.totalCheers : '—'}</strong>
                <span>little flames lit</span>
              </div>
              <div className="wall__stat">
                <strong>{year}</strong>
                <span>the year ahead</span>
              </div>
            </div>
          </div>
        </Reveal>

        {wall && !failed && !locked && !authLoading && (
          <Reveal className="wall__toolbar" delay={70}>
            <div className="wall__filters" role="group" aria-label="Filter promises">
              {filters.map((item) => {
                const active = filter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`filter-chip ${active ? 'is-active' : ''}`}
                    style={{ '--accent': item.accent ?? '#ffc978' } as CSSProperties}
                    aria-pressed={active}
                    onClick={() => handleFilter(item.id)}
                  >
                    {item.glyph ? (
                      <CelebrationGlyph
                        glyph={item.glyph}
                        width={14}
                        height={14}
                        aria-hidden="true"
                      />
                    ) : item.id === 'mine' ? (
                      <IconStarFour width={12} height={12} aria-hidden="true" />
                    ) : null}
                    <span>{item.label}</span>
                    <span className="filter-chip__count">{item.count}</span>
                  </button>
                );
              })}
            </div>
            <p className="wall__result-count" aria-live="polite">
              {filter === 'all'
                ? `Showing ${visible.length} of ${filtered.length}`
                : `${filtered.length} ${filtered.length === 1 ? 'promise' : 'promises'}`}
            </p>
          </Reveal>
        )}

        {loading && (
          <div className="wall__masonry wall__masonry--skeleton" aria-busy="true" aria-label="Loading promises">
            {Array.from({ length: 6 }, (_, index) => (
              <div
                key={index}
                className="promise-skeleton"
                style={{ '--i': index } as CSSProperties}
              >
                <div className="promise-skeleton__top">
                  <span className="promise-skeleton__avatar" />
                  <span className="promise-skeleton__meta">
                    <span className="skeleton-line skeleton-line--short" />
                    <span className="skeleton-line skeleton-line--tiny" />
                  </span>
                </div>
                <span className="skeleton-line" />
                <span className="skeleton-line" />
                <span className="skeleton-line skeleton-line--medium" />
                <div className="promise-skeleton__footer">
                  <span className="skeleton-line skeleton-line--pill" />
                  <span className="skeleton-line skeleton-line--pill-small" />
                </div>
              </div>
            ))}
          </div>
        )}

        {locked && !loading && (
          <div className="wall__state wall__state--empty">
            <span className="wall__state-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <rect x="4.5" y="10" width="15" height="10" rx="2.5" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" />
              </svg>
            </span>
            <h3>The wall is lit for members.</h3>
            <p>
              Sign in to read everyone’s resolutions and light a flame for them. Browsing the
              lane stays free for all — promises are for members.
            </p>
            <div className="wall__state-actions">
              <button type="button" className="btn btn--gold" onClick={onSignIn}>
                Sign in to see the wall
                <IconArrowUpRight width={17} height={17} aria-hidden="true" />
              </button>
            </div>
            <a className="wall__state-admin-link" href="/admin">
              Owner? Admin Panel →
            </a>
          </div>
        )}

        {failed && (
          <div className="wall__state" role="alert">
            <span className="wall__state-icon" aria-hidden="true">
              <IconSparkles width={22} height={22} />
            </span>
            <h3>The wall is snowed in.</h3>
            <p>{error ?? 'We could not reach the promises right now.'}</p>
            <button type="button" className="btn btn--outline" onClick={onRetry}>
              <IconRefresh width={17} height={17} aria-hidden="true" />
              Try again
            </button>
          </div>
        )}

        {!loading && !failed && !locked && wall && filtered.length === 0 && (
          <div className="wall__state wall__state--empty">
            <span className="wall__state-icon" aria-hidden="true">
              <IconStarFour width={20} height={20} />
            </span>
            <h3>{emptyTitle}</h3>
            <p>{emptyCopy}</p>
            <div className="wall__state-actions">
              <a className="btn btn--gold" href="#promise">
                Leave your light
                <IconArrowUpRight width={17} height={17} aria-hidden="true" />
              </a>
              {filter !== 'all' && (
                <button
                  type="button"
                  className="btn btn--outline"
                  onClick={() => handleFilter('all')}
                >
                  See all promises
                </button>
              )}
            </div>
          </div>
        )}

        {!failed && !locked && !authLoading && filtered.length > 0 && (
          <div className="wall__masonry">
            {visible.map((resolution, index) => (
              <PromiseCard
                key={resolution.id}
                resolution={resolution}
                index={index}
                isMine={myIds.includes(resolution.id)}
                isCheered={cheeredIds.includes(resolution.id)}
                highlighted={highlightId === resolution.id}
                onCheer={handleCheer}
              />
            ))}
          </div>
        )}

        {!loading && !failed && remaining > 0 && (
          <div className="wall__more">
            <button
              type="button"
              className="btn btn--outline wall__more-btn"
              onClick={() => setVisibleCount((previous) => previous + LOAD_STEP)}
            >
              Show {Math.min(LOAD_STEP, remaining)} more {remaining === 1 ? 'promise' : 'promises'}
              <IconArrowDown width={17} height={17} aria-hidden="true" />
            </button>
          </div>
        )}

        <Reveal className="wall__cta" delay={60}>
          <div className="wall__cta-glow" aria-hidden="true" />
          <p className="kicker kicker--centered">Your turn</p>
          <h3>Someone out there needs to read your promise.</h3>
          <p>It takes twenty seconds. It might be the thing you return to in June.</p>
          <a className="btn btn--gold" href="#promise">
            Leave your light
            <IconArrowUpRight width={18} height={18} aria-hidden="true" />
          </a>
        </Reveal>
      </div>
    </section>
  );
}
