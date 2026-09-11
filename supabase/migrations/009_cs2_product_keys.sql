alter table public.access_keys
  add column if not exists product text not null default 'CS2';

alter table public.access_keys
  drop constraint if exists access_keys_product_check;

alter table public.access_keys
  add constraint access_keys_product_check check (product in ('CS2', 'REMOTE'));

create index if not exists access_keys_product_status_idx
  on public.access_keys (product, status);

drop function if exists public.admin_list_keys(text);
create function public.admin_list_keys(p_admin_password text)
returns table (
  id uuid,
  product text,
  key_code text,
  status text,
  duration_days integer,
  issued_at timestamptz,
  expires_at timestamptz,
  device_label text,
  activated_at timestamptz,
  last_validated_at timestamptz,
  activation_count integer,
  reset_count integer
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
  select ak.id, ak.product, ak.key_code, ak.status::text, ak.duration_days,
         ak.issued_at, ak.expires_at, ak.device_label, ak.activated_at,
         ak.last_validated_at, ak.activation_count, ak.reset_count
  from public.access_keys ak
  order by ak.issued_at desc;
end;
$$;

drop function if exists public.admin_create_key(text, text, integer, text);
drop function if exists public.admin_create_key(text, text, integer);
create function public.admin_create_key(
  p_admin_password text,
  p_product text,
  p_key_code text,
  p_duration_days integer
)
returns table (id uuid, product text, key_code text, status text, duration_days integer, expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key public.access_keys;
  v_product text := upper(trim(p_product));
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  if v_product <> 'CS2' then
    raise exception 'product must be CS2';
  end if;
  if p_duration_days not in (1, 7, 30) then
    raise exception 'duration must be 1, 7 or 30 days';
  end if;
  if p_key_code !~ '^[A-Z0-9-]{12,64}$' then
    raise exception 'invalid key format';
  end if;

  insert into public.access_keys (product, key_code, duration_days, expires_at)
  values (v_product, p_key_code, p_duration_days, now() + make_interval(days => p_duration_days))
  returning * into v_key;

  insert into public.key_audit_log (key_id, key_code, event_type, source)
  values (v_key.id, v_key.key_code, 'generated', 'admin:CS2');

  return query select v_key.id, v_key.product, v_key.key_code, v_key.status::text,
                       v_key.duration_days, v_key.expires_at;
end;
$$;

drop function if exists public.validate_access_key(text, text, text, text);
create function public.validate_access_key(
  p_product text,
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
  if upper(trim(p_product)) <> 'CS2' then
    return query select false, 'unsupported_product', null::uuid, null::timestamptz;
    return;
  end if;

  v_hash := encode(extensions.digest(convert_to(p_device_fingerprint, 'UTF8'), 'sha256'::text), 'hex');
  select * into v_key
  from public.access_keys
  where product = 'CS2' and key_code = upper(trim(p_key_code))
  for update;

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
    insert into public.key_audit_log (key_id, key_code, event_type, source)
    values (v_key.id, v_key.key_code, 'expired', 'validator:CS2');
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
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
    values (v_key.id, v_key.key_code, 'activated', 'validator:CS2', nullif(trim(p_device_label), ''));
    return query select true, 'activated', v_key.id, v_key.expires_at;
    return;
  end if;
  if v_key.device_fingerprint_hash <> v_hash then
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
    values (v_key.id, v_key.key_code, 'device_mismatch', 'validator:CS2', nullif(trim(p_device_label), ''));
    return query select false, 'device_mismatch', v_key.id, v_key.expires_at;
    return;
  end if;

  update public.access_keys set last_validated_at = now() where id = v_key.id;
  insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
  values (v_key.id, v_key.key_code, 'validated', 'validator:CS2', nullif(trim(p_device_label), ''));
  return query select true, 'ok', v_key.id, v_key.expires_at;
end;
$$;

grant execute on function public.admin_list_keys(text), public.admin_create_key(text, text, text, integer), public.validate_access_key(text, text, text, text) to anon, authenticated;
