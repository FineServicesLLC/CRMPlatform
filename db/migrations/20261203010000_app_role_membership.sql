-- The app connects as the database owner and steps down to "authenticated"
-- (or "anon") for each request. Stepping down needs explicit permission on
-- Postgres 16 and later, even for the role that created them.
do $$
begin
  execute format(
    'grant anon, authenticated to %I with set true, inherit false', current_user);
exception when insufficient_privilege then
  -- The roles belong to the host (or to another database on a shared test
  -- server), which grants this itself.
  raise notice 'could not grant anon/authenticated to %; the host must do it', current_user;
end $$;
