\set ON_ERROR_STOP on
\getenv runtime_password DB_RUNTIME_PASSWORD
\getenv migration_password DB_MIGRATION_PASSWORD

BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF current_database() <> 'auction_imaniprima_uat' OR current_user <> 'auction_uat' THEN
    RAISE EXCEPTION 'Access bootstrap requires the dedicated UAT database administrator';
  END IF;
END $$;

SELECT 'CREATE ROLE auction_uat_runtime LOGIN' WHERE NOT EXISTS (
  SELECT 1 FROM pg_roles WHERE rolname = 'auction_uat_runtime'
) \gexec
SELECT 'CREATE ROLE auction_uat_migrator LOGIN' WHERE NOT EXISTS (
  SELECT 1 FROM pg_roles WHERE rolname = 'auction_uat_migrator'
) \gexec
SELECT format('ALTER ROLE auction_uat_runtime NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L', :'runtime_password') \gexec
SELECT format('ALTER ROLE auction_uat_migrator NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L', :'migration_password') \gexec
SELECT format('REVOKE %I FROM %I', granted.rolname, member.rolname)
FROM pg_auth_members m JOIN pg_roles granted ON granted.oid=m.roleid
JOIN pg_roles member ON member.oid=m.member
WHERE member.rolname IN ('auction_uat_runtime', 'auction_uat_migrator') \gexec

REVOKE ALL ON DATABASE auction_imaniprima_uat FROM PUBLIC, auction_uat_runtime;
GRANT CONNECT ON DATABASE auction_imaniprima_uat TO auction_uat_runtime;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE auction_imaniprima_uat TO auction_uat_migrator;
ALTER SCHEMA public OWNER TO auction_uat_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC, auction_uat_runtime;
GRANT USAGE ON SCHEMA public TO auction_uat_runtime;

-- Transfer application objects only, never shared cluster objects or extension-owned routines.
SELECT format('ALTER TABLE public.%I OWNER TO auction_uat_migrator', c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r', 'p') \gexec
SELECT format('ALTER SEQUENCE public.%I OWNER TO auction_uat_migrator', c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind='S' \gexec
SELECT format('ALTER TYPE public.%I OWNER TO auction_uat_migrator', t.typname)
FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
WHERE n.nspname='public' AND t.typtype IN ('e', 'd')
AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_type'::regclass AND d.objid=t.oid AND d.deptype='e') \gexec
SELECT format('ALTER FUNCTION %s OWNER TO auction_uat_migrator', p.oid::regprocedure)
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') \gexec
SELECT format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, auction_uat_runtime', p.oid::regprocedure)
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') \gexec

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, auction_uat_runtime;
-- Invoker-rights validation helpers are called by CHECK constraints and inventory triggers.
SELECT format('GRANT EXECUTE ON FUNCTION %s TO auction_uat_runtime', to_regprocedure(signature))
FROM (VALUES ('tracking_demo_route_valid(jsonb)'), ('valid_quantity_periods(jsonb,timestamp,timestamp,integer)'),
  ('rental_period_runs(jsonb,timestamp,timestamp,integer,integer,integer)'),
  ('rental_inventory_members(uuid)'), ('rental_inventory_peak(uuid,timestamp,timestamp)')) AS helpers(signature)
WHERE to_regprocedure(signature) IS NOT NULL \gexec
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO auction_uat_runtime;
SELECT 'REVOKE ALL ON public._prisma_migrations FROM auction_uat_runtime'
WHERE to_regclass('public._prisma_migrations') IS NOT NULL \gexec
SELECT 'REVOKE UPDATE, DELETE ON public.audit_logs FROM auction_uat_runtime'
WHERE to_regclass('public.audit_logs') IS NOT NULL \gexec
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, auction_uat_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO auction_uat_runtime;
SELECT format('REVOKE ALL ON TYPE public.%I FROM PUBLIC; GRANT USAGE ON TYPE public.%I TO auction_uat_runtime', t.typname, t.typname)
FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
WHERE n.nspname='public' AND t.typtype IN ('e', 'd')
AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_type'::regclass AND d.objid=t.oid AND d.deptype='e') \gexec

ALTER DEFAULT PRIVILEGES FOR ROLE auction_uat_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO auction_uat_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE auction_uat_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO auction_uat_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE auction_uat_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE auction_uat_migrator REVOKE USAGE ON TYPES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE auction_uat_migrator IN SCHEMA public
  GRANT USAGE ON TYPES TO auction_uat_runtime;
COMMIT;
