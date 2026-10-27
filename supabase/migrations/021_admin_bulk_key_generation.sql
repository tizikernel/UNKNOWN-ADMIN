CREATE OR REPLACE FUNCTION public.admin_create_keys(
  p_admin_password text,
  p_product text,
  p_key_codes text[],
  p_duration_days integer
)
RETURNS TABLE(
  id uuid,
  product text,
  key_code text,
  status text,
  duration_days integer,
  expires_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_product text := upper(trim(coalesce(p_product, '')));
  v_key_code text;
  v_key public.access_keys;
  v_count integer;
BEGIN
  IF NOT public.admin_password_valid(p_admin_password) THEN
    RAISE EXCEPTION 'admin authentication failed';
  END IF;
  IF v_product NOT IN ('CS2', 'REMOTE', 'ROBLOX', 'FORNITE', 'PROXY') THEN
    RAISE EXCEPTION 'unsupported product';
  END IF;
  IF p_duration_days NOT IN (1, 7, 30) THEN
    RAISE EXCEPTION 'duration must be 1, 7 or 30 days';
  END IF;
  IF p_key_codes IS NULL THEN
    RAISE EXCEPTION 'key list is required';
  END IF;

  v_count := cardinality(p_key_codes);
  IF v_count < 1 OR v_count > 50 THEN
    RAISE EXCEPTION 'quantity must be between 1 and 50';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM unnest(p_key_codes) AS input(code)
     WHERE input.code IS NULL OR upper(trim(input.code)) !~ '^[A-Z0-9-]{12,64}$'
  ) THEN
    RAISE EXCEPTION 'invalid key format';
  END IF;
  IF (
    SELECT count(DISTINCT upper(trim(input.code)))
      FROM unnest(p_key_codes) AS input(code)
  ) <> v_count THEN
    RAISE EXCEPTION 'duplicate key codes';
  END IF;

  FOREACH v_key_code IN ARRAY p_key_codes LOOP
    v_key_code := upper(trim(v_key_code));
    INSERT INTO public.access_keys (product, key_code, duration_days, expires_at)
    VALUES (v_product, v_key_code, p_duration_days, now() + make_interval(days => p_duration_days))
    RETURNING * INTO v_key;

    INSERT INTO public.key_audit_log (key_id, key_code, event_type, source)
    VALUES (v_key.id, v_key.key_code, 'generated', 'admin:' || v_product);

    RETURN QUERY
    SELECT v_key.id, v_key.product, v_key.key_code, v_key.status::text, v_key.duration_days, v_key.expires_at;
  END LOOP;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.admin_create_keys(text, text, text[], integer) TO anon, authenticated, service_role;
