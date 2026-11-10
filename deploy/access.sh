#!/bin/sh
set -eu
export PGPASSWORD="$(cat /run/secrets/database_admin_password)"
export DB_RUNTIME_PASSWORD="$(cat /run/secrets/database_runtime_password)"
export DB_MIGRATION_PASSWORD="$(cat /run/secrets/database_migration_password)"
exec psql --no-psqlrc --quiet -h postgres -U marketplace_admin -d marketplace -f /setup/access.sql
