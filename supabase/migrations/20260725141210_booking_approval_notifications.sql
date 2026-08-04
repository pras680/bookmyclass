-- Bookings now require coach approval: a student's booking request lands as
-- 'pending' (the slot/hour is still reserved immediately, so it can't be
-- double-booked while awaiting review), and the coach approves or declines
-- it from a dedicated Approvals page. Both directions notify in-app via a
-- new `notifications` table (badge counts, not push).

alter table public.bookings drop constraint bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in ('pending', 'confirmed', 'cancelled', 'completed'));
alter table public.bookings alter column status set default 'pending';

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  type text not null check (type in ('booking_submitted', 'booking_confirmed', 'booking_declined')),
  title text not null,
  body text not null,
  booking_id uuid references public.bookings (id),
  read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.notifications enable row level security;

create policy "notifications: read own"
  on public.notifications for select
  using (user_id = auth.uid());

-- Lets a user mark their own notifications read; inserts are intentionally
-- not allowed here — only the SECURITY DEFINER functions below create rows,
-- so a user can't forge a notification appearing to be from someone else.
create policy "notifications: update own (mark read)"
  on public.notifications for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create index notifications_user_id_read_idx on public.notifications (user_id, read);

alter publication supabase_realtime add table public.notifications;

-- ── book_slot: now creates a pending request, notifies the coach ─────────
create or replace function public.book_slot(p_slot_id uuid)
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

  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found then
    raise exception 'Slot not found';
  end if;
  if v_slot.booked_count >= v_slot.capacity then
    raise exception 'Slot is full';
  end if;

  update public.slots set booked_count = booked_count + 1 where id = p_slot_id;

  insert into public.bookings (student_id, slot_id, status, price, paid)
  values (auth.uid(), p_slot_id, 'pending', v_slot.price, false)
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

-- ── book_lesson_hours: same — pending + notify coach ──────────────────────
create or replace function public.book_lesson_hours(p_date date, p_start_hour int, p_num_hours int, p_court_id uuid)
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
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_num_hours < 1 or p_num_hours > 6 then
    raise exception 'Choose between 1 and 6 hours';
  end if;

  v_end_hour := p_start_hour + p_num_hours;
  if p_start_hour < 8 or v_end_hour > 22 then
    raise exception 'Outside bookable hours (8am-10pm)';
  end if;

  select id into v_coach_id from public.profiles where role = 'coach' limit 1;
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

  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price)
  values (
    v_coach_id, p_court_id, p_date,
    make_time(p_start_hour, 0, 0), make_time(v_end_hour, 0, 0),
    'lesson', 1, 1, v_hourly_rate * p_num_hours
  )
  returning id into v_slot_id;

  insert into public.bookings (student_id, slot_id, status, price, paid)
  values (auth.uid(), v_slot_id, 'pending', v_hourly_rate * p_num_hours, false)
  returning * into v_booking;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_coach_id, 'booking_submitted', 'New booking request',
    'A student requested a lesson on ' || p_date || ' at ' || make_time(p_start_hour, 0, 0),
    v_booking.id
  );

  return v_booking;
end;
$$;

-- ── approve_booking ─────────────────────────────────────────────────────
create function public.approve_booking(p_booking_id uuid)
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
  where id = p_booking_id and status = 'pending'
  returning * into v_booking;

  if not found then
    raise exception 'Booking not found or not pending';
  end if;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'booking_confirmed', 'Booking confirmed', 'Your booking request was approved.', v_booking.id);

  return v_booking;
end;
$$;

grant execute on function public.approve_booking(uuid) to authenticated;

-- ── reject_booking ──────────────────────────────────────────────────────
create function public.reject_booking(p_booking_id uuid)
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

  update public.bookings set status = 'cancelled'
  where id = p_booking_id and status = 'pending'
  returning * into v_booking;

  if not found then
    raise exception 'Booking not found or not pending';
  end if;

  update public.slots set booked_count = greatest(booked_count - 1, 0)
  where id = v_booking.slot_id;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'booking_declined', 'Booking declined', 'Your booking request was declined.', v_booking.id);

  return v_booking;
end;
$$;

grant execute on function public.reject_booking(uuid) to authenticated;
