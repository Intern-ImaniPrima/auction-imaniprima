#!/bin/sh
set -eu
test "${S3_BUCKET}" = 'auction-imaniprima-uat'
test -n "${S3_RUNTIME_ACCESS_KEY_ID}"
test -n "${S3_RUNTIME_SECRET_ACCESS_KEY}"

mc mb --ignore-existing "setup/${S3_BUCKET}" >/dev/null
mc anonymous set none "setup/${S3_BUCKET}" >/dev/null
# stdin keeps the secret out of the mc process arguments; never use --json for user add.
printf '%s\n%s\n' "${S3_RUNTIME_ACCESS_KEY_ID}" "${S3_RUNTIME_SECRET_ACCESS_KEY}" |
  mc admin user add setup >/dev/null
mc admin policy create setup auction-uat-runtime /config/runtime-policy.json >/dev/null
mc admin policy attach setup auction-uat-runtime --user "${S3_RUNTIME_ACCESS_KEY_ID}" >/dev/null
printf 'UAT_STORAGE_RUNTIME_READY\n'
