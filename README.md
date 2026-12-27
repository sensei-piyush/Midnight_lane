# Midnight Lane

A scrollable, cinematic New Year's website. You arrive on a snowy lane at dusk, scroll forward
along it while the year's story unfolds chapter by chapter, arrive at **Happy New Year**, leave one
resolution, and then see it hanging — with everyone else's — on a shared **Wall of Promises**.

The upcoming year is computed from the visitor's clock, so the site quietly rolls over each
season (in December it looks ahead to next year; from January on it celebrates the year it is in).

---

## Quick start

Requires **Node.js 20.19 or newer**.

```bash
npm install

# Development: Vite at http://localhost:5173, API at http://localhost:8787
npm run dev

# Production: type-check, build, then serve app + API from one port
npm run build
npm start            # http://localhost:8787   (set PORT to change)
```

| Script          | What it does                                                       |
| --------------- | ------------------------------------------------------------------ |
| `npm run dev`   | Runs the Node API (`server.mjs --api-only`) and Vite with `/api` proxied |
| `npm run build` | `tsc --noEmit` followed by `vite build` into `dist/`               |
| `npm start`     | Serves the built site **and** the API from `server.mjs`            |
| `npm test`      | Runs the Node test suite (`tests/*.test.mjs`)                      |
| `npm run preview` | Vite preview only (no API — exercises the local fallback)        |

Environment variables (see **`.env.example`** — copy it to `.env` for local values):

- `PORT` — port for `npm start` (default `8787`) and for Vite in dev (default `5173`).
- `API_PORT` — port for the API process spawned by `npm run dev` (default `8787`).
- `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` — Supabase connection settings.
  The server reads `.env` automatically (`server.mjs` ships a tiny loader;
  shell/hosting variables take precedence) and Vite exposes the
  `VITE_`-prefixed pair to the browser. When `SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY` are both set, the server stores every promise in
  Supabase Postgres (`public.resolutions` — see `supabase/schema.sql`); otherwise
  promises keep living in `data/resolutions.json`.
  The service-role key is server-only: never rename it with a `VITE_` prefix.

Accounts are protected by server-side validation, moderation, rate limits
(12 submission attempts / 10 min, 120 flames / 10 min, 20 auth attempts / 10 min).
See **Accounts, moderation & the Admin Panel** below.

If `npm run dev -- --open` is used, the browser opens automatically.

---

## What's on the page

1. **Intro curtain** — a brief title card that lifts after load (skipped for reduced-motion users).
2. **The lane (`#journey`)** — a sticky, scroll-driven 3D winter lane (Three.js): snow-dusted pines,
   warm lanterns, cabins, distant mountains and falling snow. Scrolling moves the camera forward
   while chapters fade through: the last night of the year, the people around you, what you are
   carrying, and finally the arrival — **Happy New Year** — where fireworks light the sky. A progress
   meter reports how far along the lane you are.
3. **The promise (`#promise`)** — a short, validating form: your name, how you're ringing in the new
   year (five choices with their own accent colours and glyphs), and one resolution (8–180
   characters). A live countdown to January 1 and a peek at who else has already pinned a promise
   sit alongside it.
4. **The wall of promises (`#wall`)** — members only (sign-in required to view): every promise is shown as a card with the author's name,
   celebration style and words. Filter by celebration or by "Mine", light a flame (cheer) on a
   promise, load more, and see your freshly submitted promise highlighted and scrolled into view.
   Cards persist across reloads — your own entries and flames are marked "Yours"/lit for you.
5. **Header, section rail, ambient sound** — anchor navigation with scroll-spy, a right-hand section
   rail, and an optional generative Web Audio wind/hum toggle. No audio files are loaded.
6. **Footer** — a quiet sign-off with the season label.

Everything is responsive down to small phones, with visible focus states and a full
`prefers-reduced-motion` path (static scene, no fireworks, no autoplay animations).

---

## Shared persistence

The wall starts **empty** — no demo promises are shipped. The first visitor to leave a
promise becomes the first light on the wall, and everyone after them sees it.

Promises are stored on the server so every visitor sees the same wall:

- **Supabase (recommended):** when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set in
  `.env`, the server stores promises in the Postgres table `public.resolutions` (create it by
  running [`supabase/schema.sql`](supabase/schema.sql) once in the Supabase SQL Editor). Someone
  leaves a resolution → it is inserted into Supabase → every visitor's browser reads it back, so
  the whole wall stays in sync for everyone. This is the right choice for a public deployment.
- **Local JSON fallback:** without those keys, promises are stored on the server in
  **`data/resolutions.json`** (ignored by git) — same shared-wall behaviour on a single machine.
  Writes are **atomic** (temp file + rename); a corrupt file is renamed to
  `resolutions.json.corrupt-<timestamp>` and the wall starts empty rather than crashing.
- New promises appear first (newest first ordering).

### Offline / static-hosting fallback

If the API is unreachable (static hosting, `vite preview`, offline, or a `404`/`502`/`503` from
`/api`), the frontend automatically falls back to a **local wall** kept in `localStorage`
(`midnight-lane:wall:v2`), which also starts empty. Submissions and cheers then persist on
that device only, and the UI tells the visitor their promise is saved locally. Your own promise IDs
and cheered IDs are kept under `midnight-lane:mine:v1` and `midnight-lane:cheered:v1`.

---

## Accounts, moderation & the Admin Panel

- **Browsing is free.** The cinematic lane (journey + Happy New Year) needs no account.
- **Sign-in gates the wall and posting.** Reading other people's resolutions, posting your
  own, and cheering all require an account (`GET/POST /api/resolutions` and cheer return
  `401` signed-out). Visitors see a "lit for members" wall and a sign-in prompt on the form.
- **Providers:** email/password always works. **Google** appears automatically when Supabase
  is configured. Sign-in uses server-side **PKCE**: the browser starts at
  `GET /api/auth/google` (verifier parked in an httpOnly cookie), Google returns to the app
  with `?code=`, and the server exchanges it for a session cookie. Legacy hash-token returns
  are also accepted. **Supabase dashboard must allowlist the redirect origins** under
  Authentication → URL Configuration, e.g. `http://localhost:5173/**` (dev) and
  `http://localhost:8787/**` (built server) — without that, Supabase falls back to the Site
  URL and the code never reaches the app. Without Supabase keys the server falls back to
  built-in local accounts (scrypt-hashed passwords + hashed session tokens in
  `data/users.json`), so the full system works on a single machine today and moves to
  Supabase Auth + Postgres by setting `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
  `SUPABASE_SERVICE_ROLE_KEY` (and running `supabase/schema.sql`).
- **Identity:** the email is private (never shown to visitors); the public **display name**
  is chosen by the user (not forced from their Google profile) and validated **on the
  server** — profanity, sexual/hate content, threats, spam, symbol spam, and impersonating
  the owner/site team are rejected with friendly, correctable messages.
- **One resolution per account, permanently locked.** Enforced by a partial unique index in
  Postgres (and server checks locally). Content is moderated server-side before acceptance;
  clean submissions publish immediately in `auto` mode or wait as `pending` in `review` mode
  (Admin Panel → Settings). Owners can still correct/remove anything — originals are
  preserved in the audit history.
- **Admin Panel at `/admin`** (public footer link; "Owner Access Only — reserved for
  Piyush"). Only accounts whose email/ID is in the server-side `ADMIN_EMAILS` /
  `ADMIN_USER_IDS` allowlist get in — checked on every admin API call, never from the
  browser. The gate also accepts the server-side `ADMIN_PASSWORD` (rate-limited,
  exchanged for a signed httpOnly session cookie). That password session lasts
  30 minutes, slides only while the panel stays open, and every fresh visit
  to `/admin` starts at the gate — neither a remembered account session nor
  the password cookie auto-enters; entry always happens in that page load.
  Dashboard: overview stats, user management (search by email/name/ID, warn,
  restrict, ban/unban, rename, moderation history), resolution management (search, correct,
  remove, approve/reject, lock), moderation queues, full activity/audit log, and settings
  (submissions on/off, moderation mode, filter toggle). Banned accounts cannot sign in;
  restricted accounts cannot post or cheer.

---

## API

All responses are JSON with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.

| Method | Path                            | Description |
| ------ | ------------------------------- | ----------- |
| `GET`  | `/api/health`                   | `{ "ok": true }` |
| `GET`  | `/api/resolutions`              | The whole wall: `{ resolutions, total, totalCheers, year, storage }` |
| `POST` | `/api/resolutions`              | Create a promise. Body `{ name, celebration, text }`. `201 { resolution }` |
| `POST` | `/api/resolutions/:id/cheer`    | Light a flame. `200 { resolution }`; `404` if the id is unknown |

Example:

```bash
curl -X POST http://localhost:8787/api/resolutions \
  -H "Content-Type: application/json" \
  -d '{"name":"Aanya","celebration":"cozy","text":"Call home every Sunday and really listen."}'

curl -X POST http://localhost:8787/api/resolutions/<id>/cheer
```

A resolution object looks like:

```json
{
  "id": "1c9e…",
  "name": "Aanya",
  "celebration": "cozy",
  "text": "Call home every Sunday and really listen.",
  "cheers": 32,
  "createdAt": "2026-12-22T15:47:30.484Z"
}
```

### Validation & limits

Shared between client and server in `shared/wall-data.mjs`, so the form and the API agree:

- `name` — required, 1–28 characters after whitespace collapsing; single line.
- `celebration` — one of `cozy`, `friends`, `family`, `out`, `quiet`.
- `text` — required, 8–180 characters; newlines preserved, runs of blank lines collapsed, control
  characters stripped. Lengths are counted by **code point**, so emoji count as one character.
- Invalid submissions return `422` with `{ error, errors: { name?, celebration?, text? } }`.
  Malformed JSON returns `400`, and bodies over 16 KB return `413`.
- In-memory rate limits per client: **12 new promises** and **120 cheers** per 10 minutes; over the
  limit returns `429` with `Retry-After`. (Disable via `createMidnightServer({ rateLimit: false })`
  in tests.)

The server never executes or evaluates input; all rendering is escaped by React. Static file
serving blocks path traversal, sends `404` for missing assets (never the HTML shell), falls back to
`index.html` for client-side routes, and gzips text assets.

---

## Project structure

```text
.
├─ server.mjs                  Node HTTP server: API, store, static hosting
├─ scripts/dev.mjs             Dev orchestrator: API process + Vite
├─ shared/wall-data.mjs        Celebrations, validation, season year (browser + server)
├─ data/resolutions.json       Created at runtime (git-ignored)
├─ tests/
│  ├─ wall-data.test.mjs       Validation, year logic, empty-wall guarantee
│  └─ server.test.mjs          Store, API, rate limits, static hosting
└─ src/
   ├─ main.tsx                 Entry; imports the four stylesheets
   ├─ App.tsx                  Composition, scroll-spy, toast, highlight state
   ├─ components/
   │  ├─ LaneScene.tsx         Three.js lane, bloom, snow, scroll camera
   │  ├─ Journey.tsx           Sticky scroll story + chapter typography
   │  ├─ LanePoster.tsx        Procedural SVG poster shown while/if WebGL is unavailable
   │  ├─ PromiseSection.tsx    The promise form + countdown + tenets
   │  ├─ ResolutionWall.tsx    Filters, cards, skeletons, empty/error states
   │  ├─ PromiseCard.tsx       One promise + cheer button
   │  ├─ Snowfall.tsx          Lightweight 2D canvas snowfall overlay
   │  ├─ Fireworks.tsx         Arrival celebration canvas
   │  ├─ IntroCurtain.tsx, SiteHeader.tsx, SectionRail.tsx, SiteFooter.tsx, Reveal.tsx, Icons.tsx
   ├─ hooks/                   useWall (data + my/cheered ids), useAmbientSound
   ├─ lib/                     api (fetch + local fallback), celebrations, format, storage, types
   └─ styles/                  base.css, journey.css, promise.css, wall.css
```

### Design notes

- **Palette**: deep midnight navy, snow blue and champagne gold, with a per-celebration accent
  carried through chips, card hairlines, avatars and glows.
- **Type**: *Instrument Serif* for display (italic gold gradient emphasis) and *Manrope* for body,
  both bundled locally via `@fontsource` — no external font or image requests at runtime.
- **Visuals are procedural**: the 3D lane is built in code (no model/texture assets), the poster is
  an inline SVG, snow and fireworks are canvases, and grain is an inline SVG data URI.
- **Performance**: WebGL rendering pauses when the lane is off-screen, device pixel ratio is capped
  by a pixel budget, the snow particle count adapts to viewport width, and the renderer falls back
  to the poster if WebGL fails.

### Making it yours

- **Year & countdown** — `getSeasonYear()` in `shared/wall-data.mjs` (mirrored in the client bundle).
- **Celebration options** — edit `CELEBRATIONS` in `shared/wall-data.mjs`; update the glyph map in
  `src/components/Icons.tsx` if you add new glyph names.
- **Story copy** — chapters live in `src/components/Journey.tsx`; the form copy and tenets in
  `src/components/PromiseSection.tsx`.
- **Scene mood** — lighting, fog, bloom and camera keyframes are at the top of
  `src/components/LaneScene.tsx`.
- **Storage location** — by default the server uses `data/resolutions.json`; set
  `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` in `.env` to store promises in Supabase
  Postgres instead (see `supabase/schema.sql`). You can also pass `{ dataFile }` /
  `{ supabase }` to `createMidnightServer()` / `ResolutionStore` when embedding the server.

---

## Deploying on Vercel

The repo is Vercel-ready: a static Vite build plus one serverless function
(`api/index.mjs`) wrapping the same Node handler used locally. `vercel.json` wires the
build, `/api/*` rewrites, and the `/admin` SPA route.

1. Push the repo to GitHub (`.env` is gitignored — it must never be committed).
2. In the Vercel dashboard: **Add New → Project** → import the repo (framework preset
   **Vite** is auto-detected from `vercel.json`). Deploy.
3. **Project Settings → Environment Variables** (Production): add the same values as
   your local `.env`:
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` — **required for
     persistence**: serverless filesystems are ephemeral, so without Supabase the API
     runs in-memory only and loses data on cold starts.
   - `ADMIN_EMAILS` (your owner email), `ADMIN_PASSWORD`, optional `ADMIN_SESSION_SECRET`.
4. Run `supabase/schema.sql` once in the Supabase SQL Editor (tables must exist).
5. Supabase → Authentication → URL Configuration: add your production redirect URL
   (`https://<your-domain>/**`) so Google sign-in can return. The Google Cloud redirect
   URI stays the Supabase callback (`https://<project>.supabase.co/auth/v1/callback`).

Local `npm start` / `npm run dev` workflows are unchanged.

---

## Testing

```bash
npm test
```

The suite uses Node's built-in test runner and covers input normalisation and limits, season-year
rollover, the empty-wall guarantee, store persistence/corruption recovery, every API route, rate
limiting, and static-file behaviour (fallback routing, gzip, HEAD, traversal protection, 404/405).
