create table if not exists public.app_versions (
  id uuid primary key default gen_random_uuid(),
  product text not null default 'CS2' check (product = 'CS2'),
  version text not null,
  version_code bigint not null check (version_code >= 0),
  enabled boolean not null default true,
  minimum_supported_code bigint not null default 0 check (minimum_supported_code >= 0),
  download_url text,
  updater_url text,
  sha256 text check (sha256 is null or sha256 ~ '^[a-fA-F0-9]{64}$'),
  updater_sha256 text check (updater_sha256 is null or updater_sha256 ~ '^[a-fA-F0-9]{64}$'),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product, version)
);

create index if not exists app_versions_product_code_idx on public.app_versions (product, version_code desc);
create trigger app_versions_set_updated_at before update on public.app_versions
for each row execute function public.set_updated_at();
alter table public.app_versions enable row level security;
revoke all on public.app_versions from anon, authenticated;

create or replace function public.admin_list_app_versions(p_admin_password text)
returns table (id uuid, product text, version text, version_code bigint, enabled boolean,
  minimum_supported_code bigint, download_url text, updater_url text, sha256 text,
  updater_sha256 text, notes text, created_at timestamptz, updated_at timestamptz)
language plpgsql security definer set search_path = public
as $$
begin
  if not public.admin_password_valid(p_admin_password) then raise exception 'admin authentication failed'; end if;
  return query select v.id, v.product, v.version, v.version_code, v.enabled,
    v.minimum_supported_code, v.download_url, v.updater_url, v.sha256,
    v.updater_sha256, v.notes, v.created_at, v.updated_at
  from public.app_versions v order by v.version_code desc, v.created_at desc;
end;
$$;

create or replace function public.admin_upsert_app_version(
  p_admin_password text, p_version text, p_version_code bigint, p_enabled boolean,
  p_minimum_supported_code bigint, p_download_url text, p_updater_url text,
  p_sha256 text, p_updater_sha256 text, p_notes text)
returns public.app_versions
language plpgsql security definer set search_path = public
as $$
declare v public.app_versions;
begin
  if not public.admin_password_valid(p_admin_password) then raise exception 'admin authentication failed'; end if;
  if p_version !~ '^[0-9]+\\.[0-9]+\\.[0-9]+$' then raise exception 'invalid semantic version'; end if;
  if p_version_code < 0 or p_minimum_supported_code < 0 then raise exception 'invalid version code'; end if;
  if p_sha256 is not null and lower(p_sha256) !~ '^[a-f0-9]{64}$' then raise exception 'invalid executable sha256'; end if;
  if p_updater_sha256 is not null and lower(p_updater_sha256) !~ '^[a-f0-9]{64}$' then raise exception 'invalid updater sha256'; end if;
  insert into public.app_versions(product, version, version_code, enabled, minimum_supported_code,
    download_url, updater_url, sha256, updater_sha256, notes)
  values ('CS2', p_version, p_version_code, coalesce(p_enabled, true), p_minimum_supported_code,
    nullif(trim(p_download_url), ''), nullif(trim(p_updater_url), ''), lower(nullif(trim(p_sha256), '')),
    lower(nullif(trim(p_updater_sha256), '')), coalesce(p_notes, ''))
  on conflict (product, version) do update set version_code = excluded.version_code,
    enabled = excluded.enabled, minimum_supported_code = excluded.minimum_supported_code,
    download_url = excluded.download_url, updater_url = excluded.updater_url,
    sha256 = excluded.sha256, updater_sha256 = excluded.updater_sha256,
    notes = excluded.notes, updated_at = now()
  returning * into v;
  return v;
end;
$$;

create or replace function public.admin_set_app_version_enabled(p_admin_password text, p_id uuid, p_enabled boolean)
returns public.app_versions
language plpgsql security definer set search_path = public
as $$
declare v public.app_versions;
begin
  if not public.admin_password_valid(p_admin_password) then raise exception 'admin authentication failed'; end if;
  update public.app_versions set enabled = p_enabled where id = p_id returning * into v;
  if not found then raise exception 'version not found'; end if;
  return v;
end;
$$;

create or replace function public.get_cs2_update_policy(p_version_code bigint)
returns table (allowed boolean, update_available boolean, reason text, latest_version text,
  latest_version_code bigint, download_url text, updater_url text, sha256 text,
  updater_sha256 text, notes text)
language plpgsql security definer set search_path = public
as $$
declare current_version public.app_versions; latest public.app_versions;
begin
  select * into current_version from public.app_versions where product = 'CS2' and version_code = p_version_code order by updated_at desc limit 1;
  select * into latest from public.app_versions where product = 'CS2' and enabled order by version_code desc limit 1;
  if current_version is not null and not current_version.enabled then
    return query select false, latest is not null and latest.version_code > p_version_code, 'version_disabled', latest.version, latest.version_code, latest.download_url, latest.updater_url, latest.sha256, latest.updater_sha256, latest.notes;
    return;
  end if;
  if latest is null then
    return query select true, false, 'no_policy', null::text, null::bigint, null::text, null::text, null::text, null::text, ''::text;
    return;
  end if;
  if p_version_code < latest.minimum_supported_code then
    return query select false, true, 'update_required', latest.version, latest.version_code, latest.download_url, latest.updater_url, latest.sha256, latest.updater_sha256, latest.notes;
    return;
  end if;
  return query select true, latest.version_code > p_version_code, case when latest.version_code > p_version_code then 'update_available' else 'current' end, latest.version, latest.version_code, latest.download_url, latest.updater_url, latest.sha256, latest.updater_sha256, latest.notes;
end;
$$;

grant execute on function public.get_cs2_update_policy(bigint) to anon, authenticated;
grant execute on function public.admin_list_app_versions(text), public.admin_upsert_app_version(text,text,bigint,boolean,bigint,text,text,text,text,text), public.admin_set_app_version_enabled(text,uuid,boolean) to anon, authenticated;

insert into public.app_versions(product, version, version_code, enabled, minimum_supported_code, notes)
values ('CS2', '1.0.0', 10000, true, 0, 'Versión inicial')
on conflict (product, version) do nothing;
