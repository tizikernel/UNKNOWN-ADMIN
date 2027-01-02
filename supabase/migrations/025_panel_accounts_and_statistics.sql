begin;

create table if not exists public.admin_panel_users (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  account_type text not null check (account_type in ('reseller', 'owner_delegate')),
  password_hash text not null,
  permissions jsonb not null default '[]'::jsonb check (jsonb_typeof(permissions) = 'array'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_panel_users_username_format check (username ~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$'),
  constraint admin_panel_users_password_hash_format check (length(password_hash) between 50 and 255)
);

create unique index if not exists admin_panel_users_username_lower_idx
  on public.admin_panel_users (lower(username));
create index if not exists admin_panel_users_account_type_idx
  on public.admin_panel_users (account_type, active, created_at desc);

create trigger admin_panel_users_set_updated_at
before update on public.admin_panel_users
for each row execute function public.set_updated_at();

alter table public.admin_panel_users enable row level security;
revoke all on public.admin_panel_users from anon, authenticated;

create or replace function public.admin_find_panel_user(
  p_admin_password text,
  p_username text
)
returns table (
  id uuid,
  username text,
  account_type text,
  password_hash text,
  permissions jsonb,
  active boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  return query
    select u.id, u.username, u.account_type, u.password_hash, u.permissions, u.active
    from public.admin_panel_users u
    where lower(u.username) = lower(trim(p_username))
    limit 1;
end;
$$;

create or replace function public.admin_get_panel_user_session(
  p_admin_password text,
  p_user_id uuid
)
returns table (
  id uuid,
  username text,
  account_type text,
  permissions jsonb,
  active boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  return query
    select u.id, u.username, u.account_type, u.permissions, u.active
    from public.admin_panel_users u
    where u.id = p_user_id
    limit 1;
end;
$$;

create or replace function public.admin_list_panel_users(
  p_admin_password text,
  p_account_type text default null
)
returns table (
  id uuid,
  username text,
  account_type text,
  permissions jsonb,
  active boolean,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  if p_account_type is not null and p_account_type not in ('reseller', 'owner_delegate') then
    raise exception 'invalid account type';
  end if;
  return query
    select u.id, u.username, u.account_type, u.permissions, u.active, u.created_at, u.updated_at
    from public.admin_panel_users u
    where p_account_type is null or u.account_type = p_account_type
    order by u.created_at desc, u.username;
end;
$$;

create or replace function public.admin_create_panel_user(
  p_admin_password text,
  p_username text,
  p_account_type text,
  p_password_hash text,
  p_permissions jsonb default '[]'::jsonb
)
returns table (
  id uuid,
  username text,
  account_type text,
  permissions jsonb,
  active boolean,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user public.admin_panel_users;
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  if p_username !~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$' then
    raise exception 'invalid username';
  end if;
  if p_account_type not in ('reseller', 'owner_delegate') then
    raise exception 'invalid account type';
  end if;
  if p_password_hash is null or length(p_password_hash) not between 50 and 255 then
    raise exception 'invalid password hash';
  end if;
  if p_permissions is null or jsonb_typeof(p_permissions) <> 'array' then
    raise exception 'permissions must be an array';
  end if;
  if p_account_type = 'reseller' and jsonb_array_length(p_permissions) <> 0 then
    raise exception 'reseller accounts cannot receive owner panel permissions';
  end if;
  if p_permissions ? 'users.manage' then
    raise exception 'user management is owner-only';
  end if;

  insert into public.admin_panel_users (username, account_type, password_hash, permissions)
  values (trim(p_username), p_account_type, p_password_hash, p_permissions)
  returning * into v_user;

  return query select v_user.id, v_user.username, v_user.account_type,
                      v_user.permissions, v_user.active, v_user.created_at;
end;
$$;

create or replace function public.admin_update_panel_user(
  p_admin_password text,
  p_user_id uuid,
  p_permissions jsonb default null,
  p_active boolean default null,
  p_password_hash text default null
)
returns table (
  id uuid,
  username text,
  account_type text,
  permissions jsonb,
  active boolean,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user public.admin_panel_users;
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;
  if p_permissions is not null and jsonb_typeof(p_permissions) <> 'array' then
    raise exception 'permissions must be an array';
  end if;
  if p_password_hash is not null and length(p_password_hash) not between 50 and 255 then
    raise exception 'invalid password hash';
  end if;

  update public.admin_panel_users u
     set permissions = case
           when p_permissions is null then u.permissions
           when u.account_type = 'reseller' then '[]'::jsonb
           else p_permissions
         end,
         active = coalesce(p_active, u.active),
         password_hash = coalesce(p_password_hash, u.password_hash)
   where u.id = p_user_id
   returning * into v_user;
  if not found then
    raise exception 'panel user not found';
  end if;
  if v_user.permissions ? 'users.manage' then
    raise exception 'user management is owner-only';
  end if;

  return query select v_user.id, v_user.username, v_user.account_type,
                      v_user.permissions, v_user.active, v_user.updated_at;
end;
$$;

create or replace function public.admin_panel_statistics(p_admin_password text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then
    raise exception 'admin authentication failed';
  end if;

  return (
    with days as (
      select generate_series(current_date - 13, current_date, interval '1 day')::date as day
    ), daily as (
      select l.created_at::date as day,
             count(*) filter (where l.event_type = 'generated')::integer as generated,
             count(*) filter (where l.event_type = 'activated')::integer as activated,
             count(*) filter (where l.event_type = 'validated')::integer as validated,
             count(*) filter (where l.event_type = 'reset')::integer as resets
      from public.key_audit_log l
      where l.created_at >= current_date - 13
      group by l.created_at::date
    ), product_stats as (
      select coalesce(jsonb_agg(jsonb_build_object(
        'product', p.product,
        'total', p.total,
        'active', p.active
      ) order by p.total desc, p.product), '[]'::jsonb) as data
      from (
        select coalesce(k.product, 'UNKNOWN') as product,
               count(*)::integer as total,
               count(*) filter (where k.status = 'active' and k.expires_at > now())::integer as active
        from public.access_keys k
        group by k.product
      ) p
    ), status_stats as (
      select coalesce(jsonb_agg(jsonb_build_object('status', s.status, 'count', s.count)
        order by s.status), '[]'::jsonb) as data
      from (
        select k.status::text as status, count(*)::integer as count
        from public.access_keys k
        group by k.status
      ) s
    )
    select jsonb_build_object(
      'daily_activity', coalesce((
        select jsonb_agg(jsonb_build_object(
          'date', to_char(d.day, 'YYYY-MM-DD'),
          'generated', coalesce(a.generated, 0),
          'activated', coalesce(a.activated, 0),
          'validated', coalesce(a.validated, 0),
          'resets', coalesce(a.resets, 0)
        ) order by d.day)
        from days d left join daily a on a.day = d.day
      ), '[]'::jsonb),
      'products', (select data from product_stats),
      'statuses', (select data from status_stats)
    )
  );
end;
$$;

revoke all on function public.admin_find_panel_user(text, text) from public;
revoke all on function public.admin_get_panel_user_session(text, uuid) from public;
revoke all on function public.admin_list_panel_users(text, text) from public;
revoke all on function public.admin_create_panel_user(text, text, text, text, jsonb) from public;
revoke all on function public.admin_update_panel_user(text, uuid, jsonb, boolean, text) from public;
revoke all on function public.admin_panel_statistics(text) from public;
grant execute on function public.admin_find_panel_user(text, text) to anon, authenticated;
grant execute on function public.admin_get_panel_user_session(text, uuid) to anon, authenticated;
grant execute on function public.admin_list_panel_users(text, text) to anon, authenticated;
grant execute on function public.admin_create_panel_user(text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.admin_update_panel_user(text, uuid, jsonb, boolean, text) to anon, authenticated;
grant execute on function public.admin_panel_statistics(text) to anon, authenticated;

commit;
