create or replace function public.portal_list_products(p_account_id uuid)
returns table(id uuid,name text) language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.portal_accounts a where a.id=p_account_id and a.status='active') then raise exception 'sesión no válida'; end if;
  return query select p.id,p.name from public.product_catalog p where p.is_active=true order by p.name;
end; $$;

create or replace function public.portal_list_keys(p_account_id uuid)
returns table(id uuid,key_code text,status text,product_name text,device_limit integer,duration_days integer,device_label text,issued_at timestamptz,expires_at timestamptz,notes text,owner_username text,is_admin_key boolean) language plpgsql security definer set search_path=public as $$
declare v_role public.portal_role;
begin
  select a.role into v_role from public.portal_accounts a where a.id=p_account_id and a.status='active';
  if not found then raise exception 'sesión no válida'; end if;
  return query select k.id,k.key_code,k.status::text,k.product_name,k.device_limit,k.duration_days,k.device_label,k.issued_at,k.expires_at,k.notes,coalesce(a.username,'—'),k.is_admin_key from public.access_keys k left join public.portal_accounts a on a.id=k.account_id where v_role='admin' or k.account_id=p_account_id order by k.issued_at desc;
end; $$;

create or replace function public.portal_list_events(p_account_id uuid,p_limit integer default 50)
returns table(id bigint,key_code text,event_type text,source text,device_label text,created_at timestamptz) language plpgsql security definer set search_path=public as $$
declare v_role public.portal_role; v_username text;
begin
  select a.role,a.username into v_role,v_username from public.portal_accounts a where a.id=p_account_id and a.status='active';
  if not found then raise exception 'sesión no válida'; end if;
  return query select l.id,l.key_code,l.event_type,l.source,l.device_label,l.created_at from public.key_audit_log l left join public.access_keys k on k.id=l.key_id where v_role='admin' or k.account_id=p_account_id or l.source=v_username order by l.created_at desc limit least(greatest(coalesce(p_limit,50),1),200);
end; $$;

create or replace function public.portal_list_tokens(p_account_id uuid)
returns table(id uuid,token text,initial_credits integer,is_active boolean,max_uses integer,uses integer,created_at timestamptz,expires_at timestamptz) language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.portal_accounts a where a.id=p_account_id and a.role='admin' and a.status='active') then raise exception 'sin permisos'; end if;
  return query select t.id,t.token,t.initial_credits,t.is_active,t.max_uses,t.uses,t.created_at,t.expires_at from public.referral_tokens t order by t.created_at desc;
end; $$;

create or replace function public.portal_list_updates(p_account_id uuid)
returns table(id uuid,title text,message text,is_active boolean,created_at timestamptz) language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.portal_accounts a where a.id=p_account_id and a.status='active') then raise exception 'sesión no válida'; end if;
  return query select u.id,u.title,u.message,u.is_active,u.created_at from public.online_updates u order by u.created_at desc;
end; $$;

create or replace function public.portal_list_resellers(p_account_id uuid)
returns table(id uuid,username text,status text,credits integer,created_at timestamptz,total_keys bigint) language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.portal_accounts x where x.id=p_account_id and x.role='admin' and x.status='active') then raise exception 'sin permisos'; end if;
  return query select a.id,a.username,a.status::text,a.credits,a.created_at,count(k.id) from public.portal_accounts a left join public.access_keys k on k.account_id=a.id where a.role='reseller' group by a.id order by a.created_at desc;
end; $$;

create or replace function public.portal_generate_keys(p_account_id uuid,p_product_name text,p_device_limit integer,p_duration_days integer,p_quantity integer,p_is_admin_key boolean default false)
returns table(id uuid,key_code text,expires_at timestamptz) language plpgsql security definer set search_path=public as $$
declare v_account public.portal_accounts; v_key public.access_keys; v_counter integer;
begin
  select * into v_account from public.portal_accounts a where a.id=p_account_id and a.status='active' for update;
  if not found then raise exception 'sesión no válida'; end if;
  if p_duration_days<1 or p_duration_days>3650 then raise exception 'la duración debe ser entre 1 y 3650 días'; end if;
  if p_device_limit<1 or p_device_limit>5 then raise exception 'el límite debe ser entre 1 y 5 dispositivos'; end if;
  if p_quantity<1 or p_quantity>50 then raise exception 'la cantidad debe ser entre 1 y 50'; end if;
  if v_account.role='reseller' and v_account.credits<p_quantity then raise exception 'créditos insuficientes'; end if;
  if p_is_admin_key and v_account.role<>'admin' then raise exception 'sin permisos'; end if;
  for v_counter in 1..p_quantity loop
    insert into public.access_keys(key_code,duration_days,expires_at,account_id,product_name,device_limit,is_admin_key) values('UT-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6))||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6))||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6)),p_duration_days,now()+make_interval(days=>p_duration_days),p_account_id,trim(p_product_name),p_device_limit,p_is_admin_key) returning * into v_key;
    insert into public.key_audit_log(key_id,key_code,event_type,source) values(v_key.id,v_key.key_code,'generated',v_account.username);
    return query select v_key.id,v_key.key_code,v_key.expires_at;
  end loop;
  if v_account.role='reseller' then update public.portal_accounts a set credits=a.credits-p_quantity where a.id=v_account.id; end if;
end; $$;

create or replace function public.portal_add_credits(p_account_id uuid,p_reseller_id uuid,p_credits integer)
returns table(id uuid,credits integer) language plpgsql security definer set search_path=public as $$
declare v_account public.portal_accounts;
begin
  if not exists(select 1 from public.portal_accounts a where a.id=p_account_id and a.role='admin' and a.status='active') then raise exception 'sin permisos'; end if;
  if p_credits<1 or p_credits>1000000 then raise exception 'cantidad inválida'; end if;
  update public.portal_accounts a set credits=a.credits+p_credits where a.id=p_reseller_id and a.role='reseller' returning * into v_account;
  if not found then raise exception 'revendedor no encontrado'; end if;
  insert into public.key_audit_log(event_type,source,device_label) values('credits_added','admin',v_account.username);
  return query select v_account.id,v_account.credits;
end; $$;

create or replace function public.portal_set_reseller_status(p_account_id uuid,p_reseller_id uuid,p_status text)
returns table(id uuid,status text) language plpgsql security definer set search_path=public as $$
declare v_account public.portal_accounts;
begin
  if not exists(select 1 from public.portal_accounts a where a.id=p_account_id and a.role='admin' and a.status='active') then raise exception 'sin permisos'; end if;
  if p_status not in ('active','suspended') then raise exception 'estado inválido'; end if;
  update public.portal_accounts a set status=p_status::public.account_status where a.id=p_reseller_id and a.role='reseller' returning * into v_account;
  if not found then raise exception 'revendedor no encontrado'; end if;
  return query select v_account.id,v_account.status::text;
end; $$;

create or replace function public.portal_create_referral_token(p_account_id uuid,p_initial_credits integer,p_max_uses integer default null)
returns table(token text,initial_credits integer,max_uses integer) language plpgsql security definer set search_path=public as $$
declare v_token public.referral_tokens;
begin
  if not exists(select 1 from public.portal_accounts a where a.id=p_account_id and a.role='admin' and a.status='active') then raise exception 'sin permisos'; end if;
  insert into public.referral_tokens(token,initial_credits,max_uses) values('UTR-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),p_initial_credits,p_max_uses) returning * into v_token;
  return query select v_token.token,v_token.initial_credits,v_token.max_uses;
end; $$;

create or replace function public.portal_reset_all_devices(p_account_id uuid)
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
  if not exists(select 1 from public.portal_accounts a where a.id=p_account_id and a.role='admin' and a.status='active') then raise exception 'sin permisos'; end if;
  update public.access_keys k set device_fingerprint_hash=null,device_label=null,activated_at=null,last_validated_at=null,reset_count=k.reset_count+1;
  get diagnostics v_count=row_count;
  insert into public.key_audit_log(event_type,source) values('reset','admin_all_devices');
  return v_count;
end; $$;
