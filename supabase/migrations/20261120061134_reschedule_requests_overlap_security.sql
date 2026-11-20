-- Three changes:
--   (1) Reschedule becomes a *request*. Rescheduling a confirmed lesson no
--       longer releases it: a new pending booking is created alongside it
--       (`rescheduled_from` -> the original). Coach approves -> the
--       original is cancelled and the request takes its place. Coach
--       declines -> the original stays confirmed and is flagged
--       `reschedule_status = 'declined'`, so the student can keep it
--       (dismiss_reschedule_decline) or cancel it — free, even inside the
--       24h window, since they asked to move it in time. A still-pending
--       original has nothing to protect, so it's moved directly as before.
--   (2) Private lessons and clinics can no longer overlap: lesson booking
--       checks the coach's clinics, and a slots trigger stops a clinic
--       being created over a lesson or another clinic.
--   (3) Security: clients could bypass every RPC with direct table writes
--       (a student could mark their own bookings/stringing paid or insert
--       themselves a paid 100-hour package), and the internal SECURITY
--       DEFINER helpers were executable by anon/authenticated
--       (_create_lesson_booking takes an arbitrary p_student_id). Direct
--       writes are removed where every legitimate write already goes
--       through an RPC; the helpers are revoked.

-- ── (1) columns ───────────────────────────────────────────────────────────
alter table public.bookings
  add column rescheduled_from uuid references public.bookings (id) on delete set null;
alter table public.bookings
  add column reschedule_status text check (reschedule_status in ('pending', 'declined'));

-- At most one open request per original booking.
create unique index bookings_one_open_reschedule
  on public.bookings (rescheduled_from)
  where rescheduled_from is not null and status = 'pending';

-- ── (2) lesson booking: ignore the booking being rescheduled, and refuse
-- overlapping a clinic. Signature change (adds p_ignore_booking_id). ─────
drop function if exists public._create_lesson_booking(uuid, date, int, int, text, text, uuid, uuid);

create function public._create_lesson_booking(
  p_student_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text,
  p_notification_note text default null, p_package_id uuid default null, p_coach_id uuid default null,
  p_ignore_booking_id uuid default null
)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_coach_id uuid;
  v_hourly_rate numeric;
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

  if p_coach_id is not null then
    v_coach_id := p_coach_id;
  else
    select coach_id into v_coach_id from public.profiles where id = p_student_id;
  end if;
  if v_coach_id is null then
    raise exception 'You''re not linked to a coach yet — ask your coach for their invite code.';
  end if;

  select default_meeting_link, coalesce(hourly_rate, 80)
    into v_meeting_link, v_hourly_rate
    from public.profiles where id = v_coach_id;
  v_price := v_hourly_rate * p_num_hours;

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
    and b.id is distinct from p_ignore_booking_id
    and s.start_time < make_time(v_end_hour, 0, 0)
    and s.end_time > make_time(p_start_hour, 0, 0);

  if v_conflicts > 0 then
    raise exception 'One or more of those hours is already booked';
  end if;

  select count(*) into v_conflicts
  from public.slots s
  where s.coach_id = v_coach_id
    and s.date = p_date
    and s.type = 'clinic'
    and s.start_time < make_time(v_end_hour, 0, 0)
    and s.end_time > make_time(p_start_hour, 0, 0);

  if v_conflicts > 0 then
    raise exception 'That time overlaps one of your coach''s group clinics';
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
    v_coach_id, 'booking_submitted',
    case when p_ignore_booking_id is not null then 'Reschedule request' else 'New booking request' end,
    coalesce(p_notification_note, '') ||
      'A student requested a lesson on ' || p_date || ' at ' || make_time(p_start_hour, 0, 0) ||
      ' (' || trim(p_location_text) || ')' ||
      case when p_package_id is not null then ' — paid via package' else '' end,
    v_booking.id
  );

  return v_booking;
end;
$$;

-- ── clinic slots can't overlap a lesson or another clinic ────────────────
create function public._check_clinic_overlap()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if new.type != 'clinic' then
    return new;
  end if;
  if new.end_time <= new.start_time then
    raise exception 'A clinic must end after it starts';
  end if;

  -- Same lock key as _create_lesson_booking, so a lesson request and a new
  -- clinic for the same coach/day can't both slip past each other's check.
  perform pg_advisory_xact_lock(hashtext(new.coach_id::text || new.date::text));

  if exists (
    select 1 from public.bookings b join public.slots s on s.id = b.slot_id
    where s.coach_id = new.coach_id and s.date = new.date and s.type = 'lesson'
      and b.status in ('pending', 'confirmed')
      and s.start_time < new.end_time and s.end_time > new.start_time
  ) then
    raise exception 'That time overlaps a private lesson already booked';
  end if;

  if exists (
    select 1 from public.slots s
    where s.coach_id = new.coach_id and s.date = new.date and s.type = 'clinic'
      and s.id is distinct from new.id
      and s.start_time < new.end_time and s.end_time > new.start_time
  ) then
    raise exception 'That time overlaps another clinic';
  end if;

  return new;
end;
$$;

create trigger check_clinic_overlap
  before insert or update of date, start_time, end_time, type, coach_id on public.slots
  for each row execute procedure public._check_clinic_overlap();

-- ── internal: withdraw a pending reschedule request ──────────────────────
-- Not a "cancellation" for the dashboard metric (no cancelled_at) — the
-- original session is untouched.
create function public._withdraw_reschedule_request(p_request public.bookings)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update public.bookings set status = 'cancelled' where id = p_request.id;
  update public.slots set booked_count = greatest(booked_count - 1, 0) where id = p_request.slot_id;
  if p_request.package_id is not null and p_request.package_hours_consumed is not null then
    update public.student_packages set remaining_hours = remaining_hours + p_request.package_hours_consumed
      where id = p_request.package_id;
  end if;
  update public.bookings set reschedule_status = null
    where id = p_request.rescheduled_from and reschedule_status = 'pending';
end;
$$;

-- ── reschedule_booking ───────────────────────────────────────────────────
create or replace function public.reschedule_booking(p_booking_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_old public.bookings;
  v_old_slot public.slots;
  v_open public.bookings;
  v_new public.bookings;
  v_location text;
begin
  select * into v_old from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found';
  end if;
  if v_old.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;

  -- Rescheduling a pending *request* = changing the proposal: withdraw it
  -- and propose again against the original.
  if v_old.rescheduled_from is not null and v_old.status = 'pending' then
    perform public._withdraw_reschedule_request(v_old);
    select * into v_old from public.bookings where id = v_old.rescheduled_from for update;
  end if;

  if v_old.status not in ('pending', 'confirmed') then
    raise exception 'Only a pending or confirmed booking can be rescheduled';
  end if;

  select * into v_old_slot from public.slots where id = v_old.slot_id;
  if v_old_slot.type != 'lesson' then
    raise exception 'Only private lessons can be rescheduled here — cancel and rebook for clinics';
  end if;

  if v_old.status = 'confirmed'
     and now() > ((v_old_slot.date + v_old_slot.start_time) at time zone 'Asia/Singapore') - interval '24 hours' then
    raise exception 'This booking is within 24 hours and can no longer be rescheduled';
  end if;

  v_location := coalesce(nullif(trim(p_location_text), ''), v_old_slot.location_text);

  if v_old.status = 'pending' then
    -- Nothing approved yet, nothing to protect: move it directly.
    update public.bookings set status = 'cancelled' where id = v_old.id;
    update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_old.slot_id;
    if v_old.package_id is not null and v_old.package_hours_consumed is not null then
      update public.student_packages set remaining_hours = remaining_hours + v_old.package_hours_consumed
        where id = v_old.package_id;
    end if;

    v_new := public._create_lesson_booking(
      v_old.student_id, p_date, p_start_hour, p_num_hours, v_location,
      p_notification_note := '(moved from ' || v_old_slot.date || ' ' || to_char(v_old_slot.start_time, 'HH24:MI') || ') ',
      p_package_id := v_old.package_id,
      p_coach_id := v_old.coach_id
    );
  else
    -- Confirmed: propose the new time alongside it. Replace any proposal
    -- already open for it rather than stacking a second one.
    select * into v_open from public.bookings
      where rescheduled_from = v_old.id and status = 'pending';
    if found then
      perform public._withdraw_reschedule_request(v_open);
    end if;

    if v_old.package_id is not null and
       (select remaining_hours from public.student_packages where id = v_old.package_id) < p_num_hours then
      raise exception 'Your package needs % free hour(s) to hold the new time while your coach decides', p_num_hours;
    end if;

    v_new := public._create_lesson_booking(
      v_old.student_id, p_date, p_start_hour, p_num_hours, v_location,
      p_notification_note := '(reschedule of ' || v_old_slot.date || ' ' || to_char(v_old_slot.start_time, 'HH24:MI') || ' — the original stays booked until you approve) ',
      p_package_id := v_old.package_id,
      p_coach_id := v_old.coach_id,
      p_ignore_booking_id := v_old.id
    );

    update public.bookings set rescheduled_from = v_old.id where id = v_new.id
      returning * into v_new;
    update public.bookings set reschedule_status = 'pending' where id = v_old.id;
  end if;

  if v_old.dependent_id is not null then
    update public.bookings set dependent_id = v_old.dependent_id where id = v_new.id
      returning * into v_new;
  end if;

  return v_new;
end;
$$;

-- ── approve_booking: approving a request swaps it in for the original ────
create or replace function public.approve_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
  v_orig public.bookings;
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

  if v_booking.rescheduled_from is not null then
    select * into v_orig from public.bookings where id = v_booking.rescheduled_from for update;
    if found and v_orig.status in ('pending', 'confirmed') then
      -- Not a cancellation for the dashboard metric — the session moved.
      update public.bookings set status = 'cancelled', reschedule_status = null where id = v_orig.id;
      update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_orig.slot_id;
      if v_orig.package_id is not null and v_orig.package_hours_consumed is not null then
        update public.student_packages set remaining_hours = remaining_hours + v_orig.package_hours_consumed
          where id = v_orig.package_id;
      end if;
      -- A per-session lesson already paid/self-reported keeps that status.
      if v_orig.package_id is null and v_orig.payment_status in ('paid', 'awaiting_confirmation') then
        update public.bookings
          set payment_status = v_orig.payment_status, paid = v_orig.paid,
              paid_at = v_orig.paid_at, confirmed_by = v_orig.confirmed_by
          where id = v_booking.id
          returning * into v_booking;
      end if;
    end if;

    insert into public.notifications (user_id, type, title, body, booking_id)
    values (v_booking.student_id, 'booking_rescheduled', 'Reschedule approved',
      'Your coach approved the new time — your lesson has moved.', v_booking.id);
  else
    insert into public.notifications (user_id, type, title, body, booking_id)
    values (v_booking.student_id, 'booking_confirmed', 'Booking confirmed', 'Your booking request was approved.', v_booking.id);
  end if;

  return v_booking;
end;
$$;

-- ── reject_booking: declining a request leaves the original in place ─────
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

  select * into v_booking from public.bookings
    where id = p_booking_id and status = 'pending' and coach_id = auth.uid();
  if not found then
    raise exception 'Booking not found or not pending';
  end if;

  if v_booking.rescheduled_from is not null then
    perform public._withdraw_reschedule_request(v_booking);
    update public.bookings set reschedule_status = 'declined'
      where id = v_booking.rescheduled_from and status in ('pending', 'confirmed');
    select * into v_booking from public.bookings where id = p_booking_id;

    insert into public.notifications (user_id, type, title, body, booking_id)
    values (v_booking.student_id, 'booking_declined', 'New time declined',
      'Your coach couldn''t do the new time. Your original booking is still on — keep it, or cancel it from Schedule.',
      v_booking.rescheduled_from);
    return v_booking;
  end if;

  update public.bookings
    set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
  where id = p_booking_id
  returning * into v_booking;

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

-- ── cancel_booking: request-aware, and free after a declined reschedule ──
create or replace function public.cancel_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
  v_slot public.slots;
  v_is_coach boolean;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then
    raise exception 'Booking not found';
  end if;

  v_is_coach := public.is_coach() and v_booking.coach_id = auth.uid();
  if v_booking.student_id != auth.uid() and not v_is_coach then
    raise exception 'Not authorized';
  end if;
  if v_booking.status not in ('pending', 'confirmed') then
    raise exception 'Only a pending or confirmed booking can be cancelled';
  end if;

  -- Withdrawing a reschedule request leaves the original session alone.
  if v_booking.rescheduled_from is not null and v_booking.status = 'pending' then
    perform public._withdraw_reschedule_request(v_booking);
    select * into v_booking from public.bookings where id = p_booking_id;
    return v_booking;
  end if;

  select * into v_slot from public.slots where id = v_booking.slot_id;
  -- The 24h rule is waived once the coach has declined the student's
  -- (necessarily on-time) request to move this session.
  if not v_is_coach
     and v_booking.status = 'confirmed'
     and v_booking.reschedule_status is distinct from 'declined'
     and now() > ((v_slot.date + v_slot.start_time) at time zone 'Asia/Singapore') - interval '24 hours' then
    raise exception 'This booking is within 24 hours and can no longer be cancelled — contact your coach';
  end if;

  if v_booking.package_id is not null and not v_is_coach and v_booking.status = 'confirmed' then
    update public.bookings
      set status = 'cancelled', package_refund_status = 'pending', reschedule_status = null,
          cancelled_at = now(), cancelled_by = auth.uid()
      where id = p_booking_id
      returning * into v_booking;
    update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_booking.slot_id;

    insert into public.notifications (user_id, type, title, body, booking_id)
    values (v_slot.coach_id, 'package_refund_requested', 'Package hour refund requested',
      'A student cancelled a package-funded session — approve to refund the hour, or reject to keep it spent.',
      v_booking.id);
  else
    update public.bookings
      set status = 'cancelled', reschedule_status = null, cancelled_at = now(), cancelled_by = auth.uid()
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

-- ── student keeps the original after a declined reschedule ───────────────
create function public.dismiss_reschedule_decline(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  update public.bookings set reschedule_status = null
    where id = p_booking_id and student_id = auth.uid() and reschedule_status = 'declined'
    returning * into v_booking;
  if not found then
    raise exception 'No declined reschedule on that booking';
  end if;
  return v_booking;
end;
$$;

-- ── (3) security ─────────────────────────────────────────────────────────
-- Internal helpers: never callable from the API (functions get EXECUTE for
-- PUBLIC by default; SECURITY DEFINER callers still reach them as owner).
revoke execute on function public._create_lesson_booking(uuid, date, int, int, text, text, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public._promote_from_waitlist(uuid) from public, anon, authenticated;
revoke execute on function public._withdraw_reschedule_request(public.bookings) from public, anon, authenticated;
revoke execute on function public.materialize_recurring_bookings() from public, anon, authenticated;
revoke execute on function public.dismiss_reschedule_decline(uuid) from public, anon;
grant execute on function public.dismiss_reschedule_decline(uuid) to authenticated;

-- bookings: every write goes through an RPC (book_slot, book_lesson_hours,
-- approve/reject/cancel, payment RPCs) — no client needs direct writes,
-- and the old policies let a student rewrite their own price/payment.
drop policy "bookings: student creates own" on public.bookings;
drop policy "bookings: student or own coach updates" on public.bookings;

-- student_packages: students buy only through purchase_package (priced
-- from the plan); the coach's own direct set-up policy stays.
drop policy "student_packages: student purchases own" on public.student_packages;

-- stringing_jobs: only the job's coach updates directly (status advance);
-- students change payment state through the RPCs.
drop policy "stringing_jobs: student or own coach updates" on public.stringing_jobs;
create policy "stringing_jobs: own coach updates"
  on public.stringing_jobs for update
  using (public.is_coach() and coach_id = auth.uid())
  with check (public.is_coach() and coach_id = auth.uid());

-- A student's direct insert can't pre-set its own payment/status or
-- price. $45 matches the flat price both clients quote.
create function public._guard_stringing_job_insert()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_coach() then
    new.status := 'queued';
    new.price := 45;
    new.paid := false;
    new.paid_at := null;
    new.confirmed_by := null;
    new.payment_status := 'unpaid';
  end if;
  return new;
end;
$$;

create trigger guard_stringing_job_insert
  before insert on public.stringing_jobs
  for each row execute procedure public._guard_stringing_job_insert();
