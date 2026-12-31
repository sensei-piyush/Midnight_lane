import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AuthModal, { type AuthModalStep } from './components/AuthModal';
import AboutSection from './components/AboutSection';
import SideNav from './components/SideNav';
import IntroCurtain from './components/IntroCurtain';
import Journey from './components/Journey';
import PromiseSection from './components/PromiseSection';
import ResolutionWall from './components/ResolutionWall';
import SectionRail, { type SectionId } from './components/SectionRail';
import SiteFooter from './components/SiteFooter';
import SiteHeader from './components/SiteHeader';
import { IconShield, IconStarFour } from './components/Icons';
import { useAmbientSound } from './hooks/useAmbientSound';
import { useAuth } from './hooks/useAuth';
import { useWall } from './hooks/useWall';
import { WallApiError } from './lib/api';
import { findCelebration, getSeasonYear } from './lib/celebrations';
import { getCountdown, getInitial, prefersReducedMotion } from './lib/format';
import type { CreatedResolution, ResolutionInput } from './lib/types';

const SECTION_IDS: SectionId[] = ['journey', 'promise', 'wall'];
const HIGHLIGHT_DURATION = 9000;
const TOAST_DURATION = 4800;

export default function App() {
  const year = useMemo(() => getSeasonYear(new Date()), []);
  const countdown = useMemo(() => getCountdown(year, new Date()), [year]);

  const [reducedMotion, setReducedMotion] = useState(() => prefersReducedMotion());

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = () => setReducedMotion(query.matches);
    query.addEventListener?.('change', handleChange);
    return () => query.removeEventListener?.('change', handleChange);
  }, []);

  const { soundOn, toggleSound } = useAmbientSound();
  const auth = useAuth();
  const {
    wall,
    status,
    error,
    refresh,
    addResolution,
    cheer,
    myIds,
    cheeredIds,
  } = useWall();

  /* ---------------------------- toast ---------------------------- */
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, TOAST_DURATION);
  }, []);

  /* ---------------------------- auth modal ------------------------- */
  const [authOpen, setAuthOpen] = useState(false);
  const [authStep, setAuthStep] = useState<AuthModalStep>('auth');
  const [menuOpen, setMenuOpen] = useState(false);

  const openSignIn = useCallback(() => {
    setAuthStep(auth.needsDisplayName ? 'name' : 'auth');
    setAuthOpen(true);
  }, [auth.needsDisplayName]);

  useEffect(() => {
    if (auth.needsDisplayName && auth.user) {
      setAuthStep('name');
      setAuthOpen(true);
    }
  }, [auth.needsDisplayName, auth.user]);

  useEffect(() => {
    if (auth.authError) {
      notify(auth.authError);
      auth.clearAuthError();
    }
  }, [auth.authError, auth.clearAuthError, notify]);

  const handleAuthDone = useCallback(async () => {
    notify('Welcome to the lane ✦');
    // The sign-in response already told us who this is — no redundant
    // /me round-trip that could transiently clear the session.
    void refresh();
  }, [notify, refresh]);

  const handleSignOut = useCallback(async () => {
    await auth.signOut();
    notify('Signed out. The lane is still here when you return.');
    void refresh();
  }, [auth, notify, refresh]);

  // Whenever a sign-in lands (modal, Google return, session restore),
  // re-read the wall once with the new session so a raced 401 from the
  // first load can never leave the wall locked behind a signed-in user.
  const authUserId = auth.user?.id ?? null;
  const prevAuthUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (authUserId && prevAuthUserIdRef.current !== authUserId) {
      void refresh();
    }
    prevAuthUserIdRef.current = authUserId;
  }, [authUserId, refresh]);

  const myResolution = useMemo(() => {
    if (!wall) return null;
    return (
      wall.resolutions.find(
        (item) =>
          (auth.user && item.userId === auth.user.id) || myIds.includes(item.id),
      ) ?? null
    );
  }, [wall, auth.user, myIds]);

  /* -------------------- freshly created promise ------------------ */
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const handleCreated = useCallback(
    async (input: ResolutionInput): Promise<CreatedResolution> => {
      // Keep the account's public name in sync with the form before posting.
      if (auth.user && input.name.trim() !== auth.user.displayName) {
        await auth.setDisplayName(input.name.trim());
      }
      const result = await addResolution(input);
      setHighlightId(result.resolution.id);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightId(null);
        highlightTimerRef.current = null;
      }, HIGHLIGHT_DURATION);
      return result;
    },
    [addResolution, auth],
  );

  /* --------------------------- scroll spy ------------------------ */
  const [activeSection, setActiveSection] = useState<SectionId>('journey');

  useEffect(() => {
    let raf = 0;

    const compute = () => {
      raf = 0;
      const marker = window.innerHeight * 0.45;
      let next: SectionId = 'journey';
      for (const id of SECTION_IDS) {
        const element = document.getElementById(id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= marker) next = id;
      }
      setActiveSection((previous) => (previous === next ? previous : next));
    };

    const handleScroll = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };

    compute();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, []);

  /* --------------------------- cleanup --------------------------- */
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  /* ---------------------------- derived -------------------------- */
  const recentInitials = useMemo(
    () =>
      (wall?.resolutions ?? []).slice(0, 4).map((item) => ({
        initial: getInitial(item.name),
        accent: findCelebration(item.celebration).accent,
      })),
    [wall],
  );

  const handleRetry = useCallback(() => {
    void refresh();
  }, [refresh]);

  return (
    <>
      <IntroCurtain />
      <div className="grain" aria-hidden="true" />

      <SiteHeader
        year={year}
        soundOn={soundOn}
        onToggleSound={toggleSound}
        authUser={auth.user}
        onOpenMenu={() => setMenuOpen(true)}
        onSignIn={openSignIn}
        onSignOut={() => void handleSignOut()}
      />
      <SideNav
        open={menuOpen}
        year={year}
        soundOn={soundOn}
        authUser={auth.user}
        onClose={() => setMenuOpen(false)}
        onToggleSound={toggleSound}
        onSignIn={openSignIn}
        onSignOut={() => void handleSignOut()}
      />
      <SectionRail active={activeSection} />

      <main>
        <Journey year={year} countdown={countdown} reducedMotion={reducedMotion} />

        <PromiseSection
          year={year}
          countdown={countdown}
          totalPromises={wall?.total ?? 0}
          recentInitials={auth.user ? recentInitials : []}
          authUser={auth.user}
          authLoading={auth.loading}
          wallLocked={!auth.loading && (!auth.user || status === 'locked')}
          myResolution={myResolution}
          onSignIn={openSignIn}
          onSubmit={handleCreated}
          onNotify={notify}
        />

        <ResolutionWall
          year={year}
          wall={wall}
          status={status}
          error={error}
          myIds={myIds}
          cheeredIds={cheeredIds}
          highlightId={highlightId}
          onCheer={cheer}
          onNotify={notify}
          onRetry={handleRetry}
          onSignIn={openSignIn}
          requiresAuth={!auth.loading && !auth.user}
          authLoading={auth.loading}
        />

        <AboutSection year={year} />
      </main>

      <SiteFooter year={year} />

      <a className="admin-fab" href="/admin" aria-label="Admin Panel — owner access only">
        <span className="admin-fab__dot" aria-hidden="true" />
        <IconShield width={16} height={16} aria-hidden="true" />
        <span>Admin Panel</span>
        <span className="admin-fab__sub">Owner only</span>
      </a>

      <AuthModal
        open={authOpen}
        step={authStep}
        config={auth.config}
        onClose={() => setAuthOpen(false)}
        onSignIn={async (email, password) => {
          const me = await auth.signIn(email, password);
          if (me.needsDisplayName || !me.user.displayName) {
            setAuthStep('name');
            return true;
          }
          void handleAuthDone();
          return false;
        }}
        onSignUp={async (email, password, displayName) => {
          const result = await auth.signUp(email, password, displayName);
          if ('needsConfirmation' in result) {
            throw new WallApiError(result.message, 202);
          }
          if (!result.user.displayName) {
            setAuthStep('name');
            return true;
          }
          void handleAuthDone();
          return false;
        }}
        onSaveDisplayName={async (name) => {
          await auth.setDisplayName(name);
          void handleAuthDone();
        }}
        onGoogle={() => auth.beginGoogle('/')}
      />

      <div
        className={`toast ${toast ? 'is-visible' : ''}`}
        role="status"
        aria-live="polite"
      >
        {toast && (
          <>
            <IconStarFour width={14} height={14} aria-hidden="true" />
            <span>{toast}</span>
          </>
        )}
      </div>
    </>
  );
}
