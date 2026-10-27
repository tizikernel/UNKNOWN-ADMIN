-- Allow a single device to activate multiple PROXY keys.
-- Each access_keys row still stores only one device fingerprint, so each key remains bound to one device.
-- Preserve the existing one-active-key-per-device rule for all non-PROXY products.
DROP INDEX IF EXISTS public.access_keys_device_fingerprint_idx;
CREATE UNIQUE INDEX access_keys_non_proxy_device_fingerprint_idx
  ON public.access_keys USING btree (device_fingerprint_hash)
  WHERE device_fingerprint_hash IS NOT NULL
    AND status = 'active'::key_status
    AND product IS DISTINCT FROM 'PROXY';
