drop function if exists public.admin_create_key(text,text,integer,text);
drop function if exists public.admin_list_keys(text);
drop function if exists public.admin_update_key(text,uuid,text,timestamptz,integer,text);

create function public.admin_create_key(p_admin_password text,p_key_code text,p_duration_days integer)
returns table(id uuid,key_code text,status text,duration_days integer,expires_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare v_key public.access_keys;
begin
  if not public.admin_password_valid(p_admin_password) then raise exception 'admin authentication failed'; end if;
  if p_duration_days not in (1,7,30) then raise exception 'duration must be 1, 7 or 30 days'; end if;
  if p_key_code !~ '^[A-Z0-9-]{12,64}$' then raise exception 'invalid key format'; end if;
  insert into public.access_keys(key_code,duration_days,expires_at) values(p_key_code,p_duration_days,now()+make_interval(days=>p_duration_days)) returning * into v_key;
  insert into public.key_audit_log(key_id,key_code,event_type,source) values(v_key.id,v_key.key_code,'generated','admin');
  return query select v_key.id,v_key.key_code,v_key.status::text,v_key.duration_days,v_key.expires_at;
end; $$;

create function public.admin_list_keys(p_admin_password text)
returns table(id uuid,key_code text,status text,duration_days integer,issued_at timestamptz,expires_at timestamptz,device_label text,activated_at timestamptz,last_validated_at timestamptz,activation_count integer,reset_count integer)
language plpgsql security definer set search_path=public as $$
begin
  if not public.admin_password_valid(p_admin_password) then raise exception 'admin authentication failed'; end if;
  return query select ak.id,ak.key_code,ak.status::text,ak.duration_days,ak.issued_at,ak.expires_at,ak.device_label,ak.activated_at,ak.last_validated_at,ak.activation_count,ak.reset_count from public.access_keys ak order by ak.issued_at desc;
end; $$;

create function public.admin_update_key(p_admin_password text,p_key_id uuid,p_status text default null,p_expires_at timestamptz default null,p_extra_days integer default 0)
returns table(id uuid,key_code text,status text,expires_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare v_key public.access_keys; v_event text:='edited';
begin
  if not public.admin_password_valid(p_admin_password) then raise exception 'admin authentication failed'; end if;
  if coalesce(p_extra_days,0)<0 or coalesce(p_extra_days,0)>3650 then raise exception 'extra days out of range'; end if;
  if p_status is not null and p_status not in ('active','suspended','revoked') then raise exception 'invalid status'; end if;
  update public.access_keys as ak set status=coalesce(p_status::public.key_status,ak.status),expires_at=coalesce(p_expires_at,ak.expires_at)+make_interval(days=>coalesce(p_extra_days,0)) where ak.id=p_key_id returning * into v_key;
  if not found then raise exception 'key not found'; end if;
  if p_status='suspended' then v_event:='suspended'; end if;
  if p_status='revoked' then v_event:='revoked'; end if;
  insert into public.key_audit_log(key_id,key_code,event_type,source) values(v_key.id,v_key.key_code,v_event,'admin');
  return query select v_key.id,v_key.key_code,v_key.status::text,v_key.expires_at;
end; $$;

grant execute on function public.admin_create_key(text,text,integer),public.admin_list_keys(text),public.admin_update_key(text,uuid,text,timestamptz,integer) to anon,authenticated;
