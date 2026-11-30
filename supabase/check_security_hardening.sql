-- Security check: run in the Supabase SQL editor AFTER
-- migration_security_hardening.sql. It plays an anonymous visitor and a
-- logged-in non-admin account, tries each attack, and lists the result.
-- Every row must say ok = true. It writes nothing that stays: the refused
-- attempts write nothing, and the rate-limit rows it creates for a fake IP
-- are deleted at the end.

create or replace function pg_temp.security_check()
returns table (check_name text, ok boolean, detail text)
language plpgsql
as $$
declare
  v_me text := current_user;
  v_err text;
  v_n int;
  i int;
  v_photo text := 'https://molvwktofokyijladijm.supabase.co/storage/v1/object/public/bike-photos/bikes/0f8fad5b-d9cb-469f-a165-70867728950e.jpg';
begin
  -- Admins ---------------------------------------------------------------
  select count(*) into v_n from admins;
  check_name := 'admins registered'; ok := v_n >= 1; detail := v_n || ' admin(s)'; return next;

  select count(*) into v_n from pg_policies
  where qual = 'true' and 'authenticated' = any(roles) and cmd <> 'INSERT';
  check_name := 'no "any logged-in account" policy left'; ok := v_n = 0; detail := v_n || ' found'; return next;

  select count(*) into v_n from storage.buckets
  where id = 'bike-photos' and file_size_limit = 2097152
    and allowed_mime_types @> array['image/jpeg'];
  check_name := 'photo bucket limited to 2 MB images'; ok := v_n = 1; detail := null; return next;

  select count(*) into v_n from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and cmd = 'SELECT'
    and coalesce(qual, '') like '%bike-photos%';
  check_name := 'nobody can list the photo bucket'; ok := v_n = 0; detail := v_n || ' select policies'; return next;

  -- Anonymous visitor ----------------------------------------------------------
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.headers', '{"cf-connecting-ip":"203.0.113.250"}', true);
  perform set_config('role', 'anon', true);

  begin
    select count(*) into v_n from bikes;
    check_name := 'visitor cannot read bikes'; ok := v_n = 0; detail := v_n || ' rows'; return next;
  exception when others then
    check_name := 'visitor cannot read bikes'; ok := true; detail := sqlerrm; return next;
  end;

  begin
    insert into bikes (unit_block, owner_name, owner_whatsapp, brand_model, color, photo_url, status)
    values ('Teste', 'Teste', '21999990000', 'Teste', 'Teste', 'https://evil.example/x.jpg', 'pending');
    check_name := 'foreign photo URL refused'; ok := false; detail := 'insert was accepted!'; return next;
  exception when others then
    check_name := 'foreign photo URL refused'; ok := sqlerrm = 'INVALID_INPUT'; detail := sqlerrm; return next;
  end;

  begin
    insert into bikes (unit_block, owner_name, owner_whatsapp, brand_model, color, photo_url, status)
    values ('Teste', repeat('x', 500), '21999990000', 'Teste', 'Teste', v_photo, 'pending');
    check_name := 'oversized name refused'; ok := false; detail := 'insert was accepted!'; return next;
  exception when others then
    check_name := 'oversized name refused'; ok := sqlerrm = 'INVALID_INPUT'; detail := sqlerrm; return next;
  end;

  begin
    insert into incidents (bike_id, reason, status)
    values (gen_random_uuid(), 'Teste', 'open');
    check_name := 'incident for a non-active bike refused'; ok := false; detail := 'insert was accepted!'; return next;
  exception when others then
    check_name := 'incident for a non-active bike refused'; ok := sqlerrm = 'BIKE_NOT_ACTIVE'; detail := sqlerrm; return next;
  end;

  begin
    select count(*) into v_n from storage.objects where bucket_id = 'bike-photos';
    check_name := 'visitor cannot list photos'; ok := v_n = 0; detail := v_n || ' rows'; return next;
  exception when others then
    check_name := 'visitor cannot list photos'; ok := true; detail := sqlerrm; return next;
  end;

  v_err := null;
  begin
    for i in 1..31 loop
      perform * from get_public_bike_by_tag('000-teste');
    end loop;
  exception when others then
    v_err := sqlerrm;
  end;
  check_name := '31st lookup in 10 minutes is refused'; ok := v_err = 'RATE_LIMITED'; detail := coalesce(v_err, 'never refused'); return next;

  -- Logged-in account that is not an admin --------------------------------------
  perform set_config('role', v_me, true);
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000dead"}', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000dead', true);
  perform set_config('role', 'authenticated', true);

  select count(*) into v_n from bikes;
  check_name := 'non-admin account reads no bikes'; ok := v_n = 0; detail := v_n || ' rows'; return next;

  select count(*) into v_n from incidents;
  check_name := 'non-admin account reads no incidents'; ok := v_n = 0; detail := v_n || ' rows'; return next;

  begin
    perform generate_sticker_batch(1);
    check_name := 'non-admin cannot generate stickers'; ok := false; detail := 'batch was created!'; return next;
  exception when others then
    check_name := 'non-admin cannot generate stickers'; ok := sqlerrm = 'not authorized'; detail := sqlerrm; return next;
  end;

  -- Clean up ----------------------------------------------------------------------
  perform set_config('role', v_me, true);
  delete from rate_limit_events where ip = '203.0.113.250';
end;
$$;

select * from pg_temp.security_check();
