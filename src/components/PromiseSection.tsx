import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { WallApiError } from '../lib/api';
import {
  celebrationList,
  findCelebration,
  findModerationIssue,
  limits,
  validateInput,
} from '../lib/celebrations';
import { prefersReducedMotion } from '../lib/format';
import type { CountdownInfo } from '../lib/format';
import type {
  AuthUser,
  CelebrationId,
  CreatedResolution,
  FieldErrors,
  Resolution,
  ResolutionInput,
  StorageMode,
} from '../lib/types';
import Reveal from './Reveal';
import Snowfall from './Snowfall';
import {
  CelebrationGlyph,
  IconArrowUpRight,
  IconCheck,
  IconSparkles,
  IconStarFour,
} from './Icons';

interface PromiseSectionProps {
  year: number;
  countdown: CountdownInfo;
  totalPromises: number;
  recentInitials: Array<{ initial: string; accent: string }>;
  authUser: AuthUser | null;
  authLoading: boolean;
  wallLocked: boolean;
  myResolution: Resolution | null;
  onSignIn: () => void;
  onSubmit: (input: ResolutionInput) => Promise<CreatedResolution>;
  onNotify: (message: string) => void;
}

const TENETS = [
  { title: 'Small enough to keep.', copy: '“Read ten pages” beats “read more” every time.' },
  { title: 'Specific enough to start.', copy: 'Name the moment, the place, or the first step.' },
  { title: 'Kind enough to return to.', copy: 'You are allowed to miss a day and begin again.' },
];

export default function PromiseSection({
  year,
  countdown,
  totalPromises,
  recentInitials,
  authUser,
  authLoading,
  wallLocked,
  myResolution,
  onSignIn,
  onSubmit,
  onNotify,
}: PromiseSectionProps) {
  const [name, setName] = useState('');
  const [celebration, setCelebration] = useState<CelebrationId | ''>('');
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<{ name: string; storage: StorageMode } | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  // The form's name field is the account's public display name.
  useEffect(() => {
    if (authUser) setName(authUser.displayName);
  }, [authUser?.id, authUser?.displayName]);

  const clearError = (field: keyof FieldErrors) => {
    setErrors((previous) => {
      if (!previous[field]) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setFormError(null);
  };

  const focusFirstError = (nextErrors: FieldErrors) => {
    if (nextErrors.name) {
      nameRef.current?.focus();
    } else if (nextErrors.celebration) {
      formRef.current
        ?.querySelector<HTMLInputElement>('input[name="celebration"]')
        ?.focus();
    } else if (nextErrors.text) {
      textRef.current?.focus();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const validation = validateInput({ name, celebration, text });
    if (!validation.ok) {
      setErrors(validation.errors);
      setFormError(null);
      setSuccess(null);
      focusFirstError(validation.errors);
      return;
    }

    const modIssue = findModerationIssue(validation.value.text, 'text');
    if (modIssue) {
      setErrors({ text: modIssue.message });
      textRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setErrors({});
    setFormError(null);
    setSuccess(null);

    try {
      const result = await onSubmit(validation.value);
      setSuccess({ name: result.resolution.name, storage: result.storage });
      setName(result.resolution.name);
      setCelebration('');
      setText('');

      onNotify(
        result.storage === 'local'
          ? 'Your promise is glowing — saved on this device for now.'
          : 'Your light is on the wall. Go and see it ✦',
      );

      scrollTimerRef.current = window.setTimeout(() => {
        document.getElementById('wall')?.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'start',
        });
      }, 750);
    } catch (error) {
      setSuccess(null);
      if (error instanceof WallApiError) {
        setFormError(error.message);
        if (error.errors) {
          setErrors(error.errors);
          focusFirstError(error.errors);
        }
      } else {
        setFormError('Could not hang your promise on the wall. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCelebration = celebration ? findCelebration(celebration) : null;
  const count = Array.from(text).length;

  return (
    <section id="promise" className="promise" aria-labelledby="promise-heading">
      <div className="promise__backdrop" aria-hidden="true">
        <span className="promise__blob promise__blob--warm" />
        <span className="promise__blob promise__blob--cool" />
        <span className="promise__blob promise__blob--rose" />
      </div>
      <Snowfall className="promise__snow" density={0.8} opacity={0.62} wind={-7} />
      <svg
        className="promise__ridge"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="promise-ridge-back" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0a1a30" />
            <stop offset="1" stopColor="#050d1b" />
          </linearGradient>
          <linearGradient id="promise-ridge-front" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#071427" />
            <stop offset="1" stopColor="#050d1b" />
          </linearGradient>
        </defs>
        <path
          d="M0 320V238l96-44 88 34 118-82 102 68 130-34 96 46 108-96 98 62 116-24 92 48 104-74 92 46 94-36 108 52 88-30v122Z"
          fill="url(#promise-ridge-back)"
          opacity="0.75"
        />
        <path
          d="M0 320v-54l128-38 106 28 112-46 140 56 120-26 124 32 124-44 118 40 144-30 122 22 104-26 98 28v58Z"
          fill="url(#promise-ridge-front)"
        />
      </svg>

      <div className="container promise__grid">
        <div className="promise__intro">
          <Reveal>
            <p className="kicker">
              <span className="kicker__index">02</span>
              The promise
            </p>
            <h2 id="promise-heading" className="section-title">
              Before you step in,
              <br />
              <em>leave a light behind.</em>
            </h2>
            <p className="section-lede">
              One resolution. Not a wish — a decision you’ll remember on the days you’d rather
              forget. Write it down, hang it on the wall, and let {year} know you’re coming.
            </p>
          </Reveal>

          <Reveal delay={100}>
            <ul className="promise__tenets">
              {TENETS.map((tenet) => (
                <li key={tenet.title} className="promise__tenet">
                  <span className="promise__tenet-mark" aria-hidden="true">
                    <IconStarFour width={13} height={13} />
                  </span>
                  <div>
                    <strong>{tenet.title}</strong>
                    <span>{tenet.copy}</span>
                  </div>
                </li>
              ))}
            </ul>
          </Reveal>

          <Reveal delay={170}>
            <div className="promise__social">
              {recentInitials.length > 0 && (
                <div className="avatar-stack" aria-hidden="true">
                  {recentInitials.map((person, index) => (
                    <span
                      key={`${person.initial}-${index}`}
                      className="avatar-stack__item"
                      style={{ background: person.accent, zIndex: recentInitials.length - index }}
                    >
                      {person.initial}
                    </span>
                  ))}
                </div>
              )}
              <p>
                {wallLocked ? (
                  'Sign in to see who is already glowing.'
                ) : totalPromises === 0 ? (
                  'Be the first light on the wall.'
                ) : (
                  <>
                    <strong>{totalPromises}</strong>{' '}
                    {totalPromises === 1 ? 'promise is' : 'promises are'} already glowing on the wall.
                  </>
                )}
              </p>
            </div>
          </Reveal>

          <Reveal delay={230}>
            <div className="promise__countdown">
              <span className="promise__countdown-dot" aria-hidden="true" />
              <div>
                <span className="promise__countdown-label">
                  {countdown.arrived ? 'Midnight has arrived' : countdown.short}
                </span>
                <span className="promise__countdown-value">
                  {countdown.arrived
                    ? 'Walk in gently. The year is yours.'
                    : `${countdown.long} until January 1, ${year}`}
                </span>
              </div>
            </div>
          </Reveal>
        </div>

        <Reveal className="promise__form-wrap" delay={120}>
          <div className="promise-form__glow" aria-hidden="true" />
          {authLoading ? (
            <div className="promise-form promise-form--locked" aria-busy="true">
              <span className="promise-form__lock-icon" aria-hidden="true">
                <IconStarFour width={20} height={20} />
              </span>
              <p className="promise-form__eyebrow">One moment</p>
              <h3 id="promise-form-title">Checking your sign-in…</h3>
              <p className="promise-form__locked-copy">
                If you have already signed in, your form and the wall open right here — no
                second sign-in needed.
              </p>
            </div>
          ) : !authUser ? (
            <div className="promise-form promise-form--locked">
              <span className="promise-form__lock-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <rect x="4.5" y="10" width="15" height="10" rx="2.5" />
                  <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                </svg>
              </span>
              <p className="promise-form__eyebrow">Members hang their lights</p>
              <h3 id="promise-form-title">Sign in to leave your light.</h3>
              <p className="promise-form__locked-copy">
                The lane is open to everyone. To hang a promise on the wall, sign in — pick a
                public name and leave the one resolution you’ll carry into {year}. It stays
                exactly as you write it.
              </p>
              <button type="button" className="btn btn--gold promise-form__submit" onClick={onSignIn}>
                Sign in / Create account
                <IconArrowUpRight width={18} height={18} aria-hidden="true" />
              </button>
              <p className="promise-form__privacy">
                <IconStarFour width={10} height={10} aria-hidden="true" />
                One account · one resolution · your email stays private
              </p>
            </div>
          ) : myResolution ? (
            <div className="promise-form promise-form--locked">
              <span className="promise-form__lock-icon" aria-hidden="true">
                <IconCheck width={20} height={20} />
              </span>
              <p className="promise-form__eyebrow">Locked in</p>
              <h3 id="promise-form-title">Your light is on the wall.</h3>
              <blockquote className="promise-form__locked-text">“{myResolution.text}”</blockquote>
              <p className="promise-form__locked-copy">
                — {myResolution.name} · {findCelebration(myResolution.celebration).label}
              </p>
              <p className="promise-form__locked-copy">
                Promises are permanent once made — that’s what makes them mean something. Thank
                you for leaving yours.
              </p>
              <a className="btn btn--gold promise-form__submit" href="#wall">
                See it on the wall
                <IconArrowUpRight width={18} height={18} aria-hidden="true" />
              </a>
            </div>
          ) : (
          <form
            ref={formRef}
            className="promise-form"
            onSubmit={handleSubmit}
            noValidate
            aria-busy={submitting}
            aria-labelledby="promise-form-title"
          >
            <div className="promise-form__top">
              <div>
                <p className="promise-form__eyebrow">A promise for {year}</p>
                <h3 id="promise-form-title">Leave your light.</h3>
              </div>
              <span className="promise-form__count">
                <IconStarFour width={11} height={11} aria-hidden="true" />
                {totalPromises} glowing
              </span>
            </div>

            {success && (
              <div className="promise-form__success" role="status">
                <span className="promise-form__success-icon" aria-hidden="true">
                  <IconCheck width={16} height={16} />
                </span>
                <div>
                  <strong>Your light is on the wall, {success.name}.</strong>
                  <span>
                    {success.storage === 'local'
                      ? 'Saved on this device for now.'
                      : 'Everyone walking the lane can see it now.'}
                  </span>
                </div>
              </div>
            )}

            {formError && (
              <div className="promise-form__alert" role="alert">
                <IconSparkles width={17} height={17} aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <div className={`field ${errors.name ? 'has-error' : ''}`}>
              <div className="field__head">
                <label htmlFor="promise-name">Your public name</label>
                <span className="field__hint">Shown on the wall · email stays private</span>
              </div>
              <input
                ref={nameRef}
                id="promise-name"
                name="name"
                type="text"
                className="text-input"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setSuccess(null);
                  clearError('name');
                }}
                placeholder="e.g. Aanya"
                maxLength={limits.nameMax}
                autoComplete="off"
                autoCapitalize="words"
                spellCheck={false}
                enterKeyHint="next"
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? 'promise-name-error' : undefined}
              />
              {errors.name && (
                <p className="field__error" id="promise-name-error" role="alert">
                  {errors.name}
                </p>
              )}
            </div>

            <fieldset
              className={`field celebration-field ${errors.celebration ? 'has-error' : ''}`}
              aria-describedby={
                errors.celebration ? 'promise-celebration-error' : 'promise-celebration-blurb'
              }
            >
              <legend className="field__legend">How are you ringing it in?</legend>
              <div className="celebration-grid">
                {celebrationList.map((item) => {
                  const selected = celebration === item.id;
                  return (
                    <label
                      key={item.id}
                      className={`celebration-chip ${selected ? 'is-selected' : ''}`}
                      style={{ '--accent': item.accent } as CSSProperties}
                    >
                      <input
                        type="radio"
                        name="celebration"
                        value={item.id}
                        checked={selected}
                        onChange={() => {
                          setCelebration(item.id);
                          setSuccess(null);
                          clearError('celebration');
                        }}
                      />
                      <span className="celebration-chip__icon" aria-hidden="true">
                        <CelebrationGlyph glyph={item.glyph} width={17} height={17} />
                      </span>
                      <span className="celebration-chip__label">{item.label}</span>
                      <span className="celebration-chip__check" aria-hidden="true">
                        <IconCheck width={11} height={11} />
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="celebration-blurb" id="promise-celebration-blurb">
                {selectedCelebration
                  ? selectedCelebration.blurb
                  : 'Choose the night that looks most like yours.'}
              </p>
              {errors.celebration && (
                <p className="field__error" id="promise-celebration-error" role="alert">
                  {errors.celebration}
                </p>
              )}
            </fieldset>

            <div className={`field ${errors.text ? 'has-error' : ''}`}>
              <div className="field__head">
                <label htmlFor="promise-resolution">Your resolution</label>
                <span
                  className={`field__hint field__counter ${count > limits.resolutionMax - 20 ? 'is-near-limit' : ''}`}
                  aria-hidden="true"
                >
                  {count} / {limits.resolutionMax}
                </span>
              </div>
              <textarea
                ref={textRef}
                id="promise-resolution"
                name="resolution"
                className="text-input text-area"
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setSuccess(null);
                  clearError('text');
                }}
                placeholder="Call home every Sunday. Finish the book. Be kinder to myself."
                rows={4}
                maxLength={limits.resolutionMax}
                spellCheck
                aria-invalid={Boolean(errors.text)}
                aria-describedby={errors.text ? 'promise-text-error' : 'promise-text-hint'}
              />
              {errors.text ? (
                <p className="field__error" id="promise-text-error" role="alert">
                  {errors.text}
                </p>
              ) : (
                <p className="field__helper" id="promise-text-hint">
                  One line you’d be proud to keep. Make it yours.
                </p>
              )}
            </div>

            <button type="submit" className="btn btn--gold promise-form__submit" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="btn__spinner" aria-hidden="true" />
                  Lighting it up…
                </>
              ) : (
                <>
                  Hang it on the wall
                  <IconArrowUpRight width={18} height={18} aria-hidden="true" />
                </>
              )}
            </button>

            <p className="promise-form__privacy">
              <IconStarFour width={10} height={10} aria-hidden="true" />
              Your public name, kind of night and resolution appear on the wall. Your email never
              does.
            </p>
          </form>
          )}
        </Reveal>
      </div>
    </section>
  );
}
