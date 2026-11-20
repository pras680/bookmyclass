-- Three fixes:
--   (1) Per-coach lesson pricing. profiles.hourly_rate was free text
--       ("$80 / hour") shown on the profile but never used — every lesson
--       was priced off a hardcoded 80. Now numeric, and
--       _create_lesson_booking prices from the booking's own coach
--       (falling back to 80 while a coach hasn't set one).
--   (2) Server-side 24h cancellation rule. cancel_booking only had the
--       client-side isBookingCancellable check; a direct API call could
--       cancel a confirmed booking at any time. Students now can't cancel
--       a confirmed booking within 24h of the start (pending requests can
--       always be withdrawn; the coach is exempt).
--       Slot date/time columns are Singapore wall-clock time (the app is
--       PayNow/SG-only), so the window is computed in Asia/Singapore — the
--       old reschedule check compared them as UTC, making the cutoff 8h
--       too lenient; fixed there too.
--   (3) Package-aware reschedule. reschedule_booking cancelled the old
--       booking without refunding its package hours and re-created the new
--       one at full per-session price — moving a package-funded lesson
--       silently charged the student twice. It now moves the package
--       funding along with the booking.

-- ── (1) hourly_rate: text -> numeric ─────────────────────────────────────
-- Keeps the first number in whatever was typed ("$80 / hour" -> 80);
-- anything with no number becomes null (falls back to the default rate).
alter table public.profiles
  alter column hourly_rate type numeric(10, 2)
  using nullif(substring(hourly_rate from '[0-9]+(?:\.[0-9]+)?'), '')::numeric;

alter table public.profiles
  add constraint profiles_hourly_rate_positive check (hourly_rate is null or hourly_rate > 0);

-- ── _create_lesson_booking: price from the coach's own rate ─────────────
create or replace function public._create_lesson_booking(
  p_student_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text,
  p_notification_note text default null, p_package_id uuid default null, p_coach_id uuid default null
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

-- ── (2) cancel_booking: enforce the 24h rule server-side ─────────────────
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
  select * into v_booking from public.bookings where id = p_booking_id;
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

  select * into v_slot from public.slots where id = v_booking.slot_id;
  if not v_is_coach
     and v_booking.status = 'confirmed'
     and now() > ((v_slot.date + v_slot.start_time) at time zone 'Asia/Singapore') - interval '24 hours' then
    raise exception 'This booking is within 24 hours and can no longer be cancelled — contact your coach';
  end if;

  if v_booking.package_id is not null and not v_is_coach and v_booking.status = 'confirmed' then
    update public.bookings
      set status = 'cancelled', package_refund_status = 'pending',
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

-- ── (3) reschedule_booking: carry package funding to the new booking ─────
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
     and now() > ((v_old_slot.date + v_old_slot.start_time) at time zone 'Asia/Singapore') - interval '24 hours' then
    raise exception 'This booking is within 24 hours and can no longer be rescheduled';
  end if;

  update public.bookings set status = 'cancelled' where id = p_booking_id;
  update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_old.slot_id;

  -- Hand the old booking's package hours back first, so the new booking
  -- can re-consume them (possibly a different number of hours) below.
  if v_old.package_id is not null and v_old.package_hours_consumed is not null then
    update public.student_packages set remaining_hours = remaining_hours + v_old.package_hours_consumed
      where id = v_old.package_id;
  end if;

  v_new := public._create_lesson_booking(
    v_old.student_id, p_date, p_start_hour, p_num_hours,
    coalesce(nullif(trim(p_location_text), ''), v_old_slot.location_text),
    p_notification_note := '(rescheduled from ' || v_old_slot.date || ' ' || to_char(v_old_slot.start_time, 'HH24:MI') || ') ',
    p_package_id := v_old.package_id,
    p_coach_id := v_old.coach_id
  );

  if v_old.dependent_id is not null then
    update public.bookings set dependent_id = v_old.dependent_id where id = v_new.id
      returning * into v_new;
  end if;

  return v_new;
end;
$$;
