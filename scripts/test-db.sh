#!/usr/bin/env bash
# Runs supabase/tests/integration.sql against the linked Supabase project.
# The SQL always ends in ROLLBACK, so nothing it creates persists.
# Requires an authenticated + linked Supabase CLI (`supabase link`).
set -euo pipefail
cd "$(dirname "$0")/.."

out=$(supabase db query --linked -f supabase/tests/integration.sql -o csv 2>&1) || {
  echo "$out" >&2
  exit 1
}

csv=$(printf '%s\n' "$out" | sed -n '/^name,ok,detail$/,$p')
if [ -z "$csv" ]; then
  echo "No results — the test script itself errored:" >&2
  echo "$out" >&2
  exit 1
fi

pass=$(printf '%s\n' "$csv" | grep -c ',true,' || true)
fail=$(printf '%s\n' "$csv" | grep -c ',false,' || true)

printf '%s\n' "$csv" | tail -n +2 | while IFS= read -r line; do
  case "$line" in
    *,true,*)  name=${line%%,true,*}; echo "  ✓ ${name//\"/}" ;;
    *,false,*) name=${line%%,false,*}; echo "  ✗ ${name//\"/}  —  ${line#*,false,}" ;;
  esac
done

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
