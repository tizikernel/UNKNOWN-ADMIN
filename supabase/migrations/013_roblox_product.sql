-- ─────────────────────────────────────────────────────────────────────────────
-- 013_roblox_product.sql
-- Agrega el producto ROBLOX con las mismas garantías de seguridad que CS2:
--   · un solo dispositivo por key (fingerprint binding)
--   · expiración, suspensión y revocación
--   · audit log completo
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Ampliar el constraint de producto para aceptar ROBLOX
alter table public.access_keys
  drop constraint if exists access_keys_product_check;

alter table public.access_keys
  add constraint access_keys_product_check
  check (product in ('CS2', 'REMOTE', 'ROBLOX'));

-- 2. Índice de producto+estado para ROBLOX
create index if not exists access_keys_roblox_status_idx
  on public.access_keys (product, status)
  where product = 'ROBLOX';

-- 3. admin_create_key — aceptar ROBLOX
drop function if exists public.admin_create_key(text, text, text, integer);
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
  if v_product not in ('CS2', 'REMOTE', 'ROBLOX') then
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

  return query
    select v_key.id, v_key.product, v_key.key_code, v_key.status::text,
           v_key.duration_days, v_key.expires_at;
end;
$$;

-- 4. validate_access_key — SOLO acepta ROBLOX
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
  v_key    public.access_keys;
  v_hash   text;
  v_label  text := nullif(trim(p_device_label), '');
  v_prod   text := upper(trim(p_product));
begin
  -- SOLO se permite ROBLOX — CS2 y demás son sistemas separados
  if v_prod <> 'ROBLOX' then
    return query select false, 'unsupported_product', null::uuid, null::timestamptz;
    return;
  end if;

  -- Hash del fingerprint (el mismo algoritmo que CS2)
  v_hash := encode(
    extensions.digest(convert_to(p_device_fingerprint, 'UTF8'), 'sha256'::text),
    'hex'
  );

  select * into v_key
  from public.access_keys
  where product = v_prod
    and key_code = upper(trim(p_key_code))
  for update;

  -- Key no existe
  if not found then
    return query select false, 'not_found', null::uuid, null::timestamptz;
    return;
  end if;

  -- Key no activa (suspended / revoked)
  if v_key.status <> 'active' then
    return query select false, v_key.status::text, v_key.id, v_key.expires_at;
    return;
  end if;

  -- Key expirada
  if v_key.expires_at <= now() then
    update public.access_keys set status = 'expired' where id = v_key.id;
    insert into public.key_audit_log (key_id, key_code, event_type, source)
    values (v_key.id, v_key.key_code, 'expired', 'validator:' || v_prod);
    return query select false, 'expired', v_key.id, v_key.expires_at;
    return;
  end if;

  -- Primera activación — vincular dispositivo
  if v_key.device_fingerprint_hash is null then
    begin
      update public.access_keys
      set device_fingerprint_hash = v_hash,
          device_label            = v_label,
          activated_at            = now(),
          last_validated_at       = now(),
          activation_count        = activation_count + 1
      where id = v_key.id;
    exception when unique_violation then
      insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
      values (v_key.id, v_key.key_code, 'device_mismatch', 'validator:' || v_prod, v_label);
      return query select false, 'device_already_bound', v_key.id, v_key.expires_at;
      return;
    end;
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
    values (v_key.id, v_key.key_code, 'activated', 'validator:' || v_prod, v_label);
    return query select true, 'activated', v_key.id, v_key.expires_at;
    return;
  end if;

  -- Dispositivo incorrecto
  if v_key.device_fingerprint_hash <> v_hash then
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
    values (v_key.id, v_key.key_code, 'device_mismatch', 'validator:' || v_prod, v_label);
    return query select false, 'device_mismatch', v_key.id, v_key.expires_at;
    return;
  end if;

  -- Validación correcta
  update public.access_keys set last_validated_at = now() where id = v_key.id;
  insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
  values (v_key.id, v_key.key_code, 'validated', 'validator:' || v_prod, v_label);
  return query select true, 'ok', v_key.id, v_key.expires_at;
end;
$$;

-- 5. Permisos
grant execute on function
  public.admin_create_key(text, text, text, integer),
  public.validate_access_key(text, text, text, text)
to anon, authenticated;

comment on function public.validate_access_key(text, text, text, text)
is 'Valida claves CS2 y ROBLOX con binding de dispositivo único, expiración y audit log.';
