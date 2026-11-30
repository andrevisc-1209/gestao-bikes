-- Migration: security hardening. Run in the Supabase SQL editor on a project
-- that already has every earlier migration applied. Idempotent: safe to re-run.
--
-- What it changes:
--   1. Only users listed in `admins` count as administrators. Until now any
--      logged-in account could read and change everything.
--   2. Photo storage only takes images up to 2 MB, in the two folders the
--      site uses, and nobody can list the bucket any more.
--   3. Public registrations and incident reports are checked by a trigger:
--      field sizes, forced timestamps/status, photo URLs from this project
--      only, incidents only for active bikes, and a per-IP rate limit.
--   4. The public bike lookup is rate limited per IP.
--   5. Sticker batches are capped at 500.
--   6. purge_personal_data() wipes name, unit and WhatsApp of bikes rejected
--      more than 90 days ago or deactivated more than 1 year ago.
--
-- IMPORTANT: step 1 below registers EVERY account that exists in
-- Authentication → Users right now as an admin. Run it only while those are
-- your own accounts.

-- 1. Admins ------------------------------------------------------------------

create table if not exists admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table admins enable row level security;
revoke all on admins from anon, authenticated;

insert into admins (user_id)
select id from auth.users
on conflict (user_id) do nothing;

create or replace function is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from admins where user_id = auth.uid());
$$;

revoke execute on function is_admin() from public;
grant execute on function is_admin() to anon, authenticated;

-- 2. Rate limiting ---------------------------------------------------------------

create table if not exists rate_limit_events (
  id bigserial primary key,
  bucket text not null,
  ip text not null,
  created_at timestamptz not null default now()
);

create index if not exists rate_limit_events_lookup
  on rate_limit_events (bucket, ip, created_at);

alter table rate_limit_events enable row level security;
revoke all on rate_limit_events from anon, authenticated;

-- The caller's IP as seen by Supabase's gateway. cf-connecting-ip is set by
-- Cloudflare in front of Supabase and cannot be forged by the client; the
-- other headers are fallbacks. Null outside an API request (SQL editor).
create or replace function request_ip()
returns text
language plpgsql
stable
as $$
declare
  v_headers json;
begin
  v_headers := nullif(current_setting('request.headers', true), '')::json;
  if v_headers is null then
    return null;
  end if;
  return coalesce(
    nullif(v_headers->>'cf-connecting-ip', ''),
    nullif(btrim(split_part(v_headers->>'x-forwarded-for', ',', 1)), ''),
    nullif(v_headers->>'x-real-ip', '')
  );
end;
$$;

-- Records one attempt for (bucket, caller IP) and raises RATE_LIMITED once
-- the caller already made p_max attempts within p_window. Rows older than a
-- day are cleaned up on the way.
create or replace function enforce_rate_limit(p_bucket text, p_max int, p_window interval)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ip text := request_ip();
  v_count int;
begin
  if v_ip is null then
    return;
  end if;

  delete from rate_limit_events where created_at < now() - interval '1 day';

  select count(*) into v_count
  from rate_limit_events
  where bucket = p_bucket and ip = v_ip and created_at > now() - p_window;

  if v_count >= p_max then
    raise exception 'RATE_LIMITED' using errcode = 'P0429';
  end if;

  insert into rate_limit_events (bucket, ip) values (p_bucket, v_ip);
end;
$$;

revoke execute on function enforce_rate_limit(text, int, interval) from public, anon, authenticated;
revoke execute on function request_ip() from public, anon, authenticated;

-- 3. Admin-only policies -----------------------------------------------------------

drop policy if exists "condo_settings_select_authenticated" on condo_settings;
drop policy if exists "condo_settings_update_authenticated" on condo_settings;
drop policy if exists "condo_settings_select_admin" on condo_settings;
drop policy if exists "condo_settings_update_admin" on condo_settings;
create policy "condo_settings_select_admin"
  on condo_settings for select to authenticated using (is_admin());
create policy "condo_settings_update_admin"
  on condo_settings for update to authenticated using (is_admin()) with check (is_admin());

drop policy if exists "bikes_all_authenticated" on bikes;
drop policy if exists "bikes_all_admin" on bikes;
create policy "bikes_all_admin"
  on bikes for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists "incidents_all_authenticated" on incidents;
drop policy if exists "incidents_all_admin" on incidents;
create policy "incidents_all_admin"
  on incidents for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists "stickers_select_authenticated" on stickers;
drop policy if exists "stickers_select_admin" on stickers;
create policy "stickers_select_admin"
  on stickers for select to authenticated using (is_admin());

drop policy if exists "bikes_history_select_authenticated" on bikes_history;
drop policy if exists "bikes_history_select_admin" on bikes_history;
create policy "bikes_history_select_admin"
  on bikes_history for select to authenticated using (is_admin());

-- 4. Storage ---------------------------------------------------------------------

update storage.buckets
set file_size_limit = 2097152,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'bike-photos';

-- The bucket is public, so photos open by URL without any select policy.
-- The select policy only let anyone list every file — removed.
drop policy if exists "bike_photos_select_anyone" on storage.objects;

drop policy if exists "bike_photos_insert_anyone" on storage.objects;
create policy "bike_photos_insert_anyone"
  on storage.objects for insert
  to anon, authenticated
  with check (
    bucket_id = 'bike-photos'
    and (storage.foldername(name))[1] in ('bikes', 'incidents')
    and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
  );

drop policy if exists "bike_photos_update_authenticated" on storage.objects;
drop policy if exists "bike_photos_update_admin" on storage.objects;
create policy "bike_photos_update_admin"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'bike-photos' and is_admin());

drop policy if exists "bike_photos_delete_authenticated" on storage.objects;
drop policy if exists "bike_photos_delete_admin" on storage.objects;
create policy "bike_photos_delete_admin"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'bike-photos' and is_admin());

-- 5. Public inserts ------------------------------------------------------------------

-- Photo URLs must point at this project's own photo bucket.
create or replace function is_own_photo_url(p_url text)
returns boolean
language sql
immutable
as $$
  select p_url is null or p_url ~ '^https://molvwktofokyijladijm\.supabase\.co/storage/v1/object/public/bike-photos/(bikes|incidents)/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$';
$$;

create or replace function guard_public_bike_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if is_admin() then
    return new;
  end if;

  new.unit_block := btrim(new.unit_block);
  new.owner_name := btrim(new.owner_name);
  new.owner_whatsapp := btrim(new.owner_whatsapp);
  new.brand_model := btrim(new.brand_model);
  new.color := btrim(new.color);

  if char_length(new.unit_block) not between 1 and 80
     or char_length(new.owner_name) not between 2 and 100
     or new.owner_whatsapp !~ '^[0-9]{10,13}$'
     or char_length(new.brand_model) not between 1 and 100
     or char_length(new.color) not between 1 and 50
     or not is_own_photo_url(new.photo_url) then
    raise exception 'INVALID_INPUT';
  end if;

  perform enforce_rate_limit('register', 5, interval '1 hour');

  new.id := gen_random_uuid();
  new.status := 'pending';
  new.tag_number := null;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists guard_public_bike_insert on bikes;
create trigger guard_public_bike_insert
  before insert on bikes
  for each row execute function guard_public_bike_insert();

create or replace function guard_public_incident_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if is_admin() then
    return new;
  end if;

  new.reason := btrim(new.reason);
  new.notes := nullif(btrim(new.notes), '');
  new.reporter_info := nullif(btrim(new.reporter_info), '');

  if char_length(new.reason) not between 1 and 100
     or char_length(coalesce(new.notes, '')) > 500
     or char_length(coalesce(new.reporter_info, '')) > 200
     or not is_own_photo_url(new.photo_url) then
    raise exception 'INVALID_INPUT';
  end if;

  if not exists (select 1 from bikes where id = new.bike_id and status = 'active') then
    raise exception 'BIKE_NOT_ACTIVE';
  end if;

  perform enforce_rate_limit('incident', 10, interval '1 hour');

  new.id := gen_random_uuid();
  new.status := 'open';
  new.created_at := now();
  new.resolved_at := null;
  new.resolution := null;
  new.resolution_notes := null;
  return new;
end;
$$;

drop trigger if exists guard_public_incident_insert on incidents;
create trigger guard_public_incident_insert
  before insert on incidents
  for each row execute function guard_public_incident_insert();

-- 6. RPCs: admin check, lookup rate limit, sticker cap ---------------------------------

-- Public projection of an active bike by its visible tag number. Deliberately
-- excludes owner_name, unit_block, and owner_whatsapp — never widen this.
-- Rate limited per IP so nobody can walk through every tag number.
create or replace function get_public_bike_by_tag(p_tag text)
returns table (
  id uuid,
  tag_number text,
  brand_model text,
  color text,
  photo_url text
)
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    perform enforce_rate_limit('lookup', 30, interval '10 minutes');
  end if;

  return query
  select b.id, b.tag_number, b.brand_model, b.color, b.photo_url
  from bikes b
  where b.tag_number = p_tag and b.status = 'active';
end;
$$;

grant execute on function get_public_bike_by_tag(text) to anon, authenticated;

create or replace function generate_sticker_batch(p_count int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_created int;
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  if p_count is null or p_count <= 0 or p_count > 500 then
    raise exception 'p_count must be between 1 and 500';
  end if;

  with next_seed as (
    select greatest(
      coalesce((select max(tag_number::int) from stickers), 0),
      coalesce((select max(tag_number::int) from bikes where tag_number ~ '^[0-9]+$'), 0)
    ) as seed
  ),
  inserted as (
    insert into stickers (tag_number)
    select lpad((seed + i)::text, greatest(3, length((seed + i)::text)), '0')
    from next_seed, generate_series(1, p_count) as i
    on conflict (tag_number) do nothing
    returning tag_number
  )
  select count(*) into v_created from inserted;

  return v_created;
end;
$$;

create or replace function approve_bike(p_bike_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tag text;
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  update stickers set status = 'assigned', bike_id = p_bike_id
  where tag_number = (
    select tag_number from stickers where status = 'available'
    order by tag_number::int limit 1 for update skip locked
  )
  returning tag_number into v_tag;

  if v_tag is null then
    raise exception 'Nenhum adesivo disponível. Gere um novo lote.';
  end if;

  update bikes
  set tag_number = v_tag, status = 'active'
  where id = p_bike_id and status = 'pending';

  if not found then
    raise exception 'bike is not pending or does not exist';
  end if;

  return v_tag;
end;
$$;

create or replace function update_bike_registration(
  p_bike_id uuid,
  p_unit_block text,
  p_owner_name text,
  p_owner_whatsapp text,
  p_brand_model text,
  p_color text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  insert into bikes_history (
    bike_id, tag_number, unit_block, owner_name, owner_whatsapp,
    brand_model, color, photo_url, status, created_at, edited_by
  )
  select id, tag_number, unit_block, owner_name, owner_whatsapp,
         brand_model, color, photo_url, status, created_at, auth.uid()
  from bikes where id = p_bike_id;

  if not found then
    raise exception 'bike not found';
  end if;

  update bikes set
    unit_block = p_unit_block,
    owner_name = p_owner_name,
    owner_whatsapp = p_owner_whatsapp,
    brand_model = p_brand_model,
    color = p_color
  where id = p_bike_id;
end;
$$;

create or replace function deactivate_bike(
  p_bike_id uuid,
  p_reason text,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  with updated as (
    update bikes set status = 'inactive'
    where id = p_bike_id and status != 'inactive'
    returning *
  )
  insert into bikes_history (
    bike_id, tag_number, unit_block, owner_name, owner_whatsapp,
    brand_model, color, photo_url, status, created_at, action, reason, notes, edited_by
  )
  select id, tag_number, unit_block, owner_name, owner_whatsapp,
         brand_model, color, photo_url, status, created_at, 'deactivate', p_reason, p_notes, auth.uid()
  from updated;

  if not found then
    raise exception 'bike not found or already inactive';
  end if;
end;
$$;

create or replace function reject_bike(
  p_bike_id uuid,
  p_reason text,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'not authorized';
  end if;

  with updated as (
    update bikes set status = 'rejected'
    where id = p_bike_id and status = 'pending'
    returning *
  )
  insert into bikes_history (
    bike_id, tag_number, unit_block, owner_name, owner_whatsapp,
    brand_model, color, photo_url, status, created_at, action, reason, notes, edited_by
  )
  select id, tag_number, unit_block, owner_name, owner_whatsapp,
         brand_model, color, photo_url, status, created_at, 'reject', p_reason, p_notes, auth.uid()
  from updated;

  if not found then
    raise exception 'Este cadastro não está mais pendente.';
  end if;
end;
$$;

-- 7. Personal data retention (LGPD) ------------------------------------------------------

-- Wipes name, unit and WhatsApp (in bikes and in bikes_history) of bikes
-- rejected more than 90 days ago or deactivated more than 1 year ago. Brand,
-- color, tag number and photo stay for statistics. Returns how many bikes
-- were wiped. Not callable from the site: run it from the SQL editor
-- (`select purge_personal_data();`) or schedule it with pg_cron.
create or replace function purge_personal_data()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  select array_agg(b.id) into v_ids
  from bikes b
  where b.owner_name <> '[removido]'
    and (
      (b.status = 'rejected' and coalesce(
        (select max(h.edited_at) from bikes_history h where h.bike_id = b.id and h.action = 'reject'),
        b.created_at) < now() - interval '90 days')
      or
      (b.status = 'inactive' and coalesce(
        (select max(h.edited_at) from bikes_history h where h.bike_id = b.id and h.action = 'deactivate'),
        b.created_at) < now() - interval '1 year')
    );

  if v_ids is null then
    return 0;
  end if;

  update bikes
  set owner_name = '[removido]', owner_whatsapp = '', unit_block = '[removido]'
  where id = any(v_ids);

  update bikes_history
  set owner_name = '[removido]', owner_whatsapp = '', unit_block = '[removido]'
  where bike_id = any(v_ids);

  return cardinality(v_ids);
end;
$$;

revoke execute on function purge_personal_data() from public, anon, authenticated;

-- Optional monthly schedule (enable the pg_cron extension in Database →
-- Extensions first, then run this line once):
-- select cron.schedule('purge-personal-data', '0 3 1 * *', 'select public.purge_personal_data()');
