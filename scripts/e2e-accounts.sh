#!/usr/bin/env bash
# Creates (or resets the password of) the dedicated e2e test accounts on the
# linked Supabase project: one coach and two students linked to it.
# Credentials live in .env.e2e (git-ignored); generated on first run.
#
#   scripts/e2e-accounts.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env.e2e ]; then
  pw() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 20; }
  cat > .env.e2e <<EOF
E2E_COACH_EMAIL=e2e-coach@e2e.bookmyclass.test
E2E_COACH_PASSWORD=$(pw)
E2E_STUDENT1_EMAIL=e2e-student-1@e2e.bookmyclass.test
E2E_STUDENT1_PASSWORD=$(pw)
E2E_STUDENT2_EMAIL=e2e-student-2@e2e.bookmyclass.test
E2E_STUDENT2_PASSWORD=$(pw)
EOF
  echo "Wrote new credentials to .env.e2e"
fi
set -a; . ./.env.e2e; set +a

sql=$(mktemp "${TMPDIR:-/tmp}/e2e-accounts.XXXXXX")
trap 'rm -f "$sql"' EXIT
cat > "$sql" <<SQL
create or replace function pg_temp.e2e_user(p_email text, p_password text, p_meta jsonb) returns uuid
language plpgsql as \$f\$
declare v_id uuid;
begin
  select id into v_id from auth.users where email = p_email;
  if v_id is not null then
    update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
      email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
      where id = v_id;
    return v_id;
  end if;
  v_id := gen_random_uuid();
  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', p_meta, now(), now(),
    '', '', '', '', '', '', '', ''
  );
  insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at, last_sign_in_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', p_email, 'email_verified', true), 'email', now(), now(), now());
  return v_id;
end \$f\$;

do \$\$
declare v_code text;
begin
  perform pg_temp.e2e_user('$E2E_COACH_EMAIL', '$E2E_COACH_PASSWORD', '{"role":"coach","full_name":"E2E Coach"}');
  select invite_code into v_code from public.profiles p join auth.users u on u.id = p.id where u.email = '$E2E_COACH_EMAIL';
  perform pg_temp.e2e_user('$E2E_STUDENT1_EMAIL', '$E2E_STUDENT1_PASSWORD', jsonb_build_object('full_name', 'E2E Student One', 'invite_code', v_code));
  perform pg_temp.e2e_user('$E2E_STUDENT2_EMAIL', '$E2E_STUDENT2_PASSWORD', jsonb_build_object('full_name', 'E2E Student Two', 'invite_code', v_code));
end \$\$;

select u.email, p.role, p.invite_code, (select email from auth.users where id = p.coach_id) as coach
from auth.users u join public.profiles p on p.id = u.id
where u.email like '%@e2e.bookmyclass.test' order by p.role, u.email;
SQL

supabase db query --linked -f "$sql" -o csv 2>&1 | grep -v -e '^Initialising' -e 'new version' -e 'recommend'
