create or replace function public.admin_create_key(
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
  if v_product not in ('CS2', 'REMOTE') then
    raise exception 'unsupported product';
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
  values (v_key.id, v_key.key_code, 'generated', 'admin:' || v_product);

  return query select v_key.id, v_key.product, v_key.key_code, v_key.status::text,
                       v_key.duration_days, v_key.expires_at;
end;
$$;

drop function if exists public.admin_create_key(text, text, integer);
create function public.admin_create_key(
  p_admin_password text,
  p_key_code text,
  p_duration_days integer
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

  insert into public.access_keys (product, key_code, duration_days, expires_at)
  values ('REMOTE', p_key_code, p_duration_days, now() + make_interval(days => p_duration_days))
  returning * into v_key;

  insert into public.key_audit_log (key_id, key_code, event_type, source)
  values (v_key.id, v_key.key_code, 'generated', 'admin:REMOTE');

  return query select v_key.id, v_key.key_code, v_key.status::text,
                       v_key.duration_days, v_key.expires_at;
end;
$$;

grant execute on function public.admin_create_key(text, text, text, integer), public.admin_create_key(text, text, integer) to anon, authenticated;
