\set ON_ERROR_STOP on
\getenv runtime_password DB_RUNTIME_PASSWORD
\getenv migration_password DB_MIGRATION_PASSWORD
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF current_database() <> 'marketplace' OR current_user <> 'marketplace_admin' THEN
    RAISE EXCEPTION 'Deployment access bootstrap requires its dedicated database administrator';
  END IF;
END $$;
SELECT 'CREATE ROLE marketplace_runtime LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='marketplace_runtime') \gexec
SELECT 'CREATE ROLE marketplace_migrator LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='marketplace_migrator') \gexec
SELECT format('ALTER ROLE marketplace_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L', :'runtime_password') \gexec
SELECT format('ALTER ROLE marketplace_migrator NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L', :'migration_password') \gexec
REVOKE ALL ON DATABASE marketplace FROM PUBLIC, marketplace_runtime;
GRANT CONNECT ON DATABASE marketplace TO marketplace_runtime;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE marketplace TO marketplace_migrator;
ALTER SCHEMA public OWNER TO marketplace_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC, marketplace_runtime;
GRANT USAGE ON SCHEMA public TO marketplace_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, marketplace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO marketplace_runtime;
SELECT 'REVOKE ALL ON public._prisma_migrations FROM marketplace_runtime' WHERE to_regclass('public._prisma_migrations') IS NOT NULL \gexec
SELECT 'REVOKE UPDATE, DELETE ON public.audit_logs FROM marketplace_runtime' WHERE to_regclass('public.audit_logs') IS NOT NULL \gexec
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, marketplace_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO marketplace_runtime;
SELECT format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, marketplace_runtime', p.oid::regprocedure)
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') \gexec
-- CHECK expressions and inventory triggers call these invoker-rights helpers.
SELECT format('GRANT EXECUTE ON FUNCTION %s TO marketplace_runtime', to_regprocedure(signature))
FROM (VALUES ('tracking_demo_route_valid(jsonb)'), ('valid_quantity_periods(jsonb,timestamp,timestamp,integer)'),
  ('rental_period_runs(jsonb,timestamp,timestamp,integer,integer,integer)'),
  ('rental_inventory_members(uuid)'), ('rental_inventory_peak(uuid,timestamp,timestamp)')) AS helpers(signature)
WHERE to_regprocedure(signature) IS NOT NULL \gexec
ALTER DEFAULT PRIVILEGES FOR ROLE marketplace_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO marketplace_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE marketplace_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO marketplace_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE marketplace_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
COMMIT;
