create extension if not exists pgcrypto;

create type public.key_status as enum ('active', 'suspended', 'revoked', 'expired');

create table public.access_keys (
  id uuid primary key default gen_random_uuid(),
  key_code text not null unique,
  status public.key_status not null default 'active',
  duration_days integer not null check (duration_days in (1, 7, 30)),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  device_fingerprint_hash text,
  device_label text,
  activated_at timestamptz,
  last_validated_at timestamptz,
  activation_count integer not null default 0,
  reset_count integer not null default 0,
  notes text,
  updated_at timestamptz not null default now()
);

create index access_keys_status_idx on public.access_keys (status);
create index access_keys_expires_at_idx on public.access_keys (expires_at);
create unique index access_keys_device_fingerprint_idx on public.access_keys (device_fingerprint_hash) where device_fingerprint_hash is not null;

create table public.key_audit_log (
  id bigint generated always as identity primary key,
  key_id uuid references public.access_keys(id) on delete set null,
  key_code text,
  event_type text not null check (event_type in ('generated', 'activated', 'validated', 'device_mismatch', 'reset', 'edited', 'suspended', 'revoked', 'expired')),
  source text,
  device_label text,
  created_at timestamptz not null default now()
);

create index key_audit_log_created_at_idx on public.key_audit_log (created_at desc);
create index key_audit_log_key_id_idx on public.key_audit_log (key_id);

create table public.admin_settings (
  id smallint primary key default 1 check (id = 1),
  password_hash text not null,
  updated_at timestamptz not null default now()
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger access_keys_set_updated_at
before update on public.access_keys
for each row execute function public.set_updated_at();

create or replace function public.admin_password_valid(p_admin_password text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_settings
    where id = 1
      and password_hash = encode(extensions.digest(convert_to(p_admin_password, 'UTF8'), 'sha256'::text), 'hex')
  );
$$;

create or replace function public.admin_dashboard(p_admin_password text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;

  return jsonb_build_object(
    'total_keys', (select count(*) from public.access_keys),
    'active_keys', (select count(*) from public.access_keys where status = 'active' and expires_at > now()),
    'bound_devices', (select count(*) from public.access_keys where device_fingerprint_hash is not null),
    'expiring_soon', (select count(*) from public.access_keys where status = 'active' and expires_at > now() and expires_at <= now() + interval '72 hours')
  );
end;
$$;

create or replace function public.admin_list_keys(p_admin_password text)
returns table (
  id uuid,
  key_code text,
  status text,
  duration_days integer,
  issued_at timestamptz,
  expires_at timestamptz,
  device_label text,
  activated_at timestamptz,
  last_validated_at timestamptz,
  activation_count integer,
  reset_count integer,
  notes text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;

  return query
  select ak.id, ak.key_code, ak.status::text, ak.duration_days, ak.issued_at, ak.expires_at,
         ak.device_label, ak.activated_at, ak.last_validated_at, ak.activation_count, ak.reset_count, ak.notes
  from public.access_keys ak
  order by ak.issued_at desc;
end;
$$;

create or replace function public.admin_recent_events(p_admin_password text, p_limit integer default 100)
returns table (
  id bigint,
  key_code text,
  event_type text,
  source text,
  device_label text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;

  return query
  select l.id, l.key_code, l.event_type, l.source, l.device_label, l.created_at
  from public.key_audit_log l
  order by l.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 250);
end;
$$;

create or replace function public.admin_create_key(
  p_admin_password text,
  p_key_code text,
  p_duration_days integer,
  p_notes text default null
)
returns table (id uuid, key_code text, status text, duration_days integer, expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key public.access_keys;
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  if p_duration_days not in (1, 7, 30) then
    raise exception 'duration must be 1, 7 or 30 days';
  end if;
  if p_key_code !~ '^[A-Z0-9-]{12,64}$' then
    raise exception 'invalid key format';
  end if;

  insert into public.access_keys (key_code, duration_days, expires_at, notes)
  values (p_key_code, p_duration_days, now() + make_interval(days => p_duration_days), nullif(trim(p_notes), ''))
  returning * into v_key;

  insert into public.key_audit_log (key_id, key_code, event_type, source)
  values (v_key.id, v_key.key_code, 'generated', 'admin');

  return query select v_key.id, v_key.key_code, v_key.status::text, v_key.duration_days, v_key.expires_at;
end;
$$;

create or replace function public.admin_update_key(
  p_admin_password text,
  p_key_id uuid,
  p_status text default null,
  p_expires_at timestamptz default null,
  p_extra_days integer default 0,
  p_notes text default null
)
returns table (id uuid, key_code text, status text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key public.access_keys;
  v_event text := 'edited';
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  if coalesce(p_extra_days, 0) < 0 or coalesce(p_extra_days, 0) > 3650 then
    raise exception 'extra days out of range';
  end if;
  if p_status is not null and p_status not in ('active', 'suspended', 'revoked') then
    raise exception 'invalid status';
  end if;

  update public.access_keys
  set status = coalesce(p_status::public.key_status, status),
      expires_at = coalesce(p_expires_at, expires_at) + make_interval(days => coalesce(p_extra_days, 0)),
      notes = coalesce(p_notes, notes)
  where id = p_key_id
  returning * into v_key;

  if not found then raise exception 'key not found'; end if;
  if p_status = 'suspended' then v_event := 'suspended'; end if;
  if p_status = 'revoked' then v_event := 'revoked'; end if;

  insert into public.key_audit_log (key_id, key_code, event_type, source)
  values (v_key.id, v_key.key_code, v_event, 'admin');

  return query select v_key.id, v_key.key_code, v_key.status::text, v_key.expires_at;
end;
$$;

create or replace function public.admin_reset_device(p_admin_password text, p_key_id uuid)
returns table (id uuid, key_code text, reset_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key public.access_keys;
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;

  update public.access_keys
  set device_fingerprint_hash = null,
      device_label = null,
      activated_at = null,
      last_validated_at = null,
      reset_count = reset_count + 1
  where id = p_key_id
  returning * into v_key;

  if not found then raise exception 'key not found'; end if;

  insert into public.key_audit_log (key_id, key_code, event_type, source)
  values (v_key.id, v_key.key_code, 'reset', 'admin');

  return query select v_key.id, v_key.key_code, v_key.reset_count;
end;
$$;

create or replace function public.validate_access_key(
  p_key_code text,
  p_device_fingerprint text,
  p_device_label text default null
)
returns table (valid boolean, reason text, key_id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key public.access_keys;
  v_hash text;
begin
  v_hash := encode(extensions.digest(convert_to(p_device_fingerprint, 'UTF8'), 'sha256'::text), 'hex');
  select * into v_key from public.access_keys where key_code = upper(trim(p_key_code)) for update;

  if not found then
    return query select false, 'not_found', null::uuid, null::timestamptz;
    return;
  end if;
  if v_key.status <> 'active' then
    return query select false, v_key.status::text, v_key.id, v_key.expires_at;
    return;
  end if;
  if v_key.expires_at <= now() then
    update public.access_keys set status = 'expired' where id = v_key.id;
    insert into public.key_audit_log (key_id, key_code, event_type, source) values (v_key.id, v_key.key_code, 'expired', 'validator');
    return query select false, 'expired', v_key.id, v_key.expires_at;
    return;
  end if;
  if v_key.device_fingerprint_hash is null then
    update public.access_keys
    set device_fingerprint_hash = v_hash,
        device_label = nullif(trim(p_device_label), ''),
        activated_at = now(),
        last_validated_at = now(),
        activation_count = activation_count + 1
    where id = v_key.id;
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label) values (v_key.id, v_key.key_code, 'activated', 'validator', nullif(trim(p_device_label), ''));
    return query select true, 'activated', v_key.id, v_key.expires_at;
    return;
  end if;
  if v_key.device_fingerprint_hash <> v_hash then
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label) values (v_key.id, v_key.key_code, 'device_mismatch', 'validator', nullif(trim(p_device_label), ''));
    return query select false, 'device_mismatch', v_key.id, v_key.expires_at;
    return;
  end if;

  update public.access_keys set last_validated_at = now() where id = v_key.id;
  insert into public.key_audit_log (key_id, key_code, event_type, source, device_label) values (v_key.id, v_key.key_code, 'validated', 'validator', nullif(trim(p_device_label), ''));
  return query select true, 'ok', v_key.id, v_key.expires_at;
end;
$$;

alter table public.access_keys enable row level security;
alter table public.key_audit_log enable row level security;
alter table public.admin_settings enable row level security;

revoke all on public.access_keys, public.key_audit_log, public.admin_settings from anon, authenticated;
grant execute on function public.admin_dashboard(text), public.admin_list_keys(text), public.admin_recent_events(text, integer), public.admin_create_key(text, text, integer, text), public.admin_update_key(text, uuid, text, timestamptz, integer, text), public.admin_reset_device(text, uuid), public.validate_access_key(text, text, text) to anon, authenticated;
