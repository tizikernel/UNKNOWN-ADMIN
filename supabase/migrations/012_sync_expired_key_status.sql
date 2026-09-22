-- Mantiene status sincronizado con expires_at aunque nadie intente validar la key.
-- Antes, una key solo pasaba a `expired` dentro de validate_access_key(),
-- por lo que el panel podía mostrar `active` indefinidamente.

create or replace function public.expire_access_keys()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  with expired_keys as (
    update public.access_keys
       set status = 'expired'
     where status = 'active'
       and expires_at <= now()
    returning id, key_code
  )
  insert into public.key_audit_log (key_id, key_code, event_type, source)
  select id, key_code, 'expired', 'system:admin_sync'
    from expired_keys;

  get diagnostics v_count = row_count;
  return v_count;
end;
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

  perform public.expire_access_keys();

  return jsonb_build_object(
    'total_keys', (select count(*) from public.access_keys),
    'active_keys', (select count(*) from public.access_keys where status = 'active'),
    'bound_devices', (select count(*) from public.access_keys where device_fingerprint_hash is not null),
    'expiring_soon', (select count(*) from public.access_keys where status = 'active' and expires_at > now() and expires_at <= now() + interval '72 hours')
  );
end;
$$;

create or replace function public.admin_list_keys(p_admin_password text)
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

  perform public.expire_access_keys();

  return query
  select ak.id,
         ak.product,
         ak.key_code,
         ak.status::text,
         ak.duration_days,
         ak.issued_at,
         ak.expires_at,
         ak.device_label,
         ak.activated_at,
         ak.last_validated_at,
         ak.activation_count,
         ak.reset_count
    from public.access_keys ak
   order by ak.issued_at desc;
end;
$$;

comment on function public.expire_access_keys()
is 'Marca como expired las keys active cuyo expires_at ya pasó y registra el evento una sola vez por transición.';

revoke all on function public.expire_access_keys() from public;
grant execute on function public.admin_dashboard(text), public.admin_list_keys(text) to anon, authenticated;
