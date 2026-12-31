import { getSeasonYear, validateInput } from './celebrations';
import { readStoredJson, writeStoredJson } from './storage';
import type {
  AuthConfig,
  AuthUser,
  CelebrationId,
  CreatedResolution,
  FieldErrors,
  MeResponse,
  Resolution,
  ResolutionInput,
  WallSummary,
} from './types';

const API_BASE = '/api';
// v2: the v1 cache held demo promises, which are no longer shipped.
const LOCAL_WALL_KEY = 'midnight-lane:wall:v2';
// Generous budget: cold serverless functions plus mobile networks
// routinely take 5-15s for the first hit. The old 8s cap aborted those
// into an empty-looking wall on phones while desktop (warm, fast pipe)
// sailed through.
const REQUEST_TIMEOUT_MS = 30000;

export class WallApiError extends Error {
  status: number;
  errors?: FieldErrors;

  constructor(message: string, status = 0, errors?: FieldErrors) {
    super(message);
    this.name = 'WallApiError';
    this.status = status;
    this.errors = errors;
  }
}

/** In-memory copy keeps the wall working when localStorage is unavailable. */
let memoryWall: Resolution[] | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeResolution(raw: unknown): Resolution {
  if (!isRecord(raw)) throw new WallApiError('The wall sent back an unexpected answer.', 502);
  const { id, name, celebration, text, cheers, createdAt, userId, status, locked } = raw;
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof celebration !== 'string' ||
    typeof text !== 'string' ||
    typeof createdAt !== 'string'
  ) {
    throw new WallApiError('The wall sent back an unexpected answer.', 502);
  }
  return {
    id,
    name,
    celebration: celebration as CelebrationId,
    text,
    cheers: typeof cheers === 'number' && Number.isFinite(cheers) ? Math.max(0, Math.floor(cheers)) : 0,
    createdAt,
    ...(typeof userId === 'string' ? { userId } : {}),
    ...(status === 'published' || status === 'pending' || status === 'rejected' || status === 'removed'
      ? { status }
      : {}),
    ...(typeof locked === 'boolean' ? { locked } : {}),
  };
}

function normalizeSummary(raw: unknown, storage: 'shared' | 'local'): WallSummary {
  if (!isRecord(raw) || !Array.isArray(raw.resolutions)) {
    throw new WallApiError('The wall sent back an unexpected answer.', 502);
  }
  const resolutions = raw.resolutions.map(normalizeResolution);
  const totalCheers =
    typeof raw.totalCheers === 'number' && Number.isFinite(raw.totalCheers)
      ? raw.totalCheers
      : resolutions.reduce((sum, item) => sum + item.cheers, 0);

  return {
    resolutions,
    total: typeof raw.total === 'number' && Number.isFinite(raw.total) ? raw.total : resolutions.length,
    totalCheers,
    year: typeof raw.year === 'number' && Number.isFinite(raw.year) ? raw.year : getSeasonYear(),
    storage: storage,
  };
}

function sortNewestFirst(resolutions: Resolution[]): Resolution[] {
  return [...resolutions].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

/**
 * Mutations only fall back to device-local saving when the API is truly
 * unreachable (network error / no API at all). A server-side 502 means the
 * save FAILED — quietly keeping it on one device makes promises vanish
 * for everyone else, so those surface as errors instead.
 */
function shouldFallbackMutation(error: unknown): boolean {
  if (!(error instanceof WallApiError)) return true;
  if (error.status === 502 && error.message === 'The wall sent back an unexpected answer.') {
    return true; // static preview answering with the app shell, not an API
  }
  return error.status === 0 || error.status === 404;
}

export async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      credentials: 'include',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers ?? {}),
      },
    });
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    throw new WallApiError(
      aborted
        ? 'The wall took too long to answer. Please try again.'
        : 'Could not reach the wall. Check your connection and try again.',
      0,
    );
  } finally {
    window.clearTimeout(timeout);
  }

  let payload: unknown = null;
  const rawText = await response.text().catch(() => '');
  if (rawText) {
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message =
      isRecord(payload) && typeof payload.error === 'string'
        ? payload.error
        : 'Something went wrong on the wall. Please try again.';
    const errors =
      isRecord(payload) && isRecord(payload.errors) ? (payload.errors as FieldErrors) : undefined;
    throw new WallApiError(message, response.status, errors);
  }

  return payload as T;
}

/* ------------------------------------------------------------------ */
/*  Local fallback (static hosting / offline)                          */
/* ------------------------------------------------------------------ */

function readLocalResolutions(): Resolution[] {
  if (memoryWall) return memoryWall;

  const stored = readStoredJson<unknown>(LOCAL_WALL_KEY, null);
  if (Array.isArray(stored)) {
    try {
      // An empty array is a real (empty) wall — never refill it with demos.
      const cleaned = sortNewestFirst(stored.map(normalizeResolution));
      memoryWall = cleaned;
      return cleaned;
    } catch {
      /* fall through to a fresh empty wall */
    }
  }

  const empty: Resolution[] = [];
  memoryWall = empty;
  writeStoredJson(LOCAL_WALL_KEY, empty);
  return empty;
}

function writeLocalResolutions(resolutions: Resolution[]): void {
  memoryWall = resolutions;
  writeStoredJson(LOCAL_WALL_KEY, resolutions);
}

function localSummary(): WallSummary {
  const resolutions = sortNewestFirst(readLocalResolutions());
  return {
    resolutions,
    total: resolutions.length,
    totalCheers: resolutions.reduce((sum, item) => sum + item.cheers, 0),
    year: getSeasonYear(),
    storage: 'local',
  };
}

function addLocalResolution(input: ResolutionInput): Resolution {
  const resolution: Resolution = {
    id: `local-${crypto.randomUUID()}`,
    name: input.name,
    celebration: input.celebration,
    text: input.text,
    cheers: 0,
    createdAt: new Date().toISOString(),
  };
  const next = sortNewestFirst([resolution, ...readLocalResolutions()]);
  writeLocalResolutions(next);
  return resolution;
}

function cheerLocalResolution(id: string): Resolution {
  const current = readLocalResolutions();
  const target = current.find((item) => item.id === id);
  if (!target) throw new WallApiError('That promise has drifted off the lane.', 404);
  const updated: Resolution = { ...target, cheers: target.cheers + 1 };
  writeLocalResolutions(current.map((item) => (item.id === id ? updated : item)));
  return updated;
}

/* ------------------------------------------------------------------ */
/*  Public API                                                         */
/* ------------------------------------------------------------------ */

export async function loadWall(): Promise<WallSummary> {
  let raw: unknown;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      raw = await requestJson<unknown>('/resolutions');
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (error instanceof WallApiError && error.status === 401) throw error;
      const retryable =
        error instanceof WallApiError &&
        (error.status === 0 || error.status === 502 || error.status === 503);
      if (!retryable) break;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
    }
  }
  if (lastError) {
    const error = lastError;
    // Never masquerade a failed shared-wall load as an empty wall: that
    // made phones silently render a device-local empty cache while
    // desktop showed the real wall. Fall back locally ONLY when the API
    // is genuinely absent (network unreachable / static host without
    // /api). Other failures surface as visible errors with a retry.
    if (error instanceof WallApiError && error.status === 401) {
      throw error;
    }
    if (
      error instanceof WallApiError &&
      (error.status === 0 || error.status === 404 || error.status === 405)
    ) {
      return localSummary();
    }
    throw error instanceof WallApiError
      ? error
      : new WallApiError('The wall is unavailable right now. Please try again.', 0);
  }
  return normalizeSummary(raw, 'shared');
}

export async function createResolution(input: ResolutionInput): Promise<CreatedResolution> {
  const validation = validateInput(input);
  if (!validation.ok) {
    throw new WallApiError('Please check the highlighted fields.', 422, validation.errors);
  }

  try {
    const raw = await requestJson<unknown>('/resolutions', {
      method: 'POST',
      body: JSON.stringify(validation.value),
    });
    if (!isRecord(raw) || !('resolution' in raw)) {
      throw new WallApiError('The wall sent back an unexpected answer.', 502);
    }
    return { resolution: normalizeResolution(raw.resolution), storage: 'shared' };
  } catch (error) {
    if (shouldFallbackMutation(error)) {
      return { resolution: addLocalResolution(validation.value), storage: 'local' };
    }
    throw error instanceof WallApiError
      ? error
      : new WallApiError('Could not hang your promise on the wall. Please try again.', 0);
  }
}

export async function cheerResolution(id: string): Promise<CreatedResolution> {
  try {
    const raw = await requestJson<unknown>(`/resolutions/${encodeURIComponent(id)}/cheer`, {
      method: 'POST',
      body: '{}',
    });
    if (!isRecord(raw) || !('resolution' in raw)) {
      throw new WallApiError('The wall sent back an unexpected answer.', 502);
    }
    return { resolution: normalizeResolution(raw.resolution), storage: 'shared' };
  } catch (error) {
    if (shouldFallbackMutation(error)) {
      return { resolution: cheerLocalResolution(id), storage: 'local' };
    }
    throw error instanceof WallApiError
      ? error
      : new WallApiError('Could not light that flame right now. Please try again.', 0);
  }
}

/* ------------------------------------------------------------------ */
/*  Authentication                                                     */
/* ------------------------------------------------------------------ */

function normalizeAuthUser(raw: unknown): AuthUser {
  if (!isRecord(raw)) throw new WallApiError('The lane sent back an unexpected answer.', 502);
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    email: typeof raw.email === 'string' ? raw.email : '',
    displayName: typeof raw.displayName === 'string' ? raw.displayName : '',
    status:
      raw.status === 'restricted' || raw.status === 'banned' ? raw.status : 'active',
    warnings: typeof raw.warnings === 'number' && Number.isFinite(raw.warnings) ? raw.warnings : 0,
    hasResolution: Boolean(raw.hasResolution),
    resolutionStatus:
      raw.resolutionStatus === 'published' ||
      raw.resolutionStatus === 'pending' ||
      raw.resolutionStatus === 'rejected' ||
      raw.resolutionStatus === 'removed'
        ? raw.resolutionStatus
        : null,
    ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
    ...(typeof raw.lastActivityAt === 'string' || raw.lastActivityAt === null
      ? { lastActivityAt: raw.lastActivityAt as string | null }
      : {}),
  };
}

function normalizeMe(raw: unknown): MeResponse {
  if (!isRecord(raw) || !isRecord(raw.user)) {
    throw new WallApiError('The lane sent back an unexpected answer.', 502);
  }
  return {
    user: normalizeAuthUser(raw.user),
    isAdmin: Boolean(raw.isAdmin),
    ...(raw.needsDisplayName ? { needsDisplayName: true } : {}),
  };
}

export async function fetchAuthConfig(): Promise<AuthConfig> {
  try {
    const raw = await requestJson<unknown>('/auth/config');
    if (isRecord(raw)) {
      return {
        emailEnabled: true,
        googleEnabled: Boolean(raw.googleEnabled),
        supabaseUrl: typeof raw.supabaseUrl === 'string' ? raw.supabaseUrl : null,
      };
    }
  } catch {
    /* static/offline hosting: auth simply isn't available */
  }
  return { emailEnabled: true, googleEnabled: false, supabaseUrl: null };
}

export async function fetchMe(): Promise<MeResponse | null> {
  try {
    return normalizeMe(await requestJson<unknown>('/auth/me'));
  } catch (error) {
    // 401 simply means signed out. Anything else (network, 5xx) is a
    // transient failure callers may ride through without signing you out.
    if (error instanceof WallApiError && error.status === 401) return null;
    throw error;
  }
}

export async function signInRequest(email: string, password: string): Promise<MeResponse> {
  return normalizeMe(
    await requestJson<unknown>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  );
}

export type SignUpResult =
  | MeResponse
  | { needsConfirmation: true; message: string };

export async function signUpRequest(
  email: string,
  password: string,
  displayName: string,
): Promise<SignUpResult> {
  const raw = await requestJson<unknown>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, displayName }),
  });
  if (isRecord(raw) && raw.needsConfirmation) {
    return {
      needsConfirmation: true,
      message: typeof raw.message === 'string' ? raw.message : 'Check your inbox to confirm your email.',
    };
  }
  return normalizeMe(raw);
}

export async function exchangeGoogleSession(
  accessToken: string,
  refreshToken: string | null,
): Promise<MeResponse> {
  return normalizeMe(
    await requestJson<unknown>('/auth/session', {
      method: 'POST',
      body: JSON.stringify({ accessToken, refreshToken }),
    }),
  );
}

export async function exchangeGoogleCode(code: string): Promise<MeResponse> {
  return normalizeMe(
    await requestJson<unknown>('/auth/session', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  );
}

export async function updateDisplayNameRequest(displayName: string): Promise<MeResponse> {
  return normalizeMe(
    await requestJson<unknown>('/auth/display-name', {
      method: 'PUT',
      body: JSON.stringify({ displayName }),
    }),
  );
}

export async function signOutRequest(): Promise<void> {
  try {
    await requestJson<unknown>('/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    /* clearing cookies locally is enough */
  }
}
