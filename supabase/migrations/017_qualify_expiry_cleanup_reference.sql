-- Corrige la limpieza de expiración calificando expires_at para evitar ambigüedad
-- con la columna de salida de validate_access_key.
create or replace function public.validate_access_key(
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
  v_label text := nullif(trim(p_device_label), '');
  v_prod text := upper(trim(p_product));
begin
  if v_prod not in ('CS2', 'ROBLOX', 'REMOTE') then
    return query select false, 'unsupported_product', null::uuid, null::timestamptz;
    return;
  end if;
  update public.access_keys as ak
  set device_fingerprint_hash = null, device_label = null,
      activated_at = null, last_validated_at = null, status = 'expired'
  where ak.status = 'active' and ak.expires_at <= now()
    and ak.device_fingerprint_hash is not null;
  v_hash := encode(extensions.digest(convert_to(p_device_fingerprint, 'UTF8'), 'sha256'::text), 'hex');
  select * into v_key from public.access_keys as ak
  where ak.product = v_prod and ak.key_code = upper(trim(p_key_code)) for update;
  if not found then return query select false, 'not_found', null::uuid, null::timestamptz; return; end if;
  if v_key.status <> 'active' then return query select false, v_key.status::text, v_key.id, v_key.expires_at; return; end if;
  if v_key.expires_at <= now() then
    update public.access_keys as ak set status = 'expired', device_fingerprint_hash = null,
      device_label = null, activated_at = null, last_validated_at = null where ak.id = v_key.id;
    insert into public.key_audit_log (key_id, key_code, event_type, source)
      values (v_key.id, v_key.key_code, 'expired', 'validator:' || v_prod);
    return query select false, 'expired', v_key.id, v_key.expires_at; return;
  end if;
  if v_key.device_fingerprint_hash is null then
    begin
      update public.access_keys as ak set device_fingerprint_hash = v_hash,
        device_label = v_label, activated_at = now(), last_validated_at = now(),
        activation_count = activation_count + 1 where ak.id = v_key.id;
    exception when unique_violation then
      insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
        values (v_key.id, v_key.key_code, 'device_already_bound', 'validator:' || v_prod, v_label);
      return query select false, 'device_already_bound', v_key.id, v_key.expires_at; return;
    end;
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
      values (v_key.id, v_key.key_code, 'activated', 'validator:' || v_prod, v_label);
    return query select true, 'activated', v_key.id, v_key.expires_at; return;
  end if;
  if v_key.device_fingerprint_hash <> v_hash then
    insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
      values (v_key.id, v_key.key_code, 'device_mismatch', 'validator:' || v_prod, v_label);
    return query select false, 'device_mismatch', v_key.id, v_key.expires_at; return;
  end if;
  update public.access_keys as ak set last_validated_at = now() where ak.id = v_key.id;
  insert into public.key_audit_log (key_id, key_code, event_type, source, device_label)
    values (v_key.id, v_key.key_code, 'validated', 'validator:' || v_prod, v_label);
  return query select true, 'ok', v_key.id, v_key.expires_at;
end;
$$;

grant execute on function public.validate_access_key(text, text, text, text) to anon, authenticated;
