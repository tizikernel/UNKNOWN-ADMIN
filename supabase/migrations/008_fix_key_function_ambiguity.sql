drop function if exists public.admin_update_key(text,uuid,text,timestamptz,integer);
drop function if exists public.admin_reset_device(text,uuid);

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

create function public.admin_reset_device(p_admin_password text,p_key_id uuid)
returns table(id uuid,key_code text,reset_count integer)
language plpgsql security definer set search_path=public as $$
declare v_key public.access_keys;
begin
  if not public.admin_password_valid(p_admin_password) then raise exception 'admin authentication failed'; end if;
  update public.access_keys as ak set device_fingerprint_hash=null,device_label=null,activated_at=null,last_validated_at=null,reset_count=ak.reset_count+1 where ak.id=p_key_id returning * into v_key;
  if not found then raise exception 'key not found'; end if;
  insert into public.key_audit_log(key_id,key_code,event_type,source) values(v_key.id,v_key.key_code,'reset','admin');
  return query select v_key.id,v_key.key_code,v_key.reset_count;
end; $$;

grant execute on function public.admin_update_key(text,uuid,text,timestamptz,integer),public.admin_reset_device(text,uuid) to anon,authenticated;
