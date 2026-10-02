-- La validación puede rechazar una segunda key en el mismo dispositivo.
-- Ese resultado debe registrarse, no convertirse en un error 500.
alter table public.key_audit_log drop constraint if exists key_audit_log_event_type_check;
alter table public.key_audit_log add constraint key_audit_log_event_type_check
  check (event_type = any (array[
    'generated', 'activated', 'validated', 'device_mismatch',
    'device_already_bound', 'reset', 'edited', 'suspended', 'revoked', 'expired'
  ]));
