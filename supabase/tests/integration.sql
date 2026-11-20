-- End-to-end checks of the RPCs, triggers and RLS policies (CLAUDE.md
-- §4–§7), run against the linked project inside a transaction that is
-- always ROLLED BACK — nothing here persists. Run via scripts/test-db.sh.
--
-- Fixtures are throwaway accounts inserted into auth.users (which fires the
-- real handle_new_user signup trigger): two coaches (A, B), two students
-- of A (a1, a2), one student of B (b1). Each check impersonates a user via
-- request.jwt.claims + `set local role authenticated`, so RLS and
-- auth.uid() behave exactly as they do for a real signed-in client.
--
-- Output: one row per check — name, ok, detail.

begin;

create temp table _results (seq serial, name text, ok boolean, detail text);
grant all on _results to authenticated;
grant usage on sequence _results_seq_seq to authenticated;

create function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $f$;

create function pg_temp.as_admin() returns void language plpgsql as $f$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
end $f$;

create function pg_temp.ok(p_name text, p_cond boolean, p_detail text default null) returns void language sql as $f$
  insert into _results (name, ok, detail) values (p_name, coalesce(p_cond, false), p_detail)
$f$;

-- Passes iff running p_sql raises an error whose message matches p_pattern.
create function pg_temp.err(p_name text, p_sql text, p_pattern text) returns void language plpgsql as $f$
begin
  execute p_sql;
  perform pg_temp.ok(p_name, false, 'expected error matching ' || p_pattern || ', none raised');
exception when others then
  perform pg_temp.ok(p_name, sqlerrm ilike p_pattern, sqlerrm);
end $f$;

create function pg_temp.new_user(p_email text, p_meta jsonb) returns uuid language plpgsql as $f$
declare v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email, p_meta, '{}', now(), now());
  return v_id;
end $f$;

do $$
declare
  ca uuid; cb uuid; a1 uuid; a2 uuid; b1 uuid;
  code_a text; code_b text;
  d date := current_date + 10;
  b public.bookings;
  b2 public.bookings;
  v_plan uuid; v_pkg uuid; v_hours int;
  v_clinic uuid; v_job uuid; v_n int;
  v_text text;
begin
  -- ── Signup / invite codes (§5) ──────────────────────────────────────────
  ca := pg_temp.new_user('it-coach-a@test.invalid', '{"role":"coach","full_name":"IT Coach A"}');
  cb := pg_temp.new_user('it-coach-b@test.invalid', '{"role":"coach","full_name":"IT Coach B"}');
  select invite_code into code_a from public.profiles where id = ca;
  select invite_code into code_b from public.profiles where id = cb;
  perform pg_temp.ok('signup: coach gets COACH-XXXX invite code', code_a ~ '^COACH-[0-9A-F]{4}$', code_a);

  a1 := pg_temp.new_user('it-a1@test.invalid', jsonb_build_object('full_name', 'IT A1', 'invite_code', lower(code_a)));
  a2 := pg_temp.new_user('it-a2@test.invalid', jsonb_build_object('full_name', 'IT A2', 'invite_code', code_a));
  b1 := pg_temp.new_user('it-b1@test.invalid', jsonb_build_object('full_name', 'IT B1', 'invite_code', code_b));
  perform pg_temp.ok('signup: invite code links student to coach (case-insensitive)',
    (select coach_id from public.profiles where id = a1) = ca);
  perform pg_temp.ok('signup: second coach''s code links to that coach',
    (select coach_id from public.profiles where id = b1) = cb);
  perform pg_temp.err('signup: invalid invite code rejected',
    format('select pg_temp.new_user(%L, %L)', 'it-bad@test.invalid', '{"invite_code":"COACH-ZZZZ"}'), '%INVALID_INVITE_CODE%');
  perform pg_temp.err('signup: missing code rejected once >1 coach exists',
    format('select pg_temp.new_user(%L, %L)', 'it-nocode@test.invalid', '{}'), '%INVALID_INVITE_CODE%');
  perform pg_temp.ok('lookup_invite_code resolves coach',
    (select coach_id from public.lookup_invite_code(' ' || lower(code_a) || ' ')) = ca);

  -- ── Privilege escalation guard (§5) ─────────────────────────────────────
  perform pg_temp.as_user(a1);
  perform pg_temp.err('profile guard: student cannot make self a coach',
    format('update public.profiles set role = %L where id = %L', 'coach', a1), '%');
  perform pg_temp.err('profile guard: student cannot switch coach_id',
    format('update public.profiles set coach_id = %L where id = %L', cb, a1), '%');
  update public.profiles set bio = 'hello' where id = a1;
  perform pg_temp.ok('profile: student can still edit ordinary fields',
    (select bio from public.profiles where id = a1) = 'hello');
  perform pg_temp.ok('my_coach_id(): student resolves to own coach', public.my_coach_id() = ca);

  -- ── Lesson booking rules (§4) ───────────────────────────────────────────
  b := public.book_lesson_hours(d, 10, 2, 'Test court');
  perform pg_temp.ok('lesson: booking starts pending, priced 2h x $80',
    b.status = 'pending' and b.price = 160 and b.payment_status = 'unpaid', b.status || ' ' || b.price);
  perform pg_temp.ok('lesson: coach_id derived from student''s coach', b.coach_id = ca);

  perform pg_temp.as_user(a2);
  perform pg_temp.err('lesson: overlapping hour rejected (same coach)',
    format('select public.book_lesson_hours(%L, 11, 1, %L)', d, 'x'), '%already booked%');
  perform pg_temp.as_user(b1);
  b2 := public.book_lesson_hours(d, 10, 1, 'Other court');
  perform pg_temp.ok('lesson: same hour free for a different coach', b2.coach_id = cb);

  perform pg_temp.as_user(ca);
  insert into public.blocked_hours (coach_id, date, start_hour) values (ca, d, 15);
  perform pg_temp.as_user(a2);
  perform pg_temp.err('lesson: blocked hour rejected',
    format('select public.book_lesson_hours(%L, 14, 2, %L)', d, 'x'), '%blocked%');
  perform pg_temp.err('lesson: outside 8am-10pm rejected',
    format('select public.book_lesson_hours(%L, 21, 2, %L)', d, 'x'), '%Outside bookable hours%');
  perform pg_temp.err('lesson: blank location rejected',
    format('select public.book_lesson_hours(%L, 12, 1, %L)', d, '  '), '%location is required%');

  -- ── RLS isolation (§5) ──────────────────────────────────────────────────
  perform pg_temp.as_user(b1);
  perform pg_temp.ok('RLS: other coach''s student cannot see booking',
    not exists (select 1 from public.bookings where id = b.id));
  perform pg_temp.ok('RLS: student cannot see other coach''s profile/students',
    not exists (select 1 from public.profiles where id in (ca, a1)));
  perform pg_temp.as_user(a2);
  perform pg_temp.ok('RLS: classmate cannot see another student''s booking',
    not exists (select 1 from public.bookings where id = b.id));
  perform pg_temp.as_user(cb);
  perform pg_temp.ok('RLS: other coach cannot see booking',
    not exists (select 1 from public.bookings where id = b.id));
  perform pg_temp.err('RLS: coach cannot create slots for another coach',
    format('insert into public.slots (coach_id, date, start_time, end_time, type, capacity, price) values (%L, %L, %L, %L, %L, 4, 30)',
      ca, d, '18:00', '19:00', 'clinic'), '%row-level security%');
  perform pg_temp.as_user(ca);
  perform pg_temp.ok('RLS: own coach sees booking + student',
    exists (select 1 from public.bookings where id = b.id) and exists (select 1 from public.profiles where id = a1));

  -- ── Approval + cross-coach ownership checks (§5) ────────────────────────
  perform pg_temp.as_user(cb);
  perform pg_temp.err('ownership: other coach cannot approve', format('select public.approve_booking(%L)', b.id), '%not found%');
  perform pg_temp.err('ownership: other coach cannot reject', format('select public.reject_booking(%L)', b.id), '%not found%');
  perform pg_temp.err('ownership: other coach cannot mark paid', format('select public.mark_booking_paid(%L)', b.id), '%not found%');
  perform pg_temp.err('ownership: other coach cannot cancel', format('select public.cancel_booking(%L)', b.id), '%Not authorized%');
  perform pg_temp.as_user(a1);
  perform pg_temp.err('auth: student cannot approve own booking', format('select public.approve_booking(%L)', b.id), '%Only the coach%');
  perform pg_temp.err('payment: cannot self-report before confirmation', format('select public.mark_payment_awaiting(%L)', b.id), '%confirmed%');

  perform pg_temp.as_user(ca);
  b := public.approve_booking(b.id);
  perform pg_temp.ok('approve: pending -> confirmed', b.status = 'confirmed');

  -- ── Payment state machine (§6) ──────────────────────────────────────────
  perform pg_temp.as_user(a1);
  perform pg_temp.ok('approve: student notified (visible to the student via RLS)',
    exists (select 1 from public.notifications where booking_id = b.id and user_id = a1 and type = 'booking_confirmed'));
  perform pg_temp.err('payment: student cannot confirm own payment', format('select public.mark_booking_paid(%L)', b.id), '%Only the coach%');
  b := public.mark_payment_awaiting(b.id);
  perform pg_temp.ok('payment: unpaid -> awaiting_confirmation', b.payment_status = 'awaiting_confirmation');
  perform pg_temp.err('payment: cannot self-report twice', format('select public.mark_payment_awaiting(%L)', b.id), '%already%');
  perform pg_temp.as_user(ca);
  b := public.mark_booking_paid(b.id);
  perform pg_temp.ok('payment: coach confirms -> paid with paid_at/confirmed_by',
    b.payment_status = 'paid' and b.paid and b.paid_at is not null and b.confirmed_by = ca);
  perform pg_temp.as_user(a1);
  perform pg_temp.err('payment: cannot cancel a paid payment', format('select public.cancel_payment(%L)', b.id), '%already paid%');

  -- cancel_payment path, on a fresh confirmed booking
  b2 := public.book_lesson_hours(d + 1, 9, 1, 'Test court');
  perform pg_temp.as_user(ca);
  perform public.approve_booking(b2.id);
  perform pg_temp.as_user(a1);
  b2 := public.cancel_payment(b2.id);
  perform pg_temp.ok('payment: student flags didn''t happen -> cancelled', b2.payment_status = 'cancelled');

  -- ── Cancellation + reschedule (§4) ──────────────────────────────────────
  b2 := public.book_lesson_hours(d + 2, 9, 1, 'Test court');
  b2 := public.reschedule_booking(b2.id, d + 2, 11, 1, null);
  perform pg_temp.ok('reschedule: new pending booking at new hour, same coach, location kept',
    b2.status = 'pending' and b2.coach_id = ca
    and (select start_time from public.slots where id = b2.slot_id) = '11:00'
    and (select location_text from public.slots where id = b2.slot_id) = 'Test court');
  perform pg_temp.ok('reschedule: old booking cancelled, no cancelled_at (not a cancellation metric)',
    (select count(*) from public.bookings where student_id = a1 and status = 'cancelled' and cancelled_at is null) = 1);
  b2 := public.cancel_booking(b2.id);
  perform pg_temp.ok('cancel: sets cancelled_at/cancelled_by',
    b2.status = 'cancelled' and b2.cancelled_at is not null and b2.cancelled_by = a1);
  perform pg_temp.as_user(a2);
  b2 := public.book_lesson_hours(d + 2, 11, 1, 'Freed hour');
  perform pg_temp.ok('cancel: freed hour is bookable again', b2.status = 'pending');
  perform pg_temp.as_user(ca);
  b2 := public.reject_booking(b2.id);
  perform pg_temp.ok('reject: pending -> cancelled with cancelled_by = coach',
    b2.status = 'cancelled' and b2.cancelled_by = ca);

  -- ── 24h cancellation rule, enforced server-side (§4) ────────────────────
  perform pg_temp.as_user(a1);
  -- Book far out, then move the slot to 2h from now (Singapore wall-clock
  -- time, same as the RPCs read it) so it's inside the window whatever
  -- time of day the suite runs.
  b2 := public.book_lesson_hours(d + 8, 8, 1, 'Soon court');
  perform pg_temp.as_user(ca);
  perform public.approve_booking(b2.id);
  perform pg_temp.as_admin();
  update public.slots
    set date = (now() at time zone 'Asia/Singapore' + interval '2 hours')::date,
        start_time = date_trunc('hour', now() at time zone 'Asia/Singapore' + interval '2 hours')::time,
        end_time = date_trunc('hour', now() at time zone 'Asia/Singapore' + interval '3 hours')::time
    where id = b2.slot_id;
  perform pg_temp.as_user(a1);
  perform pg_temp.err('24h: student cannot cancel a confirmed booking within 24h',
    format('select public.cancel_booking(%L)', b2.id), '%within 24 hours%');
  perform pg_temp.err('24h: student cannot reschedule within 24h',
    format('select public.reschedule_booking(%L, %L, 9, 1, null)', b2.id, d + 6), '%within 24 hours%');
  perform pg_temp.as_user(ca);
  b2 := public.cancel_booking(b2.id);
  perform pg_temp.ok('24h: coach can still cancel inside the window', b2.status = 'cancelled');
  perform pg_temp.err('cancel: an already-cancelled booking cannot be cancelled again',
    format('select public.cancel_booking(%L)', b2.id), '%pending or confirmed%');
  perform pg_temp.as_user(a1);
  b2 := public.book_lesson_hours(d + 8, 9, 1, 'Soon court');
  perform pg_temp.as_admin();
  update public.slots
    set date = (now() at time zone 'Asia/Singapore' + interval '2 hours')::date,
        start_time = date_trunc('hour', now() at time zone 'Asia/Singapore' + interval '2 hours')::time,
        end_time = date_trunc('hour', now() at time zone 'Asia/Singapore' + interval '3 hours')::time
    where id = b2.slot_id;
  perform pg_temp.as_user(a1);
  b2 := public.cancel_booking(b2.id);
  perform pg_temp.ok('24h: pending request can be withdrawn inside the window', b2.status = 'cancelled');

  -- ── Per-coach pricing ──────────────────────────────────────────────────
  perform pg_temp.as_user(ca);
  update public.profiles set hourly_rate = 95 where id = ca;
  perform pg_temp.as_user(a1);
  b2 := public.book_lesson_hours(d + 6, 9, 2, 'Rate court');
  perform pg_temp.ok('pricing: lesson priced from coach''s own hourly_rate', b2.price = 190, 'price=' || b2.price);
  perform pg_temp.as_user(b1);
  b2 := public.book_lesson_hours(d + 6, 9, 1, 'Rate court');
  perform pg_temp.ok('pricing: coach with no rate falls back to $80', b2.price = 80, 'price=' || b2.price);
  perform pg_temp.as_user(ca);
  perform pg_temp.err('pricing: hourly_rate must be positive',
    format('update public.profiles set hourly_rate = 0 where id = %L', ca), '%hourly_rate_positive%');
  update public.profiles set hourly_rate = null where id = ca;

  -- ── Package hours (§7) ──────────────────────────────────────────────────
  insert into public.package_plans (coach_id, name, num_hours, price) values (ca, 'IT 4-pack', 4, 300) returning id into v_plan;
  perform pg_temp.as_user(b1);
  perform pg_temp.err('package: cannot buy another coach''s plan', format('select public.purchase_package(%L)', v_plan), '%not available%');
  perform pg_temp.as_user(a1);
  select id into v_pkg from public.purchase_package(v_plan);
  perform pg_temp.ok('package: purchase snapshot, coach_id from plan',
    (select coach_id = ca and remaining_hours = 4 and payment_status = 'unpaid' from public.student_packages where id = v_pkg));
  perform pg_temp.err('package: unpaid package cannot fund a booking',
    format('select public.book_lesson_hours(%L, 8, 1, %L, p_package_id := %L)', d + 3, 'x', v_pkg), '%hasn''t been paid%');
  perform public.mark_package_payment_awaiting(v_pkg);
  perform pg_temp.as_user(cb);
  perform pg_temp.err('package: other coach cannot confirm', format('select public.confirm_package_paid(%L)', v_pkg), '%not found%');
  perform pg_temp.as_user(ca);
  perform public.confirm_package_paid(v_pkg);
  perform pg_temp.as_user(a1);
  perform pg_temp.err('package: cannot overdraw hours',
    format('select public.book_lesson_hours(%L, 8, 5, %L, p_package_id := %L)', d + 3, 'x', v_pkg), '%Not enough package hours%');

  b2 := public.book_lesson_hours(d + 3, 8, 2, 'Pkg court', p_package_id := v_pkg);
  select remaining_hours into v_hours from public.student_packages where id = v_pkg;
  perform pg_temp.ok('package: consumed immediately, booking $0 and paid',
    v_hours = 2 and b2.price = 0 and b2.payment_status = 'paid' and b2.package_hours_consumed = 2, 'remaining=' || v_hours);
  perform public.cancel_booking(b2.id);
  select remaining_hours into v_hours from public.student_packages where id = v_pkg;
  perform pg_temp.ok('package: withdrawing a pending booking refunds immediately', v_hours = 4, 'remaining=' || v_hours);

  b2 := public.book_lesson_hours(d + 3, 8, 1, 'Pkg court', p_package_id := v_pkg);
  perform pg_temp.as_user(ca);
  perform public.approve_booking(b2.id);
  perform pg_temp.as_user(a1);
  b2 := public.cancel_booking(b2.id);
  select remaining_hours into v_hours from public.student_packages where id = v_pkg;
  perform pg_temp.ok('package: cancelling confirmed booking holds refund pending',
    b2.package_refund_status = 'pending' and v_hours = 3, 'remaining=' || v_hours);
  perform pg_temp.as_user(cb);
  perform pg_temp.err('package: other coach cannot approve refund', format('select public.approve_package_refund(%L)', b2.id), '%No pending refund%');
  perform pg_temp.as_user(ca);
  perform public.approve_package_refund(b2.id);
  select remaining_hours into v_hours from public.student_packages where id = v_pkg;
  perform pg_temp.ok('package: coach-approved refund credits hour back', v_hours = 4, 'remaining=' || v_hours);

  perform pg_temp.as_user(a1);
  b2 := public.book_lesson_hours(d + 4, 8, 1, 'Pkg court', p_package_id := v_pkg);
  perform pg_temp.as_user(ca);
  perform public.approve_booking(b2.id);
  perform pg_temp.as_user(a1);
  perform public.cancel_booking(b2.id);
  perform pg_temp.as_user(ca);
  perform public.reject_package_refund(b2.id);
  select remaining_hours into v_hours from public.student_packages where id = v_pkg;
  perform pg_temp.ok('package: rejected refund keeps hour spent', v_hours = 3, 'remaining=' || v_hours);

  perform pg_temp.as_user(a1);
  b2 := public.book_lesson_hours(d + 7, 10, 1, 'Pkg court', p_package_id := v_pkg);
  b2 := public.reschedule_booking(b2.id, d + 7, 12, 2, null);
  select remaining_hours into v_hours from public.student_packages where id = v_pkg;
  perform pg_temp.ok('reschedule: package booking stays package-funded ($0), hours re-consumed for new length',
    b2.package_id = v_pkg and b2.price = 0 and b2.package_hours_consumed = 2 and v_hours = 1, 'remaining=' || v_hours);
  perform public.cancel_booking(b2.id);
  perform pg_temp.as_user(ca);

  -- ── Clinics + waitlist (§4) ─────────────────────────────────────────────
  insert into public.courts (name, address) values ('IT Court', 'Test address') returning id into v_clinic;
  perform pg_temp.ok('courts: coach_id forced to acting coach',
    (select coach_id from public.courts where id = v_clinic) = ca);
  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, price)
    values (ca, v_clinic, d + 5, '18:00', '19:30', 'clinic', 1, 35) returning id into v_clinic;
  perform pg_temp.as_user(b1);
  perform pg_temp.err('clinic: other coach''s student cannot book', format('select public.book_slot(%L)', v_clinic), '%different coach%');
  perform pg_temp.as_user(a1);
  perform pg_temp.err('waitlist: rejected while spots remain', format('select public.join_waitlist(%L)', v_clinic), '%open spots%');
  b2 := public.book_slot(v_clinic);
  perform pg_temp.as_user(a2);
  perform pg_temp.err('clinic: full slot rejected', format('select public.book_slot(%L)', v_clinic), '%full%');
  perform public.join_waitlist(v_clinic);
  perform pg_temp.as_user(a1);
  perform public.cancel_booking(b2.id);
  perform pg_temp.as_user(ca);
  perform pg_temp.ok('waitlist: cancellation promotes next student',
    exists (select 1 from public.bookings where slot_id = v_clinic and student_id = a2 and status = 'pending')
    and not exists (select 1 from public.waitlist_entries where slot_id = v_clinic));

  -- ── Stringing (§6) ──────────────────────────────────────────────────────
  perform pg_temp.as_user(a1);
  insert into public.stringing_jobs (student_id, coach_id, racket, string_type, tension, price)
    values (a1, cb, 'IT racket', 'Poly', 50, 45) returning id into v_job;
  perform pg_temp.ok('stringing: client-sent coach_id overwritten by trigger',
    (select coach_id from public.stringing_jobs where id = v_job) = ca);
  perform public.mark_stringing_payment_awaiting(v_job);
  perform pg_temp.as_user(cb);
  perform pg_temp.err('stringing: other coach cannot mark paid', format('select public.mark_stringing_paid(%L)', v_job), '%not found%');
  update public.stringing_jobs set status = 'ready' where id = v_job;
  get diagnostics v_n = row_count;
  perform pg_temp.ok('stringing: other coach cannot advance status (RLS)', v_n = 0);
  perform pg_temp.as_user(ca);
  update public.stringing_jobs set status = 'in_progress' where id = v_job;
  perform public.mark_stringing_paid(v_job);
  perform pg_temp.ok('stringing: own coach advances + confirms payment',
    (select status = 'in_progress' and payment_status = 'paid' from public.stringing_jobs where id = v_job));

  -- ── Recurring rules (§4) ────────────────────────────────────────────────
  perform pg_temp.as_user(a1);
  insert into public.recurring_rules (student_id, day_of_week, start_hour, num_hours, location_text)
    values (a1, extract(dow from current_date + 14)::int, 20, 1, 'Weekly court');
  perform pg_temp.as_admin();
  perform public.materialize_recurring_bookings();
  perform pg_temp.ok('recurring: materializes a pending booking 14 days out with pinned coach',
    exists (select 1 from public.bookings bk join public.slots s on s.id = bk.slot_id
            where bk.student_id = a1 and s.date = current_date + 14 and s.start_time = '20:00'
              and bk.coach_id = ca and bk.status = 'pending'));
  perform public.materialize_recurring_bookings();
  perform pg_temp.ok('recurring: re-running is idempotent',
    (select count(*) from public.bookings bk join public.slots s on s.id = bk.slot_id
     where bk.student_id = a1 and s.date = current_date + 14 and bk.status = 'pending') = 1);
end $$;

reset role;
select name, ok, detail from _results order by seq;

rollback;
