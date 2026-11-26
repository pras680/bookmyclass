-- Wipes everything owned by the e2e test coach and their students, so each
-- Playwright run starts clean. Touches ONLY rows tied to accounts under
-- @e2e.bookmyclass.test — never the demo data. Run by the e2e global setup
-- (web/e2e/global-setup.ts) via `supabase db query --linked -f`.
begin;

do $$
declare
  v_coach uuid;
  v_users uuid[];
begin
  select id into v_coach from auth.users where email = 'e2e-coach@e2e.bookmyclass.test';
  if v_coach is null then
    raise exception 'e2e coach missing — run scripts/e2e-accounts.sh first';
  end if;
  select array_agg(id) into v_users from auth.users where email like '%@e2e.bookmyclass.test';

  -- Accounts a signup test created on a previous run.
  delete from public.notifications where user_id in (select id from auth.users where email like 'e2e-signup-%@e2e.bookmyclass.test');
  delete from public.profiles where id in (select id from auth.users where email like 'e2e-signup-%@e2e.bookmyclass.test');
  delete from auth.users where email like 'e2e-signup-%@e2e.bookmyclass.test';
  select array_agg(id) into v_users from auth.users where email like '%@e2e.bookmyclass.test';

  delete from public.notifications where user_id = any (v_users);
  delete from public.waitlist_entries where coach_id = v_coach;
  update public.bookings set rescheduled_from = null where coach_id = v_coach;
  delete from public.bookings where coach_id = v_coach;
  delete from public.recurring_rules where coach_id = v_coach;
  delete from public.student_packages where coach_id = v_coach;
  delete from public.package_plans where coach_id = v_coach;
  delete from public.stringing_jobs where coach_id = v_coach;
  delete from public.blocked_hours where coach_id = v_coach;
  delete from public.slots where coach_id = v_coach;
  delete from public.courts where coach_id = v_coach;
  delete from public.dependents where parent_id = any (v_users);

  -- Known baseline profile state (privileged columns untouched).
  update public.profiles
    set hourly_rate = null, paynow_mobile_number = '+6591234567', bio = null,
        specialty = null, certifications = '{}', preferred_locations = '{}',
        default_meeting_link = null
    where id = v_coach;
end $$;

commit;
