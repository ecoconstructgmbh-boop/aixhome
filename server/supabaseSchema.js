export const smartHomeSchemaSql = `
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.smart_home_profiles (
  profile_id uuid primary key default gen_random_uuid(),
  username text not null unique,
  display_name text not null,
  password_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.smart_home_homes (
  home_id text primary key,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.smart_home_home_members (
  profile_id uuid not null references public.smart_home_profiles(profile_id) on delete cascade,
  home_id text not null references public.smart_home_homes(home_id) on delete cascade,
  role text not null default 'owner',
  created_at timestamptz not null default now(),
  primary key (profile_id, home_id)
);

create table if not exists public.smart_home_profile_sessions (
  session_token_hash text primary key,
  profile_id uuid not null references public.smart_home_profiles(profile_id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days'
);

create table if not exists public.smart_home_pairing_codes (
  pairing_code text primary key,
  device_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  approved_at timestamptz,
  profile_id uuid references public.smart_home_profiles(profile_id) on delete set null,
  home_id text references public.smart_home_homes(home_id) on delete set null,
  role text,
  approved_session_token text
);

create table if not exists public.smart_home_devices (
  home_id text not null,
  device_id text not null,
  kind text not null default 'device',
  name text,
  room_id text,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (home_id, device_id)
);

create table if not exists public.smart_home_device_states (
  home_id text not null,
  device_id text not null,
  state jsonb not null default '{}'::jsonb,
  online boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (home_id, device_id)
);

create table if not exists public.smart_home_commands (
  id uuid primary key default gen_random_uuid(),
  home_id text not null,
  command_type text not null,
  target_id text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.smart_home_app_state (
  home_id text not null,
  key text not null,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (home_id, key)
);

create table if not exists public.smart_home_events (
  id bigserial primary key,
  home_id text not null,
  event_type text not null,
  source_id text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists smart_home_commands_pending_idx
  on public.smart_home_commands (home_id, status, created_at)
  where status in ('pending', 'processing');

create index if not exists smart_home_events_home_created_idx
  on public.smart_home_events (home_id, created_at desc);

create index if not exists smart_home_home_members_home_idx
  on public.smart_home_home_members (home_id, profile_id);

create index if not exists smart_home_profile_sessions_profile_idx
  on public.smart_home_profile_sessions (profile_id, expires_at desc);

insert into public.smart_home_homes (home_id, title)
values ('aix-home-main', 'AIX Smart Home')
on conflict (home_id) do nothing;

insert into public.smart_home_profiles (username, display_name, password_hash)
values ('2143', '2143', extensions.crypt('2143', extensions.gen_salt('bf')))
on conflict (username) do nothing;

insert into public.smart_home_home_members (profile_id, home_id, role)
select profile_id, 'aix-home-main', 'owner'
from public.smart_home_profiles
where username = '2143'
on conflict (profile_id, home_id) do nothing;

alter table public.smart_home_devices enable row level security;
alter table public.smart_home_device_states enable row level security;
alter table public.smart_home_commands enable row level security;
alter table public.smart_home_app_state enable row level security;
alter table public.smart_home_events enable row level security;
alter table public.smart_home_profiles enable row level security;
alter table public.smart_home_homes enable row level security;
alter table public.smart_home_home_members enable row level security;
alter table public.smart_home_profile_sessions enable row level security;
alter table public.smart_home_pairing_codes enable row level security;

drop function if exists public.smart_home_login_profile(text, text);

create or replace function public.smart_home_login_profile(input_username text, input_password text)
returns table (
  profile_id uuid,
  username text,
  display_name text,
  home_id text,
  role text,
  session_token text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  found_profile public.smart_home_profiles%rowtype;
  found_member public.smart_home_home_members%rowtype;
  token text;
begin
  select *
  into found_profile
  from public.smart_home_profiles p
  where p.username = input_username
    and p.password_hash = extensions.crypt(input_password, p.password_hash)
  limit 1;

  if found_profile.profile_id is null then
    return;
  end if;

  select *
  into found_member
  from public.smart_home_home_members m
  where m.profile_id = found_profile.profile_id
  order by m.created_at asc
  limit 1;

  if found_member.home_id is null then
    return;
  end if;

  token := gen_random_uuid()::text || gen_random_uuid()::text;

  insert into public.smart_home_profile_sessions (session_token_hash, profile_id)
  values (encode(extensions.digest(token, 'sha256'), 'hex'), found_profile.profile_id);

  smart_home_login_profile.profile_id := found_profile.profile_id;
  smart_home_login_profile.username := found_profile.username;
  smart_home_login_profile.display_name := found_profile.display_name;
  smart_home_login_profile.home_id := found_member.home_id;
  smart_home_login_profile.role := found_member.role;
  smart_home_login_profile.session_token := token;
  return next;
end;
$$;

revoke all on function public.smart_home_login_profile(text, text) from public;
grant execute on function public.smart_home_login_profile(text, text) to anon, authenticated;

create or replace function public.smart_home_login_google()
returns table (
  profile_id uuid,
  username text,
  display_name text,
  home_id text,
  role text,
  session_token text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  auth_user_id uuid;
  auth_email text;
  auth_name text;
  profile_username text;
  found_profile public.smart_home_profiles%rowtype;
  found_member public.smart_home_home_members%rowtype;
  token text;
begin
  auth_user_id := auth.uid();
  if auth_user_id is null then
    raise exception 'Google auth session is required';
  end if;

  auth_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  auth_name := coalesce(
    auth.jwt() #>> '{user_metadata,full_name}',
    auth.jwt() #>> '{user_metadata,name}',
    auth_email,
    'Google user'
  );
  profile_username := 'google:' || auth_user_id::text;

  insert into public.smart_home_profiles (username, display_name, password_hash)
  values (profile_username, auth_name, 'google-oauth')
  on conflict on constraint smart_home_profiles_username_key do update
    set display_name = excluded.display_name,
        updated_at = now()
  returning * into found_profile;

  insert into public.smart_home_home_members (profile_id, home_id, role)
  values (found_profile.profile_id, 'aix-home-main', 'owner')
  on conflict on constraint smart_home_home_members_pkey do nothing;

  select *
  into found_member
  from public.smart_home_home_members m
  where m.profile_id = found_profile.profile_id
  order by m.created_at asc
  limit 1;

  token := gen_random_uuid()::text || gen_random_uuid()::text;

  insert into public.smart_home_profile_sessions (session_token_hash, profile_id)
  values (encode(extensions.digest(token, 'sha256'), 'hex'), found_profile.profile_id);

  smart_home_login_google.profile_id := found_profile.profile_id;
  smart_home_login_google.username := coalesce(nullif(auth_email, ''), found_profile.username);
  smart_home_login_google.display_name := found_profile.display_name;
  smart_home_login_google.home_id := found_member.home_id;
  smart_home_login_google.role := found_member.role;
  smart_home_login_google.session_token := token;
  return next;
end;
$$;

revoke all on function public.smart_home_login_google() from public;
grant execute on function public.smart_home_login_google() to authenticated;

create or replace function public.smart_home_create_pairing_code(input_device_id text)
returns table (
  pairing_code text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  generated_code text;
  normalized_device_id text;
begin
  normalized_device_id := coalesce(nullif(input_device_id, ''), 'unknown');

  select p.pairing_code, p.expires_at
  into pairing_code, expires_at
  from public.smart_home_pairing_codes p
  where p.device_id = normalized_device_id
    and p.approved_at is not null
    and p.approved_session_token is not null
  order by p.approved_at desc
  limit 1;

  if pairing_code is not null then
    return next;
    return;
  end if;

  delete from public.smart_home_pairing_codes p
  where p.approved_at is null
    and (p.expires_at < now() or p.device_id = normalized_device_id);

  generated_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  while exists (select 1 from public.smart_home_pairing_codes p where p.pairing_code = generated_code and p.expires_at > now()) loop
    generated_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  end loop;

  insert into public.smart_home_pairing_codes (pairing_code, device_id)
  values (generated_code, normalized_device_id);

  select p.pairing_code, p.expires_at
  into pairing_code, expires_at
  from public.smart_home_pairing_codes p
  where p.pairing_code = generated_code
  limit 1;

  return next;
end;
$$;

revoke all on function public.smart_home_create_pairing_code(text) from public;
grant execute on function public.smart_home_create_pairing_code(text) to anon, authenticated;

create or replace function public.smart_home_approve_pairing_code(input_pairing_code text, input_session_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  member_record record;
  panel_token text;
begin
  select * into member_record from public.smart_home_session_member(input_session_token) limit 1;
  if member_record.home_id is null then
    raise exception 'Invalid profile session';
  end if;

  panel_token := gen_random_uuid()::text || gen_random_uuid()::text;

  insert into public.smart_home_profile_sessions (session_token_hash, profile_id)
  values (encode(extensions.digest(panel_token, 'sha256'), 'hex'), member_record.profile_id);

  update public.smart_home_pairing_codes
  set approved_at = now(),
      profile_id = member_record.profile_id,
      home_id = member_record.home_id,
      role = member_record.role,
      approved_session_token = panel_token
  where pairing_code = input_pairing_code
    and expires_at > now()
    and approved_at is null;

  return found;
end;
$$;

revoke all on function public.smart_home_approve_pairing_code(text, text) from public;
grant execute on function public.smart_home_approve_pairing_code(text, text) to anon, authenticated;

create or replace function public.smart_home_session_member(input_session_token text)
returns table (
  profile_id uuid,
  home_id text,
  role text
)
language sql
security definer
set search_path = public
as $$
  select s.profile_id, m.home_id, m.role
  from public.smart_home_profile_sessions s
  join public.smart_home_home_members m on m.profile_id = s.profile_id
  where s.session_token_hash = encode(extensions.digest(input_session_token, 'sha256'), 'hex')
    and s.expires_at > now()
  order by m.created_at asc
  limit 1;
$$;

revoke all on function public.smart_home_session_member(text) from public;

create or replace function public.smart_home_check_pairing_code(input_pairing_code text)
returns table (
  profile_id uuid,
  username text,
  display_name text,
  home_id text,
  role text,
  session_token text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  pairing_record public.smart_home_pairing_codes%rowtype;
  profile_record public.smart_home_profiles%rowtype;
begin
  select *
  into pairing_record
  from public.smart_home_pairing_codes
  where pairing_code = input_pairing_code
    and approved_at is not null
  limit 1;

  if pairing_record.profile_id is null or pairing_record.approved_session_token is null then
    return;
  end if;

  select *
  into profile_record
  from public.smart_home_profiles p
  where p.profile_id = pairing_record.profile_id
  limit 1;

  smart_home_check_pairing_code.profile_id := profile_record.profile_id;
  smart_home_check_pairing_code.username := profile_record.username;
  smart_home_check_pairing_code.display_name := profile_record.display_name;
  smart_home_check_pairing_code.home_id := pairing_record.home_id;
  smart_home_check_pairing_code.role := coalesce(pairing_record.role, 'member');
  smart_home_check_pairing_code.session_token := pairing_record.approved_session_token;
  return next;
end;
$$;

revoke all on function public.smart_home_check_pairing_code(text) from public;
grant execute on function public.smart_home_check_pairing_code(text) to anon, authenticated;

create or replace function public.smart_home_profile_bootstrap(input_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  member_record record;
  devices_value jsonb;
  app_state_value jsonb;
begin
  select * into member_record from public.smart_home_session_member(input_session_token) limit 1;
  if member_record.home_id is null then
    raise exception 'Invalid profile session';
  end if;

  select coalesce(jsonb_agg(state order by updated_at desc), '[]'::jsonb)
  into devices_value
  from public.smart_home_device_states
  where home_id = member_record.home_id;

  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  into app_state_value
  from public.smart_home_app_state
  where home_id = member_record.home_id;

  return jsonb_build_object(
    'homeId', member_record.home_id,
    'devices', devices_value,
    'appState', app_state_value
  );
end;
$$;

revoke all on function public.smart_home_profile_bootstrap(text) from public;
grant execute on function public.smart_home_profile_bootstrap(text) to anon, authenticated;

create or replace function public.smart_home_upsert_app_state(input_session_token text, input_key text, input_value jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  member_record record;
begin
  select * into member_record from public.smart_home_session_member(input_session_token) limit 1;
  if member_record.home_id is null then
    raise exception 'Invalid profile session';
  end if;

  insert into public.smart_home_app_state (home_id, key, value, updated_at)
  values (member_record.home_id, input_key, coalesce(input_value, '{}'::jsonb), now())
  on conflict (home_id, key) do update
    set value = excluded.value,
        updated_at = excluded.updated_at;

  return true;
end;
$$;

revoke all on function public.smart_home_upsert_app_state(text, text, jsonb) from public;
grant execute on function public.smart_home_upsert_app_state(text, text, jsonb) to anon, authenticated;

create or replace function public.smart_home_queue_command(input_session_token text, input_command_type text, input_target_id text, input_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  member_record record;
  command_id uuid;
begin
  select * into member_record from public.smart_home_session_member(input_session_token) limit 1;
  if member_record.home_id is null then
    raise exception 'Invalid profile session';
  end if;

  insert into public.smart_home_commands (home_id, command_type, target_id, payload, status)
  values (member_record.home_id, input_command_type, input_target_id, coalesce(input_payload, '{}'::jsonb), 'pending')
  returning id into command_id;

  return command_id;
end;
$$;

revoke all on function public.smart_home_queue_command(text, text, text, jsonb) from public;
grant execute on function public.smart_home_queue_command(text, text, text, jsonb) to anon, authenticated;

drop policy if exists "smart home devices read" on public.smart_home_devices;
drop policy if exists "smart home device states read" on public.smart_home_device_states;
drop policy if exists "smart home commands insert" on public.smart_home_commands;
drop policy if exists "smart home commands read" on public.smart_home_commands;
drop policy if exists "smart home app state read" on public.smart_home_app_state;
drop policy if exists "smart home app state write" on public.smart_home_app_state;
drop policy if exists "smart home events read" on public.smart_home_events;
drop policy if exists "smart home pairing read" on public.smart_home_pairing_codes;

create policy "smart home devices read"
  on public.smart_home_devices for select
  to anon, authenticated
  using (false);

create policy "smart home device states read"
  on public.smart_home_device_states for select
  to anon, authenticated
  using (false);

create policy "smart home commands insert"
  on public.smart_home_commands for insert
  to anon, authenticated
  with check (false);

create policy "smart home commands read"
  on public.smart_home_commands for select
  to anon, authenticated
  using (false);

create policy "smart home app state read"
  on public.smart_home_app_state for select
  to anon, authenticated
  using (false);

create policy "smart home app state write"
  on public.smart_home_app_state for all
  to anon, authenticated
  using (false)
  with check (false);

create policy "smart home events read"
  on public.smart_home_events for select
  to anon, authenticated
  using (false);

create policy "smart home pairing read"
  on public.smart_home_pairing_codes for select
  to anon, authenticated
  using (false);

do $$
begin
  alter publication supabase_realtime add table public.smart_home_devices;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.smart_home_device_states;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.smart_home_commands;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.smart_home_app_state;
exception when duplicate_object then null;
end $$;
`
