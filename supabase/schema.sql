-- TypingKarle cloud schema (Supabase / Postgres)
-- Tables, Row Level Security and RPCs used by the TypingKarle app for
-- Google sign-in profiles, typing progress, preferences and sessions.
--
-- Apply with: psql "$SUPABASE_DB_URL" -f supabase/schema.sql
-- or run it in Supabase Dashboard -> SQL Editor.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.tk_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- tw_users : one row per signed-in user (profile + plan fields)
-- ---------------------------------------------------------------------------

create table if not exists public.tw_users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  name text,
  mobile text,
  exam_names jsonb not null default '[]'::jsonb,
  state text,
  district text,
  coaching text,
  gender text,
  category text,
  dob date,
  profile_completed boolean not null default false,
  avatar_url text,
  has_password boolean not null default false,
  referral_code text,
  referred_by uuid,
  referral_count integer not null default 0,
  has_free_month boolean not null default false,
  subscription_status text not null default 'free',
  subscription_ends_at timestamptz,
  trial_expires_at timestamptz,
  web_ends_at timestamptz,
  software_ends_at timestamptz,
  efficiency_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tw_users_email_idx on public.tw_users (lower(email));
create index if not exists tw_users_referral_code_idx on public.tw_users (referral_code);

drop trigger if exists tw_users_set_updated_at on public.tw_users;
create trigger tw_users_set_updated_at
  before update on public.tw_users
  for each row execute function public.tk_set_updated_at();

-- Fill the display name from Google / email metadata when the client only
-- sends id, email and referral_code on first sign-in.
create or replace function public.tw_users_fill_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  meta jsonb;
  auth_email text;
begin
  select u.raw_user_meta_data, u.email
    into meta, auth_email
    from auth.users u
   where u.id = new.id;

  if new.email is null then
    new.email := auth_email;
  end if;

  if new.name is null or btrim(new.name) = '' then
    new.name := nullif(btrim(coalesce(
      meta ->> 'full_name',
      meta ->> 'name',
      split_part(coalesce(new.email, auth_email, ''), '@', 1)
    )), '');
  end if;

  return new;
end;
$$;

drop trigger if exists tw_users_fill_from_auth on public.tw_users;
create trigger tw_users_fill_from_auth
  before insert on public.tw_users
  for each row execute function public.tw_users_fill_from_auth();

alter table public.tw_users enable row level security;

drop policy if exists "tw_users_select_own" on public.tw_users;
create policy "tw_users_select_own" on public.tw_users
  for select to authenticated
  using (auth.uid() = id);

drop policy if exists "tw_users_insert_own" on public.tw_users;
create policy "tw_users_insert_own" on public.tw_users
  for insert to authenticated
  with check (auth.uid() = id);

drop policy if exists "tw_users_update_own" on public.tw_users;
create policy "tw_users_update_own" on public.tw_users
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ---------------------------------------------------------------------------
-- typing_attempts : every finished typing test / practice (My Progress)
-- ---------------------------------------------------------------------------

create table if not exists public.typing_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_attempt_id text unique,
  created_at timestamptz not null default now(),
  exam_slug text,
  exam_name text,
  mode text,
  language text,
  layout_id text,
  scoring_system text,
  passage_source text,
  passage_ref text,
  passage_label text,
  passage_no integer,
  passage_hash text,
  duration_sec integer,
  time_taken_sec numeric,
  keystrokes_given integer,
  gross_keystrokes integer,
  net_keystrokes integer,
  backspace_count integer,
  total_words integer,
  correct_words integer,
  wrong_words integer,
  omitted_words integer,
  extra_words integer,
  char_errors integer,
  gross_wpm numeric,
  net_wpm numeric,
  accuracy numeric,
  marks numeric,
  max_marks numeric,
  qualified boolean,
  mistakes jsonb,
  score_inputs jsonb,
  platform text,
  institute_device_id text,
  app_version text
);

create index if not exists typing_attempts_user_created_idx
  on public.typing_attempts (user_id, created_at desc);
create index if not exists typing_attempts_user_exam_idx
  on public.typing_attempts (user_id, exam_slug, created_at desc);

alter table public.typing_attempts enable row level security;

drop policy if exists "typing_attempts_select_own" on public.typing_attempts;
create policy "typing_attempts_select_own" on public.typing_attempts
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "typing_attempts_insert_own" on public.typing_attempts;
create policy "typing_attempts_insert_own" on public.typing_attempts
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "typing_attempts_update_own" on public.typing_attempts;
create policy "typing_attempts_update_own" on public.typing_attempts
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "typing_attempts_delete_own" on public.typing_attempts;
create policy "typing_attempts_delete_own" on public.typing_attempts
  for delete to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- efficiency_attempts : Word / Excel efficiency practice scores
-- ---------------------------------------------------------------------------

create table if not exists public.efficiency_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  test_id text,
  app text,
  engine text,
  mode text,
  total numeric,
  max_total numeric,
  duration_sec integer,
  questions jsonb,
  created_at timestamptz not null default now()
);

create index if not exists efficiency_attempts_user_created_idx
  on public.efficiency_attempts (user_id, created_at desc);

alter table public.efficiency_attempts enable row level security;

drop policy if exists "efficiency_attempts_select_own" on public.efficiency_attempts;
create policy "efficiency_attempts_select_own" on public.efficiency_attempts
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "efficiency_attempts_insert_own" on public.efficiency_attempts;
create policy "efficiency_attempts_insert_own" on public.efficiency_attempts
  for insert to authenticated
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- user_prefs : per-user preferences (favourite exams, UI choices, ...)
-- ---------------------------------------------------------------------------

create table if not exists public.user_prefs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  value jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.user_prefs enable row level security;

drop policy if exists "user_prefs_select_own" on public.user_prefs;
create policy "user_prefs_select_own" on public.user_prefs
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_prefs_insert_own" on public.user_prefs;
create policy "user_prefs_insert_own" on public.user_prefs
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_prefs_update_own" on public.user_prefs;
create policy "user_prefs_update_own" on public.user_prefs
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_prefs_delete_own" on public.user_prefs;
create policy "user_prefs_delete_own" on public.user_prefs
  for delete to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Feedback / diagnostics (write-only from the app)
-- ---------------------------------------------------------------------------

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  mobile text,
  message text,
  screenshot_url text,
  app_version text,
  created_at timestamptz not null default now()
);

alter table public.feedback enable row level security;

drop policy if exists "feedback_insert_any" on public.feedback;
create policy "feedback_insert_any" on public.feedback
  for insert to anon, authenticated
  with check (true);

drop policy if exists "feedback_select_own" on public.feedback;
create policy "feedback_select_own" on public.feedback
  for select to authenticated
  using (auth.uid() = user_id);

create table if not exists public.app_diagnostics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  app text,
  area text,
  fault_code text,
  app_version text,
  meta jsonb,
  log_tail text,
  created_at timestamptz not null default now()
);

alter table public.app_diagnostics enable row level security;

drop policy if exists "app_diagnostics_insert_any" on public.app_diagnostics;
create policy "app_diagnostics_insert_any" on public.app_diagnostics
  for insert to anon, authenticated
  with check (true);

-- ---------------------------------------------------------------------------
-- Daily passages / monetization settings (public read-only content)
-- ---------------------------------------------------------------------------

create table if not exists public.daily_passages (
  id uuid primary key default gen_random_uuid(),
  passage_date date not null,
  language text not null,
  passage_index integer not null default 0,
  title text,
  topic text,
  content text,
  word_count integer,
  exercise_no integer,
  created_at timestamptz not null default now()
);

alter table public.daily_passages enable row level security;
drop policy if exists "daily_passages_read_all" on public.daily_passages;
create policy "daily_passages_read_all" on public.daily_passages
  for select to anon, authenticated using (true);

create table if not exists public.current_affairs_passages (
  id uuid primary key default gen_random_uuid(),
  passage_date date,
  language text,
  title text,
  content text,
  news_date date,
  passage_number integer,
  headline text,
  category text,
  hindi_passage text,
  english_passage text,
  source_url text,
  created_at timestamptz not null default now()
);

alter table public.current_affairs_passages add column if not exists news_date date;
alter table public.current_affairs_passages add column if not exists passage_number integer;
alter table public.current_affairs_passages add column if not exists headline text;
alter table public.current_affairs_passages add column if not exists category text;
alter table public.current_affairs_passages add column if not exists hindi_passage text;
alter table public.current_affairs_passages add column if not exists english_passage text;
alter table public.current_affairs_passages add column if not exists source_url text;

alter table public.current_affairs_passages enable row level security;
drop policy if exists "current_affairs_read_all" on public.current_affairs_passages;
create policy "current_affairs_read_all" on public.current_affairs_passages
  for select to anon, authenticated using (true);

-- One free daily passage unlock per user, per day (IST) and language.
create table if not exists public.daily_passage_claims (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  language text not null,
  passage_ref text not null,
  platform text,
  claimed_at timestamptz not null default now(),
  primary key (user_id, day, language)
);

alter table public.daily_passage_claims enable row level security;

drop policy if exists "daily_passage_claims_select_own" on public.daily_passage_claims;
create policy "daily_passage_claims_select_own" on public.daily_passage_claims
  for select to authenticated using (auth.uid() = user_id);

create table if not exists public.monetization_settings (
  id integer primary key,
  data jsonb not null default '{}'::jsonb
);

insert into public.monetization_settings (id, data)
values (1, '{}'::jsonb)
on conflict (id) do nothing;

alter table public.monetization_settings enable row level security;
drop policy if exists "monetization_settings_read_all" on public.monetization_settings;
create policy "monetization_settings_read_all" on public.monetization_settings
  for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- Live test board placeholders (public read-only, empty by default)
-- ---------------------------------------------------------------------------

create table if not exists public.live_leaderboard_public (
  attempt_id uuid primary key default gen_random_uuid(),
  session_id text,
  exam_slug text,
  window_end timestamptz,
  language text,
  candidate_key text,
  display_name text,
  district text,
  area text,
  category text,
  layout_id text,
  marks numeric,
  net_wpm numeric,
  gross_wpm numeric,
  accuracy numeric,
  words_typed integer,
  half_mistakes integer,
  full_mistakes integer,
  wrong_words integer,
  backspace_count integer,
  board_rank integer,
  submitted_at timestamptz default now(),
  status text default 'completed'
);

alter table public.live_leaderboard_public enable row level security;
drop policy if exists "live_leaderboard_public_read" on public.live_leaderboard_public;
create policy "live_leaderboard_public_read" on public.live_leaderboard_public
  for select to anon, authenticated using (true);

create table if not exists public.live_overall_public (
  id uuid primary key default gen_random_uuid(),
  exam_slug text,
  language text,
  board_rank integer,
  candidate_key text,
  display_name text,
  district text,
  category text,
  institute_name text,
  marks numeric,
  net_wpm numeric,
  accuracy numeric,
  tests_taken integer,
  total_marks numeric,
  hi_marks numeric,
  en_marks numeric,
  hi_net numeric,
  en_net numeric,
  hi_accuracy numeric,
  en_accuracy numeric,
  hi_backspaces integer,
  en_backspaces integer,
  submitted_at timestamptz
);

alter table public.live_overall_public enable row level security;
drop policy if exists "live_overall_public_read" on public.live_overall_public;
create policy "live_overall_public_read" on public.live_overall_public
  for select to anon, authenticated using (true);

create table if not exists public.live_overall_combined_public (
  id uuid primary key default gen_random_uuid(),
  exam_slug text,
  language text,
  board_rank integer,
  candidate_key text,
  display_name text,
  district text,
  category text,
  institute_name text,
  marks numeric,
  net_wpm numeric,
  accuracy numeric,
  tests_taken integer,
  total_marks numeric,
  hi_marks numeric,
  en_marks numeric,
  hi_net numeric,
  en_net numeric,
  hi_accuracy numeric,
  en_accuracy numeric,
  hi_backspaces integer,
  en_backspaces integer,
  submitted_at timestamptz
);

alter table public.live_overall_combined_public enable row level security;
drop policy if exists "live_overall_combined_public_read" on public.live_overall_combined_public;
create policy "live_overall_combined_public_read" on public.live_overall_combined_public
  for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- User sessions metadata (device/session management)
-- ---------------------------------------------------------------------------

create table if not exists public.user_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id text not null,
  device_hint text,
  platform text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, session_id)
);

alter table public.user_sessions enable row level security;

drop policy if exists "user_sessions_select_own" on public.user_sessions;
create policy "user_sessions_select_own" on public.user_sessions
  for select to authenticated using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- RPCs used by the app
-- ---------------------------------------------------------------------------

create or replace function public.ist_today()
returns date
language sql
stable
as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

create or replace function public.mark_password_set()
returns void
language sql
security definer
set search_path = public
as $$
  update public.tw_users
     set has_password = true
   where id = auth.uid();
$$;

create or replace function public.merge_pref_set(p_key text, p_values jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  existing jsonb;
  merged jsonb;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select value into existing
    from public.user_prefs
   where user_id = uid and key = p_key;

  if existing is not null and jsonb_typeof(existing) = 'array' and jsonb_typeof(p_values) = 'array' then
    select coalesce(jsonb_agg(distinct v), '[]'::jsonb)
      into merged
      from jsonb_array_elements(existing || p_values) as v;
  else
    merged := p_values;
  end if;

  insert into public.user_prefs (user_id, key, value, updated_at)
  values (uid, p_key, merged, now())
  on conflict (user_id, key)
  do update set value = excluded.value, updated_at = now();
end;
$$;

create or replace function public.redeem_promo_code(p_code text)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object('success', false, 'error', 'invalid_code');
$$;

create or replace function public.upsert_session(
  p_session_id text,
  p_device_hint text default null,
  p_platform text default null,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  insert into public.user_sessions (user_id, session_id, device_hint, platform, user_agent, last_seen_at, revoked_at)
  values (uid, p_session_id, p_device_hint, p_platform, p_user_agent, now(), null)
  on conflict (user_id, session_id)
  do update set
    device_hint = excluded.device_hint,
    platform = excluded.platform,
    user_agent = excluded.user_agent,
    last_seen_at = now(),
    revoked_at = null;
end;
$$;

create or replace function public.revoke_other_sessions(p_keep_session_id text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.user_sessions
     set revoked_at = now()
   where user_id = auth.uid()
     and session_id <> p_keep_session_id
     and revoked_at is null;
$$;

create or replace function public.end_own_session(p_session_id text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.user_sessions
     set revoked_at = now()
   where user_id = auth.uid()
     and session_id = p_session_id;
$$;

create or replace function public.claim_daily_passage(
  p_language text,
  p_passage_ref text,
  p_platform text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  d date;
  existing text;
begin
  if uid is null then
    return jsonb_build_object('error', 'not_signed_in');
  end if;

  d := public.ist_today();

  select c.passage_ref into existing
    from public.daily_passage_claims c
   where c.user_id = uid and c.day = d and c.language = p_language;

  if existing is not null then
    return jsonb_build_object('allowed', existing = p_passage_ref, 'claimed_ref', existing);
  end if;

  begin
    insert into public.daily_passage_claims (user_id, day, language, passage_ref, platform)
    values (uid, d, p_language, p_passage_ref, p_platform);
    return jsonb_build_object('allowed', true, 'claimed_ref', p_passage_ref);
  exception when unique_violation then
    select c.passage_ref into existing
      from public.daily_passage_claims c
     where c.user_id = uid and c.day = d and c.language = p_language;
    return jsonb_build_object('allowed', existing = p_passage_ref, 'claimed_ref', existing);
  end;
end;
$$;

create or replace function public.live_my_overall_position(p_exam text, p_language text)
returns jsonb
language sql
stable
as $$
  select null::jsonb;
$$;

-- ---------------------------------------------------------------------------
-- Grants (Supabase default roles)
-- ---------------------------------------------------------------------------

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on
  public.tw_users,
  public.typing_attempts,
  public.efficiency_attempts,
  public.user_prefs,
  public.feedback,
  public.app_diagnostics,
  public.user_sessions,
  public.daily_passage_claims
to authenticated;

grant select on
  public.daily_passages,
  public.current_affairs_passages,
  public.monetization_settings,
  public.live_leaderboard_public,
  public.live_overall_public,
  public.live_overall_combined_public
to anon, authenticated;

grant insert on public.feedback, public.app_diagnostics to anon;
grant all on all tables in schema public to service_role;

grant execute on function
  public.ist_today(),
  public.mark_password_set(),
  public.merge_pref_set(text, jsonb),
  public.redeem_promo_code(text),
  public.upsert_session(text, text, text, text),
  public.revoke_other_sessions(text),
  public.end_own_session(text),
  public.claim_daily_passage(text, text, text),
  public.live_my_overall_position(text, text)
to authenticated;

grant execute on function public.ist_today() to anon;
grant execute on function public.redeem_promo_code(text) to anon;

-- ---------------------------------------------------------------------------
-- Storage: public "avatars" bucket, each user writes only inside <uid>/
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

drop policy if exists "avatars_public_read" on storage.objects;
create policy "avatars_public_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'avatars');

drop policy if exists "avatars_insert_own_folder" on storage.objects;
create policy "avatars_insert_own_folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_update_own_folder" on storage.objects;
create policy "avatars_update_own_folder" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "avatars_delete_own_folder" on storage.objects;
create policy "avatars_delete_own_folder" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Feedback screenshots: public read, signed-in users may upload.
insert into storage.buckets (id, name, public)
values ('feedback-screenshots', 'feedback-screenshots', true)
on conflict (id) do update set public = true;

drop policy if exists "feedback_screenshots_public_read" on storage.objects;
create policy "feedback_screenshots_public_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'feedback-screenshots');

drop policy if exists "feedback_screenshots_insert_auth" on storage.objects;
create policy "feedback_screenshots_insert_auth" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'feedback-screenshots');
