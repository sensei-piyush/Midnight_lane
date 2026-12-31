-- Midnight Lane — Supabase schema (auth, profiles, resolutions, audit, settings)
-- Run this once in your Supabase project: SQL Editor → New query → Run.
-- Afterwards set SUPABASE_URL + SUPABASE_ANON_KEY + SUPABASE_SERVICE_ROLE_KEY
-- (and ADMIN_EMAILS with your own email) in .env, then restart the server.
--
-- The Node server talks to these tables with the service-role key (which
-- bypasses RLS). Browsers never query them directly, so profiles/audit/
-- settings intentionally have NO public policies: anon access stays denied.

-- ---------------------------------------------------------------------------
-- Profiles: one row per authenticated account (auth.users holds credentials)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  user_id uuid primary key,
  email text not null unique,
  display_name text not null default '',
  status text not null default 'active' check (status in ('active', 'restricted', 'banned')),
  warnings integer not null default 0,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz
);
alter table public.profiles add column if not exists display_name text not null default '';
alter table public.profiles add column if not exists status text not null default 'active';
alter table public.profiles add column if not exists warnings integer not null default 0;
alter table public.profiles add column if not exists last_activity_at timestamptz;

-- ---------------------------------------------------------------------------
-- Resolutions: one active (pending/published) resolution per account,
-- enforced by the partial unique index below.
-- ---------------------------------------------------------------------------
create table if not exists public.resolutions (
  id uuid primary key,
  user_id uuid,
  name text not null,
  celebration text not null,
  text text not null,
  cheers integer not null default 0,
  status text not null default 'published' check (status in ('published', 'pending', 'rejected', 'removed')),
  locked boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.resolutions add column if not exists user_id uuid;
alter table public.resolutions add column if not exists status text not null default 'published';
alter table public.resolutions add column if not exists locked boolean not null default true;
update public.resolutions set status = 'published' where status is null;

create unique index if not exists resolutions_one_active_per_user
  on public.resolutions (user_id)
  where user_id is not null and status in ('published', 'pending');

create index if not exists resolutions_created_at_idx
  on public.resolutions (created_at desc);
create index if not exists resolutions_status_idx
  on public.resolutions (status);

-- ---------------------------------------------------------------------------
-- Audit log: every submission, rejection and administrative action.
-- Original content is preserved inside `details` whenever an admin
-- modifies or removes a submission.
-- ---------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  target_user_id text,
  admin_id text,
  reason text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_at_idx
  on public.audit_logs (created_at desc);
create index if not exists audit_logs_target_idx
  on public.audit_logs (target_user_id);

-- ---------------------------------------------------------------------------
-- Site settings (key/value, managed from the Admin Panel)
-- ---------------------------------------------------------------------------
create table if not exists public.site_settings (
  key text primary key,
  value text not null
);
insert into public.site_settings (key, value) values
  ('submissions_enabled', 'true'),
  ('moderation_mode', 'auto'),
  ('profanity_filter', 'true')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.resolutions enable row level security;
alter table public.audit_logs enable row level security;
alter table public.site_settings enable row level security;

-- Analytics beacons (arrival/signin/submit/cheer/midnight), server-mediated.
create table if not exists public.analytics_events (
  id uuid primary key default gen_random_uuid(),
  event text not null,
  created_at timestamptz not null default now()
);
create index if not exists analytics_events_created_at_idx
  on public.analytics_events (created_at desc);
alter table public.analytics_events enable row level security;

-- Resolutions: the public may read published rows (the server mediates all
-- writes with the service-role key, which bypasses these policies).
drop policy if exists "Anyone can read published promises" on public.resolutions;
create policy "Anyone can read published promises"
  on public.resolutions for select
  using (status = 'published');

-- profiles / audit_logs / site_settings / analytics_events: intentionally no anon policies.
-- Only the service role (used exclusively by the Node server) can touch them,
-- so private emails and moderation history are never publicly exposed.