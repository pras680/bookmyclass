-- Private lessons happen wherever the student's own court is (a condo court,
-- a sports-centre court, etc.) — not a venue the coach controls, unlike
-- clinics. Replace the implicit "always the first row in `courts`" default
-- (there was never actually a location picker for lessons) with a free-form
-- location the student types at booking time. Clinics are unaffected — they
-- keep using the coach-managed `courts` table, since a clinic's venue is
-- the coach's own call.

alter table public.slots alter column court_id drop not null;
alter table public.slots add column location_text text;

alter table public.recurring_rules add column location_text text;

-- ── _create_lesson_booking: p_court_id → p_location_text ──────────────────
drop function if exists public._create_lesson_booking(uuid, date, int, int, uuid, text);

create function public._create_lesson_booking(
  p_student_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text,
  p_notification_note text default null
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

  select id, default_meeting_link into v_coach_id, v_meeting_link
    from public.profiles where role = 'coach' limit 1;
  if v_coach_id is null then
    raise exception 'No coach account exists yet';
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
    'lesson', 1, 1, v_hourly_rate * p_num_hours, v_meeting_link, trim(p_location_text)
  )
  returning id into v_slot_id;

  insert into public.bookings (student_id, slot_id, status, price, paid)
  values (p_student_id, v_slot_id, 'pending', v_hourly_rate * p_num_hours, false)
  returning * into v_booking;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_coach_id, 'booking_submitted', 'New booking request',
    coalesce(p_notification_note, '') ||
      'A student requested a lesson on ' || p_date || ' at ' || make_time(p_start_hour, 0, 0) ||
      ' (' || trim(p_location_text) || ')',
    v_booking.id
  );

  return v_booking;
end;
$$;

-- ── book_lesson_hours: p_court_id → p_location_text ────────────────────
drop function if exists public.book_lesson_hours(date, int, int, uuid, uuid);

create function public.book_lesson_hours(p_date date, p_start_hour int, p_num_hours int, p_location_text text, p_dependent_id uuid default null)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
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

  v_booking := public._create_lesson_booking(auth.uid(), p_date, p_start_hour, p_num_hours, p_location_text);

  if p_dependent_id is not null then
    update public.bookings set dependent_id = p_dependent_id where id = v_booking.id
      returning * into v_booking;
  end if;

  return v_booking;
end;
$$;

grant execute on function public.book_lesson_hours(date, int, int, text, uuid) to authenticated;

-- ── reschedule_booking: also takes p_location_text (student can change it) ─
drop function if exists public.reschedule_booking(uuid, date, int, int);

create function public.reschedule_booking(p_booking_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text)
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
    p_notification_note := '(rescheduled from ' || v_old_slot.date || ') '
  );

  if v_old.dependent_id is not null then
    update public.bookings set dependent_id = v_old.dependent_id where id = v_new.id
      returning * into v_new;
  end if;

  return v_new;
end;
$$;

grant execute on function public.reschedule_booking(uuid, date, int, int, text) to authenticated;

-- ── materialize_recurring_bookings: carry the rule's saved location ───────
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
        and b.status in ('pending', 'confirmed')
    ) then
      begin
        perform public._create_lesson_booking(
          v_rule.student_id, v_target_date, v_rule.start_hour, v_rule.num_hours,
          coalesce(v_rule.location_text, 'See student for location'),
          p_notification_note := '(weekly recurring booking) '
        );
      exception when others then
        null;
      end;
    end if;
  end loop;
end;
$$;
