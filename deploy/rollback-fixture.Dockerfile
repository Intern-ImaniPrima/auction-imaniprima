ARG BASE_IMAGE=auction-handover-backend:20261110
FROM ${BASE_IMAGE}
# Same business code/schema: tests the rollback procedure, not schema downgrade compatibility.
LABEL imani.rehearsal.rollback-fixture="packaging-only"
