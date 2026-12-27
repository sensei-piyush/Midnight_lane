import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ResolutionStore, createMidnightServer } from '../server.mjs';
import { getSeasonYear } from '../shared/wall-data.mjs';

const SEED_NOW = new Date('2026-12-22T12:00:00.000Z');
const VALID_PROMISE = {
  name: '  Test Pilot  ',
  celebration: 'friends',
  text: 'Finish the screenplay hiding in my drawer since March.',
};

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'midnight-lane-test-'));
}

async function withServer(options, run) {
  const { server, store } = createMidnightServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    return await run({ base, port, store });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function signupAndCookie(base, { email, displayName = 'Test Pilot', password = 'password123' } = {}) {
  const res = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email ?? `user-${Math.random().toString(36).slice(2)}@test.local`,
      password,
      displayName,
    }),
  });
  assert.equal(res.status, 201, `signup should succeed (got ${res.status})`);
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, 'signup should set a session cookie');
  return setCookie.split(';')[0];
}

function rawRequest(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      );
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/* ------------------------------------------------------------------ */
/*  ResolutionStore                                                    */
/* ------------------------------------------------------------------ */

test('ResolutionStore starts empty — no demo promises are shipped', () => {
  const dir = makeTempDir();
  try {
    const file = join(dir, 'nested', 'resolutions.json');
    const store = new ResolutionStore(file);
    const summary = store.summary();

    assert.equal(existsSync(file), true);
    assert.equal(summary.total, 0);
    assert.equal(summary.storage, 'shared');
    assert.equal(summary.year, getSeasonYear(new Date()));
    assert.equal(summary.totalCheers, 0);
    assert.deepEqual(summary.resolutions, []);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ResolutionStore persists new promises and cheers across reloads', () => {
  const dir = makeTempDir();
  try {
    const file = join(dir, 'resolutions.json');
    const store = new ResolutionStore(file, { seedNow: SEED_NOW });

    const added = store.add({ name: 'Test Pilot', celebration: 'friends', text: 'Ship it weekly.' });
    assert.equal(added.cheers, 0);
    assert.equal(typeof added.id, 'string');
    assert.ok(added.id.length >= 16);
    assert.ok(!Number.isNaN(new Date(added.createdAt).getTime()));
    assert.equal(store.list()[0].id, added.id);

    const cheered = store.cheer(added.id);
    assert.equal(cheered.cheers, 1);
    assert.equal(store.cheer(added.id).cheers, 2);
    assert.equal(store.cheer('does-not-exist'), null);

    const reloaded = new ResolutionStore(file);
    assert.equal(reloaded.summary().total, 1);
    assert.equal(reloaded.list()[0].id, added.id);
    assert.equal(reloaded.list()[0].cheers, 2);

    const onDisk = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(onDisk.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ResolutionStore keeps a backup of a corrupt data file and starts empty', () => {
  const dir = makeTempDir();
  try {
    const file = join(dir, 'resolutions.json');
    writeFileSync(file, '{{{ definitely not json', 'utf8');

    const store = new ResolutionStore(file);
    assert.equal(store.summary().total, 0);
    const backup = readdirSync(dir).find((name) => name.startsWith('resolutions.json.corrupt-'));
    assert.ok(backup, 'a corrupt backup should be kept');
    assert.equal(JSON.parse(JSON.stringify(store.list())).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/*  API                                                                */
/* ------------------------------------------------------------------ */

test('GET /api/resolutions returns the shared wall summary', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), seedNow: SEED_NOW, rateLimit: false },
      async ({ base }) => {
        const unauthenticated = await fetch(`${base}/api/resolutions`);
        assert.equal(unauthenticated.status, 401, 'the wall requires sign-in');

        const cookie = await signupAndCookie(base);
        const res = await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

        const body = await res.json();
        assert.equal(body.total, 0);
        assert.equal(body.storage, 'shared');
        assert.equal(body.year, getSeasonYear(new Date()));
        assert.equal(body.resolutions.length, 0);

        const times = body.resolutions.map((item) => new Date(item.createdAt).getTime());
        assert.deepEqual(times, [...times].sort((a, b) => b - a));
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /api/resolutions validates, cleans and stores a promise', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), seedNow: SEED_NOW, rateLimit: false },
      async ({ base }) => {
        const cookie = await signupAndCookie(base);
        const res = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify(VALID_PROMISE),
        });
        assert.equal(res.status, 201);

        const { resolution } = await res.json();
        assert.equal(resolution.name, 'Test Pilot');
        assert.equal(resolution.celebration, 'friends');
        assert.equal(resolution.text, VALID_PROMISE.text);
        assert.equal(resolution.cheers, 0);
        assert.ok(resolution.id);

        const wall = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();
        assert.equal(wall.total, 1);
        assert.equal(wall.resolutions[0].id, resolution.id);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /api/resolutions rejects invalid input with field errors', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), seedNow: SEED_NOW, rateLimit: false },
      async ({ base }) => {
        const cookie = await signupAndCookie(base);
        const invalid = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ name: ' ', celebration: 'fireworks', text: 'short' }),
        });
        assert.equal(invalid.status, 422);
        const body = await invalid.json();
        assert.equal(typeof body.error, 'string');
        // The public name comes from the signed-in profile, so only the
        // celebration and text are client-controlled here.
        assert.ok(body.errors.celebration);
        assert.ok(body.errors.text);

        const malformed = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: '{"name": ',
        });
        assert.equal(malformed.status, 400);
        assert.equal(typeof (await malformed.json()).error, 'string');

        const oversized = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ name: 'Big', celebration: 'cozy', text: 'x'.repeat(20_000) }),
        });
        assert.equal(oversized.status, 413);

        const wall = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();
        assert.equal(wall.total, 0, 'nothing invalid should have been stored');
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /api/resolutions/:id/cheer lights a flame and handles unknown ids', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), seedNow: SEED_NOW, rateLimit: false },
      async ({ base }) => {
        const cookie = await signupAndCookie(base);
        const created = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify(VALID_PROMISE),
        });
        assert.equal(created.status, 201);
        const target = (await created.json()).resolution;

        const before = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();

        const res = await fetch(`${base}/api/resolutions/${encodeURIComponent(target.id)}/cheer`, {
          method: 'POST',
          headers: { Cookie: cookie },
        });
        assert.equal(res.status, 200);
        const { resolution } = await res.json();
        assert.equal(resolution.id, target.id);
        assert.equal(resolution.cheers, target.cheers + 1);

        const after = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();
        assert.equal(after.totalCheers, before.totalCheers + 1);
        assert.equal(after.resolutions.find((item) => item.id === target.id).cheers, target.cheers + 1);

        const missing = await fetch(`${base}/api/resolutions/not-a-real-id/cheer`, {
          method: 'POST',
          headers: { Cookie: cookie },
        });
        assert.equal(missing.status, 404);
        assert.equal(typeof (await missing.json()).error, 'string');

        const badEncoding = await fetch(`${base}/api/resolutions/%E0%A4%A/cheer`, {
          method: 'POST',
          headers: { Cookie: cookie },
        });
        assert.equal(badEncoding.status, 400);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unknown API routes return JSON 404s and health responds', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), seedNow: SEED_NOW, rateLimit: false },
      async ({ base }) => {
        const health = await fetch(`${base}/api/health`);
        assert.equal(health.status, 200);
        assert.deepEqual(await health.json(), { ok: true });
        assert.equal(health.headers.get('x-frame-options'), 'SAMEORIGIN');
        assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

        const missing = await fetch(`${base}/api/does-not-exist`);
        assert.equal(missing.status, 404);
        assert.match(missing.headers.get('content-type'), /application\/json/);
        assert.equal(typeof (await missing.json()).error, 'string');
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/*  Rate limiting                                                      */
/* ------------------------------------------------------------------ */

test('creation is rate limited after twelve attempts in ten minutes', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: true },
      async ({ base }) => {
        const cookie = await signupAndCookie(base, { email: 'limited@test.local' });
        for (let i = 0; i < 12; i += 1) {
          const res = await fetch(`${base}/api/resolutions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify(VALID_PROMISE),
          });
          // First attempt lands; later ones hit the one-per-account rule,
          // but each still counts against the creation rate limit.
          assert.equal(res.status, i === 0 ? 201 : 409, `attempt ${i + 1}`);
        }

        const blocked = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify(VALID_PROMISE),
        });
        assert.equal(blocked.status, 429);
        assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
        assert.equal(typeof (await blocked.json()).error, 'string');

        // A different account still gets through.
        const otherCookie = await signupAndCookie(base, { email: 'other@test.local' });
        const otherVisitor = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: otherCookie },
          body: JSON.stringify(VALID_PROMISE),
        });
        assert.equal(otherVisitor.status, 201);

        const wall = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();
        assert.equal(wall.total, 2, 'one promise per account, from two accounts');
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/*  Authentication, moderation and admin                               */
/* ------------------------------------------------------------------ */

test('auth: wrong password is rejected and the correct one signs in', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: false },
      async ({ base }) => {
        const cookie = await signupAndCookie(base, {
          email: 'walker@test.local',
          displayName: 'Lane Walker',
        });

        const wrong = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'walker@test.local', password: 'wrong-password' }),
        });
        assert.equal(wrong.status, 401);

        const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
        assert.equal(me.status, 200);
        const meBody = await me.json();
        assert.equal(meBody.user.displayName, 'Lane Walker');
        assert.equal(meBody.user.hasResolution, false);

        const right = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'walker@test.local', password: 'password123' }),
        });
        assert.equal(right.status, 200);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auth: profane and impersonating display names are rejected at signup', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: false },
      async ({ base }) => {
        for (const badName of ['fuck', 'Piyush Admin', 'site support']) {
          const res = await fetch(`${base}/api/auth/signup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: `bad-${Math.random().toString(36).slice(2)}@test.local`,
              password: 'password123',
              displayName: badName,
            }),
          });
          assert.equal(res.status, 422, `"${badName}" should be rejected`);
          const body = await res.json();
          assert.ok(body.errors?.name, 'a friendly name error should be returned');
        }

        const good = await fetch(`${base}/api/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'harmless@test.local',
            password: 'password123',
            displayName: 'Cool Fox',
          }),
        });
        assert.equal(good.status, 201, 'harmless creative names pass');
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolutions: profanity is rejected and only one per account is allowed', async () => {
  const dir = makeTempDir();
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: false },
      async ({ base }) => {
        const cookie = await signupAndCookie(base, { email: 'one@test.local' });
        const post = (text) =>
          fetch(`${base}/api/resolutions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ name: 'Test Pilot', celebration: 'cozy', text }),
          });

        const profane = await post('I will fucking win everything this year, watch me.');
        assert.equal(profane.status, 422);
        assert.ok((await profane.json()).errors?.text);

        const clean = await post('Call home every Sunday and really listen.');
        assert.equal(clean.status, 201);

        const duplicate = await post('A second promise trying to sneak in here.');
        assert.equal(duplicate.status, 409);

        const wall = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();
        assert.equal(wall.total, 1);
        assert.equal(wall.resolutions[0].userId !== undefined, true);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('admin: allowlist gates the panel, bans block login, settings pause submissions', async () => {
  const dir = makeTempDir();
  const previousAdminEmails = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = 'owner@test.local';
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: false },
      async ({ base }) => {
        const ownerCookie = await signupAndCookie(base, {
          email: 'owner@test.local',
          displayName: 'Piyush',
        });
        const guestCookie = await signupAndCookie(base, {
          email: 'guest@test.local',
          displayName: 'Guest',
        });

        const forbidden = await fetch(`${base}/api/admin/overview`, {
          headers: { Cookie: guestCookie },
        });
        assert.equal(forbidden.status, 403, 'normal users can never reach admin data');

        const overview = await fetch(`${base}/api/admin/overview`, {
          headers: { Cookie: ownerCookie },
        });
        assert.equal(overview.status, 200);
        const overviewBody = await overview.json();
        assert.equal(overviewBody.totalUsers, 2);

        // Pause submissions from the panel, then prove the backend enforces it.
        const paused = await fetch(`${base}/api/admin/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ submissionsEnabled: false }),
        });
        assert.equal(paused.status, 200);

        const blockedPost = await fetch(`${base}/api/resolutions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
          body: JSON.stringify(VALID_PROMISE),
        });
        assert.equal(blockedPost.status, 503);

        await fetch(`${base}/api/admin/settings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ submissionsEnabled: true }),
        });

        // Ban the guest: login must now be refused, then unban restores it.
        const users = await (
          await fetch(`${base}/api/admin/users`, { headers: { Cookie: ownerCookie } })
        ).json();
        const guest = users.find((user) => user.email === 'guest@test.local');
        assert.ok(guest);

        const banned = await fetch(`${base}/api/admin/users/${guest.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ status: 'banned', reason: 'test ban' }),
        });
        assert.equal(banned.status, 200);

        const bannedLogin = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'guest@test.local', password: 'password123' }),
        });
        assert.equal(bannedLogin.status, 403);

        const unbanned = await fetch(`${base}/api/admin/users/${guest.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
          body: JSON.stringify({ status: 'active', reason: 'test unban' }),
        });
        assert.equal(unbanned.status, 200);

        const restoredLogin = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'guest@test.local', password: 'password123' }),
        });
        assert.equal(restoredLogin.status, 200);

        const audit = await (
          await fetch(`${base}/api/admin/audit`, { headers: { Cookie: ownerCookie } })
        ).json();
        assert.ok(Array.isArray(audit));
        assert.ok(audit.some((entry) => entry.action === 'account_banned'));
        assert.ok(audit.some((entry) => entry.action === 'account_unbanned'));
      },
    );
  } finally {
    if (previousAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = previousAdminEmails;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('admin: owner password login grants dashboard access, wrong password does not', async () => {
  const dir = makeTempDir();
  const previous = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = 'test-admin-pass-9';
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: false },
      async ({ base }) => {
        const wrong = await fetch(`${base}/api/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'not-the-password' }),
        });
        assert.equal(wrong.status, 401);

        const right = await fetch(`${base}/api/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'test-admin-pass-9' }),
        });
        assert.equal(right.status, 200);
        const cookie = (right.headers.get('set-cookie') || '').split(';')[0];
        assert.ok(cookie.startsWith('ml_admin='), 'admin session cookie should be set');

        const overview = await fetch(`${base}/api/admin/overview`, {
          headers: { Cookie: cookie },
        });
        assert.equal(overview.status, 200, 'admin cookie alone opens the dashboard API');
        assert.ok(
          (right.headers.get('set-cookie') || '').includes('Max-Age=1800'),
          'admin password session should be short-lived (30 minutes)',
        );

        const me = await fetch(`${base}/api/admin/me`, { headers: { Cookie: cookie } });
        assert.equal(me.status, 200);
        const meBody = await me.json();
        assert.equal(meBody.isAdmin, true);
        assert.equal(meBody.authMethod, 'password');

        const refreshed = await fetch(`${base}/api/admin/refresh`, {
          method: 'POST',
          headers: { Cookie: cookie },
        });
        assert.equal(refreshed.status, 200, 'open-panel refresh slides the session');
        const refreshDenied = await fetch(`${base}/api/admin/refresh`, { method: 'POST' });
        assert.equal(refreshDenied.status, 401);

        const logout = await fetch(`${base}/api/admin/logout`, {
          method: 'POST',
          headers: { Cookie: cookie },
        });
        assert.equal(logout.status, 200);

        // Simulated restart: a fresh server instance (same env) still
        // accepts the cookie issued before the restart.
        await withServer(
          { dataFile: join(dir, 'resolutions.json'), rateLimit: false },
          async ({ base: restartedBase }) => {
            const afterRestart = await fetch(`${restartedBase}/api/admin/overview`, {
              headers: { Cookie: cookie },
            });
            assert.equal(afterRestart.status, 200, 'admin session survives a server restart');
          },
        );
      },
    );
  } finally {
    if (previous === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('admin: patching a resolution heals a cold instance cache via DB lookup', async () => {
  const dir = makeTempDir();
  const previous = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = 'test-admin-pass-9';
  const rows = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Cold Cache',
      celebration: 'cozy',
      text: 'Original text from another instance.',
      cheers: 3,
      created_at: '2026-12-24T00:00:00.000Z',
      user_id: 'user-1',
      status: 'published',
      locked: true,
    },
  ];
  const fakeSupabase = {
    async list() {
      return [];
    },
    async select(table, query = '') {
      if (table !== 'resolutions') return [];
      const match = String(query).match(/id=eq\.([^&]+)/);
      const id = match ? decodeURIComponent(match[1]) : null;
      return rows.filter((row) => !id || row.id === id).map((row) => ({ ...row }));
    },
    async insert() {},
    async insertRow() {},
    async patchRow(_table, matchQuery, patch) {
      const match = String(matchQuery).match(/eq\.([^&]+)/);
      const id = match ? decodeURIComponent(match[1]) : null;
      const row = rows.find((entry) => entry.id === id);
      if (row) Object.assign(row, patch);
    },
    async upsertRow() {},
    async setCheers() {},
  };
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: false, supabase: fakeSupabase },
      async ({ base }) => {
        const login = await fetch(`${base}/api/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'test-admin-pass-9' }),
        });
        assert.equal(login.status, 200);
        const cookie = (login.headers.get('set-cookie') || '').split(';')[0];

        const patched = await fetch(
          `${base}/api/admin/resolutions/11111111-1111-4111-8111-111111111111`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ text: 'Corrected from a cold instance.', reason: 'cache heal test' }),
          },
        );
        assert.equal(patched.status, 200, 'cold instance should heal via DB lookup, not 404');
        const body = await patched.json();
        assert.equal(body.resolution.text, 'Corrected from a cold instance.');
        assert.equal(rows[0].text, 'Corrected from a cold instance.');
      },
    );
  } finally {
    if (previous === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('wall reads heal stale instance caches (fresh DB read per GET)', async () => {
  const dir = makeTempDir();
  const dbRows = [];
  const fakeSupabase = {
    async list() {
      return dbRows.map((row) => ({ ...row }));
    },
    async select() {
      return [];
    },
    async insert(item) {
      dbRows.push({ ...item });
    },
    async insertRow() {},
    async patchRow() {},
    async upsertRow() {},
    async setCheers() {},
  };
  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), rateLimit: false, supabase: fakeSupabase },
      async ({ base }) => {
        const cookie = await signupAndCookie(base, { email: 'fresh@test.local' });
        const before = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();
        assert.equal(before.total, 0);

        // Another warm instance inserts straight into the shared database.
        dbRows.push({
          id: '22222222-2222-4222-8222-222222222222',
          name: 'Other Instance',
          celebration: 'cozy',
          text: 'Inserted elsewhere, visible here now.',
          cheers: 0,
          createdAt: '2026-12-27T00:00:00.000Z',
          userId: 'someone-else',
          status: 'published',
          locked: true,
        });

        const after = await (
          await fetch(`${base}/api/resolutions`, { headers: { Cookie: cookie } })
        ).json();
        assert.equal(after.total, 1, 'stale instance must re-read the database on GET');
        assert.equal(after.resolutions[0].name, 'Other Instance');
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/*  Static hosting                                                     */
/* ------------------------------------------------------------------ */

test('the server hosts the built site with fallbacks, gzip and safe paths', async () => {
  const dir = makeTempDir();
  const distDir = join(dir, 'dist');
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  const indexHtml = '<!doctype html><title>Midnight Lane test</title><div id="root"></div>';
  const appJs = 'console.log("let it snow");\n'.repeat(80);
  writeFileSync(join(distDir, 'index.html'), indexHtml, 'utf8');
  writeFileSync(join(distDir, 'assets', 'app.js'), appJs, 'utf8');

  try {
    await withServer(
      { dataFile: join(dir, 'resolutions.json'), distDir, seedNow: SEED_NOW, rateLimit: false },
      async ({ port }) => {
        // Root document
        const root = await rawRequest(port, '/');
        assert.equal(root.status, 200);
        assert.match(root.headers['content-type'], /text\/html/);
        assert.equal(root.headers['cache-control'], 'no-cache');
        assert.equal(root.headers['x-content-type-options'], 'nosniff');
        assert.equal(root.body.toString('utf8'), indexHtml);

        // Client-side route falls back to the app shell
        const fallback = await rawRequest(port, '/some/deep/route?ref=abc');
        assert.equal(fallback.status, 200);
        assert.equal(fallback.body.toString('utf8'), indexHtml);

        // Hashed/static asset with gzip
        const gzipped = await rawRequest(port, '/assets/app.js', {
          headers: { 'Accept-Encoding': 'gzip, deflate' },
        });
        assert.equal(gzipped.status, 200);
        assert.equal(gzipped.headers['content-encoding'], 'gzip');
        assert.equal(gzipped.headers['cache-control'], 'public, max-age=31536000, immutable');
        assert.equal(gunzipSync(gzipped.body).toString('utf8'), appJs);

        // Without gzip the raw file is served
        const plain = await rawRequest(port, '/assets/app.js');
        assert.equal(plain.status, 200);
        assert.equal(plain.headers['content-encoding'], undefined);
        assert.equal(plain.body.toString('utf8'), appJs);

        // HEAD returns headers but no body
        const head = await rawRequest(port, '/assets/app.js', { method: 'HEAD' });
        assert.equal(head.status, 200);
        assert.equal(head.body.length, 0);
        assert.equal(Number(head.headers['content-length']), Buffer.byteLength(appJs));

        // Missing assets do not fall back to HTML
        const missingAsset = await rawRequest(port, '/assets/nope.js');
        assert.equal(missingAsset.status, 404);

        // Path traversal is refused
        const traversal = await rawRequest(port, '/..%2f..%2fpackage.json');
        assert.equal(traversal.status, 403);

        // Unsupported methods on static files
        const post = await rawRequest(port, '/', { method: 'POST' });
        assert.equal(post.status, 405);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
