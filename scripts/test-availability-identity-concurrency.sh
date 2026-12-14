#!/usr/bin/env bash
set -euo pipefail
# Disposable runner cluster only. Never connect to Supabase or a shared database.
bin="$(pg_config --bindir)"
if [[ ! -x "$bin/initdb" ]]; then
  executable="$(find /usr/lib/postgresql -path '*/bin/initdb' -type f | sort -V | tail -n1)"
  [[ -n "$executable" ]] || { echo "PostgreSQL server binaries unavailable"; exit 1; }
  bin="$(dirname "$executable")"
fi
root="$(mktemp -d /tmp/motil-availability-ci.XXXXXXXX)"
cleanup() {
  "$bin/pg_ctl" -D "$root/data" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf -- "$root"
}
trap cleanup EXIT
mkdir -m 700 "$root/socket"
"$bin/initdb" -D "$root/data" --auth-local=trust --auth-host=reject --no-locale >/dev/null
"$bin/pg_ctl" -D "$root/data" -l "$root/postgres.log" -o "-F -k $root/socket -h '' -p 54329" -w start
unset DATABASE_URL PGPASSWORD PGSERVICE PGSERVICEFILE
export PGHOST="$root/socket" PGPORT=54329 PGUSER="$(id -un)" PGDATABASE=postgres
export MOTIL_AVAILABILITY_TEST_MODE=ephemeral-local
node --test scripts/test-availability-identity-concurrency.mjs
node --test scripts/test-procurement-supply-concurrency.mjs
node --test scripts/test-recovery-commitment-ledger.mjs
