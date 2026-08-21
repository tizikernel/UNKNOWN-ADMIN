drop function if exists public.portal_register_reseller(text,text,text);
drop function if exists public.portal_authenticate(text,text);
drop function if exists public.portal_dashboard(uuid);
drop function if exists public.portal_list_products(uuid);
drop function if exists public.portal_list_keys(uuid);
drop function if exists public.portal_generate_keys(uuid,text,integer,integer,integer,boolean);
drop function if exists public.portal_list_resellers(uuid);
drop function if exists public.portal_add_credits(uuid,uuid,integer);
drop function if exists public.portal_set_reseller_status(uuid,uuid,text);
drop function if exists public.portal_create_referral_token(uuid,integer,integer);
drop function if exists public.portal_reset_all_devices(uuid);
drop function if exists public.portal_list_events(uuid,integer);
drop function if exists public.portal_list_tokens(uuid);
drop function if exists public.portal_list_updates(uuid);
drop function if exists public.portal_password_hash(text);

delete from public.key_audit_log where event_type in ('reseller_registered','credits_added');
alter table public.key_audit_log drop constraint if exists key_audit_log_event_type_check;
alter table public.key_audit_log add constraint key_audit_log_event_type_check check (event_type in ('generated','activated','validated','device_mismatch','reset','edited','suspended','revoked','expired'));

alter table public.access_keys drop column if exists account_id;
alter table public.access_keys drop column if exists device_limit;
alter table public.access_keys drop column if exists is_admin_key;
alter table public.access_keys drop column if exists product_name;
drop index if exists public.access_keys_account_id_idx;
drop index if exists public.portal_accounts_role_idx;

drop table if exists public.referral_tokens;
drop table if exists public.online_updates;
drop table if exists public.product_catalog;
drop table if exists public.portal_accounts;
drop type if exists public.account_status;
drop type if exists public.portal_role;
