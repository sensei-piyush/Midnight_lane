import { useCallback, useEffect, useRef, useState } from 'react';
import { formatSeasonLabel } from '../lib/celebrations';
import type { CountdownInfo } from '../lib/format';
import Fireworks from './Fireworks';
import { IconArrowRight, IconArrowUpRight, IconStarFour } from './Icons';
import LanePoster from './LanePoster';
import LaneScene from './LaneScene';
import Snowfall from './Snowfall';

interface JourneyProps {
  year: number;
  countdown: CountdownInfo;
  reducedMotion: boolean;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

interface ChapterWindow {
  start: number;
  end: number;
  fadeIn: number;
  fadeOut: number;
}

const CHAPTERS: ChapterWindow[] = [
  { start: 0, end: 0.2, fadeIn: 0, fadeOut: 0.085 },
  { start: 0.195, end: 0.38, fadeIn: 0.05, fadeOut: 0.05 },
  { start: 0.405, end: 0.58, fadeIn: 0.05, fadeOut: 0.05 },
  { start: 0.61, end: 0.805, fadeIn: 0.055, fadeOut: 0.045 },
  { start: 0.84, end: 1.2, fadeIn: 0.065, fadeOut: 0 },
];

const ARRIVAL_THRESHOLD = 0.845;

/**
 * The sticky cinematic journey. Scrolling through this section drives the
 * camera down the 3D lane, cross-fades the story chapters, and finally sets
 * off the midnight fireworks.
 */
export default function Journey({ year, countdown, reducedMotion }: JourneyProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const chapterRefs = useRef<Array<HTMLDivElement | null>>([]);
  const progressRef = useRef(0);
  const arrivalGlowRef = useRef<HTMLDivElement>(null);
  const cueRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);

  const [sceneReady, setSceneReady] = useState(false);
  const [sceneFailed, setSceneFailed] = useState(false);
  const [arrived, setArrived] = useState(false);
  const arrivedRef = useRef(false);

  const handleSceneReady = useCallback(() => setSceneReady(true), []);
  const handleSceneError = useCallback(() => setSceneFailed(true), []);

  useEffect(() => {
    const section = sectionRef.current;
    const sticky = stickyRef.current;
    if (!section || !sticky) return;

    let raf = 0;

    const update = () => {
      raf = 0;
      const total = Math.max(1, section.offsetHeight - sticky.offsetHeight);
      const sectionRect = section.getBoundingClientRect();
      const stickyRect = sticky.getBoundingClientRect();
      const progress = Math.min(1, Math.max(0, -sectionRect.top / total));
      progressRef.current = progress;

      CHAPTERS.forEach((chapter, index) => {
        const element = chapterRefs.current[index];
        if (!element) return;

        let opacity: number;
        let offsetY: number;

        if (index === 0) {
          opacity = 1 - smoothstep(chapter.end - chapter.fadeOut, chapter.end, progress);
          offsetY = -progress * 190;
        } else if (chapter.fadeOut === 0) {
          opacity = smoothstep(chapter.start, chapter.start + chapter.fadeIn, progress);
          offsetY = (1 - opacity) * 34;
        } else {
          const fadeIn = smoothstep(chapter.start, chapter.start + chapter.fadeIn, progress);
          const fadeOut = 1 - smoothstep(chapter.end - chapter.fadeOut, chapter.end, progress);
          opacity = Math.min(fadeIn, fadeOut);
          const center = (chapter.start + chapter.end) / 2;
          offsetY = (progress - center) * 190;
        }

        element.style.opacity = opacity.toFixed(3);
        element.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;
        element.style.visibility = opacity < 0.01 ? 'hidden' : 'visible';
        const inactive = opacity < 0.2;
        element.inert = inactive;
        element.setAttribute('aria-hidden', inactive ? 'true' : 'false');
      });

      const arrivalOpacity = smoothstep(CHAPTERS[4].start, CHAPTERS[4].start + CHAPTERS[4].fadeIn, progress);
      const arrivalReveal = smoothstep(CHAPTERS[4].start, 0.955, progress);
      const arrivalElement = chapterRefs.current[4];
      if (arrivalElement) {
        arrivalElement.style.setProperty('--arrive', arrivalReveal.toFixed(4));
      }
      if (arrivalGlowRef.current) {
        arrivalGlowRef.current.style.opacity = (arrivalOpacity * 0.82).toFixed(3);
      }
      if (cueRef.current) {
        cueRef.current.style.opacity = (1 - smoothstep(0.015, 0.085, progress)).toFixed(3);
      }
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${progress.toFixed(4)})`;
      }
      if (pctRef.current) {
        pctRef.current.textContent = `${String(Math.round(progress * 100)).padStart(2, '0')}%`;
      }

      const nextArrived =
        progress >= ARRIVAL_THRESHOLD && stickyRect.bottom > stickyRect.height * 0.3;
      if (nextArrived !== arrivedRef.current) {
        arrivedRef.current = nextArrived;
        setArrived(nextArrived);
      }
    };

    const handleScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };

    update();

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, []);

  return (
    <section
      id="journey"
      ref={sectionRef}
      className="journey"
      aria-label={`A walk down the midnight lane into ${year}`}
    >
      <div className="journey__sticky" ref={stickyRef}>
        <div
          className={`journey__poster ${sceneReady && !sceneFailed ? 'is-hidden' : ''}`}
          aria-hidden="true"
        >
          <LanePoster />
        </div>

        {!sceneFailed && (
          <LaneScene
            progressRef={progressRef}
            onReady={handleSceneReady}
            onError={handleSceneError}
            reducedMotion={reducedMotion}
          />
        )}

        {sceneFailed && (
          <Snowfall
            className="journey__fallback-snow"
            density={1.3}
            opacity={0.85}
            speed={1.05}
          />
        )}

        <Fireworks active={arrived && !reducedMotion} reducedMotion={reducedMotion} />

        <div className="journey__vignette" aria-hidden="true" />
        <div className="journey__arrival-glow" ref={arrivalGlowRef} aria-hidden="true" />
        <div className="journey__exit-fade" aria-hidden="true" />
        <div className="journey__grain" aria-hidden="true" />

        <div className="journey__chapters">
          {/* 00 — Hero */}
          <div
            className="chapter chapter--hero"
            ref={(node) => {
              chapterRefs.current[0] = node;
            }}
          >
            <div className="chapter__inner">
              <p className="kicker">
                <span className="kicker__star" aria-hidden="true">
                  ✦
                </span>
                A story for the last night of the year
              </p>
              <h1 className="hero__title">
                Walk into
                <br />
                <em>what’s next.</em>
              </h1>
              <p className="chapter__copy hero__copy">
                A snowy lane. One last scroll. A whole year waiting at the end of it.
              </p>
              <div className="hero__meta">
                <span className="hero__years">{formatSeasonLabel(year)}</span>
                <span className="hero__meta-dot" aria-hidden="true" />
                <span>{countdown.short}</span>
              </div>
            </div>
          </div>

          {/* 01 — The year behind */}
          <div
            className="chapter chapter--left"
            ref={(node) => {
              chapterRefs.current[1] = node;
            }}
          >
            <div className="chapter__inner chapter__inner--medium">
              <p className="kicker">
                <span className="kicker__index">01</span>
                The year behind
              </p>
              <h2>
                You didn’t just survive it.
                <br />
                <em>You walked it.</em>
              </h2>
              <p className="chapter__copy">
                The late nights, the small wins, the days you kept going anyway — they’re all part
                of the road behind you now.
              </p>
            </div>
          </div>

          {/* 02 — The last turn */}
          <div
            className="chapter chapter--right"
            ref={(node) => {
              chapterRefs.current[2] = node;
            }}
          >
            <div className="chapter__inner chapter__inner--medium">
              <p className="kicker">
                <span className="kicker__index">02</span>
                The last turn
              </p>
              <h2>
                One more bend,
                <br />
                then <em>midnight.</em>
              </h2>
              <p className="chapter__copy">
                The lanterns are getting warmer. The snow is getting quieter. Something golden is
                waiting just ahead.
              </p>
            </div>
          </div>

          {/* 03 — The threshold */}
          <div
            className="chapter chapter--center"
            ref={(node) => {
              chapterRefs.current[3] = node;
            }}
          >
            <div className="chapter__inner chapter__inner--medium">
              <p className="kicker kicker--centered">
                <span className="kicker__index">03</span>
                The threshold
              </p>
              <h2>
                Leave the old year
                <br />
                at the edge of the <em>light.</em>
              </h2>
              <p className="chapter__copy">
                Whatever it held, it brought you here. Take one more step.
              </p>
            </div>
          </div>

          {/* 04 — Midnight */}
          <div
            className="chapter chapter--center chapter--arrival"
            ref={(node) => {
              chapterRefs.current[4] = node;
            }}
          >
            <div className="arrival">
              <span className="arrival__watermark" aria-hidden="true">
                {year}
              </span>
              <div className="arrival__beams" aria-hidden="true" />
              <div className="arrival__flare" aria-hidden="true" />
              <div className="chapter__inner chapter__inner--arrival">
                <p className="kicker kicker--centered arrival__kicker">
                  <span className="kicker__rule" aria-hidden="true" />
                  Midnight · January 1, {year}
                  <span className="kicker__rule" aria-hidden="true" />
                </p>
                <h2 className="arrival__title" aria-label={`Happy New Year ${year}`}>
                  <span className="arrival__line arrival__line--a">
                    <span>Happy</span>
                  </span>
                  <span className="arrival__line arrival__line--b">
                    <em>New Year.</em>
                  </span>
                </h2>
                <div className="arrival__ornament" aria-hidden="true">
                  <span className="arrival__ornament-rule" />
                  <IconStarFour className="arrival__ornament-star" width={17} height={17} />
                  <span className="arrival__ornament-gem" />
                  <IconStarFour className="arrival__ornament-star" width={17} height={17} />
                  <span className="arrival__ornament-rule" />
                </div>
                <p className="arrival__copy">
                  May it be gentler. Braver. More yours than any year before.
                </p>
                <div className="arrival__actions">
                  <a className="btn btn--gold" href="#promise">
                    Leave your promise
                    <IconArrowUpRight width={18} height={18} />
                  </a>
                  <a className="btn btn--ghost" href="#wall">
                    Read the wall
                    <IconArrowRight width={18} height={18} />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="journey__foot">
          <div className="scroll-cue" ref={cueRef} aria-hidden="true">
            <span className="scroll-cue__mouse">
              <span />
            </span>
            <span>Scroll to walk the lane</span>
          </div>
          <div className="journey__meter" aria-hidden="true">
            <span className="journey__meter-label">The walk</span>
            <span className="journey__meter-track">
              <span className="journey__meter-fill" ref={barRef} />
            </span>
            <span className="journey__meter-value" ref={pctRef}>
              00%
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
