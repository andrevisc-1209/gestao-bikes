-- Migration: the database only treats an account as admin when its session
-- passed the second login step (authenticator app code, "aal2"). Without
-- this, a stolen password alone could call the API directly and skip the
-- code screen in the site.
--
-- ORDER MATTERS. Run this ONLY after every admin account has set up the
-- authenticator app in the panel (the site asks for it on the next login).
-- If you run it before, the accounts without the app lose access to the
-- data until they set it up (the setup screen still works).
--
-- STEP 1: run this query alone. Every admin must show status = 'verified'.
--
--   select u.email, f.status, f.created_at
--   from admins a
--   join auth.users u on u.id = a.user_id
--   left join auth.mfa_factors f on f.user_id = u.id and f.factor_type = 'totp'
--   order by u.email;
--
-- STEP 2: run the rest of this file. Idempotent: safe to re-run.
--
-- Lost phone: run, with the right e-mail,
--   delete from auth.mfa_factors
--   where user_id = (select id from auth.users where email = 'EMAIL_HERE');
-- and the next login of that account asks to set up the app again.
--
-- Undo (back to password only): re-run the is_admin() of
-- migration_security_hardening.sql.

create or replace function is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from admins where user_id = auth.uid())
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

revoke execute on function is_admin() from public;
grant execute on function is_admin() to anon, authenticated;

-- Check: plays one admin with and without the code. Both rows must be ok.
create or replace function pg_temp.mfa_check()
returns table (check_name text, ok boolean)
language plpgsql
as $$
declare
  v_admin uuid := (select user_id from admins limit 1);
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  check_name := 'admin with password only is refused'; ok := not is_admin(); return next;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  check_name := 'admin with the app code is accepted'; ok := is_admin(); return next;
end;
$$;

select * from pg_temp.mfa_check();
