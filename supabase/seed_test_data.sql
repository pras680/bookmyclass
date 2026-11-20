-- Test/demo data for the existing coach + student accounts, dated relative
-- to current_date so the Home dashboards and Schedule tab always have
-- something "this week" to show.
--
-- Not a migration (not applied by `supabase db push`). Run manually:
--   supabase db query --linked -f supabase/seed_test_data.sql
--
-- Every write goes through the real code path for its actor — RPCs and
-- RLS-governed direct writes, impersonating that user via
-- request.jwt.claims + `set local role authenticated` — so the seeded rows
-- pass the same triggers/ownership checks (§5) and payment state machine
-- (§6) that the app does, instead of hand-crafted rows that might not.
--
-- Idempotent: skips entirely if the "Starter 4-Pack" plan already exists
-- for the coach. Single transaction — a failure leaves nothing behind.

begin;

do $$
declare
  v_coach   uuid;
  v_s1      uuid;  -- student1-1
  v_s2      uuid;  -- student2-1
  v_court1  uuid;
  v_court2  uuid;
  v_plan    uuid;
  v_pkg     uuid;
  v_new_pkg uuid;
  v_clinic_past uuid;
  v_clinic_sat  uuid;
  v_clinic_next uuid;
  b         public.bookings;
  v_job     uuid;
  d         date := current_date;
begin
  select id into v_coach from auth.users where email = 'coach1@email.com';
  select id into v_s1    from auth.users where email = 'student1-1@email.com';
  select id into v_s2    from auth.users where email = 'student2-1@email.com';
  if v_coach is null or v_s1 is null or v_s2 is null then
    raise exception 'Expected accounts coach1@ / student1-1@ / student2-1@email.com to exist';
  end if;

  if exists (select 1 from public.package_plans where coach_id = v_coach and name = 'Starter 4-Pack') then
    raise notice 'Seed data already present — skipping';
    return;
  end if;

  select id into v_court1 from public.courts where coach_id = v_coach order by name limit 1;
  select id into v_court2 from public.courts where coach_id = v_coach order by name desc limit 1;
  select id into v_pkg from public.student_packages
    where student_id = v_s1 and payment_status = 'paid' and remaining_hours > 0 limit 1;

  -- ── Coach: catalog, clinics, blocked hours ──────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  insert into public.package_plans (coach_id, name, num_hours, price)
    values (v_coach, 'Starter 4-Pack', 4, 300) returning id into v_plan;

  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price)
    values (v_coach, v_court1, d - 3, '18:00', '19:30', 'clinic', 6, 0, 35) returning id into v_clinic_past;
  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price)
    values (v_coach, v_court2, d + 1, '09:00', '10:30', 'clinic', 6, 0, 35) returning id into v_clinic_sat;
  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price)
    values (v_coach, v_court1, d + 6, '18:00', '19:30', 'clinic', 2, 0, 40) returning id into v_clinic_next;

  insert into public.blocked_hours (coach_id, date, start_hour) values
    (v_coach, d + 2, 12), (v_coach, d + 2, 13),
    (v_coach, d + 4, 8),  (v_coach, d + 4, 9);

  -- ── Student 1: lessons across the payment lifecycle, package use ────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_s1, 'role', 'authenticated')::text, true);

  -- Past lesson that will end up fully paid
  b := public.book_lesson_hours(d - 5, 10, 1, 'Condo court, The Interlace');
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);
  perform set_config('request.jwt.claims', json_build_object('sub', v_s1, 'role', 'authenticated')::text, true);
  perform public.mark_payment_awaiting(b.id);
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.mark_booking_paid(b.id);

  -- Past 2-hour lesson, student self-reported payment, awaiting coach
  perform set_config('request.jwt.claims', json_build_object('sub', v_s1, 'role', 'authenticated')::text, true);
  b := public.book_lesson_hours(d - 2, 17, 2, 'Condo court, The Interlace');
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);
  perform set_config('request.jwt.claims', json_build_object('sub', v_s1, 'role', 'authenticated')::text, true);
  perform public.mark_payment_awaiting(b.id);

  -- Upcoming confirmed lesson paid via existing package (if they have one)
  if v_pkg is not null then
    b := public.book_lesson_hours(d + 3, 9, 1, 'Kallang Tennis Hub', p_package_id := v_pkg);
    perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
    perform public.approve_booking(b.id);
    perform set_config('request.jwt.claims', json_build_object('sub', v_s1, 'role', 'authenticated')::text, true);
  end if;

  -- Upcoming lesson still pending coach approval
  perform public.book_lesson_hours(d + 7, 16, 1, 'Condo court, The Interlace');

  -- Saturday clinic, confirmed
  b := public.book_slot(v_clinic_sat);
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);
  perform set_config('request.jwt.claims', json_build_object('sub', v_s1, 'role', 'authenticated')::text, true);

  -- Next week's small clinic (pending)
  perform public.book_slot(v_clinic_next);

  -- New package purchase, payment self-reported, awaiting coach
  select id into v_new_pkg from public.purchase_package(v_plan);
  perform public.mark_package_payment_awaiting(v_new_pkg);

  -- Stringing: one freshly queued, one ready + payment self-reported
  insert into public.stringing_jobs (student_id, racket, string_type, tension, notes, ready_by_date, price)
    values (v_s1, 'Wilson Pro Staff 97', 'Luxilon ALU Power', 52, 'Cross only if low on time', d + 2, 45);
  insert into public.stringing_jobs (student_id, racket, string_type, tension, notes, ready_by_date, price)
    values (v_s1, 'Babolat Pure Aero', 'RPM Blast', 50, null, d, 45) returning id into v_job;
  perform public.mark_stringing_payment_awaiting(v_job);
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  update public.stringing_jobs set status = 'ready' where id = v_job;

  -- ── Student 2: unpaid past lesson, paid clinic, pending + cancelled ─────
  perform set_config('request.jwt.claims', json_build_object('sub', v_s2, 'role', 'authenticated')::text, true);

  -- Past lesson, confirmed, still unpaid (shows as "due" on Payments)
  b := public.book_lesson_hours(d - 4, 18, 1, 'Bishan ActiveSG courts');
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);

  -- Past clinic, confirmed + paid directly by coach (no self-report)
  perform set_config('request.jwt.claims', json_build_object('sub', v_s2, 'role', 'authenticated')::text, true);
  b := public.book_slot(v_clinic_past);
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);
  perform public.mark_booking_paid(b.id);

  -- Tomorrow, 2 hours, awaiting approval
  perform set_config('request.jwt.claims', json_build_object('sub', v_s2, 'role', 'authenticated')::text, true);
  perform public.book_lesson_hours(d + 1, 14, 2, 'Bishan ActiveSG courts');

  -- Confirmed then cancelled by the student (feeds the cancellations metric)
  b := public.book_lesson_hours(d + 5, 11, 1, 'Bishan ActiveSG courts');
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);
  perform set_config('request.jwt.claims', json_build_object('sub', v_s2, 'role', 'authenticated')::text, true);
  perform public.cancel_booking(b.id);

  -- Saturday clinic + next week's clinic (fills it to 2/2), both confirmed
  b := public.book_slot(v_clinic_sat);
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);
  perform set_config('request.jwt.claims', json_build_object('sub', v_s2, 'role', 'authenticated')::text, true);
  b := public.book_slot(v_clinic_next);
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  perform public.approve_booking(b.id);

  -- Stringing in progress, already paid
  perform set_config('request.jwt.claims', json_build_object('sub', v_s2, 'role', 'authenticated')::text, true);
  insert into public.stringing_jobs (student_id, racket, string_type, tension, notes, ready_by_date, price)
    values (v_s2, 'Head Speed MP', 'Solinco Hyper-G', 54, 'Pre-stretch please', d + 1, 45) returning id into v_job;
  perform set_config('request.jwt.claims', json_build_object('sub', v_coach, 'role', 'authenticated')::text, true);
  update public.stringing_jobs set status = 'in_progress' where id = v_job;
  perform public.mark_stringing_paid(v_job);

  execute 'reset role';
  raise notice 'Seed data loaded';
end $$;

commit;
