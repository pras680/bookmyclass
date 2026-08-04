-- Run this manually (SQL Editor or `psql`) AFTER you've created real accounts:
--   1. Sign up a coach account (in your app, or Auth > Users > Add user in the
--      dashboard) with user_metadata `{"role": "coach", "full_name": "Coach Mei"}`.
--   2. Sign up one test student account with `{"role": "student", "full_name": "Alex Tan"}`.
--   3. Replace the two placeholder UUIDs below with their real ids from
--      Authentication > Users (or `select id, email from auth.users;`).
--   4. Run this file.
--
-- This is a template, not a migration — it's not applied by `supabase db push`.

do $$
declare
  v_coach_id uuid := '00000000-0000-0000-0000-000000000000';   -- ← replace
  v_student_id uuid := '00000000-0000-0000-0000-000000000000'; -- ← replace
  v_court1 uuid; v_court2 uuid;
  v_slot1 uuid; v_slot2 uuid;
begin
  select id into v_court1 from public.courts where name = 'Court 1';
  select id into v_court2 from public.courts where name = 'Court 3';

  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price)
  values (v_coach_id, v_court1, current_date, '17:00', '18:00', 'lesson', 1, 1, 80)
  returning id into v_slot1;

  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price)
  values (v_coach_id, v_court2, current_date, '18:00', '19:30', 'clinic', 6, 2, 35)
  returning id into v_slot2;

  insert into public.bookings (student_id, slot_id, status, price, paid)
  values (v_student_id, v_slot1, 'confirmed', 80, false);

  insert into public.bookings (student_id, slot_id, status, price, paid)
  values (v_student_id, v_slot2, 'confirmed', 35, true);

  insert into public.stringing_jobs (student_id, racket, string_type, tension, notes, status, ready_by_date, price, paid)
  values (v_student_id, 'Wilson Pro Staff 97', 'Luxilon ALU Power', 52, 'Cross only if low on time', 'in_progress', current_date + 2, 45, false);
end $$;
