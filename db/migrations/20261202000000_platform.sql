-- What the rest of the migrations expect from the database host: the login
-- table, the signed-in user lookup and the API roles.
--
-- A Supabase project already has all of these, so every statement here only
-- fills in what is missing. On any other Postgres host (Neon, a plain server,
-- the test database) this file creates them.

do $$
declare role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    begin
      execute format('create role %I nologin', role_name);
    exception when duplicate_object or unique_violation then
      null; -- Already there. Roles are shared by every database on the server.
    end;
  end loop;
end $$;

create schema if not exists auth;

create table if not exists auth.users (
  id    uuid primary key default gen_random_uuid(),
  email text unique
);

-- The id of the signed-in user. The app sets request.jwt.claim.sub for each
-- request after checking the login; nothing else in the database trusts the
-- caller's word for who they are.
do $$
begin
  if to_regprocedure('auth.uid()') is null then
    create function auth.uid() returns uuid language sql stable as $fn$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $fn$;
  end if;
end $$;

grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
