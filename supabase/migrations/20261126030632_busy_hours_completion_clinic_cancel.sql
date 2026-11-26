-- Fixes:
--   (1) Students saw other students' lesson hours as "Available" (they can
--       only read their own bookings), yet (2) could read every lesson slot
--       of their coach — including other students' location_text (home
--       condo addresses) and meeting links. Students now read only their
--       coach's clinics plus their own lesson slots, and get occupancy
--       from coach_busy_hours(), which returns times only.
--   (3) Nothing ever moved a booking to 'completed': complete_past_bookings()
--       now runs hourly.
--   (4) Clinics couldn't be edited or cancelled: update_clinic /
--       cancel_clinic, plus slots.cancelled_at (a clinic with bookings
--       can't be deleted — they reference it).

-- ── (2) slots: students see clinics + their own lesson slots only ────────
drop policy "slots: read own coach's slots" on public.slots;

create policy "slots: coach reads own; student reads own coach's clinics and own lessons"
  on public.slots for select
  using (
    (public.is_coach() and coach_id = auth.uid())
    or (type = 'clinic' and coach_id = (select public.my_coach_id()))
    or exists (select 1 from public.bookings b where b.slot_id = slots.id and b.student_id = auth.uid())
  );

-- ── (1) busy hours, without whose or where ───────────────────────────────
create function public.coach_busy_hours(p_from date, p_to date)
returns table (date date, start_time time, end_time time, booking_id uuid)
language sql
security definer set search_path = public
stable
as $$
  -- booking_id only for the caller's own bookings (so a reschedule can
  -- treat its own hours as free); null for everyone else's.
  select s.date, s.start_time, s.end_time,
         case when b.student_id = auth.uid() then b.id end
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  where s.coach_id = public.my_coach_id()
    and s.type = 'lesson'
    and b.status in ('pending', 'confirmed')
    and s.date >= p_from and s.date < least(p_to, p_from + 92)
  order by s.date, s.start_time
$$;

revoke execute on function public.coach_busy_hours(date, date) from public, anon;
grant execute on function public.coach_busy_hours(date, date) to authenticated;

-- ── (4) cancelled clinics ────────────────────────────────────────────────
alter table public.slots add column cancelled_at timestamptz;

-- Overlap checks ignore cancelled clinics.
create or replace function public._check_clinic_overlap()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if new.type != 'clinic' or new.cancelled_at is not null then
    return new;
  end if;
  if new.end_time <= new.start_time then
    raise exception 'A clinic must end after it starts';
  end if;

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
      and s.cancelled_at is null
      and s.id is distinct from new.id
      and s.start_time < new.end_time and s.end_time > new.start_time
  ) then
    raise exception 'That time overlaps another clinic';
  end if;

  return new;
end;
$$;

drop trigger check_clinic_overlap on public.slots;
create trigger check_clinic_overlap
  before insert or update of date, start_time, end_time, type, coach_id, cancelled_at on public.slots
  for each row execute procedure public._check_clinic_overlap();

-- Lesson booking: only *live* clinics block an hour. Same signature, so
-- the earlier EXECUTE revoke still applies.
create or replace function public._create_lesson_booking(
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
    and s.cancelled_at is null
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

-- book_slot / join_waitlist / waitlist promotion refuse a cancelled clinic.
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
  if v_slot.cancelled_at is not null then
    raise exception 'That clinic was cancelled';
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
  if v_slot.cancelled_at is not null then
    raise exception 'That clinic was cancelled';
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

create or replace function public._promote_from_waitlist(p_slot_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_slot public.slots;
  v_entry public.waitlist_entries;
  v_booking public.bookings;
begin
  select * into v_slot from public.slots where id = p_slot_id for update;
  if v_slot.type != 'clinic' or v_slot.cancelled_at is not null or v_slot.booked_count >= v_slot.capacity then
    return;
  end if;

  select * into v_entry from public.waitlist_entries
    where slot_id = p_slot_id order by created_at asc limit 1 for update;
  if not found then
    return;
  end if;

  update public.slots set booked_count = booked_count + 1 where id = p_slot_id;

  insert into public.bookings (student_id, slot_id, status, price, paid, dependent_id)
  values (v_entry.student_id, p_slot_id, 'pending', v_slot.price, false, v_entry.dependent_id)
  returning * into v_booking;

  delete from public.waitlist_entries where id = v_entry.id;

  insert into public.notifications (user_id, type, title, body, booking_id) values
    (v_entry.student_id, 'waitlist_promoted', 'A spot opened up',
     'A spot opened up in a clinic you were waitlisted for — awaiting coach approval.', v_booking.id),
    (v_slot.coach_id, 'booking_submitted', 'New booking request',
     'A waitlisted student was promoted into an open clinic spot on ' || v_slot.date || '.', v_booking.id);
end;
$$;

-- ── update_clinic ────────────────────────────────────────────────────────
create function public.update_clinic(
  p_slot_id uuid, p_date date, p_start_time time, p_end_time time,
  p_capacity int, p_price numeric, p_court_id uuid
)
returns public.slots
language plpgsql
security definer set search_path = public
as $$
declare
  v_old public.slots;
  v_new public.slots;
  i int;
begin
  select * into v_old from public.slots
    where id = p_slot_id and type = 'clinic' and coach_id = auth.uid() and public.is_coach()
    for update;
  if not found then
    raise exception 'Clinic not found';
  end if;
  if v_old.cancelled_at is not null then
    raise exception 'That clinic was cancelled';
  end if;
  if p_capacity < 2 then
    raise exception 'A clinic needs room for at least 2 players';
  end if;
  if p_capacity < v_old.booked_count then
    raise exception '% players are already booked — capacity can''t go below that', v_old.booked_count;
  end if;
  if p_price < 0 then
    raise exception 'Price can''t be negative';
  end if;

  -- Court ownership and overlap are checked by the slots triggers.
  update public.slots
    set date = p_date, start_time = p_start_time, end_time = p_end_time,
        capacity = p_capacity, price = p_price, court_id = p_court_id
    where id = p_slot_id
    returning * into v_new;

  if (v_new.date, v_new.start_time, v_new.end_time, v_new.court_id)
     is distinct from (v_old.date, v_old.start_time, v_old.end_time, v_old.court_id) then
    insert into public.notifications (user_id, type, title, body, booking_id)
    select b.student_id, 'booking_rescheduled', 'Clinic changed',
      'Your coach moved a clinic you''re booked on to ' || v_new.date || ' at ' || to_char(v_new.start_time, 'HH24:MI') ||
        ' — cancel from Schedule if it no longer works.',
      b.id
    from public.bookings b
    where b.slot_id = p_slot_id and b.status in ('pending', 'confirmed');
  end if;

  -- More room: pull people off the waitlist (existing prices are kept).
  for i in 1 .. greatest(v_new.capacity - v_new.booked_count, 0) loop
    perform public._promote_from_waitlist(p_slot_id);
  end loop;

  select * into v_new from public.slots where id = p_slot_id;
  return v_new;
end;
$$;

-- ── cancel_clinic ────────────────────────────────────────────────────────
create function public.cancel_clinic(p_slot_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_slot public.slots;
begin
  select * into v_slot from public.slots
    where id = p_slot_id and type = 'clinic' and coach_id = auth.uid() and public.is_coach()
    for update;
  if not found then
    raise exception 'Clinic not found';
  end if;
  if v_slot.cancelled_at is not null then
    raise exception 'That clinic is already cancelled';
  end if;

  -- Never booked by anyone: just remove it.
  if not exists (select 1 from public.bookings where slot_id = p_slot_id) then
    delete from public.waitlist_entries where slot_id = p_slot_id;
    delete from public.slots where id = p_slot_id;
    return;
  end if;

  insert into public.notifications (user_id, type, title, body, booking_id)
  select b.student_id, 'booking_declined', 'Clinic cancelled',
    'Your coach cancelled the ' || v_slot.date || ' ' || to_char(v_slot.start_time, 'HH24:MI') || ' clinic.' ||
      case when b.payment_status in ('paid', 'awaiting_confirmation')
        then ' They''ll sort out the payment you made with you directly.' else '' end,
    b.id
  from public.bookings b
  where b.slot_id = p_slot_id and b.status in ('pending', 'confirmed');

  update public.bookings
    set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid()
    where slot_id = p_slot_id and status in ('pending', 'confirmed');

  delete from public.waitlist_entries where slot_id = p_slot_id;
  update public.slots set cancelled_at = now(), booked_count = 0 where id = p_slot_id;
end;
$$;

revoke execute on function public.update_clinic(uuid, date, time, time, int, numeric, uuid) from public, anon;
grant execute on function public.update_clinic(uuid, date, time, time, int, numeric, uuid) to authenticated;
revoke execute on function public.cancel_clinic(uuid) from public, anon;
grant execute on function public.cancel_clinic(uuid) to authenticated;

-- ── (3) confirmed sessions that have ended -> completed ──────────────────
create function public.complete_past_bookings()
returns int
language plpgsql
security definer set search_path = public
as $$
declare
  v_count int;
begin
  update public.bookings b
    set status = 'completed', reschedule_status = null
    from public.slots s
    where s.id = b.slot_id
      and b.status = 'confirmed'
      and ((s.date + s.end_time) at time zone 'Asia/Singapore') < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.complete_past_bookings() from public, anon, authenticated;

select cron.schedule(
  'complete-past-bookings',
  '5 * * * *', -- hourly, 5 past
  $$select public.complete_past_bookings()$$
);

select public.complete_past_bookings();
