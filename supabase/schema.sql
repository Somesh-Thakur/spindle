-- Spindle accounts: one synced library document per user.
-- Paste this whole file into Supabase → SQL Editor → Run. Safe to run again.
--
-- The document is { section: { key: { at, v?, del? } } }. Every entry carries the
-- time it last changed, so two devices merge entry by entry (newest wins) and a
-- deletion on one device ("del") beats an older copy on another.

create table if not exists public.libraries (
  user_id uuid primary key references auth.users (id) on delete cascade,
  doc jsonb not null default '{}'::jsonb,
  device text,
  updated_at timestamptz not null default now()
);

alter table public.libraries enable row level security;

drop policy if exists "own library: read" on public.libraries;
create policy "own library: read" on public.libraries for select using (auth.uid() = user_id);
drop policy if exists "own library: insert" on public.libraries;
create policy "own library: insert" on public.libraries for insert with check (auth.uid() = user_id);
drop policy if exists "own library: update" on public.libraries;
create policy "own library: update" on public.libraries for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Merge two { key: entry } maps, keeping the newer entry for each key.
create or replace function public.merge_entries(a jsonb, b jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_object_agg(k,
    case when coalesce((b -> k ->> 'at')::bigint, -1) >= coalesce((a -> k ->> 'at')::bigint, -1) then b -> k else a -> k end
  ), '{}'::jsonb)
  from (
    select jsonb_object_keys(coalesce(a, '{}'::jsonb)) as k
    union
    select jsonb_object_keys(coalesce(b, '{}'::jsonb))
  ) keys
$$;

-- Merge two whole documents, section by section.
create or replace function public.merge_doc(a jsonb, b jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_object_agg(s, public.merge_entries(a -> s, b -> s)), '{}'::jsonb)
  from (
    select jsonb_object_keys(coalesce(a, '{}'::jsonb)) as s
    union
    select jsonb_object_keys(coalesce(b, '{}'::jsonb))
  ) sections
$$;

-- Fold a device's changes into the stored library atomically and return the result.
create or replace function public.sync_library(patch jsonb, device text) returns jsonb
language plpgsql security invoker as $$
declare
  result jsonb;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  -- Listening history has its own table now (below); older app versions still send it here.
  if patch ? 'plays' or patch ? 'ptracks' then
    perform public.add_plays(
      coalesce((select jsonb_agg(e -> 'v') from jsonb_each(patch -> 'plays') x (k, e) where e ? 'v'), '[]'::jsonb),
      coalesce((select jsonb_object_agg(k, e -> 'v') from jsonb_each(patch -> 'ptracks') x (k, e) where e ? 'v'), '{}'::jsonb)
    );
    patch := patch - 'plays' - 'ptracks';
  end if;
  insert into public.libraries as l (user_id, doc, device)
  values (auth.uid(), public.merge_doc('{}'::jsonb, patch), device)
  on conflict (user_id) do update
    set doc = public.merge_doc(l.doc, excluded.doc), device = excluded.device, updated_at = now()
  returning l.doc into result;
  return result;
end
$$;

grant execute on function public.sync_library(jsonb, text) to authenticated;

-- Tell other signed-in devices when the library changes.
do $$
begin
  alter publication supabase_realtime add table public.libraries;
exception when duplicate_object then null;
end
$$;

-- Let a signed-in listener delete their own account; their library goes with it (on delete cascade).
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end
$$;

revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;

-- ---------- Sharing ----------
-- A shared song, playlist or album: a public snapshot anyone with the link can open.
-- One link per item per owner, so sharing the same thing again keeps the same link.
create table if not exists public.shares (
  code text primary key,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  owner_name text,
  kind text not null check (kind in ('track', 'playlist', 'album')),
  item_key text not null,
  title text not null,
  subtitle text,
  image text,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner, kind, item_key)
);

alter table public.shares enable row level security;

drop policy if exists "shares: anyone with the link" on public.shares;
create policy "shares: anyone with the link" on public.shares for select using (true);
drop policy if exists "shares: owner inserts" on public.shares;
create policy "shares: owner inserts" on public.shares for insert with check (auth.uid() = owner);
drop policy if exists "shares: owner updates" on public.shares;
create policy "shares: owner updates" on public.shares for update using (auth.uid() = owner) with check (auth.uid() = owner);
drop policy if exists "shares: owner deletes" on public.shares;
create policy "shares: owner deletes" on public.shares for delete using (auth.uid() = owner);

-- Create or refresh the link for an item and return its code.
create or replace function public.share_item(
  p_kind text, p_item_key text, p_title text, p_subtitle text, p_image text, p_payload jsonb, p_owner_name text
) returns text
language plpgsql security invoker as $$
declare
  result text;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  insert into public.shares as s (code, owner, owner_name, kind, item_key, title, subtitle, image, payload)
  values (substr(replace(gen_random_uuid()::text, '-', ''), 1, 10), auth.uid(), p_owner_name, p_kind, p_item_key, p_title, p_subtitle, p_image, p_payload)
  on conflict (owner, kind, item_key) do update
    set title = excluded.title, subtitle = excluded.subtitle, image = excluded.image,
        payload = excluded.payload, owner_name = excluded.owner_name, updated_at = now()
  returning s.code into result;
  return result;
end
$$;

grant execute on function public.share_item(text, text, text, text, text, jsonb, text) to authenticated;

-- ---------- Hardening ----------
-- Fixed search paths, so a function can't be tricked into calling a look-alike object.
alter function public.merge_entries(jsonb, jsonb) set search_path = '';
alter function public.merge_doc(jsonb, jsonb) set search_path = '';
alter function public.sync_library(jsonb, text) set search_path = '';
alter function public.share_item(text, text, text, text, text, jsonb, text) set search_path = '';

-- Only signed-in listeners may call the write functions (they also check inside).
revoke execute on function public.sync_library(jsonb, text) from public, anon;
revoke execute on function public.share_item(text, text, text, text, text, jsonb, text) from public, anon;
revoke execute on function public.merge_entries(jsonb, jsonb) from public, anon;
revoke execute on function public.merge_doc(jsonb, jsonb) from public, anon;
grant execute on function public.sync_library(jsonb, text) to authenticated;
grant execute on function public.share_item(text, text, text, text, text, jsonb, text) to authenticated;

-- Visitors opening a shared link see what was shared, not who owns it internally.
revoke select on public.shares from anon;
grant select (code, kind, item_key, title, subtitle, image, payload, owner_name, created_at, updated_at) on public.shares to anon;

-- ---------- Crash reports ----------
-- The site adds a row when something breaks (src/lib/errors.ts). Signed-in
-- listeners can only add their own; nobody can read them from the site. Read
-- them in the Supabase dashboard: Table Editor → client_errors.
create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid() references auth.users on delete cascade,
  message text not null check (length(message) <= 500),
  stack text check (length(stack) <= 4000),
  url text check (length(url) <= 300),
  ua text check (length(ua) <= 300),
  release text check (length(release) <= 40)
);
create index if not exists client_errors_at on public.client_errors (at desc);
create index if not exists client_errors_user on public.client_errors (user_id, at desc);

alter table public.client_errors enable row level security;
drop policy if exists "add own reports" on public.client_errors;
create policy "add own reports" on public.client_errors for insert to authenticated with check (user_id = (select auth.uid()));

revoke all on public.client_errors from anon, authenticated;
grant insert (message, stack, url, ua, release) on public.client_errors to authenticated;

-- At most 50 reports per person per day, so a broken loop can't fill the database.
create or replace function public.limit_client_errors() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.client_errors where user_id = new.user_id and at > now() - interval '1 day') >= 50 then
    return null;
  end if;
  return new;
end
$$;
revoke execute on function public.limit_client_errors() from public, anon, authenticated;
drop trigger if exists limit_client_errors on public.client_errors;
create trigger limit_client_errors before insert on public.client_errors for each row execute function public.limit_client_errors();

-- ---------- Listening history ----------
-- Every play, for Stats and playlist play counts. Kept out of the library
-- document so the library stays small however much someone listens.
create table if not exists public.plays (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  at bigint not null, -- when the play started, in ms
  track_id text not null check (length(track_id) <= 200),
  secs integer not null default 0 check (secs between 0 and 86400),
  updated_at timestamptz not null default now(),
  primary key (user_id, at, track_id)
);
create index if not exists plays_pull on public.plays (user_id, updated_at);

-- Each played song's details, stored once per listener.
create table if not exists public.play_tracks (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  track_id text not null check (length(track_id) <= 200),
  track jsonb not null,
  primary key (user_id, track_id)
);

alter table public.plays enable row level security;
alter table public.play_tracks enable row level security;
drop policy if exists "own plays: read" on public.plays;
create policy "own plays: read" on public.plays for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own play tracks: read" on public.play_tracks;
create policy "own play tracks: read" on public.play_tracks for select to authenticated using (user_id = (select auth.uid()));
-- Writes go through add_plays only.
revoke all on public.plays, public.play_tracks from anon, authenticated;
grant select on public.plays, public.play_tracks to authenticated;

-- Add plays (and their songs) for the signed-in listener. The same play sent
-- twice keeps the longer listening time.
create or replace function public.add_plays(p_plays jsonb, p_tracks jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if jsonb_typeof(p_plays) <> 'array' or jsonb_array_length(p_plays) > 20000 then
    raise exception 'send plays as an array of at most 20000';
  end if;
  insert into public.plays as p (user_id, at, track_id, secs)
  select distinct on (at, id) me, at, id, secs
  from (
    select (e ->> 'at')::bigint as at, e ->> 'id' as id, least(greatest(coalesce((e ->> 'secs')::int, 0), 0), 86400) as secs
    from jsonb_array_elements(p_plays) e
    where e ->> 'id' is not null and length(e ->> 'id') <= 200 and (e ->> 'at') ~ '^\d{1,15}$'
  ) rows
  order by at, id, secs desc
  on conflict (user_id, at, track_id) do update set secs = excluded.secs, updated_at = now()
    where excluded.secs > p.secs;

  if jsonb_typeof(p_tracks) = 'object' then
    insert into public.play_tracks (user_id, track_id, track)
    select me, key, value
    from jsonb_each(p_tracks)
    where length(key) <= 200 and jsonb_typeof(value) = 'object' and pg_column_size(value) <= 8000
    limit 20000
    on conflict do nothing;
  end if;
end
$$;
revoke execute on function public.add_plays(jsonb, jsonb) from public, anon;
grant execute on function public.add_plays(jsonb, jsonb) to authenticated;

-- One-time move of plays out of library documents (does nothing once they're moved).
insert into public.plays (user_id, at, track_id, secs)
select distinct on (user_id, at, track_id) user_id, at, track_id, secs
from (
  select l.user_id, (e -> 'v' ->> 'at')::bigint as at, e -> 'v' ->> 'id' as track_id,
    least(greatest(coalesce((e -> 'v' ->> 'secs')::int, 0), 0), 86400) as secs
  from public.libraries l, jsonb_each(l.doc -> 'plays') x (k, e)
  where e ? 'v' and length(e -> 'v' ->> 'id') <= 200 and (e -> 'v' ->> 'at') ~ '^\d{1,15}$'
) old
order by user_id, at, track_id, secs desc
on conflict do nothing;
insert into public.play_tracks (user_id, track_id, track)
select l.user_id, k, e -> 'v'
from public.libraries l, jsonb_each(l.doc -> 'ptracks') x (k, e)
where e ? 'v' and length(k) <= 200 and jsonb_typeof(e -> 'v') = 'object'
on conflict do nothing;
update public.libraries set doc = doc - 'plays' - 'ptracks' where doc ? 'plays' or doc ? 'ptracks';

-- Tell a listener's other devices about new plays.
do $$
begin
  alter publication supabase_realtime add table public.plays;
exception when duplicate_object then null;
end
$$;

-- ---------- Feedback ----------
-- Bug reports and ideas from listeners. Each person sees their own, with the
-- reply; admins see and answer all of them in the app (#/admin).
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.admins enable row level security; -- no policies: invisible to the site
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  email text,
  name text check (length(name) <= 80),
  kind text not null check (kind in ('bug', 'idea', 'other')),
  message text not null check (length(message) between 3 and 4000),
  page text check (length(page) <= 300),
  ua text check (length(ua) <= 300),
  release text check (length(release) <= 40),
  status text not null default 'new' check (status in ('new', 'seen', 'planned', 'fixed', 'closed')),
  reply text check (length(reply) <= 4000),
  updated_at timestamptz not null default now()
);
create index if not exists feedback_user on public.feedback (user_id, at desc);
create index if not exists feedback_status on public.feedback (status, at desc);

alter table public.feedback enable row level security;
drop policy if exists "feedback: add own" on public.feedback;
create policy "feedback: add own" on public.feedback for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "feedback: read own, admins all" on public.feedback;
create policy "feedback: read own, admins all" on public.feedback for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "feedback: admins answer" on public.feedback;
create policy "feedback: admins answer" on public.feedback for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.feedback from anon, authenticated;
grant select on public.feedback to authenticated;
grant insert (kind, message, page, ua, release, name) on public.feedback to authenticated;
grant update (status, reply) on public.feedback to authenticated;

-- Fills in who sent it (so it can't be faked) and keeps it to 20 a day per person.
create or replace function public.feedback_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.feedback where user_id = new.user_id and at > now() - interval '1 day') >= 20 then
      raise exception 'You''ve sent a lot today. Try again tomorrow.';
    end if;
    new.email := (select email from auth.users where id = new.user_id);
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke execute on function public.feedback_before() from public, anon, authenticated;
drop trigger if exists feedback_before on public.feedback;
create trigger feedback_before before insert or update on public.feedback for each row execute function public.feedback_before();

-- Admins can read and clear crash reports in the app.
drop policy if exists "crash reports: admins read" on public.client_errors;
create policy "crash reports: admins read" on public.client_errors for select to authenticated using ((select public.is_admin()));
drop policy if exists "crash reports: admins clear" on public.client_errors;
create policy "crash reports: admins clear" on public.client_errors for delete to authenticated using ((select public.is_admin()));
grant select, delete on public.client_errors to authenticated;

-- ---------- Discord alerts ----------
-- New feedback, and crashes not seen in the last day, post to a Discord channel.
-- Switch on by saving a channel webhook (see README); nothing is sent without one.
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net is not available, so Discord alerts are off: %', sqlerrm;
end
$$;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.settings (key text primary key, value text not null);

create or replace function private.discord(embed jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  hook text := (select value from private.settings where key = 'discord_webhook');
begin
  if hook is null then
    return;
  end if;
  perform net.http_post(
    url := hook,
    body := jsonb_build_object('username', 'Spindle', 'embeds', jsonb_build_array(embed)),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
exception when others then
  null; -- An alert must never stop feedback or a crash report from saving.
end
$$;
revoke execute on function private.discord(jsonb) from public, anon, authenticated;

create or replace function public.feedback_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.discord(jsonb_build_object(
    'title', case new.kind when 'bug' then '🐞 Bug report' when 'idea' then '💡 Idea' else '💬 Feedback' end,
    'description', left(new.message, 3500),
    'color', case new.kind when 'bug' then 15548997 when 'idea' then 16705372 else 5793266 end,
    'fields', jsonb_build_array(
      jsonb_build_object('name', 'From', 'value', coalesce(nullif(new.name, ''), 'Someone') || ' · ' || coalesce(new.email, 'no email'), 'inline', true),
      jsonb_build_object('name', 'Page', 'value', coalesce(nullif(new.page, ''), '/'), 'inline', true)
    ),
    'footer', jsonb_build_object('text', 'Reply in Spindle → Admin · #' || new.id),
    'timestamp', to_jsonb(new.at)
  ));
  return new;
end
$$;
revoke execute on function public.feedback_alert() from public, anon, authenticated;
drop trigger if exists feedback_alert on public.feedback;
create trigger feedback_alert after insert on public.feedback for each row execute function public.feedback_alert();

create or replace function public.crash_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.client_errors where message = new.message and id <> new.id and at > now() - interval '1 day') then
    return new;
  end if;
  perform private.discord(jsonb_build_object(
    'title', '💥 New crash',
    'description', '```' || left(new.message, 400) || chr(10) || left(coalesce(new.stack, ''), 1200) || '```',
    'color', 15158332,
    'fields', jsonb_build_array(
      jsonb_build_object('name', 'Page', 'value', coalesce(nullif(new.url, ''), '/'), 'inline', true),
      jsonb_build_object('name', 'Version', 'value', coalesce(new.release, '?'), 'inline', true)
    ),
    'timestamp', to_jsonb(new.at)
  ));
  return new;
end
$$;
revoke execute on function public.crash_alert() from public, anon, authenticated;
drop trigger if exists crash_alert on public.client_errors;
create trigger crash_alert after insert on public.client_errors for each row execute function public.crash_alert();

-- ---------- Insights ----------
-- Spindle's own visitor counting, with no cookies, no third party and nothing
-- stored in the browser. Each visit is counted once a day under a code made
-- from the visitor's network address and browser plus a secret that changes
-- every day (and is then thrown away), so visits can't be traced to a person
-- or followed from one day to the next. The address itself is never stored.
-- Signed-in visits also mark the account active that day. Nobody can read
-- these from the site; admins see totals in #/admin.
create table if not exists public.visits (
  day date not null default (now() at time zone 'utc')::date,
  visitor uuid not null,
  signed_in boolean not null default false,
  desktop boolean not null default false,
  source text check (length(source) <= 100),
  first_at timestamptz not null default now(),
  primary key (day, visitor)
);
alter table public.visits add column if not exists country text check (length(country) <= 2);
alter table public.visits enable row level security; -- no policies: write-only through track_visit
revoke all on public.visits from anon, authenticated;

create table if not exists public.active_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  primary key (user_id, day)
);
alter table public.active_days enable row level security;
revoke all on public.active_days from anon, authenticated;

-- Today's secret for visit codes; yesterday's is replaced, so codes can't be matched across days.
create or replace function private.visit_salt() returns text
language plpgsql security definer set search_path = '' as $$
declare
  today text := ((now() at time zone 'utc')::date)::text;
  salt text;
begin
  select value into salt from private.settings where key = 'visit_salt:' || today;
  if salt is null then
    delete from private.settings where key like 'visit_salt:%';
    salt := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into private.settings values ('visit_salt:' || today, salt) on conflict (key) do nothing;
    select value into salt from private.settings where key = 'visit_salt:' || today;
  end if;
  return salt;
end
$$;
revoke execute on function private.visit_salt() from public, anon, authenticated;

drop function if exists public.track_visit(uuid, text, boolean);
create or replace function public.track_visit(p_source text default null, p_desktop boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'utc')::date;
  headers json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  ip text := coalesce(headers ->> 'cf-connecting-ip', split_part(headers ->> 'x-forwarded-for', ',', 1), '');
  agent text := coalesce(headers ->> 'user-agent', '');
  code uuid := md5(private.visit_salt() || '|' || ip || '|' || agent)::uuid;
  place text := upper(left(nullif(headers ->> 'cf-ipcountry', ''), 2));
begin
  insert into public.visits (day, visitor, signed_in, desktop, source, country)
  values (today, code, auth.uid() is not null, coalesce(p_desktop, false), nullif(left(lower(trim(p_source)), 100), ''), nullif(place, 'XX'))
  on conflict (day, visitor) do update set signed_in = public.visits.signed_in or excluded.signed_in;
  if auth.uid() is not null then
    insert into public.active_days (user_id, day) values (auth.uid(), today) on conflict do nothing;
  end if;
end
$$;
revoke execute on function public.track_visit(text, boolean) from public;
grant execute on function public.track_visit(text, boolean) to anon, authenticated;

-- Everything the admin Insights tab shows, in one call. Admins only.
create or replace function public.admin_insights(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'utc')::date;
  first_day date := today - (least(greatest(p_days, 7), 120) - 1);
begin
  if not public.is_admin() then
    raise exception 'admins only';
  end if;
  return jsonb_build_object(
    'totals', jsonb_build_object(
      'accounts', (select count(*) from auth.users),
      'new_week', (select count(*) from auth.users where created_at >= now() - interval '7 days'),
      'visitors_today', (select count(*) from public.visits where day = today),
      'visitors_week', (select count(distinct visitor) from public.visits where day > today - 7),
      'active_today', (select count(*) from public.active_days where day = today),
      'active_week', (select count(distinct user_id) from public.active_days where day > today - 7),
      'active_month', (select count(distinct user_id) from public.active_days where day > today - 30),
      'plays_today', (select count(*) from public.plays where at >= extract(epoch from today::timestamp) * 1000),
      'desktop_week', (select count(distinct visitor) from public.visits where day > today - 7 and desktop),
      'open_feedback', (select count(*) from public.feedback where status in ('new', 'seen', 'planned'))
    ),
    'days', (
      select jsonb_agg(jsonb_build_object(
        'day', d::date,
        'visitors', (select count(*) from public.visits v where v.day = d::date),
        'signups', (select count(*) from auth.users u where (u.created_at at time zone 'utc')::date = d::date),
        'active', (select count(*) from public.active_days a where a.day = d::date),
        'plays', (select count(*) from public.plays p where p.at >= extract(epoch from d) * 1000 and p.at < extract(epoch from d + interval '1 day') * 1000)
      ) order by d)
      from generate_series(first_day::timestamp, today::timestamp, interval '1 day') d
    ),
    'countries', coalesce((
      select jsonb_agg(jsonb_build_object('country', country, 'visitors', n) order by n desc)
      from (
        select country, count(*) as n
        from public.visits where day >= first_day and country is not null
        group by 1 order by 2 desc limit 8
      ) c
    ), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object('source', source, 'visitors', n) order by n desc)
      from (
        select coalesce(source, 'Direct or unknown') as source, count(*) as n
        from public.visits where day >= first_day
        group by 1 order by 2 desc limit 8
      ) s
    ), '[]'::jsonb),
    'top_songs', coalesce((
      select jsonb_agg(jsonb_build_object('title', t.track ->> 'title', 'artist', t.track ->> 'artist', 'plays', s.n, 'listeners', s.people) order by s.n desc)
      from (
        select track_id, count(*) as n, count(distinct user_id) as people
        from public.plays where at >= extract(epoch from first_day::timestamp) * 1000
        group by track_id order by 2 desc limit 8
      ) s
      left join lateral (select track from public.play_tracks pt where pt.track_id = s.track_id limit 1) t on true
    ), '[]'::jsonb)
  );
end
$$;
revoke execute on function public.admin_insights(integer) from public, anon;
grant execute on function public.admin_insights(integer) to authenticated;

-- ---------- Family accounts ----------
-- Sign-ups are off. The owner adds people (an ID and a password the owner
-- chooses) from #/admin → Family. Their sign-in email is <id>@spindle.family,
-- a made-up address that never receives mail; they sign in with just the ID.
-- Each family member has their own library, likes and history, and no admin access.
create or replace function public.family_members()
returns table (id uuid, login text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the owner can see family accounts.'; end if;
  return query
    select u.id, split_part(u.email::text, '@', 1), u.created_at, u.last_sign_in_at
    from auth.users u where u.email like '%@spindle.family' order by u.created_at;
end $$;

create or replace function public.family_add(p_login text, p_password text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_login text := lower(trim(p_login));
  v_email text := v_login || '@spindle.family';
  v_id uuid := gen_random_uuid();
begin
  if not public.is_admin() then raise exception 'Only the owner can add family accounts.'; end if;
  if v_login !~ '^[a-z0-9._-]{2,30}$' then raise exception 'Use 2 to 30 letters, numbers, dots, dashes or underscores for the ID.'; end if;
  if length(p_password) < 8 then raise exception 'Use a password with at least 8 characters.'; end if;
  if exists (select 1 from auth.users where email = v_email) then raise exception 'That ID is already taken.'; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', jsonb_build_object('name', v_login), now(), now(),
    '', '', '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text,
    jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
  return v_id;
end $$;

create or replace function public.family_set_password(p_id uuid, p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the owner can change family passwords.'; end if;
  if length(p_password) < 8 then raise exception 'Use a password with at least 8 characters.'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
    where id = p_id and email like '%@spindle.family';
  if not found then raise exception 'No family account with that ID.'; end if;
end $$;

-- Removes a family account and, through on delete cascade, everything it saved.
create or replace function public.family_remove(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the owner can remove family accounts.'; end if;
  delete from auth.users where id = p_id and email like '%@spindle.family';
end $$;

revoke execute on function public.family_members(), public.family_add(text, text), public.family_set_password(uuid, text), public.family_remove(uuid) from public, anon;
grant execute on function public.family_members(), public.family_add(text, text), public.family_set_password(uuid, text), public.family_remove(uuid) to authenticated;

-- ---------- Spindle Connect (src/lib/connect.ts) ----------
-- Each account's devices talk on a private realtime channel "connect:<user id>".
-- Only that account can listen or send on it.
drop policy if exists "connect: own channel read" on realtime.messages;
create policy "connect: own channel read" on realtime.messages for select to authenticated
  using (realtime.topic() = 'connect:' || auth.uid()::text);
drop policy if exists "connect: own channel write" on realtime.messages;
create policy "connect: own channel write" on realtime.messages for insert to authenticated
  with check (realtime.topic() = 'connect:' || auth.uid()::text);

-- ---------- Testers (supabase/functions/testers) ----------
-- Anyone can become a tester from the landing page: the "testers" edge function
-- makes an ID account (<id>@spindle.family, like family accounts) and emails the
-- ID and password. Testers inactive for 14 days are removed (the same function,
-- run daily by pg_cron), with an email saying so. Only rows in this table are
-- ever removed that way: family accounts and the owner's are never touched.
-- No policies: nothing here is readable from the site, only through the functions below.
create table if not exists public.testers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  login text not null unique,
  name text not null,
  email text not null unique,
  created_at timestamptz not null default now(),
  last_active timestamptz not null default now()
);
alter table public.testers enable row level security;

-- Sign-up attempts, for rate limits (kept 30 days).
create table if not exists public.tester_requests (
  id bigint generated always as identity primary key,
  ip text,
  email text,
  at timestamptz not null default now()
);
create index if not exists tester_requests_at on public.tester_requests (at desc);
alter table public.tester_requests enable row level security;

-- Not even readable as empty: the site has no business with these tables.
revoke all on public.testers, public.tester_requests from anon, authenticated;

-- The app calls this when it opens: it keeps a tester's account from expiring.
create or replace function public.touch() returns void
language sql security definer set search_path = '' as $$
  update public.testers set last_active = now()
  where user_id = auth.uid() and last_active < now() - interval '1 hour'
$$;
revoke execute on function public.touch() from public, anon;
grant execute on function public.touch() to authenticated;

-- The signed-in tester's own details (empty for everyone else).
create or replace function public.my_tester()
returns table (login text, created_at timestamptz, last_active timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.login, t.created_at, t.last_active from public.testers t where t.user_id = auth.uid()
$$;
revoke execute on function public.my_tester() from public, anon;
grant execute on function public.my_tester() to authenticated;

-- Public numbers for the landing page. Counts only: no names or emails.
create or replace function public.spindle_stats() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'testers', (select count(*) from public.testers),
    'testers_active_week', (select count(*) from public.testers where last_active > now() - interval '7 days'),
    'tester_cap', 100,
    'plays_week', (select count(*) from public.plays where at > (extract(epoch from now() - interval '7 days') * 1000)),
    'listeners_week', (select count(distinct user_id) from public.plays where at > (extract(epoch from now() - interval '7 days') * 1000))
  )
$$;
revoke execute on function public.spindle_stats() from public;
grant execute on function public.spindle_stats() to anon, authenticated;

-- ---------- QR sign-in (supabase/functions/qr-login) ----------
-- Like WhatsApp Web: a signed-out screen shows a QR code; your phone, signed in,
-- scans it and approves; the screen signs in. The screen keeps a secret that
-- never leaves it (only its hash is stored), and only that secret collects the
-- one-time sign-in token. Requests last 3 minutes and work once.
create table if not exists public.qr_logins (
  id uuid primary key default gen_random_uuid(),
  secret_hash text not null,
  device text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 minutes',
  approved_by uuid references auth.users (id) on delete cascade,
  token_hash text,
  used boolean not null default false
);
alter table public.qr_logins enable row level security;

revoke all on public.qr_logins from anon, authenticated;

create or replace function public.qr_start(p_secret text, p_device text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if length(coalesce(p_secret, '')) < 32 then raise exception 'Bad request.'; end if;
  delete from public.qr_logins where expires_at < now() - interval '1 hour';
  if (select count(*) from public.qr_logins where expires_at > now()) > 500 then
    raise exception 'Too many sign-in codes right now. Try again in a minute.';
  end if;
  insert into public.qr_logins (secret_hash, device)
  values (encode(sha256(convert_to(p_secret, 'UTF8')), 'hex'), left(coalesce(nullif(trim(p_device), ''), 'A device'), 80))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.qr_start(text, text) from public;
grant execute on function public.qr_start(text, text) to anon, authenticated;

-- For the approving phone: what is asking to sign in.
create or replace function public.qr_peek(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('device', q.device, 'expired', q.expires_at < now() or q.used or q.approved_by is not null)
  from public.qr_logins q where q.id = p_id
$$;
revoke execute on function public.qr_peek(uuid) from public, anon;
grant execute on function public.qr_peek(uuid) to authenticated;

-- For the screen showing the code: has it been approved? Hands over the token once.
create or replace function public.qr_poll(p_id uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q public.qr_logins;
begin
  select * into q from public.qr_logins
  where id = p_id and secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if q.used then return jsonb_build_object('status', 'used'); end if;
  if q.token_hash is not null then
    update public.qr_logins set used = true, token_hash = null where id = p_id;
    return jsonb_build_object('status', 'approved', 'token_hash', q.token_hash);
  end if;
  if q.expires_at < now() then return jsonb_build_object('status', 'expired'); end if;
  return jsonb_build_object('status', 'waiting');
end $$;
revoke execute on function public.qr_poll(uuid, text) from public;
grant execute on function public.qr_poll(uuid, text) to anon, authenticated;

-- ---------- Daily tester cleanup ----------
-- pg_cron runs the testers function once a day (skipped where pg_cron isn't available,
-- e.g. the tests). The function itself only removes testers inactive for 14 days.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'spindle-tester-cleanup';
    perform cron.schedule('spindle-tester-cleanup', '15 3 * * *', $job$
      select net.http_post(
        url := 'https://dietspufohjzyfeleqlj.supabase.co/functions/v1/testers',
        body := '{"action":"cleanup"}'::jsonb,
        headers := '{"Content-Type":"application/json"}'::jsonb
      )
    $job$);
  end if;
end $$;

-- ---------- AI playlist maker ----------
-- One row per AI request (supabase/functions/ai-playlist), for the daily limit.
-- Only the function touches it; rows older than two days are cleared as it goes.
create table if not exists public.ai_uses (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists ai_uses_user_at on public.ai_uses (user_id, at);
alter table public.ai_uses enable row level security; -- no policies: invisible to the site
revoke all on public.ai_uses from anon, authenticated;

-- Counts one use and says whether it was allowed (admins always are).
create or replace function public.ai_use(p_user uuid, p_limit int) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  used int;
begin
  perform pg_advisory_xact_lock(hashtext('ai_use:' || p_user::text));
  delete from public.ai_uses where at < now() - interval '2 days';
  if not exists (select 1 from public.admins where user_id = p_user) then
    select count(*) into used from public.ai_uses where user_id = p_user and at > now() - interval '1 day';
    if used >= p_limit then return false; end if;
  end if;
  insert into public.ai_uses (user_id) values (p_user);
  return true;
end $$;
revoke execute on function public.ai_use(uuid, int) from public, anon, authenticated;

-- ---------- Friends ----------
-- Friends add each other with a one-time invite link (or its QR code). Names come
-- from profiles, which only these functions read, so no one sees anyone's email.
-- What a friend is playing is shared only if they turn it on (now_playing.sharing).
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '' check (length(name) <= 60),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security; -- no policies: read through the functions below
revoke all on public.profiles from anon, authenticated;

create table if not exists public.friendships (
  a uuid not null references auth.users (id) on delete cascade,
  b uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);
create index if not exists friendships_b on public.friendships (b);
alter table public.friendships enable row level security;
revoke all on public.friendships from anon, authenticated;

create table if not exists public.blocks (
  blocker uuid not null references auth.users (id) on delete cascade,
  blocked uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);
alter table public.blocks enable row level security;
revoke all on public.blocks from anon, authenticated;

-- Invite codes work once and run out after three days.
create table if not exists public.friend_invites (
  code text primary key,
  owner uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 days',
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz
);
create index if not exists friend_invites_owner on public.friend_invites (owner, created_at);
alter table public.friend_invites enable row level security;
revoke all on public.friend_invites from anon, authenticated;

-- The listener's own row: written by their app, read by friends through my_friends().
create table if not exists public.now_playing (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  sharing boolean not null default false,
  track jsonb check (track is null or (jsonb_typeof(track) = 'object' and length(track::text) <= 2000)),
  playing boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.now_playing enable row level security;
revoke all on public.now_playing from anon, authenticated;
grant select, insert, update on public.now_playing to authenticated;
drop policy if exists "now playing: own row" on public.now_playing;
create policy "now playing: own row" on public.now_playing for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.are_friends(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships where a = least(x, y) and b = greatest(x, y))
$$;
create or replace function public.blocked_between(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocks where (blocker = x and blocked = y) or (blocker = y and blocked = x))
$$;
revoke execute on function public.are_friends(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.blocked_between(uuid, uuid) from public, anon, authenticated;

-- The name friends see. The app sets it on sign-in and when it changes.
create or replace function public.set_profile(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.profiles (user_id, name) values (auth.uid(), left(trim(coalesce(p_name, '')), 60))
  on conflict (user_id) do update set name = excluded.name, updated_at = now();
end $$;

-- An unused invite code of the listener's, made fresh when needed (20 a day at most).
create or replace function public.friend_invite() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select code into v_code from public.friend_invites
  where owner = auth.uid() and used_by is null and expires_at > now() + interval '1 day'
  order by created_at desc limit 1;
  if v_code is not null then return v_code; end if;
  if (select count(*) from public.friend_invites where owner = auth.uid() and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many invites today. Try again tomorrow.';
  end if;
  delete from public.friend_invites where owner = auth.uid() and expires_at < now() - interval '30 days';
  v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  insert into public.friend_invites (code, owner) values (v_code, auth.uid());
  return v_code;
end $$;

-- Who sent an invite, and whether it can still be used. Visitors may look too, so
-- the invite page can say who it's from before they sign in.
create or replace function public.friend_peek(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  inv public.friend_invites;
  v_name text;
begin
  select * into inv from public.friend_invites where code = p_code;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  select name into v_name from public.profiles where user_id = inv.owner;
  return jsonb_build_object(
    'name', coalesce(nullif(v_name, ''), 'A Spindle listener'),
    'status', case
      when auth.uid() = inv.owner then 'self'
      when auth.uid() is not null and public.are_friends(auth.uid(), inv.owner) then 'friends'
      when inv.used_by is not null then 'used'
      when inv.expires_at < now() then 'expired'
      when auth.uid() is not null and public.blocked_between(auth.uid(), inv.owner) then 'blocked'
      else 'ok' end);
end $$;

-- Use an invite: the two listeners become friends.
create or replace function public.friend_accept(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  inv public.friend_invites;
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  select * into inv from public.friend_invites where code = p_code for update;
  if not found then raise exception 'This invite link isn’t right. Ask for a new one.'; end if;
  if inv.owner = me then raise exception 'That’s your own invite. Send it to a friend.'; end if;
  if public.are_friends(me, inv.owner) then
    return jsonb_build_object('user_id', inv.owner);
  end if;
  if inv.used_by is not null then raise exception 'This invite has been used. Ask for a new one.'; end if;
  if inv.expires_at < now() then raise exception 'This invite has run out. Ask for a new one.'; end if;
  if public.blocked_between(me, inv.owner) then raise exception 'You can’t add this person.'; end if;
  if (select count(*) from public.friendships where a = me or b = me) >= 500 then
    raise exception 'You’ve reached 500 friends.';
  end if;
  update public.friend_invites set used_by = me, used_at = now() where code = p_code;
  insert into public.friendships (a, b) values (least(me, inv.owner), greatest(me, inv.owner)) on conflict do nothing;
  return jsonb_build_object('user_id', inv.owner);
end $$;

create or replace function public.unfriend(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.friendships where a = least(auth.uid(), p_user) and b = greatest(auth.uid(), p_user)
$$;

-- Blocking also ends the friendship; a blocked person can't use an invite either way.
create or replace function public.block_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_user = auth.uid() then return; end if;
  insert into public.blocks (blocker, blocked) values (auth.uid(), p_user) on conflict do nothing;
  delete from public.friendships where a = least(auth.uid(), p_user) and b = greatest(auth.uid(), p_user);
end $$;

create or replace function public.unblock_user(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.blocks where blocker = auth.uid() and blocked = p_user
$$;

-- The listener's friends, with what each is playing if they share it.
create or replace function public.my_friends()
returns table (user_id uuid, name text, since timestamptz, track jsonb, playing boolean, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.id, coalesce(nullif(p.name, ''), 'A Spindle listener'), f.created_at,
    case when n.sharing then n.track end, coalesce(n.sharing and n.playing, false), case when n.sharing then n.updated_at end
  from (
    select case when a = auth.uid() then b else a end as id, created_at
    from public.friendships where a = auth.uid() or b = auth.uid()
  ) f
  left join public.profiles p on p.user_id = f.id
  left join public.now_playing n on n.user_id = f.id
  order by n.sharing and n.playing desc nulls last, n.updated_at desc nulls last, f.created_at desc
$$;

create or replace function public.my_blocks() returns table (user_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select b.blocked, coalesce(nullif(p.name, ''), 'A Spindle listener')
  from public.blocks b left join public.profiles p on p.user_id = b.blocked
  where b.blocker = auth.uid() order by b.created_at desc
$$;

revoke execute on function public.set_profile(text), public.friend_invite(), public.friend_accept(text),
  public.unfriend(uuid), public.block_user(uuid), public.unblock_user(uuid), public.my_friends(), public.my_blocks()
  from public, anon;
grant execute on function public.set_profile(text), public.friend_invite(), public.friend_accept(text),
  public.unfriend(uuid), public.block_user(uuid), public.unblock_user(uuid), public.my_friends(), public.my_blocks()
  to authenticated;
revoke execute on function public.friend_peek(text) from public;
grant execute on function public.friend_peek(text) to anon, authenticated;

-- ---------- Shared playlists ----------
-- Playlists friends build together. They live here, not in anyone's library doc:
-- one row per song, so two people adding at once never overwrite each other.
-- Members read through RLS (which live updates need); every change goes through
-- the functions below. A playlist can be shared only with the owner's friends.
create table if not exists public.shared_playlists (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.shared_playlist_members (
  playlist_id uuid not null references public.shared_playlists (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (playlist_id, user_id)
);
create index if not exists shared_playlist_members_user on public.shared_playlist_members (user_id);
create table if not exists public.shared_playlist_items (
  playlist_id uuid not null references public.shared_playlists (id) on delete cascade,
  track_id text not null check (length(track_id) <= 200),
  track jsonb not null check (jsonb_typeof(track) = 'object' and length(track::text) <= 2500),
  position double precision not null,
  added_by uuid references auth.users (id) on delete set null,
  added_at timestamptz not null default now(),
  note text check (length(note) <= 200),
  note_by uuid references auth.users (id) on delete set null,
  primary key (playlist_id, track_id)
);
create index if not exists shared_playlist_items_order on public.shared_playlist_items (playlist_id, position);

alter table public.shared_playlists enable row level security;
alter table public.shared_playlist_members enable row level security;
alter table public.shared_playlist_items enable row level security;
revoke all on public.shared_playlists, public.shared_playlist_members, public.shared_playlist_items from anon, authenticated;
grant select on public.shared_playlists, public.shared_playlist_members, public.shared_playlist_items to authenticated;

create or replace function public.collab_member(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shared_playlist_members where playlist_id = p_id and user_id = auth.uid())
$$;
revoke execute on function public.collab_member(uuid) from public, anon;
grant execute on function public.collab_member(uuid) to authenticated;

drop policy if exists "shared playlists: members" on public.shared_playlists;
create policy "shared playlists: members" on public.shared_playlists for select using (public.collab_member(id));
drop policy if exists "shared playlist members: members" on public.shared_playlist_members;
create policy "shared playlist members: members" on public.shared_playlist_members for select using (public.collab_member(playlist_id));
drop policy if exists "shared playlist items: members" on public.shared_playlist_items;
create policy "shared playlist items: members" on public.shared_playlist_items for select using (public.collab_member(playlist_id));

-- Refuse anyone who isn't a member, and mark the playlist as changed.
create or replace function public.collab_check(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not public.collab_member(p_id) then raise exception 'You’re not in this playlist.'; end if;
  update public.shared_playlists set updated_at = now() where id = p_id;
end $$;
revoke execute on function public.collab_check(uuid) from public, anon, authenticated;

-- Add songs to the end, skipping any already there. Returns how many were added.
create or replace function public.collab_add(p_id uuid, p_tracks jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_pos double precision;
  v_have int;
  v_added int;
begin
  perform public.collab_check(p_id);
  if jsonb_typeof(p_tracks) <> 'array' then raise exception 'bad songs'; end if;
  perform pg_advisory_xact_lock(hashtext('collab:' || p_id::text));
  select coalesce(max(position), 0), count(*) into v_pos, v_have from public.shared_playlist_items where playlist_id = p_id;
  if v_have + jsonb_array_length(p_tracks) > 2000 then raise exception 'A shared playlist holds up to 2000 songs.'; end if;
  insert into public.shared_playlist_items (playlist_id, track_id, track, position, added_by)
  select p_id, t ->> 'id', t, v_pos + i, auth.uid()
  from (select distinct on (t ->> 'id') t, i from jsonb_array_elements(p_tracks) with ordinality x (t, i)
        where jsonb_typeof(t) = 'object' and t ->> 'id' is not null order by t ->> 'id', i) s
  on conflict do nothing;
  get diagnostics v_added = row_count;
  return v_added;
end $$;

-- A new shared playlist, owned by the listener, optionally with songs and friends.
create or replace function public.collab_create(p_name text, p_tracks jsonb default '[]', p_friends uuid[] default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  f uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if (select count(*) from public.shared_playlists where owner = auth.uid()) >= 100 then
    raise exception 'You can own up to 100 shared playlists.';
  end if;
  insert into public.shared_playlists (owner, name) values (auth.uid(), left(coalesce(nullif(trim(p_name), ''), 'Shared playlist'), 100))
  returning id into v_id;
  insert into public.shared_playlist_members (playlist_id, user_id) values (v_id, auth.uid());
  perform public.collab_add(v_id, coalesce(p_tracks, '[]'));
  foreach f in array coalesce(p_friends, '{}') loop
    perform public.collab_invite(v_id, f);
  end loop;
  return v_id;
end $$;

-- Bring a friend in. Any member may, but only friends of the owner can join.
create or replace function public.collab_invite(p_id uuid, p_friend uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
begin
  perform public.collab_check(p_id);
  select owner into v_owner from public.shared_playlists where id = p_id;
  if not public.are_friends(auth.uid(), p_friend) or (p_friend <> v_owner and v_owner <> auth.uid() and not public.are_friends(v_owner, p_friend)) then
    raise exception 'You can only add friends.';
  end if;
  if (select count(*) from public.shared_playlist_members where playlist_id = p_id) >= 50 then
    raise exception 'A shared playlist holds up to 50 people.';
  end if;
  insert into public.shared_playlist_members (playlist_id, user_id) values (p_id, p_friend) on conflict do nothing;
end $$;

create or replace function public.collab_remove(p_id uuid, p_track text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.collab_check(p_id);
  delete from public.shared_playlist_items where playlist_id = p_id and track_id = p_track;
end $$;

-- Move a song to a new spot (the app picks a position between its new neighbours).
create or replace function public.collab_move(p_id uuid, p_track text, p_position double precision) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.collab_check(p_id);
  update public.shared_playlist_items set position = p_position where playlist_id = p_id and track_id = p_track;
end $$;

-- A short note on a song ("the bridge at 2:10!"); empty clears it.
create or replace function public.collab_note(p_id uuid, p_track text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := nullif(left(trim(coalesce(p_note, '')), 200), '');
begin
  perform public.collab_check(p_id);
  update public.shared_playlist_items set note = v_note, note_by = case when v_note is null then null else auth.uid() end
  where playlist_id = p_id and track_id = p_track;
end $$;

create or replace function public.collab_rename(p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.collab_check(p_id);
  if nullif(trim(p_name), '') is null then raise exception 'Give it a name.'; end if;
  update public.shared_playlists set name = left(trim(p_name), 100) where id = p_id;
end $$;

-- Leave a playlist. If the owner leaves, the longest-standing member takes over;
-- the last one out deletes it.
create or replace function public.collab_leave(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_next uuid;
begin
  perform public.collab_check(p_id);
  delete from public.shared_playlist_members where playlist_id = p_id and user_id = auth.uid();
  if exists (select 1 from public.shared_playlists where id = p_id and owner = auth.uid()) then
    select user_id into v_next from public.shared_playlist_members where playlist_id = p_id order by added_at limit 1;
    if v_next is null then delete from public.shared_playlists where id = p_id;
    else update public.shared_playlists set owner = v_next where id = p_id;
    end if;
  end if;
end $$;

-- The owner can take someone out, or delete the playlist for everyone.
create or replace function public.collab_kick(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.shared_playlists where id = p_id and owner = auth.uid()) then
    raise exception 'Only the owner can do that.';
  end if;
  if p_user <> auth.uid() then delete from public.shared_playlist_members where playlist_id = p_id and user_id = p_user; end if;
end $$;

create or replace function public.collab_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.shared_playlists where id = p_id and owner = auth.uid()) then
    raise exception 'Only the owner can delete it.';
  end if;
  delete from public.shared_playlists where id = p_id;
end $$;

-- The listener's shared playlists, for the library.
create or replace function public.my_collabs()
returns table (id uuid, name text, owner uuid, members jsonb, count int, arts jsonb, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, s.owner,
    (select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', coalesce(nullif(p.name, ''), 'A Spindle listener')) order by m.added_at)
       from public.shared_playlist_members m left join public.profiles p on p.user_id = m.user_id where m.playlist_id = s.id),
    (select count(*)::int from public.shared_playlist_items i where i.playlist_id = s.id),
    (select coalesce(jsonb_agg(a), '[]') from (select i.track ->> 'art' a from public.shared_playlist_items i
       where i.playlist_id = s.id order by i.position limit 4) x),
    s.updated_at
  from public.shared_playlists s
  where public.collab_member(s.id)
  order by s.updated_at desc
$$;

-- One shared playlist with its songs, who added each, and any notes.
create or replace function public.collab_get(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.collab_member(p_id) then (
    select jsonb_build_object(
      'id', s.id, 'name', s.name, 'owner', s.owner, 'updated_at', s.updated_at,
      'members', (select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', coalesce(nullif(p.name, ''), 'A Spindle listener')) order by m.added_at)
                  from public.shared_playlist_members m left join public.profiles p on p.user_id = m.user_id where m.playlist_id = s.id),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('track', i.track, 'position', i.position, 'added_by', i.added_by,
                  'added_at', i.added_at, 'note', i.note, 'note_by', i.note_by) order by i.position), '[]')
                from public.shared_playlist_items i where i.playlist_id = s.id))
    from public.shared_playlists s where s.id = p_id) end
$$;

revoke execute on function public.collab_add(uuid, jsonb), public.collab_create(text, jsonb, uuid[]), public.collab_invite(uuid, uuid),
  public.collab_remove(uuid, text), public.collab_move(uuid, text, double precision), public.collab_note(uuid, text, text),
  public.collab_rename(uuid, text), public.collab_leave(uuid), public.collab_kick(uuid, uuid), public.collab_delete(uuid),
  public.my_collabs(), public.collab_get(uuid) from public, anon;
grant execute on function public.collab_add(uuid, jsonb), public.collab_create(text, jsonb, uuid[]), public.collab_invite(uuid, uuid),
  public.collab_remove(uuid, text), public.collab_move(uuid, text, double precision), public.collab_note(uuid, text, text),
  public.collab_rename(uuid, text), public.collab_leave(uuid), public.collab_kick(uuid, uuid), public.collab_delete(uuid),
  public.my_collabs(), public.collab_get(uuid) to authenticated;

-- Blocking someone also takes them out of the blocker's shared playlists, and the
-- blocker out of theirs.
create or replace function public.block_user(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_user = auth.uid() then return; end if;
  insert into public.blocks (blocker, blocked) values (auth.uid(), p_user) on conflict do nothing;
  delete from public.friendships where a = least(auth.uid(), p_user) and b = greatest(auth.uid(), p_user);
  delete from public.shared_playlist_members m using public.shared_playlists s
  where s.id = m.playlist_id and ((s.owner = auth.uid() and m.user_id = p_user) or (s.owner = p_user and m.user_id = auth.uid()));
end $$;

-- Members see changes live.
do $$
begin
  alter publication supabase_realtime add table public.shared_playlist_items;
exception when duplicate_object then null;
end
$$;
do $$
begin
  alter publication supabase_realtime add table public.shared_playlists;
exception when duplicate_object then null;
end
$$;

-- ---------- Jams (src/lib/jam.ts) ----------
-- Listen together: one listener hosts, anyone signed in with the Jam link can
-- join, and everyone's own player follows the host's. Members talk on a private
-- realtime channel "jam:<jam id>" that only they can use. A Jam ends when the
-- host ends it or leaves, or after 12 hours. Names come from profiles, never emails.
create table if not exists public.jams (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  ends_at timestamptz not null default now() + interval '12 hours',
  ended_at timestamptz
);
create index if not exists jams_host on public.jams (host, created_at);
create table if not exists public.jam_members (
  jam_id uuid not null references public.jams (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (jam_id, user_id)
);
create index if not exists jam_members_user on public.jam_members (user_id);
alter table public.jams enable row level security; -- no policies: used through the functions below
alter table public.jam_members enable row level security;
revoke all on public.jams, public.jam_members from anon, authenticated;

-- Whether the listener may use a realtime topic as a member of a Jam that's still
-- going. Any other topic (Connect's included) is simply no, never an error.
create or replace function public.jam_topic_ok(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.uid() is not null
    and p_topic ~ '^jam:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (
      select 1 from public.jams j join public.jam_members m on m.jam_id = j.id
      where j.id = (case when p_topic ~ '^jam:[0-9a-f-]{36}$' then substr(p_topic, 5)::uuid end)
        and m.user_id = auth.uid() and j.ended_at is null and j.ends_at > now()
    ), false)
$$;
revoke execute on function public.jam_topic_ok(text) from public, anon;
grant execute on function public.jam_topic_ok(text) to authenticated;

drop policy if exists "jam: members read" on realtime.messages;
create policy "jam: members read" on realtime.messages for select to authenticated
  using (public.jam_topic_ok(realtime.topic()));
drop policy if exists "jam: members send" on realtime.messages;
create policy "jam: members send" on realtime.messages for insert to authenticated
  with check (public.jam_topic_ok(realtime.topic()));

-- End the Jams a listener hosts and take them out of any they joined: one Jam at a time.
create or replace function public.jam_clear(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  update public.jams set ended_at = now() where host = p_user and ended_at is null;
  delete from public.jam_members m using public.jams j where j.id = m.jam_id and m.user_id = p_user and j.host <> p_user;
$$;
revoke execute on function public.jam_clear(uuid) from public, anon, authenticated;

-- Start a Jam (ending any other the listener is in). Returns its id and link code.
create or replace function public.jam_start() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_code text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if (select count(*) from public.jams where host = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'Too many Jams today. Try again tomorrow.';
  end if;
  perform public.jam_clear(auth.uid());
  delete from public.jams where host = auth.uid() and created_at < now() - interval '7 days';
  v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  insert into public.jams (code, host) values (v_code, auth.uid()) returning id into v_id;
  insert into public.jam_members (jam_id, user_id) values (v_id, auth.uid());
  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;

-- Who's hosting a Jam link, and whether it can be joined. Visitors may look too,
-- so the link can say whose Jam it is before they sign in.
create or replace function public.jam_peek(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  j public.jams;
  v_name text;
begin
  select * into j from public.jams where code = p_code;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  select name into v_name from public.profiles where user_id = j.host;
  return jsonb_build_object(
    'name', coalesce(nullif(v_name, ''), 'A Spindle listener'),
    'count', (select count(*) from public.jam_members where jam_id = j.id),
    'status', case
      when j.ended_at is not null or j.ends_at < now() then 'ended'
      when auth.uid() = j.host then 'self'
      when auth.uid() is not null and exists (select 1 from public.jam_members where jam_id = j.id and user_id = auth.uid()) then 'member'
      when auth.uid() is not null and public.blocked_between(auth.uid(), j.host) then 'blocked'
      when (select count(*) from public.jam_members where jam_id = j.id) >= 20 then 'full'
      else 'ok' end);
end $$;

-- Join a Jam by its link code (leaving any other). Returns its id and host.
create or replace function public.jam_join(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j public.jams;
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  select * into j from public.jams where code = p_code for update;
  if not found then raise exception 'This Jam link isn’t right. Ask for a new one.'; end if;
  if j.ended_at is not null or j.ends_at < now() then raise exception 'This Jam has ended.'; end if;
  if exists (select 1 from public.jam_members where jam_id = j.id and user_id = me) then
    return jsonb_build_object('id', j.id, 'host', j.host);
  end if;
  if public.blocked_between(me, j.host) then raise exception 'You can’t join this Jam.'; end if;
  if (select count(*) from public.jam_members where jam_id = j.id) >= 20 then raise exception 'This Jam is full (20 people).'; end if;
  perform public.jam_clear(me);
  insert into public.jam_members (jam_id, user_id) values (j.id, me);
  return jsonb_build_object('id', j.id, 'host', j.host);
end $$;

-- Leave a Jam. The host leaving ends it for everyone.
create or replace function public.jam_leave(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  update public.jams set ended_at = now() where id = p_id and host = auth.uid() and ended_at is null;
  delete from public.jam_members where jam_id = p_id and user_id = auth.uid();
end $$;

-- The listener's Jam that's still going, if any (to pick up again after a reload).
create or replace function public.jam_current() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', j.id, 'code', j.code, 'host', j.host)
  from public.jams j join public.jam_members m on m.jam_id = j.id
  where m.user_id = auth.uid() and j.ended_at is null and j.ends_at > now()
  order by m.joined_at desc limit 1
$$;

-- Everyone in a Jam, by name. Members only.
create or replace function public.jam_people(p_id uuid)
returns table (user_id uuid, name text, host boolean)
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(nullif(p.name, ''), 'A Spindle listener'), m.user_id = j.host
  from public.jams j
  join public.jam_members m on m.jam_id = j.id
  left join public.profiles p on p.user_id = m.user_id
  where j.id = p_id and exists (select 1 from public.jam_members me where me.jam_id = p_id and me.user_id = auth.uid())
  order by m.user_id = j.host desc, m.joined_at
$$;

revoke execute on function public.jam_start(), public.jam_join(text), public.jam_leave(uuid), public.jam_current(), public.jam_people(uuid) from public, anon;
grant execute on function public.jam_start(), public.jam_join(text), public.jam_leave(uuid), public.jam_current(), public.jam_people(uuid) to authenticated;
revoke execute on function public.jam_peek(text) from public;
grant execute on function public.jam_peek(text) to anon, authenticated;
