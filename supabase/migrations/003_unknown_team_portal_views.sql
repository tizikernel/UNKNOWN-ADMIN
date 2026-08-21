create or replace function public.portal_list_events(p_account_id uuid, p_limit integer default 50)
returns table(id bigint,key_code text,event_type text,source text,device_label text,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
declare v_role public.portal_role; v_username text;
begin
  select role, username into v_role, v_username from public.portal_accounts where id=p_account_id and status='active';
  if not found then raise exception 'sesión no válida'; end if;
  return query
  select l.id,l.key_code,l.event_type,l.source,l.device_label,l.created_at from public.key_audit_log l
  left join public.access_keys k on k.id=l.key_id
  where v_role='admin' or k.account_id=p_account_id or l.source=v_username
  order by l.created_at desc limit least(greatest(coalesce(p_limit,50),1),200);
end;
$$;

create or replace function public.portal_list_tokens(p_account_id uuid)
returns table(id uuid,token text,initial_credits integer,is_active boolean,max_uses integer,uses integer,created_at timestamptz,expires_at timestamptz)
language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and role='admin' and status='active') then raise exception 'sin permisos'; end if;
  return query select t.id,t.token,t.initial_credits,t.is_active,t.max_uses,t.uses,t.created_at,t.expires_at from public.referral_tokens t order by t.created_at desc;
end;
$$;

create or replace function public.portal_list_updates(p_account_id uuid)
returns table(id uuid,title text,message text,is_active boolean,created_at timestamptz)
language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from public.portal_accounts where id=p_account_id and status='active') then raise exception 'sesión no válida'; end if;
  return query select u.id,u.title,u.message,u.is_active,u.created_at from public.online_updates u order by u.created_at desc;
end;
$$;

grant execute on function public.portal_list_events(uuid,integer), public.portal_list_tokens(uuid), public.portal_list_updates(uuid) to anon,authenticated;
