#!/bin/sh
# Runs once, when the Postgres volume is first created (local development only).
# Creates the restricted runtime role and the test database. Table privileges for wb_app are
# granted by the migrations themselves (see the first migration).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE wb_app LOGIN PASSWORD 'wb_app_dev';
CREATE DATABASE wb_test OWNER $POSTGRES_USER;
GRANT CONNECT ON DATABASE $POSTGRES_DB TO wb_app;
GRANT CONNECT ON DATABASE wb_test TO wb_app;
SQL
