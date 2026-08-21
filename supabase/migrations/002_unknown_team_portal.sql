create type public.portal_role as enum ('admin', 'reseller');
create type public.account_status as enum ('active', 'suspended');

create table public.portal_accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (username ~ '^[A-Za-z0-9_-]{3,32}$'),
  password_hash text not null,
  role public.portal_role not null default 'reseller',
  status public.account_status not null default 'active',
  credits integer not null default 0 check (credits >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.referral_tokens (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  initial_credits integer not null default 0 check (initial_credits >= 0),
  is_active boolean not null default true,
  max_uses integer,
  uses integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create table public.product_catalog (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.online_updates (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text,
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.key_audit_log drop constraint if exists key_audit_log_event_type_check;
alter table public.key_audit_log add constraint key_audit_log_event_type_check check (event_type in ('generated','activated','validated','device_mismatch','reset','edited','suspended','revoked','expired','reseller_registered','credits_added'));

alter table public.access_keys add column if not exists account_id uuid references public.portal_accounts(id) on delete set null;
alter table public.access_keys add column if not exists product_name text not null default 'Acceso estándar';
alter table public.access_keys add column if not exists device_limit integer not null default 1 check (device_limit between 1 and 5);
alter table public.access_keys add column if not exists is_admin_key boolean not null default false;

create index if not exists access_keys_account_id_idx on public.access_keys(account_id);
create index if not exists portal_accounts_role_idx on public.portal_accounts(role);

insert into public.portal_accounts (username, password_hash, role, credits)
select 'admin', password_hash, 'admin', 1000000 from public.admin_settings where id = 1
on conflict (username) do nothing;

insert into public.product_catalog (name) values ('PUBG MOBILE'), ('LAST ISLAND OF SURVIVAL'), ('FREE FIRE') on conflict (name) do nothing;

create trigger portal_accounts_set_updated_at before update on public.portal_accounts for each row execute function public.set_updated_at();

create or replace function public.portal_password_hash(p_password text)
returns text language sql immutable as $$
  select encode(extensions.digest(convert_to(p_password, 'UTF8'), 'sha256'::text), 'hex');
$$;

create or replace function public.portal_authenticate(p_username text, p_password text)
returns table(id uuid, username text, role text, credits integer, status text)
language plpgsql security definer set search_path = public as $$
begin
  return query select a.id, a.username, a.role::text, a.credits, a.status::text
  from public.portal_accounts a
  where lower(a.username) = lower(trim(p_username))
    and a.password_hash = public.portal_password_hash(p_password)
    and a.status = 'active';
end;
$$;

create or replace function public.portal_register_reseller(p_username text, p_password text, p_referral_token text)
returns table(id uuid, username text, role text, credits integer)
language plpgsql security definer set search_path = public as $$
declare v_token public.referral_tokens; v_account public.portal_accounts;
begin
  select * into v_token from public.referral_tokens where token = upper(trim(p_referral_token)) and is_active = true for update;
  if not found then raise exception 'token de referido inválido'; end if;
  if v_token.expires_at is not null and v_token.expires_at <= now() then raise exception 'token de referido vencido'; end if;
  if v_token.max_uses is not null and v_token.uses >= v_token.max_uses then raise exception 'token de referido agotado'; end if;
  insert into public.portal_accounts(username,password_hash,role,credits) values (trim(p_username),public.portal_password_hash(p_password),'reseller',v_token.initial_credits) returning * into v_account;
  update public.referral_tokens set uses = uses + 1 where id = v_token.id;
  insert into public.key_audit_log(event_type,source,device_label) values ('generated','reseller_registered',v_account.username);
  return query select v_account.id,v_account.username,v_account.role::text,v_account.credits;
end;
$$;

create or replace function public.portal_dashboard(p_account_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_account public.portal_accounts;
begin
  select * into v_account from public.portal_accounts where id=p_account_id and status='active';
  if not found then raise exception 'sesión no válida'; end if;
  if v_account.role = 'admin' then
    return jsonb_build_object(
      'role','admin','username',v_account.username,'credits',v_account.credits,
      'total_resellers',(select count(*) from public.portal_accounts where role='reseller'),
      'active_keys',(select count(*) from public.access_keys where status='active' and expires_at>now()),
      'available_tokens',(select count(*) from public.referral_tokens where is_active=true and (expires_at is null or expires_at>now()) and (max_uses is null or uses<max_uses)),
      'available_updates',(select count(*) from public.online_updates where is_active=true),
      'total_admin_keys',(select count(*) from public.access_keys where is_admin_key=true)
    );
  end if;
  return jsonb_build_object(
    'role','reseller','username',v_account.username,'credits',v_account.credits,
    'active_keys',(select count(*) from public.access_keys where account_id=v_account.id and status='active' and expires_at>now()),
    'expired_keys',(select count(*) from public.access_keys where account_id=v_account.id and (status in ('expired','revoked') or expires_at<=now())),
    'member_since',v_account.created_at
  );
end;
$$;

create or replace function public.portal_list_products(p_account_id uuid)
returns table(id uuid,name text) language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and status='active') then raise exception 'sesión no válida'; end if;
  return query select p.id,p.name from public.product_catalog p where p.is_active=true order by p.name;
end;
$$;

create or replace function public.portal_list_keys(p_account_id uuid)
returns table(id uuid,key_code text,status text,product_name text,device_limit integer,duration_days integer,device_label text,issued_at timestamptz,expires_at timestamptz,notes text,owner_username text,is_admin_key boolean)
language plpgsql security definer set search_path = public as $$
declare v_role public.portal_role;
begin
  select role into v_role from public.portal_accounts where id=p_account_id and status='active';
  if not found then raise exception 'sesión no válida'; end if;
  return query select k.id,k.key_code,k.status::text,k.product_name,k.device_limit,k.duration_days,k.device_label,k.issued_at,k.expires_at,k.notes,coalesce(a.username,'—'),k.is_admin_key
  from public.access_keys k left join public.portal_accounts a on a.id=k.account_id
  where v_role='admin' or k.account_id=p_account_id order by k.issued_at desc;
end;
$$;

create or replace function public.portal_generate_keys(p_account_id uuid,p_product_name text,p_device_limit integer,p_duration_days integer,p_quantity integer,p_is_admin_key boolean default false)
returns table(id uuid,key_code text,expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare v_account public.portal_accounts; v_key public.access_keys; v_counter integer;
begin
  select * into v_account from public.portal_accounts where id=p_account_id and status='active' for update;
  if not found then raise exception 'sesión no válida'; end if;
  if p_duration_days < 1 or p_duration_days > 3650 then raise exception 'la duración debe ser entre 1 y 3650 días'; end if;
  if p_device_limit < 1 or p_device_limit > 5 then raise exception 'el límite debe ser entre 1 y 5 dispositivos'; end if;
  if p_quantity < 1 or p_quantity > 50 then raise exception 'la cantidad debe ser entre 1 y 50'; end if;
  if v_account.role='reseller' and v_account.credits < p_quantity then raise exception 'créditos insuficientes'; end if;
  if p_is_admin_key and v_account.role <> 'admin' then raise exception 'sin permisos'; end if;
  for v_counter in 1..p_quantity loop
    insert into public.access_keys(key_code,duration_days,expires_at,account_id,product_name,device_limit,is_admin_key)
    values ('UT-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6))||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6))||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6)),p_duration_days,now()+make_interval(days=>p_duration_days),p_account_id,trim(p_product_name),p_device_limit,p_is_admin_key)
    returning * into v_key;
    insert into public.key_audit_log(key_id,key_code,event_type,source) values(v_key.id,v_key.key_code,'generated',v_account.username);
    return query select v_key.id,v_key.key_code,v_key.expires_at;
  end loop;
  if v_account.role='reseller' then update public.portal_accounts set credits=credits-p_quantity where id=v_account.id; end if;
end;
$$;

create or replace function public.portal_list_resellers(p_account_id uuid)
returns table(id uuid,username text,status text,credits integer,created_at timestamptz,total_keys bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and role='admin' and status='active') then raise exception 'sin permisos'; end if;
  return query select a.id,a.username,a.status::text,a.credits,a.created_at,count(k.id) from public.portal_accounts a left join public.access_keys k on k.account_id=a.id where a.role='reseller' group by a.id order by a.created_at desc;
end;
$$;

create or replace function public.portal_add_credits(p_account_id uuid,p_reseller_id uuid,p_credits integer)
returns table(id uuid,credits integer) language plpgsql security definer set search_path = public as $$
declare v_account public.portal_accounts;
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and role='admin' and status='active') then raise exception 'sin permisos'; end if;
  if p_credits < 1 or p_credits > 1000000 then raise exception 'cantidad inválida'; end if;
  update public.portal_accounts set credits=credits+p_credits where id=p_reseller_id and role='reseller' returning * into v_account;
  if not found then raise exception 'revendedor no encontrado'; end if;
  return query select v_account.id,v_account.credits;
end;
$$;

create or replace function public.portal_set_reseller_status(p_account_id uuid,p_reseller_id uuid,p_status text)
returns table(id uuid,status text) language plpgsql security definer set search_path = public as $$
declare v_account public.portal_accounts;
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and role='admin' and status='active') then raise exception 'sin permisos'; end if;
  if p_status not in ('active','suspended') then raise exception 'estado inválido'; end if;
  update public.portal_accounts set status=p_status::public.account_status where id=p_reseller_id and role='reseller' returning * into v_account;
  if not found then raise exception 'revendedor no encontrado'; end if;
  return query select v_account.id,v_account.status::text;
end;
$$;

create or replace function public.portal_create_referral_token(p_account_id uuid,p_initial_credits integer,p_max_uses integer default null)
returns table(token text,initial_credits integer,max_uses integer) language plpgsql security definer set search_path = public as $$
declare v_token public.referral_tokens;
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and role='admin' and status='active') then raise exception 'sin permisos'; end if;
  insert into public.referral_tokens(token,initial_credits,max_uses) values('UTR-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),p_initial_credits,p_max_uses) returning * into v_token;
  return query select v_token.token,v_token.initial_credits,v_token.max_uses;
end;
$$;

create or replace function public.portal_reset_all_devices(p_account_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and role='admin' and status='active') then raise exception 'sin permisos'; end if;
  update public.access_keys set device_fingerprint_hash=null,device_label=null,activated_at=null,last_validated_at=null,reset_count=reset_count+1;
  get diagnostics v_count = row_count;
  insert into public.key_audit_log(event_type,source) values('reset','admin_all_devices');
  return v_count;
end;
$$;

alter table public.portal_accounts enable row level security;
alter table public.referral_tokens enable row level security;
alter table public.product_catalog enable row level security;
alter table public.online_updates enable row level security;
revoke all on public.portal_accounts,public.referral_tokens,public.product_catalog,public.online_updates from anon,authenticated;
grant execute on function public.portal_authenticate(text,text),public.portal_register_reseller(text,text,text),public.portal_dashboard(uuid),public.portal_list_products(uuid),public.portal_list_keys(uuid),public.portal_generate_keys(uuid,text,integer,integer,integer,boolean),public.portal_list_resellers(uuid),public.portal_add_credits(uuid,uuid,integer),public.portal_set_reseller_status(uuid,uuid,text),public.portal_create_referral_token(uuid,integer,integer),public.portal_reset_all_devices(uuid) to anon,authenticated;
