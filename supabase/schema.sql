-- BikeCondo: schema, RLS policies, and RPCs
-- Run against a fresh Supabase project (SQL editor or `supabase db push`).

-- 1. Extensions -------------------------------------------------------------

create extension if not exists "pgcrypto";

-- 2. Enums --------------------------------------------------------------------

create type bike_status as enum ('pending', 'active', 'inactive', 'rejected');
create type incident_status as enum ('open', 'resolved');

-- 3. Tables -------------------------------------------------------------------

create table condo_settings (
  id uuid primary key default gen_random_uuid(),
  condo_name text not null default 'Condomínio',
  total_capacity int not null default 50,
  next_tag_number int not null default 1
);

-- Seed exactly one settings row. `on conflict` would never fire here (the
-- only unique key is a freshly generated uuid), so we guard with a
-- not-exists check instead to keep this a true singleton.
insert into condo_settings (condo_name)
select 'Residencial'
where not exists (select 1 from condo_settings);

create table bikes (
  id uuid primary key default gen_random_uuid(),
  tag_number text unique,
  unit_block text not null,
  owner_name text not null,
  owner_whatsapp text not null,
  brand_model text not null,
  color text not null,
  photo_url text,
  status bike_status not null default 'pending',
  created_at timestamptz not null default now()
);

create table incidents (
  id uuid primary key default gen_random_uuid(),
  bike_id uuid not null references bikes(id) on delete cascade,
  reason text not null,
  notes text,
  photo_url text,
  reporter_info text,
  status incident_status not null default 'open',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution text,
  resolution_notes text
);

-- Pool of pre-printed sticker tag numbers. Admins generate batches ahead of
-- time (generate_sticker_batch); approve_bike claims one atomically instead
-- of incrementing condo_settings.next_tag_number.
create table stickers (
  tag_number text primary key,
  status text not null default 'available' check (status in ('available', 'assigned')),
  bike_id uuid references bikes(id),
  created_at timestamptz not null default now()
);

-- Snapshot of a bike's registration fields taken immediately before each
-- edit via update_bike_registration. Written only by that SECURITY DEFINER
-- RPC — never insert/update/delete here directly.
create table bikes_history (
  id uuid primary key default gen_random_uuid(),
  bike_id uuid not null references bikes(id),
  tag_number text,
  unit_block text not null,
  owner_name text not null,
  owner_whatsapp text not null,
  brand_model text not null,
  color text not null,
  photo_url text,
  status bike_status not null,
  created_at timestamptz not null,
  edited_at timestamptz not null default now(),
  edited_by uuid references auth.users(id),
  action text not null default 'edit' check (action in ('edit', 'deactivate', 'reject')),
  reason text,
  notes text
);

-- Who is an administrator. Being logged in is not enough: every admin-only
-- policy and RPC checks is_admin(). Add an admin by inserting their
-- auth.users id here from the SQL editor.
create table admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- One row per public attempt (registration, incident, lookup), used by
-- enforce_rate_limit. Rows older than a day are deleted on the way.
create table rate_limit_events (
  id bigserial primary key,
  bucket text not null,
  ip text not null,
  created_at timestamptz not null default now()
);

create index rate_limit_events_lookup on rate_limit_events (bucket, ip, created_at);

-- 3b. Helpers used by policies and triggers ------------------------------------------

create function is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- aal2: the session also passed the authenticator app code (the panel
  -- asks every admin to set one up on first login).
  select exists (select 1 from admins where user_id = auth.uid())
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

revoke execute on function is_admin() from public;
grant execute on function is_admin() to anon, authenticated;

-- The caller's IP as seen by Supabase's gateway. cf-connecting-ip is set by
-- Cloudflare in front of Supabase and cannot be forged by the client; the
-- other headers are fallbacks. Null outside an API request (SQL editor).
create function request_ip()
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
-- the caller already made p_max attempts within p_window.
create function enforce_rate_limit(p_bucket text, p_max int, p_window interval)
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

-- Photo URLs must point at this project's own photo bucket. Replace the
-- project ref below when running this schema on another project.
create function is_own_photo_url(p_url text)
returns boolean
language sql
immutable
as $$
  select p_url is null or p_url ~ '^https://molvwktofokyijladijm\.supabase\.co/storage/v1/object/public/bike-photos/(bikes|incidents)/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$';
$$;

-- 4. Storage --------------------------------------------------------------------

-- Images only, up to 2 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bike-photos', 'bike-photos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- 5. Row Level Security ----------------------------------------------------------

-- RLS policies alone are not enough: Postgres also requires the calling role
-- to hold the base table-level privilege, which tables created via raw SQL
-- (as opposed to the Studio's table editor) do not receive automatically.
-- Without these grants, every request fails with "permission denied for
-- table ..." even when the matching RLS policy would allow the row.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on bikes to authenticated;
grant insert on bikes to anon;
grant select, insert, update, delete on incidents to authenticated;
grant insert on incidents to anon;
grant select, update on condo_settings to authenticated;
grant select on stickers to authenticated;
-- no insert/update grant to anon or authenticated directly — only the
-- SECURITY DEFINER RPCs below ever write to this table.
grant select on bikes_history to authenticated;
-- No insert/update/delete grant to anyone — only update_bike_registration
-- (security definer) writes here.
revoke all on admins from anon, authenticated;
revoke all on rate_limit_events from anon, authenticated;

alter table admins enable row level security;
alter table rate_limit_events enable row level security;
alter table condo_settings enable row level security;
alter table bikes enable row level security;
alter table incidents enable row level security;
alter table stickers enable row level security;
alter table bikes_history enable row level security;

-- condo_settings: admins only, no public access at all.
create policy "condo_settings_select_admin"
  on condo_settings for select
  to authenticated
  using (is_admin());

create policy "condo_settings_update_admin"
  on condo_settings for update
  to authenticated
  using (is_admin())
  with check (is_admin());

-- bikes: anyone can submit a pending registration (checked by the
-- guard_public_bike_insert trigger); only admins can read/update/delete.
create policy "bikes_insert_pending"
  on bikes for insert
  to anon, authenticated
  with check (status = 'pending' and tag_number is null);

create policy "bikes_all_admin"
  on bikes for all
  to authenticated
  using (is_admin())
  with check (is_admin());

-- incidents: anyone can report an incident (checked by the
-- guard_public_incident_insert trigger); only admins manage them.
create policy "incidents_insert_anyone"
  on incidents for insert
  to anon, authenticated
  with check (status = 'open' and resolved_at is null);

create policy "incidents_all_admin"
  on incidents for all
  to authenticated
  using (is_admin())
  with check (is_admin());

-- stickers: admins only read directly; all writes go through the
-- SECURITY DEFINER RPCs below (generate_sticker_batch, approve_bike).
create policy "stickers_select_admin"
  on stickers for select
  to authenticated
  using (is_admin());

-- bikes_history: admins only read directly; all writes go through the
-- SECURITY DEFINER RPCs below.
create policy "bikes_history_select_admin"
  on bikes_history for select
  to authenticated
  using (is_admin());

-- storage.objects (bike-photos bucket): residents/reporters can upload
-- images into the two folders the site uses; only admins can update/delete.
-- There is deliberately no select policy: the bucket is public, so photos
-- open by URL, and a select policy would only let anyone list every file.
create policy "bike_photos_insert_anyone"
  on storage.objects for insert
  to anon, authenticated
  with check (
    bucket_id = 'bike-photos'
    and (storage.foldername(name))[1] in ('bikes', 'incidents')
    and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
  );

create policy "bike_photos_update_admin"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'bike-photos' and is_admin());

create policy "bike_photos_delete_admin"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'bike-photos' and is_admin());

-- 6. RPCs -------------------------------------------------------------------------

-- Public projection of an active bike by its visible tag number. Deliberately
-- excludes owner_name, unit_block, and owner_whatsapp — never widen this.
-- Rate limited per IP so nobody can walk through every tag number.
create function get_public_bike_by_tag(p_tag text)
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

-- Generates a batch of new available stickers, continuing numbering after
-- the highest tag number seen so far. Guards against colliding with tag
-- numbers assigned by the old direct-increment flow (condo_settings
-- next_tag_number) before this feature shipped, by also considering
-- bikes.tag_number, not just the new stickers table.
create function generate_sticker_batch(p_count int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_created int;
begin
  -- Being logged in is not enough: only accounts listed in admins pass.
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
    -- Belt-and-suspenders: if a tag number somehow already exists, skip it
    -- instead of aborting the whole batch, and report the real count created.
    on conflict (tag_number) do nothing
    returning tag_number
  )
  select count(*) into v_created from inserted;

  return v_created;
end;
$$;

-- Not granted to anon — only admins generate sticker batches. Postgres
-- grants EXECUTE on new functions to PUBLIC by default, which implicitly
-- includes anon, so we must explicitly revoke it after creating the function.
revoke execute on function generate_sticker_batch(int) from public;
revoke execute on function generate_sticker_batch(int) from anon;
grant execute on function generate_sticker_batch(int) to authenticated;

-- Atomically claims one available sticker from the pool and activates the
-- pending bike with it. Replaces the old condo_settings.next_tag_number
-- increment. `for update skip locked` avoids a race between concurrent
-- approvals claiming the same sticker: if two admins approve at the same
-- time, each claim locks a distinct available row and the second claim
-- simply skips the row the first already locked, picking the next lowest
-- available tag number instead of colliding or blocking.
create function approve_bike(p_bike_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tag text;
begin
  -- Being logged in is not enough: only accounts listed in admins pass.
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

-- Not granted to anon — only admins approve bikes. Postgres grants EXECUTE on
-- new functions to PUBLIC by default, which implicitly includes anon, so we
-- must explicitly revoke it after creating the function.
revoke execute on function approve_bike(uuid) from public;
revoke execute on function approve_bike(uuid) from anon;
grant execute on function approve_bike(uuid) to authenticated;

-- Edits a bike's registration fields, snapshotting the pre-edit row into
-- bikes_history first. If p_bike_id does not exist, the insert into
-- bikes_history affects zero rows, `not found` fires, and the function
-- raises before the update to bikes ever runs — so a bad id leaves both
-- tables untouched.
create function update_bike_registration(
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
  -- Being logged in is not enough: only accounts listed in admins pass.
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

-- Not granted to anon — only admins edit bike registrations. Postgres grants
-- EXECUTE on new functions to PUBLIC by default, which implicitly includes
-- anon, so we must explicitly revoke it after creating the function.
revoke execute on function update_bike_registration(uuid,text,text,text,text,text) from public;
revoke execute on function update_bike_registration(uuid,text,text,text,text,text) from anon;
grant execute on function update_bike_registration(uuid,text,text,text,text,text) to authenticated;

-- Deactivates a bike, snapshotting the post-deactivation row into
-- bikes_history as a single data-modifying CTE: the update and the insert
-- happen as one atomic, naturally-guarded statement. If p_bike_id does not
-- exist, or the bike is already inactive, the update affects zero rows, so
-- the CTE returns no rows, the insert...select affects zero rows, `not
-- found` fires, and the function raises — nothing is written to either
-- table. This also makes a double-fire (two admin tabs, a retried click)
-- safe: the second call's update is a no-op, so it writes no second
-- history row.
create function deactivate_bike(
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
  -- Being logged in is not enough: only accounts listed in admins pass.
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

revoke execute on function deactivate_bike(uuid,text,text) from public;
revoke execute on function deactivate_bike(uuid,text,text) from anon;
grant execute on function deactivate_bike(uuid,text,text) to authenticated;


-- Rejects a pending bike and snapshots it into bikes_history, as one atomic
-- statement. Only pending bikes can be rejected: an approved, inactive or
-- already rejected bike makes the update affect zero rows, so nothing is
-- written and the function raises. A double click is therefore harmless.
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

revoke execute on function reject_bike(uuid,text,text) from public;
revoke execute on function reject_bike(uuid,text,text) from anon;
grant execute on function reject_bike(uuid,text,text) to authenticated;

-- 7. Public insert guards ----------------------------------------------------------

create function guard_public_bike_insert()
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

create trigger guard_public_bike_insert
  before insert on bikes
  for each row execute function guard_public_bike_insert();

create function guard_public_incident_insert()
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

create trigger guard_public_incident_insert
  before insert on incidents
  for each row execute function guard_public_incident_insert();

-- 8. Personal data retention (LGPD) ------------------------------------------------------

-- Wipes name, unit and WhatsApp (in bikes and in bikes_history) of bikes
-- rejected more than 90 days ago or deactivated more than 1 year ago. Brand,
-- color, tag number and photo stay for statistics. Returns how many bikes
-- were wiped. Not callable from the site: run it from the SQL editor
-- (`select purge_personal_data();`) or schedule it with pg_cron.
create function purge_personal_data()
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
