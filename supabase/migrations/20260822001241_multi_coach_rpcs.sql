-- Multi-coach support, part 4/5 — RPC rewrites.
--
-- Three kinds of fix, all through this file:
--   (a) coach resolution: replace every `select id from profiles where
--       role='coach' limit 1` (an arbitrary guess) with the actual coach
--       for this request (the student's own coach_id, a pinned p_coach_id,
--       or the row's own coach_id).
--   (b) ownership checks: every SECURITY DEFINER coach-only RPC runs with
--       RLS bypassed, so `is_coach()` alone doesn't stop Coach B from
--       acting on Coach A's row by id — each gets an explicit
--       `coach_id = auth.uid()` check.
--   (c) notification fanout fixes: a couple of paths were notifying either
--       an arbitrary coach or literally every coach in the system.

-- ── _create_lesson_booking: resolve the real coach, not an arbitrary one ──
-- Signature change (adds p_coach_id) — drop the old arity first.
drop function if exists public._create_lesson_booking(uuid, date, int, int, text, text, uuid);

create function public._create_lesson_booking(
  p_student_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text,
  p_notification_note text default null, p_package_id uuid default null, p_coach_id uuid default null
)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_coach_id uuid;
  v_hourly_rate constant numeric := 80;
  v_end_hour int;
  v_slot_id uuid;
  v_booking public.bookings;
  v_conflicts int;
  v_meeting_link text;
  v_price numeric;
  v_package public.student_packages;
begin
  if p_location_text is null or length(trim(p_location_text)) = 0 then
    raise exception 'A location is required';
  end if;
  if p_num_hours < 1 or p_num_hours > 6 then
    raise exception 'Choose between 1 and 6 hours';
  end if;

  v_end_hour := p_start_hour + p_num_hours;
  if p_start_hour < 8 or v_end_hour > 22 then
    raise exception 'Outside bookable hours (8am-10pm)';
  end if;

  v_price := v_hourly_rate * p_num_hours;

  -- Pin to the given coach (reschedule_booking / materialize_recurring_bookings
  -- pass the booking's/rule's own coach_id so it never drifts to whichever
  -- coach the student happens to be linked to right now); otherwise resolve
  -- from the student's own link.
  if p_coach_id is not null then
    v_coach_id := p_coach_id;
  else
    select coach_id into v_coach_id from public.profiles where id = p_student_id;
  end if;
  if v_coach_id is null then
    raise exception 'You''re not linked to a coach yet — ask your coach for their invite code.';
  end if;

  select default_meeting_link into v_meeting_link from public.profiles where id = v_coach_id;

  if p_package_id is not null then
    select * into v_package from public.student_packages where id = p_package_id for update;
    if not found or v_package.student_id != p_student_id then
      raise exception 'Package not found';
    end if;
    if v_package.payment_status != 'paid' then
      raise exception 'That package hasn''t been paid for yet';
    end if;
    if v_package.remaining_hours < p_num_hours then
      raise exception 'Not enough package hours remaining';
    end if;
    if v_package.coach_id is distinct from v_coach_id then
      raise exception 'That package is with a different coach';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext(v_coach_id::text || p_date::text));

  select count(*) into v_conflicts
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  where s.coach_id = v_coach_id
    and s.date = p_date
    and s.type = 'lesson'
    and b.status in ('pending', 'confirmed')
    and s.start_time < make_time(v_end_hour, 0, 0)
    and s.end_time > make_time(p_start_hour, 0, 0);

  if v_conflicts > 0 then
    raise exception 'One or more of those hours is already booked';
  end if;

  select count(*) into v_conflicts
  from public.blocked_hours
  where coach_id = v_coach_id
    and date = p_date
    and start_hour >= p_start_hour
    and start_hour < v_end_hour;

  if v_conflicts > 0 then
    raise exception 'One or more of those hours is blocked';
  end if;

  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price, meeting_link, location_text)
  values (
    v_coach_id, null, p_date,
    make_time(p_start_hour, 0, 0), make_time(v_end_hour, 0, 0),
    'lesson', 1, 1, v_price, v_meeting_link, trim(p_location_text)
  )
  returning id into v_slot_id;

  if p_package_id is not null then
    update public.student_packages set remaining_hours = remaining_hours - p_num_hours where id = p_package_id;

    insert into public.bookings (student_id, slot_id, status, price, paid, payment_status, package_id, package_hours_consumed)
    values (p_student_id, v_slot_id, 'pending', 0, true, 'paid', p_package_id, p_num_hours)
    returning * into v_booking;
  else
    insert into public.bookings (student_id, slot_id, status, price, paid)
    values (p_student_id, v_slot_id, 'pending', v_price, false)
    returning * into v_booking;
  end if;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_coach_id, 'booking_submitted', 'New booking request',
    coalesce(p_notification_note, '') ||
      'A student requested a lesson on ' || p_date || ' at ' || make_time(p_start_hour, 0, 0) ||
      ' (' || trim(p_location_text) || ')' ||
      case when p_package_id is not null then ' — paid via package' else '' end,
    v_booking.id
  );

  return v_booking;
end;
$$;

-- book_lesson_hours needs no changes at all: its call to
-- _create_lesson_booking never passed p_notification_note or p_coach_id,
-- both of which stay defaulted to null, which is exactly "resolve from the
-- student's own coach_id" — the new correct behavior, for free.

-- ── reschedule_booking: pin to the original booking's coach ────────────────
create or replace function public.reschedule_booking(p_booking_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_old public.bookings;
  v_old_slot public.slots;
  v_new public.bookings;
begin
  select * into v_old from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found';
  end if;
  if v_old.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_old.status not in ('pending', 'confirmed') then
    raise exception 'Only a pending or confirmed booking can be rescheduled';
  end if;

  select * into v_old_slot from public.slots where id = v_old.slot_id;
  if v_old_slot.type != 'lesson' then
    raise exception 'Only private lessons can be rescheduled here — cancel and rebook for clinics';
  end if;

  if v_old.status = 'confirmed'
     and now() > (v_old_slot.date::timestamp + v_old_slot.start_time - interval '24 hours') then
    raise exception 'This booking is within 24 hours and can no longer be rescheduled';
  end if;

  update public.bookings set status = 'cancelled' where id = p_booking_id;
  update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_old.slot_id;

  v_new := public._create_lesson_booking(
    v_old.student_id, p_date, p_start_hour, p_num_hours,
    coalesce(p_location_text, v_old_slot.location_text),
    p_notification_note := '(rescheduled from ' || v_old_slot.date || ') ',
    p_coach_id := v_old.coach_id
  );

  if v_old.dependent_id is not null then
    update public.bookings set dependent_id = v_old.dependent_id where id = v_new.id
      returning * into v_new;
  end if;

  return v_new;
end;
$$;

-- ── materialize_recurring_bookings: pin to the rule's own coach ────────────
create or replace function public.materialize_recurring_bookings()
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_rule record;
  v_target_date date;
begin
  for v_rule in select * from public.recurring_rules where active loop
    v_target_date := current_date + 14
      + ((v_rule.day_of_week - extract(dow from current_date + 14)::int + 7) % 7);

    if not exists (
      select 1 from public.bookings b join public.slots s on s.id = b.slot_id
      where b.student_id = v_rule.student_id
        and s.date = v_target_date
        and s.start_time = make_time(v_rule.start_hour, 0, 0)
        and s.coach_id = v_rule.coach_id
        and b.status in ('pending', 'confirmed')
    ) then
      begin
        perform public._create_lesson_booking(
          v_rule.student_id, v_target_date, v_rule.start_hour, v_rule.num_hours,
          coalesce(v_rule.location_text, 'See student for location'),
          p_notification_note := '(weekly recurring booking) ',
          p_coach_id := v_rule.coach_id
        );
      exception when others then
        null;
      end;
    end if;
  end loop;
end;
$$;

-- ── purchase_package: only the caller's own coach's active plans ──────────
create or replace function public.purchase_package(p_plan_id uuid)
returns public.student_packages
language plpgsql
security definer set search_path = public
as $$
declare
  v_coach_id uuid;
  v_plan public.package_plans;
  v_pkg public.student_packages;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  v_coach_id := public.my_coach_id();
  if v_coach_id is null then
    raise exception 'You''re not linked to a coach yet — ask your coach for their invite code.';
  end if;

  select * into v_plan from public.package_plans where id = p_plan_id and active and coach_id = v_coach_id;
  if not found then
    raise exception 'That package plan is not available';
  end if;

  insert into public.student_packages (student_id, plan_id, plan_name, total_hours, remaining_hours, price)
  values (auth.uid(), v_plan.id, v_plan.name, v_plan.num_hours, v_plan.num_hours, v_plan.price)
  returning * into v_pkg;

  return v_pkg;
end;
$$;

-- ── book_slot / join_waitlist: can't act on another coach's clinic slot ────
create or replace function public.book_slot(p_slot_id uuid, p_dependent_id uuid default null)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_slot public.slots;
  v_booking public.bookings;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_dependent_id is not null and not exists (
    select 1 from public.dependents where id = p_dependent_id and parent_id = auth.uid()
  ) then
    raise exception 'Not your dependent';
  end if;

  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found then
    raise exception 'Slot not found';
  end if;
  if v_slot.coach_id is distinct from public.my_coach_id() then
    raise exception 'That session belongs to a different coach';
  end if;
  if v_slot.booked_count >= v_slot.capacity then
    raise exception 'Slot is full';
  end if;

  update public.slots set booked_count = booked_count + 1 where id = p_slot_id;

  insert into public.bookings (student_id, slot_id, status, price, paid, dependent_id)
  values (auth.uid(), p_slot_id, 'pending', v_slot.price, false, p_dependent_id)
  returning * into v_booking;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_slot.coach_id, 'booking_submitted', 'New booking request',
    'A student requested a ' || v_slot.type || ' on ' || v_slot.date || ' at ' || v_slot.start_time,
    v_booking.id
  );

  return v_booking;
end;
$$;

create or replace function public.join_waitlist(p_slot_id uuid, p_dependent_id uuid default null)
returns public.waitlist_entries
language plpgsql
security definer set search_path = public
as $$
declare
  v_slot public.slots;
  v_entry public.waitlist_entries;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  select * into v_slot from public.slots where id = p_slot_id;
  if not found or v_slot.type != 'clinic' then
    raise exception 'Waitlists are only for clinics';
  end if;
  if v_slot.coach_id is distinct from public.my_coach_id() then
    raise exception 'That session belongs to a different coach';
  end if;
  if v_slot.booked_count < v_slot.capacity then
    raise exception 'This clinic still has open spots — book it directly instead';
  end if;
  if p_dependent_id is not null and not exists (
    select 1 from public.dependents where id = p_dependent_id and parent_id = auth.uid()
  ) then
    raise exception 'Not your dependent';
  end if;

  insert into public.waitlist_entries (slot_id, student_id, dependent_id)
  values (p_slot_id, auth.uid(), p_dependent_id)
  returning * into v_entry;

  return v_entry;
end;
$$;

-- ── cancel_booking: coach branch scoped to their own students' bookings,
-- plus cancelled_at/cancelled_by for the dashboard's cancellation metric ───
create or replace function public.cancel_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
  v_is_coach boolean;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found';
  end if;

  v_is_coach := public.is_coach() and v_booking.coach_id = auth.uid();
  if v_booking.student_id != auth.uid() and not v_is_coach then
    raise exception 'Not authorized';
  end if;

  if v_booking.package_id is not null and not v_is_coach and v_booking.status = 'confirmed' then
    -- Student cancelling a confirmed, already-approved session — hold the
    -- hour pending the coach's call.
    update public.bookings
      set status = 'cancelled', package_refund_status = 'pending',
          cancelled_at = now(), cancelled_by = auth.uid()
      where id = p_booking_id
      returning * into v_booking;
    update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_booking.slot_id;

    insert into public.notifications (user_id, type, title, body, booking_id)
    select s.coach_id, 'package_refund_requested', 'Package hour refund requested',
      'A student cancelled a package-funded session — approve to refund the hour, or reject to keep it spent.',
      v_booking.id
    from public.slots s where s.id = v_booking.slot_id;
  else
    update public.bookings
      set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
      where id = p_booking_id
      returning * into v_booking;
    update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_booking.slot_id;

    if v_booking.package_id is not null and v_booking.package_hours_consumed is not null then
      update public.student_packages set remaining_hours = remaining_hours + v_booking.package_hours_consumed
        where id = v_booking.package_id;
    end if;
  end if;

  perform public._promote_from_waitlist(v_booking.slot_id);

  return v_booking;
end;
$$;

-- ── reject_booking: scoped to the coach's own students' bookings ──────────
create or replace function public.reject_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can decline bookings';
  end if;

  update public.bookings
    set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
  where id = p_booking_id and status = 'pending' and coach_id = auth.uid()
  returning * into v_booking;

  if not found then
    raise exception 'Booking not found or not pending';
  end if;

  update public.slots set booked_count = greatest(booked_count - 1, 0)
  where id = v_booking.slot_id;

  if v_booking.package_id is not null and v_booking.package_hours_consumed is not null then
    update public.student_packages set remaining_hours = remaining_hours + v_booking.package_hours_consumed
      where id = v_booking.package_id;
  end if;

  perform public._promote_from_waitlist(v_booking.slot_id);

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'booking_declined', 'Booking declined', 'Your booking request was declined.', v_booking.id);

  return v_booking;
end;
$$;

-- ── approve_booking: scoped to the coach's own students' bookings ─────────
create or replace function public.approve_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can approve bookings';
  end if;

  update public.bookings set status = 'confirmed'
  where id = p_booking_id and status = 'pending' and coach_id = auth.uid()
  returning * into v_booking;

  if not found then
    raise exception 'Booking not found or not pending';
  end if;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'booking_confirmed', 'Booking confirmed', 'Your booking request was approved.', v_booking.id);

  return v_booking;
end;
$$;

-- ── mark_payment_awaiting / cancel_payment: simplified to the booking's
-- own coach_id (no longer needs the slot join) ─────────────────────────────
create or replace function public.mark_payment_awaiting(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found';
  end if;
  if v_booking.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_booking.status not in ('confirmed', 'completed') then
    raise exception 'Only a confirmed booking can be marked paid';
  end if;
  if v_booking.payment_status != 'unpaid' then
    raise exception 'Payment is already %', v_booking.payment_status;
  end if;

  update public.bookings set payment_status = 'awaiting_confirmation' where id = p_booking_id
    returning * into v_booking;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_booking.coach_id, 'payment_marked_paid', 'Payment marked as paid',
    'A student marked a booking as paid — confirm it on Payments once you''ve checked your bank app.',
    v_booking.id
  );

  return v_booking;
end;
$$;

create or replace function public.cancel_payment(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found';
  end if;
  if v_booking.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_booking.status not in ('confirmed', 'completed') then
    raise exception 'Only a confirmed booking''s payment can be cancelled';
  end if;
  if v_booking.payment_status not in ('unpaid', 'awaiting_confirmation') then
    raise exception 'Payment is already %', v_booking.payment_status;
  end if;

  update public.bookings set payment_status = 'cancelled' where id = p_booking_id
    returning * into v_booking;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_booking.coach_id, 'payment_cancelled', 'Payment marked cancelled',
    'A student marked a booking''s payment as cancelled (class didn''t happen).',
    v_booking.id
  );

  return v_booking;
end;
$$;

-- ── mark_booking_paid: scoped to the coach's own students' bookings ───────
create or replace function public.mark_booking_paid(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can confirm payment';
  end if;

  update public.bookings
    set paid = true, paid_at = now(), confirmed_by = auth.uid(), payment_status = 'paid'
    where id = p_booking_id and coach_id = auth.uid()
    returning * into v_booking;

  if not found then
    raise exception 'Booking not found';
  end if;

  return v_booking;
end;
$$;

-- ── mark_stringing_paid: scoped to the coach's own students' jobs ─────────
create or replace function public.mark_stringing_paid(p_job_id uuid)
returns public.stringing_jobs
language plpgsql
security definer set search_path = public
as $$
declare
  v_job public.stringing_jobs;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can confirm payment';
  end if;

  update public.stringing_jobs
    set paid = true, paid_at = now(), confirmed_by = auth.uid(), payment_status = 'paid'
    where id = p_job_id and coach_id = auth.uid()
    returning * into v_job;

  if not found then
    raise exception 'Stringing job not found';
  end if;

  return v_job;
end;
$$;

-- ── mark_stringing_payment_awaiting: notify only this job's coach, not
-- every coach in the system ────────────────────────────────────────────────
create or replace function public.mark_stringing_payment_awaiting(p_job_id uuid)
returns public.stringing_jobs
language plpgsql
security definer set search_path = public
as $$
declare
  v_job public.stringing_jobs;
begin
  select * into v_job from public.stringing_jobs where id = p_job_id;
  if not found then
    raise exception 'Stringing job not found';
  end if;
  if v_job.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_job.payment_status != 'unpaid' then
    raise exception 'Payment is already %', v_job.payment_status;
  end if;

  update public.stringing_jobs set payment_status = 'awaiting_confirmation' where id = p_job_id
    returning * into v_job;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_job.coach_id, 'payment_marked_paid', 'Payment marked as paid',
    'A student marked a stringing job as paid — confirm it once you''ve checked your bank app.', null
  );

  return v_job;
end;
$$;

-- ── mark_package_payment_awaiting: notify the package's actual coach ──────
create or replace function public.mark_package_payment_awaiting(p_package_id uuid)
returns public.student_packages
language plpgsql
security definer set search_path = public
as $$
declare
  v_pkg public.student_packages;
begin
  select * into v_pkg from public.student_packages where id = p_package_id;
  if not found then
    raise exception 'Package not found';
  end if;
  if v_pkg.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_pkg.payment_status != 'unpaid' then
    raise exception 'Payment is already %', v_pkg.payment_status;
  end if;

  update public.student_packages set payment_status = 'awaiting_confirmation' where id = p_package_id
    returning * into v_pkg;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_pkg.coach_id, 'payment_marked_paid', 'Package payment marked as paid',
    'A student marked a "' || v_pkg.plan_name || '" package as paid — confirm it once you''ve checked your bank app.',
    null
  );

  return v_pkg;
end;
$$;

-- ── confirm_package_paid: scoped to the coach's own students' packages ────
create or replace function public.confirm_package_paid(p_package_id uuid)
returns public.student_packages
language plpgsql
security definer set search_path = public
as $$
declare
  v_pkg public.student_packages;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can confirm payment';
  end if;

  update public.student_packages
    set paid = true, paid_at = now(), confirmed_by = auth.uid(), payment_status = 'paid'
    where id = p_package_id and coach_id = auth.uid()
    returning * into v_pkg;

  if not found then
    raise exception 'Package not found';
  end if;

  return v_pkg;
end;
$$;

-- ── approve_package_refund / reject_package_refund: scoped to own bookings ─
create or replace function public.approve_package_refund(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can decide on a refund request';
  end if;

  update public.bookings set package_refund_status = 'approved'
  where id = p_booking_id and package_refund_status = 'pending' and coach_id = auth.uid()
  returning * into v_booking;

  if not found then
    raise exception 'No pending refund request for that booking';
  end if;

  update public.student_packages set remaining_hours = remaining_hours + v_booking.package_hours_consumed
    where id = v_booking.package_id;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'package_refund_approved', 'Package hour refunded', 'Your coach approved the refund — the hour has been credited back to your package.', v_booking.id);

  return v_booking;
end;
$$;

create or replace function public.reject_package_refund(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can decide on a refund request';
  end if;

  update public.bookings set package_refund_status = 'rejected'
  where id = p_booking_id and package_refund_status = 'pending' and coach_id = auth.uid()
  returning * into v_booking;

  if not found then
    raise exception 'No pending refund request for that booking';
  end if;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'package_refund_rejected', 'Package hour not refunded', 'Your coach kept the hour as spent for that cancelled session.', v_booking.id);

  return v_booking;
end;
$$;
