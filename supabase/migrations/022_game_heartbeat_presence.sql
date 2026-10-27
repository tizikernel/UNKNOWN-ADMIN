ALTER TABLE public.access_keys
  ADD COLUMN last_seen_at timestamptz,
  ADD COLUMN last_game_package text,
  ADD CONSTRAINT access_keys_last_game_package_check
    CHECK (last_game_package IS NULL OR last_game_package IN ('com.dts.freefireth', 'com.dts.freefiremax'));

CREATE OR REPLACE FUNCTION public.record_game_heartbeat(
  p_product text,
  p_key_code text,
  p_fingerprint_hash text,
  p_game_package text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_product text := upper(trim(coalesce(p_product, '')));
  v_key_code text := upper(trim(coalesce(p_key_code, '')));
  v_updated integer;
BEGIN
  IF v_product <> 'PROXY'
     OR v_key_code !~ '^[A-Z0-9-]{12,64}$'
     OR p_fingerprint_hash IS NULL
     OR p_fingerprint_hash !~ '^[0-9a-f]{64}$'
     OR p_game_package IS NULL
     OR p_game_package NOT IN ('com.dts.freefireth', 'com.dts.freefiremax') THEN
    RETURN false;
  END IF;

  UPDATE public.access_keys AS ak
     SET last_seen_at = now(),
         last_game_package = p_game_package
   WHERE ak.product = 'PROXY'
     AND ak.key_code = v_key_code
     AND ak.status = 'active'
     AND ak.expires_at > now()
     AND ak.device_fingerprint_hash IS NOT NULL
     AND ak.device_fingerprint_hash = p_fingerprint_hash
     AND (ak.last_seen_at IS NULL OR ak.last_seen_at <= now() - interval '20 seconds');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_game_heartbeat(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_game_heartbeat(text, text, text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_playing(p_admin_password text)
RETURNS TABLE(
  id uuid,
  product text,
  key_code text,
  device_label text,
  game_package text,
  last_seen_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.admin_password_valid(p_admin_password) THEN
    RAISE EXCEPTION 'admin authentication failed';
  END IF;

  RETURN QUERY
  SELECT ak.id, ak.product, ak.key_code, ak.device_label, ak.last_game_package, ak.last_seen_at
    FROM public.access_keys AS ak
   WHERE ak.product = 'PROXY'
     AND ak.status = 'active'
     AND ak.expires_at > now()
     AND ak.last_seen_at >= now() - interval '90 seconds'
     AND ak.last_game_package IN ('com.dts.freefireth', 'com.dts.freefiremax')
   ORDER BY ak.last_seen_at DESC
   LIMIT 200;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_playing(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_playing(text) TO anon, authenticated, service_role;

-- Preserve the inspected reset behavior and audit record while clearing ephemeral game presence.
CREATE OR REPLACE FUNCTION public.admin_reset_device(p_admin_password text, p_key_id uuid)
RETURNS TABLE(id uuid, key_code text, reset_count integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_key public.access_keys;
BEGIN
  IF NOT public.admin_password_valid(p_admin_password) THEN
    RAISE EXCEPTION 'admin authentication failed';
  END IF;

  UPDATE public.access_keys AS ak
     SET device_fingerprint_hash = NULL,
         device_label = NULL,
         activated_at = NULL,
         last_validated_at = NULL,
         last_seen_at = NULL,
         last_game_package = NULL,
         reset_count = ak.reset_count + 1
   WHERE ak.id = p_key_id
   RETURNING * INTO v_key;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'key not found';
  END IF;

  INSERT INTO public.key_audit_log(key_id, key_code, event_type, source)
  VALUES (v_key.id, v_key.key_code, 'reset', 'admin');

  RETURN QUERY SELECT v_key.id, v_key.key_code, v_key.reset_count;
END;
$function$;
