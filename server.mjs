import http from 'node:http';
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  LIMITS,
  findModerationIssue,
  getSeasonYear,
  validateDisplayName,
  validateResolutionInput,
} from './shared/wall-data.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Minimal `.env` loader for local development (no dependency needed).
 * Reads `<project>/.env` if present and fills in any variables that are not
 * already set, so real hosting/shell variables always win. Vite separately
 * loads the same file for `VITE_`-prefixed browser variables.
 */
export function loadDotEnv() {
  const envPath = join(__dirname, '.env');
  if (!existsSync(envPath)) return;
  let text;
  try {
    text = readFileSync(envPath, 'utf8');
  } catch {
    return;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

/* ------------------------------------------------------------------ */
/*  Supabase (optional shared database)                              */
/* ------------------------------------------------------------------ */

/**
 * Minimal Supabase client over the PostgREST API — no SDK dependency.
 * Uses the server-only service-role key, which bypasses Row Level
 * Security, so keep it out of the browser bundle. Table: `resolutions`
 * (see supabase/schema.sql). When SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 * are set, every visitor's promises are stored there and read back by
 * everyone; otherwise the store falls back to data/resolutions.json.
 */
export function createSupabaseClient({ url, serviceRoleKey, fetchImpl = fetch }) {
  const base = String(url).replace(/\/+$/, '');
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
  };

  async function request(table, path, { method = 'GET', body, prefer } = {}) {
    const response = await fetchImpl(`${base}/rest/v1/${table}${path}`, {
      method,
      headers: prefer ? { ...headers, Prefer: prefer } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      const error = new Error(
        `Supabase ${method} failed (${response.status})${text ? `: ${text.slice(0, 200)}` : ''}`,
      );
      error.status = response.status;
      throw error;
    }
    return text ? JSON.parse(text) : null;
  }

  return {
    baseUrl: base,
    async list() {
      const rows = await request(
        'resolutions',
        '?select=id,name,celebration,text,cheers,created_at,user_id,status,locked&order=created_at.desc&limit=2000',
      );
      return (Array.isArray(rows) ? rows : []).map((row) => ({
        id: row.id,
        name: row.name,
        celebration: row.celebration,
        text: row.text,
        cheers: Number.isFinite(row.cheers) ? row.cheers : 0,
        createdAt: row.created_at,
        userId: row.user_id ?? null,
        status: row.status ?? 'published',
        locked: row.locked ?? true,
      }));
    },
    async insert(item) {
      await request('resolutions', '', {
        method: 'POST',
        prefer: 'return=minimal',
        body: {
          id: item.id,
          name: item.name,
          celebration: item.celebration,
          text: item.text,
          cheers: item.cheers,
          created_at: item.createdAt,
          user_id: item.userId ?? null,
          status: item.status ?? 'published',
          locked: item.locked ?? true,
        },
      });
    },
    async setCheers(id, cheers) {
      await request('resolutions', `?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { cheers },
      });
    },
    // Generic table helpers used by the account/audit/settings stores.
    async select(table, query = '') {
      const rows = await request(table, query);
      return Array.isArray(rows) ? rows : [];
    },
    async insertRow(table, row) {
      await request(table, '', { method: 'POST', prefer: 'return=minimal', body: row });
    },
    async patchRow(table, matchQuery, patch) {
      await request(table, matchQuery, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: patch,
      });
    },
    async upsertRow(table, row, onConflict) {
      await request(table, `?on_conflict=${encodeURIComponent(onConflict)}`, {
        method: 'POST',
        prefer: 'return=minimal,resolution=merge-duplicates',
        body: row,
      });
    },
  };
}

/** Build the Supabase client from env vars, or null when not configured. */
export function supabaseClientFromEnv(env = process.env) {
  const url = env.SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createSupabaseClient({ url, serviceRoleKey });
}

/**
 * Minimal Supabase Auth (GoTrue) client — sign-up, password sign-in,
 * token verification and refresh, all server-side so credentials and the
 * service key never reach the browser. Google OAuth happens browser-side
 * against the same project; the resulting tokens are exchanged through
 * POST /api/auth/session.
 */
export function createSupabaseAuthClient({ url, anonKey, fetchImpl = fetch }) {
  const base = String(url).replace(/\/+$/, '');
  const headers = { apikey: anonKey, 'Content-Type': 'application/json' };

  async function call(path, { method = 'GET', accessToken, body } = {}) {
    const response = await fetchImpl(`${base}/auth/v1${path}`, {
      method,
      headers: accessToken ? { ...headers, Authorization: `Bearer ${accessToken}` } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text().catch(() => '');
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      const message =
        payload?.msg || payload?.error_description || payload?.message || payload?.error || 'Authentication failed';
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  return {
    baseUrl: base,
    signup: (email, password) => call('/signup', { method: 'POST', body: { email, password } }),
    login: (email, password) =>
      call('/token?grant_type=password', { method: 'POST', body: { email, password } }),
    me: (accessToken) => call('/user', { accessToken }),
    refresh: (refreshToken) =>
      call('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: refreshToken } }),
    exchangeCode: (code, verifier) =>
      call('/token?grant_type=pkce', { method: 'POST', body: { auth_code: code, code_verifier: verifier } }),
    logout: (accessToken) => call('/logout', { method: 'POST', accessToken }),
  };
}

/** Build the Supabase Auth client from env vars, or null when not configured. */
export function supabaseAuthFromEnv(env = process.env) {
  const url = env.SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey) return null;
  return createSupabaseAuthClient({ url, anonKey });
}

const DEFAULT_DATA_FILE =
  process.env.MIDNIGHT_DATA_FILE || join(__dirname, 'data', 'resolutions.json');
const DEFAULT_DIST_DIR = join(__dirname, 'dist');
const MAX_BODY_BYTES = 16 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.map']);

/* ------------------------------------------------------------------ */
/*  Store                                                              */
/* ------------------------------------------------------------------ */

export class ResolutionStore {
  constructor(dataFile = DEFAULT_DATA_FILE, { supabase = null, memoryOnly = false } = {}) {
    this.dataFile = dataFile;
    this.supabase = supabase;
    this.memoryOnly = memoryOnly;
    this.ready = Promise.resolve();
    this.items = supabase || memoryOnly ? [] : this.#load();
    if (supabase) {
      this.ready = supabase
        .list()
        .then((rows) => {
          this.items = rows;
        })
        .catch((error) => {
          console.error('[midnight-lane] Could not load resolutions from Supabase:', error.message);
        });
    }
  }

  #load() {
    if (!existsSync(this.dataFile)) {
      // The wall starts empty — no demo promises are shipped.
      this.#persist([]);
      return [];
    }

    try {
      const parsed = JSON.parse(readFileSync(this.dataFile, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error('Store is not an array');
      return parsed.filter(
        (item) =>
          item &&
          // Never resurrect demo entries from an old local data file.
          item.seed !== true &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.celebration === 'string' &&
          typeof item.text === 'string' &&
          typeof item.createdAt === 'string',
      ).map((item) => ({
        ...item,
        cheers: Number.isFinite(item.cheers) ? item.cheers : 0,
        userId: typeof item.userId === 'string' ? item.userId : null,
        status: item.status ?? 'published',
        locked: item.locked ?? true,
      }));
    } catch {
      // Keep the unreadable file for inspection and start with a clean wall.
      try {
        renameSync(this.dataFile, `${this.dataFile}.corrupt-${Date.now()}`);
      } catch {
        /* ignore */
      }
      // Start with a clean, empty wall rather than crashing.
      this.#persist([]);
      return [];
    }
  }

  #persist(items = this.items) {
    // Supabase mode keeps its data in Postgres, not in a local file.
    // Memory-only (serverless without Supabase) keeps it in process memory.
    if (this.supabase || this.memoryOnly) return;
    mkdirSync(dirname(this.dataFile), { recursive: true });
    const tempFile = `${this.dataFile}.${process.pid}.tmp`;
    writeFileSync(tempFile, JSON.stringify(items, null, 2), 'utf8');
    renameSync(tempFile, this.dataFile);
  }

  list() {
    return [...this.items].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  /** Every resolution regardless of moderation status (admin views). */
  listAll() {
    return this.list();
  }

  findById(id) {
    return this.items.find((entry) => entry.id === id) ?? null;
  }

  /** Reload the cache from Supabase (serverless instances can go stale). */
  async refreshFromSupabase() {
    if (!this.supabase) return;
    try {
      this.items = await this.supabase.list();
    } catch (error) {
      console.error('[midnight-lane] Resolution cache refresh failed:', error.message);
    }
  }

  /**
   * Cache lookup with serverless healing: a fresh Vercel instance may not
   * have loaded this row yet (or its startup load failed), so on a miss we
   * refresh once, then fall back to a direct single-row database lookup.
   */
  async findByIdLive(id) {
    const cached = this.findById(id);
    if (cached || !this.supabase) return cached;
    await this.refreshFromSupabase();
    const refreshed = this.findById(id);
    if (refreshed) return refreshed;
    try {
      const rows = await this.supabase.select(
        'resolutions',
        `?id=eq.${encodeURIComponent(id)}&select=id,name,celebration,text,cheers,created_at,user_id,status,locked&limit=1`,
      );
      const row = rows?.[0];
      if (!row) return null;
      const item = {
        id: row.id,
        name: row.name,
        celebration: row.celebration,
        text: row.text,
        cheers: Number.isFinite(row.cheers) ? row.cheers : 0,
        createdAt: row.created_at,
        userId: row.user_id ?? null,
        status: row.status ?? 'published',
        locked: row.locked ?? true,
      };
      this.items.unshift(item);
      return item;
    } catch (error) {
      console.error('[midnight-lane] Direct resolution lookup failed:', error.message);
      return null;
    }
  }

  /** The one active (pending or published) resolution for an account. */
  findByUserId(userId) {
    if (!userId) return null;
    return (
      this.items.find(
        (entry) =>
          entry.userId === userId && (entry.status === 'published' || entry.status === 'pending'),
      ) ?? null
    );
  }

  add(value) {
    const item = {
      id: randomUUID(),
      name: value.name,
      celebration: value.celebration,
      text: value.text,
      cheers: 0,
      createdAt: new Date().toISOString(),
      userId: value.userId ?? null,
      status: value.status ?? 'published',
      locked: value.locked ?? true,
    };
    this.items.unshift(item);
    // Keep the wall from growing without bound.
    if (this.items.length > 2000) this.items.length = 2000;
    this.#persist();
    return item;
  }

  update(id, patch) {
    const item = this.findById(id);
    if (!item) return null;
    Object.assign(item, patch);
    this.#persist();
    return item;
  }

  /** Persist an admin patch to Supabase (no-op in local-file mode). */
  async persistPatch(item) {
    if (!this.supabase) return;
    await this.supabase.patchRow('resolutions', `?id=eq.${encodeURIComponent(item.id)}`, {
      name: item.name,
      celebration: item.celebration,
      text: item.text,
      status: item.status,
      locked: item.locked,
      cheers: item.cheers,
    });
  }

  cheer(id) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) return null;
    item.cheers = Math.min(LIMITS.cheersMax, (item.cheers || 0) + 1);
    this.#persist();
    return item;
  }

  remove(id) {
    this.items = this.items.filter((entry) => entry.id !== id);
  }

  /** Persist a newly added promise to Supabase (no-op in local-file mode). */
  async persistAdd(item) {
    if (!this.supabase) return;
    await this.supabase.insert(item);
  }

  /** Persist a cheer to Supabase (no-op in local-file mode). */
  async persistCheer(item) {
    if (!this.supabase) return;
    await this.supabase.setCheers(item.id, item.cheers);
  }

  summary() {
    // The public wall only ever shows published resolutions.
    const published = this.list().filter((item) => !item.status || item.status === 'published');
    const totalCheers = published.reduce((sum, item) => sum + (item.cheers || 0), 0);
    return {
      resolutions: published,
      total: published.length,
      totalCheers,
      year: getSeasonYear(new Date()),
      storage: this.supabase ? 'supabase' : 'shared',
    };
  }
}

/* ------------------------------------------------------------------ */
/*  Accounts, audit log and settings                                   */
/* ------------------------------------------------------------------ */

function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tempFile = `${file}.${process.pid}.tmp`;
  writeFileSync(tempFile, JSON.stringify(value, null, 2), 'utf8');
  renameSync(tempFile, file);
}

function readJsonFile(file, fallback) {
  try {
    if (!existsSync(file)) return fallback;
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `${salt.toString('base64')}:${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [saltB64, hashB64] = String(stored).split(':');
    if (!saltB64 || !hashB64) return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), 64);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function profileFromRow(row) {
  if (!row) return null;
  return {
    id: row.user_id,
    email: row.email,
    displayName: row.display_name ?? '',
    status: row.status || 'active',
    warnings: Number.isFinite(row.warnings) ? row.warnings : 0,
    createdAt: row.created_at,
    lastActivityAt: row.last_activity_at ?? null,
  };
}

function profileToRow(profile) {
  return {
    user_id: profile.id,
    email: profile.email,
    display_name: profile.displayName,
    status: profile.status || 'active',
    warnings: profile.warnings ?? 0,
    created_at: profile.createdAt,
    last_activity_at: profile.lastActivityAt ?? null,
  };
}

/**
 * User accounts and local sessions.
 * Supabase mode: credentials live in Supabase Auth, profiles in Postgres.
 * Local mode: scrypt-hashed passwords and hashed session tokens in
 * data/users.json — good for single-machine hosting and development.
 */
export class AccountStore {
  constructor({ dataDir, supabaseClient = null, supabaseAuth = null, memoryOnly = false }) {
    this.dataDir = dataDir;
    this.supabaseClient = supabaseClient;
    this.supabaseAuth = supabaseAuth;
    this.memoryOnly = memoryOnly;
    this.usersFile = join(dataDir, 'users.json');
    this.users = [];
    this.sessions = new Map();
    if (!this.usingSupabase && !memoryOnly) this.#loadLocal();
  }

  get usingSupabase() {
    return Boolean(this.supabaseClient && this.supabaseAuth);
  }

  #loadLocal() {
    const data = readJsonFile(this.usersFile, { users: [], sessions: [] });
    this.users = Array.isArray(data.users) ? data.users : [];
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const now = Date.now();
    for (const session of sessions) {
      if (session && session.tokenHash && session.expiresAt > now) {
        this.sessions.set(session.tokenHash, session);
      }
    }
  }

  #persistLocal() {
    if (this.usingSupabase || this.memoryOnly) return;
    writeJsonAtomic(this.usersFile, {
      users: this.users,
      sessions: [...this.sessions.values()],
    });
  }

  async getById(id) {
    if (!id) return null;
    if (this.usingSupabase) {
      const rows = await this.supabaseClient.select(
        'profiles',
        `?user_id=eq.${encodeURIComponent(id)}&limit=1`,
      );
      return profileFromRow(rows[0]);
    }
    return this.users.find((user) => user.id === id) ?? null;
  }

  async getByEmail(email) {
    const normalized = normalizeEmail(email);
    if (!normalized) return null;
    if (this.usingSupabase) {
      const rows = await this.supabaseClient.select(
        'profiles',
        `?email=eq.${encodeURIComponent(normalized)}&limit=1`,
      );
      return profileFromRow(rows[0]);
    }
    return this.users.find((user) => user.email === normalized) ?? null;
  }

  async listAll() {
    if (this.usingSupabase) {
      const rows = await this.supabaseClient.select(
        'profiles',
        '?order=created_at.desc&limit=5000',
      );
      return rows.map(profileFromRow);
    }
    return [...this.users];
  }

  async createProfile({ id, email, displayName, passwordHash = null }) {
    const now = new Date().toISOString();
    const profile = {
      id,
      email: normalizeEmail(email),
      displayName,
      status: 'active',
      warnings: 0,
      passwordHash,
      createdAt: now,
      lastActivityAt: now,
    };
    if (this.usingSupabase) {
      await this.supabaseClient.upsertRow('profiles', profileToRow(profile), 'user_id');
      return profileFromRow(profileToRow(profile));
    }
    this.users.push(profile);
    this.#persistLocal();
    return profile;
  }

  /** Patch displayName/status/warnings/lastActivityAt. Returns the profile. */
  async updateProfile(id, patch) {
    const current = await this.getById(id);
    if (!current) return null;
    const next = { ...current };
    if (patch.displayName !== undefined) next.displayName = patch.displayName;
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.warnings !== undefined) next.warnings = patch.warnings;
    if (patch.lastActivityAt !== undefined) next.lastActivityAt = patch.lastActivityAt;
    if (patch.passwordHash !== undefined) next.passwordHash = patch.passwordHash;

    if (this.usingSupabase) {
      const { passwordHash: _ignored, ...rowPatchSrc } = next;
      const row = profileToRow(next);
      delete row.user_id;
      delete row.email;
      delete row.created_at;
      await this.supabaseClient.patchRow(
        'profiles',
        `?user_id=eq.${encodeURIComponent(id)}`,
        row,
      );
      return next;
    }
    const index = this.users.findIndex((user) => user.id === id);
    if (index >= 0) this.users[index] = next;
    this.#persistLocal();
    return next;
  }

  async touch(id) {
    try {
      await this.updateProfile(id, { lastActivityAt: new Date().toISOString() });
    } catch {
      /* activity tracking must never break a request */
    }
  }

  /* Local sessions (hashed tokens, persisted alongside users). */

  createSession(userId) {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('base64url');
    this.sessions.set(tokenHash, {
      tokenHash,
      userId,
      expiresAt: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
    });
    this.#persistLocal();
    return token;
  }

  resolveLocalSession(token) {
    if (!token) return null;
    const tokenHash = createHash('sha256').update(token).digest('base64url');
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(tokenHash);
      this.#persistLocal();
      return null;
    }
    return session.userId;
  }

  destroyLocalSession(token) {
    if (!token) return;
    const tokenHash = createHash('sha256').update(token).digest('base64url');
    if (this.sessions.delete(tokenHash)) this.#persistLocal();
  }
}

export class AuditStore {
  constructor({ dataDir, supabaseClient = null, memoryOnly = false }) {
    this.supabaseClient = supabaseClient;
    this.memoryOnly = memoryOnly;
    this.auditFile = join(dataDir, 'audit.json');
    this.entries = [];
    if (!supabaseClient && !memoryOnly) {
      const data = readJsonFile(this.auditFile, []);
      this.entries = Array.isArray(data) ? data : [];
    }
  }

  async log({ action, targetUserId = null, adminId = null, adminEmail = null, reason = '', details = {} }) {
    const entry = {
      id: randomUUID(),
      action,
      targetUserId,
      adminId,
      adminEmail,
      reason,
      details,
      createdAt: new Date().toISOString(),
    };
    if (this.supabaseClient) {
      try {
        await this.supabaseClient.insertRow('audit_logs', {
          id: entry.id,
          action,
          target_user_id: targetUserId,
          admin_id: adminId,
          reason,
          details: { ...details, adminEmail },
          created_at: entry.createdAt,
        });
      } catch (error) {
        console.error('[midnight-lane] Audit log failed:', error.message);
      }
      return entry;
    }
    this.entries.unshift(entry);
    if (this.entries.length > 3000) this.entries.length = 3000;
    if (!this.memoryOnly) writeJsonAtomic(this.auditFile, this.entries);
    return entry;
  }

  async list(limit = 300) {
    if (this.supabaseClient) {
      try {
        const rows = await this.supabaseClient.select(
          'audit_logs',
          `?order=created_at.desc&limit=${Math.min(1000, Math.max(1, limit))}`,
        );
        return rows.map((row) => ({
          id: row.id,
          action: row.action,
          targetUserId: row.target_user_id ?? null,
          adminId: row.admin_id ?? null,
          adminEmail: row.details?.adminEmail ?? null,
          reason: row.reason ?? '',
          details: row.details ?? {},
          createdAt: row.created_at,
        }));
      } catch {
        return [];
      }
    }
    return this.entries.slice(0, limit);
  }
}

const DEFAULT_SETTINGS = {
  submissionsEnabled: true,
  moderationMode: 'auto', // 'auto' publish clean submissions | 'review' hold for approval
  profanityFilter: true,
};

const SETTINGS_KEYS = {
  submissionsEnabled: 'submissions_enabled',
  moderationMode: 'moderation_mode',
  profanityFilter: 'profanity_filter',
};

export class SettingsStore {
  constructor({ dataDir, supabaseClient = null, memoryOnly = false }) {
    this.supabaseClient = supabaseClient;
    this.memoryOnly = memoryOnly;
    this.settingsFile = join(dataDir, 'settings.json');
    this.cache = { ...DEFAULT_SETTINGS };
    this.ready = Promise.resolve();
    if (supabaseClient) {
      this.ready = supabaseClient
        .select('site_settings', '?limit=50')
        .then((rows) => {
          for (const row of rows) this.#apply(row.key, row.value);
        })
        .catch((error) => {
          console.error('[midnight-lane] Could not load settings from Supabase:', error.message);
        });
    } else if (!memoryOnly) {
      const data = readJsonFile(this.settingsFile, {});
      if (data && typeof data === 'object') {
        for (const [key, value] of Object.entries(data)) this.#applyValue(key, value);
      }
    }
  }

  #apply(key, value) {
    const entry = Object.entries(SETTINGS_KEYS).find(([, snake]) => snake === key);
    if (entry) this.#applyValue(entry[0], value === 'true' ? true : value === 'false' ? false : value);
  }

  #applyValue(key, value) {
    if (key === 'submissionsEnabled' || key === 'profanityFilter') {
      this.cache[key] = value === true || value === 'true';
    } else if (key === 'moderationMode' && (value === 'auto' || value === 'review')) {
      this.cache[key] = value;
    }
  }

  get() {
    return { ...this.cache };
  }

  async update(patch) {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (patch[key] !== undefined) this.#applyValue(key, patch[key]);
    }
    if (this.supabaseClient) {
      for (const key of Object.keys(patch)) {
        if (!(key in SETTINGS_KEYS)) continue;
        await this.supabaseClient.upsertRow(
          'site_settings',
          { key: SETTINGS_KEYS[key], value: String(this.cache[key]) },
          'key',
        );
      }
    } else if (!this.memoryOnly) {
      writeJsonAtomic(this.settingsFile, this.cache);
    }
    return this.get();
  }
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      const error = new Error(message);
      error.status = status;
      rejectBody(error);
    };

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(413, 'That promise is too large to hang on the wall.');
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const error = new Error('Request body must be valid JSON.');
        error.status = 400;
        rejectBody(error);
      }
    });

    req.on('error', () => fail(400, 'Could not read the request.'));
  });
}

function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();
  return function allow(key) {
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      if (buckets.size > 5000) {
        for (const [bucketKey, value] of buckets) {
          if (value.resetAt <= now) buckets.delete(bucketKey);
        }
      }
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (bucket.count >= max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      };
    }
    bucket.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

function clientKey(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

/* ------------------------------------------------------------------ */
/*  Static files                                                       */
/* ------------------------------------------------------------------ */

function serveStatic(req, res, pathname, distDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  const distRoot = resolve(distDir);
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (decodedPath.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  const relativePath = decodedPath.replace(/^\/+/, '');
  let filePath = resolve(distRoot, relativePath || 'index.html');
  const insideRoot = filePath === distRoot || filePath.startsWith(distRoot + sep);

  if (!insideRoot) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let isFallback = false;
  let exists = existsSync(filePath) && statSync(filePath).isFile();

  if (!exists) {
    const looksLikeAsset = extname(relativePath) !== '';
    if (looksLikeAsset) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    // Unknown, extension-less path → let the client-side app handle it.
    filePath = join(distRoot, 'index.html');
    exists = existsSync(filePath);
    isFallback = true;
  }

  if (!exists) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('The site has not been built yet. Run "npm run build" and restart the server.');
    return;
  }

  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = statSync(filePath);

  let cacheControl = 'public, max-age=3600';
  if (ext === '.html' || isFallback) cacheControl = 'no-cache';
  else if (filePath.includes(`${sep}assets${sep}`)) {
    cacheControl = 'public, max-age=31536000, immutable';
  }

  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  };

  if (COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    const compressed = gzipSync(readFileSync(filePath), { level: 9 });
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = compressed.length;
    headers['Vary'] = 'Accept-Encoding';
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : compressed);
    return;
  }

  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}

/* ------------------------------------------------------------------ */
/*  Server                                                             */
/* ------------------------------------------------------------------ */

/**
 * Create the Midnight Lane HTTP server.
 * Useful for both `npm start` and the automated tests.
 */
export function createMidnightServer({
  dataFile = DEFAULT_DATA_FILE,
  distDir = DEFAULT_DIST_DIR,
  rateLimit = true,
  supabase = undefined,
} = {}) {
  const supabaseClient = supabase === undefined ? supabaseClientFromEnv() : supabase;
  const supabaseAuth = supabaseAuthFromEnv();
  const dataDir = dirname(dataFile);
  // Serverless (Vercel) filesystems are read-only/ephemeral: without
  // Supabase, keep everything in process memory instead of failing writes.
  const memoryOnly =
    !supabaseClient && (process.env.VERCEL === '1' || process.env.MIDNIGHT_MEMORY_ONLY === '1');
  const store = new ResolutionStore(dataFile, { supabase: supabaseClient, memoryOnly });
  const accounts = new AccountStore({ dataDir, supabaseClient, supabaseAuth, memoryOnly });
  const audit = new AuditStore({ dataDir, supabaseClient, memoryOnly });
  const settings = new SettingsStore({ dataDir, supabaseClient, memoryOnly });
  const allowCreate = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 12 });
  const allowCheer = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  const allowAuth = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 20 });
  const allowAdminLogin = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 10 });
  const ADMIN_SESSION_SECONDS = 30 * 60;
  const ADMIN_COOKIE = 'ml_admin';
  // Stable across restarts: derived from ADMIN_SESSION_SECRET when set,
  // otherwise from ADMIN_PASSWORD itself — so the owner stays signed in
  // through `npm run dev` restarts, and changing the password (or secret)
  // invalidates every outstanding admin session.
  const adminTokenSecret = createHash('sha256')
    .update(
      process.env.ADMIN_SESSION_SECRET ||
        `midnight-lane-admin:${process.env.ADMIN_PASSWORD || randomBytes(32).toString('hex')}`,
    )
    .digest();

  /* ------------------------- auth helpers ------------------------- */

  // The owner allowlist is read from the server environment on every call;
  // the browser can never grant itself admin rights.
  const isAdminProfile = (profile) => {
    if (!profile) return false;
    const emails = (process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    const ids = (process.env.ADMIN_USER_IDS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    return emails.includes((profile.email || '').toLowerCase()) || ids.includes(profile.id);
  };

  // Display-name validation with the owner exemption: the allowlisted
  // owner may use their own name, everyone else is impersonation-checked.
  const checkDisplayNameFor = (email, raw) => {
    const ownerEmails = (process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    return validateDisplayName(raw, {
      allowImpersonation: ownerEmails.includes(normalizeEmail(email)),
    });
  };

  const parseCookies = (req) => {
    const cookies = {};
    const header = req.headers.cookie;
    if (typeof header !== 'string') return cookies;
    for (const part of header.split(';')) {
      const index = part.indexOf('=');
      if (index <= 0) continue;
      const key = part.slice(0, index).trim();
      try {
        cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        cookies[key] = part.slice(index + 1).trim();
      }
    }
    return cookies;
  };

  const cookieAttrs = (req) => {
    const secure = Boolean(req.socket.encrypted) || req.headers['x-forwarded-proto'] === 'https';
    return `HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure ? '; Secure' : ''}`;
  };

  const setSessionCookies = (res, req, { token = null, accessToken = null, refreshToken = null }) => {
    if (token) {
      res.setHeader('Set-Cookie', `ml_session=${encodeURIComponent(token)}; ${cookieAttrs(req)}`);
      return;
    }
    const cookies = [`ml_access=${encodeURIComponent(accessToken)}; ${cookieAttrs(req)}`];
    if (refreshToken) {
      cookies.push(`ml_refresh=${encodeURIComponent(refreshToken)}; ${cookieAttrs(req)}`);
    }
    // The one-time OAuth verifier is always cleared once a session exists.
    cookies.push(`ml_oauth_verifier=; ${cookieAttrs(req).replace(`Max-Age=${SESSION_MAX_AGE_SECONDS}`, 'Max-Age=0')}`);
    res.setHeader('Set-Cookie', cookies);
  };

  const clearSessionCookies = (res, req) => {
    const attrs = cookieAttrs(req).replace(`Max-Age=${SESSION_MAX_AGE_SECONDS}`, 'Max-Age=0');
    res.setHeader('Set-Cookie', [
      `ml_session=; ${attrs}`,
      `ml_access=; ${attrs}`,
      `ml_refresh=; ${attrs}`,
    ]);
  };

  /* Owner-password admin session (alternative to the account allowlist).
     The password itself lives only in the server's ADMIN_PASSWORD env var;
     the browser receives a signed, expiring httpOnly cookie. */
  const adminOwnerProfile = () => {
    const firstEmail =
      (process.env.ADMIN_EMAILS || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)[0] || 'owner@lane.local';
    return {
      id: 'owner',
      email: firstEmail,
      displayName: 'Piyush (Owner)',
      status: 'active',
      warnings: 0,
      createdAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    };
  };

  const createAdminToken = () => {
    const payload = Buffer.from(
      JSON.stringify({ exp: Date.now() + ADMIN_SESSION_SECONDS * 1000, nonce: randomBytes(8).toString('hex') }),
    ).toString('base64url');
    const signature = createHmac('sha256', adminTokenSecret).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  };

  const hasAdminSession = (req) => {
    const token = parseCookies(req)[ADMIN_COOKIE];
    if (!token) return false;
    const [payload, signature] = token.split('.');
    if (!payload || !signature) return false;
    const expected = createHmac('sha256', adminTokenSecret).update(payload).digest('base64url');
    const given = Buffer.from(signature);
    const wanted = Buffer.from(expected);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return false;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return typeof parsed.exp === 'number' && parsed.exp > Date.now();
    } catch {
      return false;
    }
  };

  const clearAdminCookie = (res, req) => {
    const attrs = cookieAttrs(req).replace(
      `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
      'Max-Age=0',
    );
    res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; ${attrs}`);
  };

  const serializeProfile = (profile) =>
    profile
      ? {
          id: profile.id,
          email: profile.email,
          displayName: profile.displayName,
          status: profile.status,
          warnings: profile.warnings,
          createdAt: profile.createdAt,
          lastActivityAt: profile.lastActivityAt,
        }
      : null;

  const mePayload = (profile) => {
    const mine = store.findByUserId(profile.id);
    return {
      user: {
        ...serializeProfile(profile),
        hasResolution: Boolean(mine),
        resolutionStatus: mine?.status ?? null,
      },
      isAdmin: isAdminProfile(profile),
    };
  };

  /** Resolve the signed-in profile from cookies, or null. Refreshes Supabase tokens when needed. */
  async function ensureSupabaseProfile(authUser) {
    if (!authUser?.id) return null;
    const existing = await accounts.getById(authUser.id).catch(() => null);
    if (existing) return existing;
    const suggested = authUser.user_metadata?.full_name || authUser.user_metadata?.name || '';
    const nameCheck = checkDisplayNameFor(authUser.email || '', suggested);
    return accounts
      .createProfile({
        id: authUser.id,
        email: authUser.email || '',
        displayName: nameCheck.ok ? nameCheck.value.name : '',
      })
      .catch(() => null);
  }

  async function getAuth(req, res) {
    const cookies = parseCookies(req);
    if (accounts.usingSupabase && cookies.ml_access) {
      try {
        const authUser = await accounts.supabaseAuth.me(cookies.ml_access);
        const profile = await ensureSupabaseProfile(authUser);
        if (profile) return profile;
      } catch {
        if (cookies.ml_refresh) {
          try {
            const refreshed = await accounts.supabaseAuth.refresh(cookies.ml_refresh);
            if (refreshed?.access_token) {
              if (res) {
                setSessionCookies(res, req, {
                  accessToken: refreshed.access_token,
                  refreshToken: refreshed.refresh_token,
                });
              }
              const authUser = await accounts.supabaseAuth.me(refreshed.access_token);
              const profile = await ensureSupabaseProfile(authUser);
              if (profile) return profile;
            }
          } catch {
            /* fall through to unauthenticated */
          }
        }
      }
      return null;
    }
    if (cookies.ml_session) {
      const userId = accounts.resolveLocalSession(cookies.ml_session);
      if (userId) return accounts.getById(userId);
    }
    return null;
  }

  async function requireAuth(req, res) {
    const profile = await getAuth(req, res);
    if (!profile) {
      sendJson(res, 401, { error: 'Please sign in to continue.', code: 'AUTH_REQUIRED' });
      return null;
    }
    return profile;
  }

  async function requireAdmin(req, res) {
    if (hasAdminSession(req)) return adminOwnerProfile();
    const profile = await getAuth(req, res);
    if (!profile) {
      sendJson(res, 401, {
        error: 'Please sign in as the owner to continue.',
        code: 'AUTH_REQUIRED',
      });
      return null;
    }
    if (!isAdminProfile(profile)) {
      sendJson(res, 403, {
        error: 'Owner access only — this control center is reserved for Piyush.',
        code: 'ADMIN_REQUIRED',
      });
      return null;
    }
    return profile;
  }

  async function readBody(req, res) {
    try {
      return await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.status || 400, { error: error.message || 'Invalid request body.' });
      return null;
    }
  }

  const isMissingTableError = (error) =>
    /PGRST205|Could not find the table/i.test(String(error?.message || '')) ||
    error?.status === 404;

  const sendDbSetupError = (res, error) => {
    console.error('[midnight-lane] Supabase schema problem:', error?.message);
    sendJson(res, 503, {
      error:
        'Google sign-in worked, but the Midnight Lane database tables are missing. Run supabase/schema.sql once in the Supabase SQL Editor, then try again.',
      code: 'DB_SETUP_REQUIRED',
    });
  };

  function sendGoTrueError(res, error, context) {
    const message = String(error?.message || '');
    if (/already.*registered|already exists/i.test(message)) {
      sendJson(res, 409, { error: 'An account with this email already exists. Try signing in.' });
    } else if (/invalid.*password|password.*(short|weak|at least)/i.test(message)) {
      sendJson(res, 400, {
        error: 'Please choose a stronger password (at least 8 characters).',
        errors: { password: 'Please choose a stronger password (at least 8 characters).' },
      });
    } else if (/invalid.*email|email.*invalid/i.test(message)) {
      sendJson(res, 400, {
        error: 'That email address does not look valid.',
        errors: { email: 'That email address does not look valid.' },
      });
    } else if (/invalid login credentials/i.test(message)) {
      sendJson(res, 401, { error: 'Email or password is incorrect.' });
    } else {
      console.error(`[midnight-lane] Supabase Auth ${context} failed:`, message);
      sendJson(res, 502, { error: 'Authentication is unavailable right now. Please try again.' });
    }
  }

  const requestHandler = async (req, res) => {
    securityHeaders(res);

    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'Bad request.' });
      return;
    }

    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      /* ---------------------------- API ---------------------------- */
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, { ok: true });
        return;
      }

      /* ---------------------------- auth ----------------------------- */
      // Google (PKCE): mint a verifier, park it in an httpOnly cookie, and
      // bounce the browser to Supabase. The callback lands back on the app
      // with ?code=, which POST /api/auth/session exchanges server-side.
      if (pathname === '/api/auth/google' && method === 'GET') {
        if (!accounts.usingSupabase) {
          sendJson(res, 503, { error: 'Google sign-in is not configured on this server.' });
          return;
        }
        const nextRaw = url.searchParams.get('next') || '/';
        const next = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/';
        const proto =
          String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() ||
          (req.socket.encrypted ? 'https' : 'http');
        const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
        const host = forwardedHost || req.headers.host || `localhost:${process.env.PORT || 8787}`;
        let redirectTo = `${proto}://${host}${next}`;
        try {
          const requested = new URL(url.searchParams.get('return_to') || '');
          const reqHostname = host.split(':')[0];
          const allowedHost =
            requested.hostname === 'localhost' ||
            requested.hostname === '127.0.0.1' ||
            requested.hostname === reqHostname;
          if ((requested.protocol === 'http:' || requested.protocol === 'https:') && allowedHost) {
            redirectTo = `${requested.origin}${next}`;
          }
        } catch {
          /* keep the host-derived redirect */
        }
        const verifier = randomBytes(32).toString('base64url');
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        const authorizeUrl = `${accounts.supabaseAuth.baseUrl}/auth/v1/authorize?provider=google&code_challenge=${challenge}&code_challenge_method=s256&redirect_to=${encodeURIComponent(redirectTo)}`;
        res.setHeader(
          'Set-Cookie',
          `ml_oauth_verifier=${encodeURIComponent(verifier)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=600`,
        );
        res.writeHead(302, { Location: authorizeUrl });
        res.end();
        return;
      }

      if (pathname === '/api/auth/config' && method === 'GET') {
        sendJson(res, 200, {
          emailEnabled: true,
          googleEnabled: accounts.usingSupabase,
          supabaseUrl: accounts.usingSupabase ? accounts.supabaseAuth.baseUrl : null,
        });
        return;
      }

      if (pathname === '/api/auth/signup' && method === 'POST') {
        if (rateLimit && !allowAuth(clientKey(req)).allowed) {
          sendJson(res, 429, { error: 'Too many attempts. Please wait a little and try again.' });
          return;
        }
        const body = await readBody(req, res);
        if (!body) return;

        const email = normalizeEmail(body.email);
        const password = typeof body.password === 'string' ? body.password : '';
        const errors = {};
        if (!isValidEmail(email)) errors.email = 'Please enter a valid email address.';
        if (password.length < 8) {
          errors.password = 'Please choose a password of at least 8 characters.';
        }
        const nameCheck = checkDisplayNameFor(email, body.displayName);
        if (!nameCheck.ok) Object.assign(errors, nameCheck.errors);
        if (Object.keys(errors).length > 0) {
          sendJson(res, 422, { error: 'Please check the highlighted fields.', errors });
          return;
        }

        if (accounts.usingSupabase) {
          const existing = await accounts.getByEmail(email).catch(() => null);
          if (existing) {
            sendJson(res, 409, { error: 'An account with this email already exists. Try signing in.' });
            return;
          }
          let data;
          try {
            data = await accounts.supabaseAuth.signup(email, password);
          } catch (error) {
            sendGoTrueError(res, error, 'signup');
            return;
          }
          const authUserId = data?.user?.id;
          if (!authUserId) {
            sendJson(res, 502, { error: 'Could not create your account right now. Please try again.' });
            return;
          }
          let profile;
          try {
            profile = await accounts.createProfile({
              id: authUserId,
              email,
              displayName: nameCheck.value.name,
            });
          } catch (error) {
            if (isMissingTableError(error)) {
              sendDbSetupError(res, error);
              return;
            }
            throw error;
          }
          await audit.log({
            action: 'account_created',
            targetUserId: profile.id,
            details: { provider: 'supabase' },
          });
          if (data.access_token) {
            setSessionCookies(res, req, {
              accessToken: data.access_token,
              refreshToken: data.refresh_token,
            });
            sendJson(res, 201, mePayload(profile));
          } else {
            sendJson(res, 202, {
              needsConfirmation: true,
              message: 'Check your inbox to confirm your email, then sign in.',
            });
          }
          return;
        }

        const existing = await accounts.getByEmail(email);
        if (existing) {
          sendJson(res, 409, { error: 'An account with this email already exists. Try signing in.' });
          return;
        }
        const profile = await accounts.createProfile({
          id: randomUUID(),
          email,
          displayName: nameCheck.value.name,
          passwordHash: hashPassword(password),
        });
        await audit.log({ action: 'account_created', targetUserId: profile.id, details: { provider: 'local' } });
        setSessionCookies(res, req, { token: accounts.createSession(profile.id) });
        sendJson(res, 201, mePayload(profile));
        return;
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        if (rateLimit && !allowAuth(clientKey(req)).allowed) {
          sendJson(res, 429, { error: 'Too many attempts. Please wait a little and try again.' });
          return;
        }
        const body = await readBody(req, res);
        if (!body) return;
        const email = normalizeEmail(body.email);
        const password = typeof body.password === 'string' ? body.password : '';

        if (accounts.usingSupabase) {
          let data;
          try {
            data = await accounts.supabaseAuth.login(email, password);
          } catch (error) {
            sendGoTrueError(res, error, 'login');
            return;
          }
          const authUserId = data?.user?.id;
          if (!authUserId || !data.access_token) {
            sendJson(res, 401, { error: 'Email or password is incorrect.' });
            return;
          }
          let profile;
          try {
            profile = await accounts.getById(authUserId);
            if (!profile) {
              const suggested =
                data.user?.user_metadata?.full_name || data.user?.user_metadata?.name || '';
              const nameCheck = checkDisplayNameFor(email, suggested);
              profile = await accounts.createProfile({
                id: authUserId,
                email: data.user?.email || email,
                displayName: nameCheck.ok ? nameCheck.value.name : '',
              });
            }
          } catch (error) {
            if (isMissingTableError(error)) {
              sendDbSetupError(res, error);
              return;
            }
            throw error;
          }
          if (!profile) {
            sendJson(res, 502, { error: 'Could not finish signing you in. Please try again.' });
            return;
          }
          if (profile.status === 'banned') {
            sendJson(res, 403, { error: 'This account has been banned and cannot sign in.' });
            return;
          }
          setSessionCookies(res, req, {
            accessToken: data.access_token,
            refreshToken: data.refresh_token,
          });
          await accounts.touch(profile.id);
          sendJson(res, 200, {
            ...mePayload(profile),
            needsDisplayName: !profile.displayName,
          });
          return;
        }

        const profile = await accounts.getByEmail(email);
        if (!profile || !verifyPassword(password, profile.passwordHash)) {
          sendJson(res, 401, { error: 'Email or password is incorrect.' });
          return;
        }
        if (profile.status === 'banned') {
          sendJson(res, 403, { error: 'This account has been banned and cannot sign in.' });
          return;
        }
        setSessionCookies(res, req, { token: accounts.createSession(profile.id) });
        await accounts.touch(profile.id);
        sendJson(res, 200, mePayload(profile));
        return;
      }

      // Google OAuth lands back with tokens in the URL hash; the browser
      // posts them here so the session becomes a proper httpOnly cookie.
      if (pathname === '/api/auth/session' && method === 'POST') {
        if (!accounts.usingSupabase) {
          sendJson(res, 503, { error: 'Google sign-in is not configured on this server.' });
          return;
        }
        const body = await readBody(req, res);
        if (!body) return;
        let accessToken = typeof body.accessToken === 'string' ? body.accessToken : '';
        let refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken : null;
        let authUser = null;

        if (typeof body.code === 'string' && body.code) {
          // PKCE callback: exchange the one-time code with the verifier
          // cookie planted by GET /api/auth/google.
          const verifier = parseCookies(req).ml_oauth_verifier;
          if (!verifier) {
            sendJson(res, 400, { error: 'That Google sign-in expired. Please try again.' });
            return;
          }
          let tokens;
          try {
            tokens = await accounts.supabaseAuth.exchangeCode(body.code, verifier);
          } catch (error) {
            console.error('[midnight-lane] PKCE exchange failed:', error.message);
            sendJson(res, 401, { error: 'That Google sign-in could not be completed. Please try again.' });
            return;
          }
          accessToken = tokens?.access_token || '';
          refreshToken = tokens?.refresh_token || null;
          authUser = tokens?.user || null;
          if (!authUser && accessToken) {
            try {
              authUser = await accounts.supabaseAuth.me(accessToken);
            } catch {
              authUser = null;
            }
          }
        } else if (accessToken) {
          try {
            authUser = await accounts.supabaseAuth.me(accessToken);
          } catch {
            authUser = null;
          }
        }

        if (!accessToken || !authUser?.id) {
          sendJson(res, 401, { error: 'That sign-in has expired. Please sign in again.' });
          return;
        }
        let profile;
        try {
          profile = await accounts.getById(authUser.id);
          if (!profile) {
            const suggested = authUser.user_metadata?.full_name || authUser.user_metadata?.name || '';
            const nameCheck = checkDisplayNameFor(authUser.email || '', suggested);
            profile = await accounts.createProfile({
              id: authUser.id,
              email: authUser.email || '',
              displayName: nameCheck.ok ? nameCheck.value.name : '',
            });
            await audit.log({
              action: 'account_created',
              targetUserId: profile.id,
              details: { provider: 'google' },
            });
          }
        } catch (error) {
          if (isMissingTableError(error)) {
            sendDbSetupError(res, error);
            return;
          }
          console.error('[midnight-lane] Google profile setup failed:', error.message);
          sendJson(res, 502, {
            error: 'Google sign-in worked, but your Midnight Lane profile could not be created. Please try again.',
          });
          return;
        }
        if (!profile) {
          sendJson(res, 502, { error: 'Could not finish signing you in. Please try again.' });
          return;
        }
        if (profile.status === 'banned') {
          sendJson(res, 403, { error: 'This account has been banned and cannot sign in.' });
          return;
        }
        setSessionCookies(res, req, { accessToken, refreshToken });
        await accounts.touch(profile.id);
        sendJson(res, 200, { ...mePayload(profile), needsDisplayName: !profile.displayName });
        return;
      }

      if (pathname === '/api/auth/display-name' && method === 'PUT') {
        const profile = await requireAuth(req, res);
        if (!profile) return;
        const body = await readBody(req, res);
        if (!body) return;
        const nameCheck = checkDisplayNameFor(profile.email, body.displayName);
        if (!nameCheck.ok) {
          sendJson(res, 422, { error: 'Please check the highlighted fields.', errors: nameCheck.errors });
          return;
        }
        const updated = await accounts.updateProfile(profile.id, {
          displayName: nameCheck.value.name,
        });
        sendJson(res, 200, mePayload(updated));
        return;
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        const profile = await getAuth(req, res);
        if (!profile) {
          sendJson(res, 401, { error: 'Not signed in.', code: 'AUTH_REQUIRED' });
          return;
        }
        sendJson(res, 200, mePayload(profile));
        return;
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const cookies = parseCookies(req);
        if (accounts.usingSupabase && cookies.ml_access) {
          try {
            await accounts.supabaseAuth.logout(cookies.ml_access);
          } catch {
            /* best effort */
          }
        }
        if (cookies.ml_session) accounts.destroyLocalSession(cookies.ml_session);
        clearSessionCookies(res, req);
        sendJson(res, 200, { ok: true });
        return;
      }

      /* --------------------------- admin ----------------------------- */
      if (pathname === '/api/admin/login' && method === 'POST') {
        const expected = process.env.ADMIN_PASSWORD || '';
        if (!expected) {
          sendJson(res, 503, {
            error: 'Owner password login is not configured on the server (set ADMIN_PASSWORD in .env).',
          });
          return;
        }
        if (rateLimit && !allowAdminLogin(clientKey(req)).allowed) {
          sendJson(res, 429, { error: 'Too many attempts. Please wait a little and try again.' });
          return;
        }
        const body = await readBody(req, res);
        if (!body) return;
        const supplied = typeof body.password === 'string' ? body.password : '';
        const givenDigest = createHash('sha256').update(supplied).digest();
        const expectedDigest = createHash('sha256').update(expected).digest();
        if (!timingSafeEqual(givenDigest, expectedDigest)) {
          sendJson(res, 401, { error: 'Incorrect owner password.' });
          return;
        }
        const attrs = cookieAttrs(req).replace(
          `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
          `Max-Age=${ADMIN_SESSION_SECONDS}`,
        );
        res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${encodeURIComponent(createAdminToken())}; ${attrs}`);
        await audit.log({
          action: 'admin_password_login',
          adminId: 'owner',
          adminEmail: adminOwnerProfile().email,
          details: { method: 'password' },
        });
        sendJson(res, 200, { isAdmin: true, authMethod: 'password', user: serializeProfile(adminOwnerProfile()) });
        return;
      }

      if (pathname === '/api/admin/logout' && method === 'POST') {
        clearAdminCookie(res, req);
        sendJson(res, 200, { ok: true });
        return;
      }

      // Sliding renewal: called by the open dashboard every few minutes so
      // an actively-used panel stays in, while leaving it (or going idle)
      // lets the 30-minute session lapse.
      if (pathname === '/api/admin/refresh' && method === 'POST') {
        if (!hasAdminSession(req)) {
          sendJson(res, 401, { error: 'Admin session expired.', code: 'AUTH_REQUIRED' });
          return;
        }
        const attrs = cookieAttrs(req).replace(
          `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
          `Max-Age=${ADMIN_SESSION_SECONDS}`,
        );
        res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${encodeURIComponent(createAdminToken())}; ${attrs}`);
        sendJson(res, 200, { isAdmin: true, authMethod: 'password' });
        return;
      }

      if (pathname === '/api/admin/me' && method === 'GET') {
        if (hasAdminSession(req)) {
          sendJson(res, 200, { isAdmin: true, authMethod: 'password', user: serializeProfile(adminOwnerProfile()) });
          return;
        }
        const profile = await getAuth(req, res);
        if (!profile) {
          sendJson(res, 401, { error: 'Not signed in.', code: 'AUTH_REQUIRED', isAdmin: false });
          return;
        }
        if (!isAdminProfile(profile)) {
          sendJson(res, 403, {
            error: 'Owner access only — this control center is reserved for Piyush.',
            code: 'ADMIN_REQUIRED',
            isAdmin: false,
          });
          return;
        }
        sendJson(res, 200, { isAdmin: true, authMethod: 'account', user: serializeProfile(profile) });
        return;
      }

      if (pathname === '/api/admin/overview' && method === 'GET') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        await store.ready;
        const users = await accounts.listAll();
        const all = store.listAll();
        sendJson(res, 200, {
          totalUsers: users.length,
          totalResolutions: all.length,
          published: all.filter((item) => item.status === 'published').length,
          pending: all.filter((item) => item.status === 'pending').length,
          rejected: all.filter((item) => item.status === 'rejected').length,
          bannedUsers: users.filter((user) => user.status === 'banned').length,
          restrictedUsers: users.filter((user) => user.status === 'restricted').length,
          totalCheers: all.reduce((sum, item) => sum + (item.cheers || 0), 0),
          recentActivity: await audit.list(8),
        });
        return;
      }

      if (pathname === '/api/admin/users' && method === 'GET') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        await store.ready;
        const users = await accounts.listAll();
        sendJson(
          res,
          200,
          users.map((user) => {
            const mine = store.findByUserId(user.id);
            return {
              ...serializeProfile(user),
              isAdmin: isAdminProfile(user),
              hasResolution: Boolean(mine),
              resolutionStatus: mine?.status ?? null,
              resolutionId: mine?.id ?? null,
            };
          }),
        );
        return;
      }

      const adminUserMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (adminUserMatch && method === 'PATCH') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        let targetId;
        try {
          targetId = decodeURIComponent(adminUserMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid user id.' });
          return;
        }
        const target = await accounts.getById(targetId);
        if (!target) {
          sendJson(res, 404, { error: 'That user could not be found.' });
          return;
        }
        const body = await readBody(req, res);
        if (!body) return;
        const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : '';
        const patch = {};

        if (body.displayName !== undefined) {
          const nameCheck = checkDisplayNameFor(target.email, body.displayName);
          if (!nameCheck.ok) {
            sendJson(res, 422, { error: 'Please check the highlighted fields.', errors: nameCheck.errors });
            return;
          }
          patch.displayName = nameCheck.value.name;
        }
        if (body.status !== undefined) {
          if (!['active', 'restricted', 'banned'].includes(body.status)) {
            sendJson(res, 400, { error: 'Unknown account status.' });
            return;
          }
          if (isAdminProfile(target) && body.status !== 'active') {
            sendJson(res, 400, { error: 'The owner account cannot be restricted or banned.' });
            return;
          }
          patch.status = body.status;
        }
        if (body.action === 'warn') {
          patch.warnings = (target.warnings || 0) + 1;
        } else if (body.action === 'clear_warnings') {
          patch.warnings = 0;
        }

        const updated = await accounts.updateProfile(targetId, patch);
        if (patch.status && patch.status !== target.status) {
          await audit.log({
            action:
              patch.status === 'banned'
                ? 'account_banned'
                : patch.status === 'restricted'
                  ? 'account_restricted'
                  : 'account_unbanned',
            targetUserId: targetId,
            adminId: admin.id,
            adminEmail: admin.email,
            reason,
            details: { from: target.status, to: patch.status },
          });
        }
        if (patch.warnings !== undefined) {
          await audit.log({
            action: patch.warnings === 0 ? 'warnings_cleared' : 'account_warned',
            targetUserId: targetId,
            adminId: admin.id,
            adminEmail: admin.email,
            reason,
            details: { warnings: patch.warnings },
          });
        }
        if (patch.displayName !== undefined) {
          await audit.log({
            action: 'display_name_modified',
            targetUserId: targetId,
            adminId: admin.id,
            adminEmail: admin.email,
            reason,
            details: { from: target.displayName, to: patch.displayName },
          });
        }
        sendJson(res, 200, { user: serializeProfile(updated) });
        return;
      }

      if (pathname === '/api/admin/resolutions' && method === 'GET') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        await store.ready;
        await store.refreshFromSupabase();
        const users = await accounts.listAll();
        const byId = new Map(users.map((user) => [user.id, user]));
        sendJson(
          res,
          200,
          store.listAll().map((item) => {
            const owner = item.userId ? byId.get(item.userId) : null;
            return {
              ...item,
              userEmail: owner?.email ?? null,
              accountStatus: owner?.status ?? null,
            };
          }),
        );
        return;
      }

      const adminResolutionMatch = pathname.match(/^\/api\/admin\/resolutions\/([^/]+)$/);
      if (adminResolutionMatch && (method === 'PATCH' || method === 'DELETE')) {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        let targetId;
        try {
          targetId = decodeURIComponent(adminResolutionMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid promise id.' });
          return;
        }
        await store.ready;
        const target = await store.findByIdLive(targetId);
        if (!target) {
          console.warn('[midnight-lane] Admin resolution lookup missed', {
            id: targetId,
            cached: store.items.length,
          });
          sendJson(res, 404, { error: 'That promise could not be found.' });
          return;
        }
        const body = (await readBody(req, res)) ?? {};
        const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : '';

        if (method === 'DELETE') {
          const before = { ...target };
          const updated = store.update(targetId, { status: 'removed' });
          try {
            await store.persistPatch(updated);
          } catch (error) {
            store.update(targetId, { status: before.status });
            console.error('[midnight-lane] Admin remove failed:', error.message);
            sendJson(res, 502, { error: 'Could not remove that promise right now.' });
            return;
          }
          await audit.log({
            action: 'resolution_removed',
            targetUserId: target.userId,
            adminId: admin.id,
            adminEmail: admin.email,
            reason,
            details: { resolutionId: targetId, original: before },
          });
          sendJson(res, 200, { resolution: updated });
          return;
        }

        const patch = {};
        if (body.name !== undefined) {
          const nameCheck = checkDisplayNameFor(admin.email, body.name);
          if (!nameCheck.ok) {
            sendJson(res, 422, { error: 'Please check the highlighted fields.', errors: nameCheck.errors });
            return;
          }
          patch.name = nameCheck.value.name;
        }
        if (body.text !== undefined || body.celebration !== undefined) {
          const check = validateResolutionInput({
            name: patch.name ?? target.name,
            celebration: body.celebration ?? target.celebration,
            text: body.text ?? target.text,
          });
          if (!check.ok) {
            sendJson(res, 422, { error: 'Please check the highlighted fields.', errors: check.errors });
            return;
          }
          if (body.text !== undefined) patch.text = check.value.text;
          if (body.celebration !== undefined) patch.celebration = check.value.celebration;
        }
        if (body.status !== undefined) {
          if (!['published', 'pending', 'rejected', 'removed'].includes(body.status)) {
            sendJson(res, 400, { error: 'Unknown moderation status.' });
            return;
          }
          patch.status = body.status;
        }
        if (body.locked !== undefined) patch.locked = Boolean(body.locked);

        const before = { ...target };
        const updated = store.update(targetId, patch);
        try {
          await store.persistPatch(updated);
        } catch (error) {
          store.update(targetId, before);
          console.error('[midnight-lane] Admin update failed:', error.message);
          sendJson(res, 502, { error: 'Could not save those changes right now.' });
          return;
        }
        await audit.log({
          action: 'resolution_modified',
          targetUserId: target.userId,
          adminId: admin.id,
          adminEmail: admin.email,
          reason,
          details: {
            resolutionId: targetId,
            before: { name: before.name, text: before.text, status: before.status },
            after: { name: updated.name, text: updated.text, status: updated.status },
          },
        });
        sendJson(res, 200, { resolution: updated });
        return;
      }

      if (pathname === '/api/admin/audit' && method === 'GET') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        sendJson(res, 200, await audit.list(300));
        return;
      }

      if (pathname === '/api/admin/settings' && method === 'GET') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        await settings.ready;
        sendJson(res, 200, settings.get());
        return;
      }

      if (pathname === '/api/admin/settings' && method === 'PATCH') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        const body = await readBody(req, res);
        if (!body) return;
        const updated = await settings.update({
          submissionsEnabled: body.submissionsEnabled,
          moderationMode: body.moderationMode,
          profanityFilter: body.profanityFilter,
        });
        await audit.log({
          action: 'settings_updated',
          adminId: admin.id,
          adminEmail: admin.email,
          reason: typeof body.reason === 'string' ? body.reason.slice(0, 500) : '',
          details: { settings: updated },
        });
        sendJson(res, 200, updated);
        return;
      }

      if (pathname === '/api/resolutions' && method === 'GET') {
        const profile = await requireAuth(req, res);
        if (!profile) return;
        await store.ready;
        // Serverless instances cache at cold start and can go stale —
        // always read the wall fresh from the database in Supabase mode.
        await store.refreshFromSupabase();
        sendJson(res, 200, store.summary());
        return;
      }

      if (pathname === '/api/resolutions' && method === 'POST') {
        const profile = await requireAuth(req, res);
        if (!profile) return;
        if (profile.status === 'banned') {
          sendJson(res, 403, { error: 'This account has been banned and cannot submit promises.' });
          return;
        }
        if (profile.status === 'restricted') {
          sendJson(res, 403, {
            error: 'This account is temporarily restricted from submitting. Please contact the owner.',
          });
          return;
        }

        await settings.ready;
        if (!settings.get().submissionsEnabled) {
          sendJson(res, 503, { error: 'Submissions are paused for now. The lane will reopen soon.' });
          return;
        }

        if (rateLimit) {
          const limit = allowCreate(`u:${profile.id}`);
          if (!limit.allowed) {
            sendJson(
              res,
              429,
              { error: 'The wall needs a moment to breathe. Please try again shortly.' },
              { 'Retry-After': String(limit.retryAfterSeconds) },
            );
            return;
          }
        }

        const body = await readBody(req, res);
        if (!body) return;

        // The server-side profile name is the public identity — never trust
        // a name sent by the client for someone else's account.
        const validation = validateResolutionInput({ ...body, name: profile.displayName });
        if (!validation.ok) {
          sendJson(res, 422, {
            error: 'Please check the highlighted fields.',
            errors: validation.errors,
          });
          return;
        }

        if (settings.get().profanityFilter) {
          const issue = findModerationIssue(validation.value.text, 'text');
          if (issue) {
            await audit.log({
              action: 'submission_rejected',
              targetUserId: profile.id,
              reason: issue.category,
              details: { text: validation.value.text },
            });
            sendJson(res, 422, {
              error: issue.message,
              errors: { text: issue.message },
            });
            return;
          }
        }

        await store.ready;
        if (store.findByUserId(profile.id)) {
          sendJson(res, 409, {
            error: 'You already have a resolution on the wall. One account, one promise — yours is locked in.',
          });
          return;
        }

        const resolution = store.add({
          name: profile.displayName,
          celebration: validation.value.celebration,
          text: validation.value.text,
          userId: profile.id,
          status: settings.get().moderationMode === 'review' ? 'pending' : 'published',
          locked: true,
        });
        try {
          await store.persistAdd(resolution);
        } catch (error) {
          store.remove(resolution.id);
          console.error('[midnight-lane] Could not save promise to Supabase:', error.message);
          if (error.status === 409) {
            sendJson(res, 409, {
              error: 'You already have a resolution on the wall. One account, one promise — yours is locked in.',
            });
          } else {
            sendJson(res, 502, {
              error: 'The wall could not save your promise right now. Please try again.',
            });
          }
          return;
        }
        await accounts.touch(profile.id);
        await audit.log({
          action: 'submission_created',
          targetUserId: profile.id,
          details: { resolutionId: resolution.id, status: resolution.status },
        });
        sendJson(res, 201, { resolution });
        return;
      }

      const cheerMatch = pathname.match(/^\/api\/resolutions\/([^/]+)\/cheer$/);
      if (cheerMatch && method === 'POST') {
        const profile = await requireAuth(req, res);
        if (!profile) return;
        if (profile.status !== 'active') {
          sendJson(res, 403, { error: 'This account cannot light flames right now.' });
          return;
        }
        if (rateLimit) {
          const limit = allowCheer(`u:${profile.id}`);
          if (!limit.allowed) {
            sendJson(
              res,
              429,
              { error: 'That is a lot of cheering. Give it a minute and try again.' },
              { 'Retry-After': String(limit.retryAfterSeconds) },
            );
            return;
          }
        }

        let id;
        try {
          id = decodeURIComponent(cheerMatch[1]);
        } catch {
          sendJson(res, 400, { error: 'Invalid promise id.' });
          return;
        }

        await store.ready;
        const existing = store.findById(id);
        if (!existing || (existing.status && existing.status !== 'published')) {
          sendJson(res, 404, { error: 'That promise has drifted off the lane.' });
          return;
        }
        const resolution = store.cheer(id);
        if (!resolution) {
          sendJson(res, 404, { error: 'That promise has drifted off the lane.' });
          return;
        }
        try {
          await store.persistCheer(resolution);
        } catch (error) {
          resolution.cheers = Math.max(0, resolution.cheers - 1);
          console.error('[midnight-lane] Could not save cheer to Supabase:', error.message);
          sendJson(res, 502, { error: 'That flame could not be lit right now. Please try again.' });
          return;
        }
        sendJson(res, 200, { resolution });
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Not found.' });
        return;
      }

      /* --------------------------- Static -------------------------- */
      serveStatic(req, res, pathname, distDir);
    } catch (error) {
      console.error('[midnight-lane] request failed:', error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Something went wrong on our side. Please try again.' });
      } else {
        res.end();
      }
    }
  };

  const server = http.createServer(requestHandler);
  return { server, store, accounts, audit, settings, requestHandler };
}

async function start() {
  loadDotEnv();
  const port = Number(process.env.PORT) || 8787;
  const isApiOnly = process.argv.includes('--api-only');
  const { server } = createMidnightServer();

  server.listen(port, () => {
    const label = isApiOnly ? 'API' : 'Midnight Lane';
    console.log(`  ✦ ${label} running at http://localhost:${port}`);
    const supabaseReady = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
    console.log(
      supabaseReady
        ? '  ✦ Storage: Supabase Postgres (profiles, resolutions, audit) + Supabase Auth'
        : '  ✦ Storage: local JSON (data/) with built-in local accounts — set SUPABASE_* in .env for Supabase',
    );
    const adminCount = (process.env.ADMIN_EMAILS || '').split(',').filter((v) => v.trim()).length +
      (process.env.ADMIN_USER_IDS || '').split(',').filter((v) => v.trim()).length;
    console.log(
      adminCount > 0
        ? `  ✦ Owner admin allowlist: ${adminCount} account(s) (Admin Panel at /admin)`
        : '  ✦ No owner admin configured — set ADMIN_EMAILS in .env (your sign-in email) to unlock /admin',
    );
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isEntryPoint =
  process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isEntryPoint) {
  start().catch((error) => {
    console.error('Failed to start Midnight Lane:', error);
    process.exit(1);
  });
}
