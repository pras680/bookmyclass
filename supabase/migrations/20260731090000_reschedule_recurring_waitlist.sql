-- Phase 5: self-service scheduling depth.
--   (a) reschedule (move a booking to a new time instead of only cancel)
--   (b) recurring bookings actually wired up (recurring_rules existed but
--       nothing ever wrote/read it — see ios/README.md "Known gaps")
--   (c) waitlists for full clinics, with auto-promotion on cancellation

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'booking_submitted', 'booking_confirmed', 'booking_declined',
    'booking_rescheduled', 'waitlist_promoted'
  ));

-- ── shared lesson-booking helper ───────────────────────────────────────────
-- Pulled out of book_lesson_hours so reschedule_booking and
-- materialize_recurring_bookings (below) can reuse the exact same
-- conflict/blocked-hour checks instead of duplicating them. Not granted to
-- `authenticated` — only callable from other SECURITY DEFINER functions in
-- this schema, since it trusts its `p_student_id` argument instead of
-- deriving it from auth.uid() (materialize_recurring_bookings runs on a
-- schedule with no calling user at all).
create function public._create_lesson_booking(
  p_student_id uuid, p_date date, p_start_hour int, p_num_hours int, p_court_id uuid,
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

  insert into public.slots (coach_id, court_id, date, start_time, end_time, type, capacity, booked_count, price, meeting_link)
  values (
    v_coach_id, p_court_id, p_date,
    make_time(p_start_hour, 0, 0), make_time(v_end_hour, 0, 0),
    'lesson', 1, 1, v_hourly_rate * p_num_hours, v_meeting_link
  )
  returning id into v_slot_id;

  insert into public.bookings (student_id, slot_id, status, price, paid)
  values (p_student_id, v_slot_id, 'pending', v_hourly_rate * p_num_hours, false)
  returning * into v_booking;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_coach_id, 'booking_submitted', 'New booking request',
    coalesce(p_notification_note, '') ||
      'A student requested a lesson on ' || p_date || ' at ' || make_time(p_start_hour, 0, 0),
    v_booking.id
  );

  return v_booking;
end;
$$;

-- ── book_lesson_hours: now a thin wrapper around the shared helper ────────
drop function if exists public.book_lesson_hours(date, int, int, uuid);

create function public.book_lesson_hours(p_date date, p_start_hour int, p_num_hours int, p_court_id uuid, p_dependent_id uuid default null)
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

  v_booking := public._create_lesson_booking(auth.uid(), p_date, p_start_hour, p_num_hours, p_court_id);

  if p_dependent_id is not null then
    update public.bookings set dependent_id = p_dependent_id where id = v_booking.id
      returning * into v_booking;
  end if;

  return v_booking;
end;
$$;

grant execute on function public.book_lesson_hours(date, int, int, uuid, uuid) to authenticated;

-- ── book_slot: same p_dependent_id threading for clinic bookings ─────────
drop function if exists public.book_slot(uuid);

create function public.book_slot(p_slot_id uuid, p_dependent_id uuid default null)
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

grant execute on function public.book_slot(uuid, uuid) to authenticated;

-- ── reschedule_booking ──────────────────────────────────────────────────
-- Lesson bookings only (clinics have a fixed capacity/roster concept that
-- doesn't map onto "move to a different open hour" the same way — moving a
-- clinic booking is still cancel-and-rebook-elsewhere for now). Cancels the
-- old slot claim and creates a fresh 'pending' booking at the new time, so
-- the coach reviews the new time the same way any other request is
-- reviewed, rather than silently trusting the old approval still applies.
create function public.reschedule_booking(p_booking_id uuid, p_date date, p_start_hour int, p_num_hours int)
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

  -- Same 24h protection as cancel_booking: a confirmed session inside the
  -- 24h window can't be moved out from under the coach at the last minute.
  if v_old.status = 'confirmed'
     and now() > (v_old_slot.date::timestamp + v_old_slot.start_time - interval '24 hours') then
    raise exception 'This booking is within 24 hours and can no longer be rescheduled';
  end if;

  update public.bookings set status = 'cancelled' where id = p_booking_id;
  update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_old.slot_id;

  v_new := public._create_lesson_booking(
    v_old.student_id, p_date, p_start_hour, p_num_hours, v_old_slot.court_id,
    p_notification_note := '(rescheduled from ' || v_old_slot.date || ') '
  );

  if v_old.dependent_id is not null then
    update public.bookings set dependent_id = v_old.dependent_id where id = v_new.id
      returning * into v_new;
  end if;

  return v_new;
end;
$$;

grant execute on function public.reschedule_booking(uuid, date, int, int) to authenticated;

-- ── recurring_rules: redesign as a standalone recipe, not a slot template ─
-- The original design pointed at a `slot_template_id` slots row, which
-- assumed every lesson had a pre-existing slot to copy — that stopped being
-- true once book_lesson_hours started computing availability on demand
-- (20260725135430_lesson_availability.sql). Store the recipe directly
-- instead. Confirmed zero rows exist (ios/README.md: "not yet written to by
-- the app"), so this is a safe redesign, not a data migration.
alter table public.recurring_rules drop constraint recurring_rules_slot_template_id_fkey;
alter table public.recurring_rules drop column slot_template_id;
alter table public.recurring_rules add column start_hour int not null check (start_hour between 8 and 21);
alter table public.recurring_rules add column num_hours int not null default 1 check (num_hours between 1 and 6);
alter table public.recurring_rules add column court_id uuid not null references public.courts (id);

create policy "recurring_rules: student deletes own"
  on public.recurring_rules for delete
  using (student_id = auth.uid() or public.is_coach());

alter publication supabase_realtime add table public.recurring_rules;

-- ── materialize_recurring_bookings ─────────────────────────────────────
-- Run daily (see cron.schedule below): for every active rule, ensures a
-- booking exists 14 days out on the rule's day_of_week. Skips (rather than
-- fails) if that slot's already taken/blocked by then — the student still
-- sees the gap on Book and can sort it out manually; a scheduled job
-- silently erroring out entirely would be worse than skipping one week.
create function public.materialize_recurring_bookings()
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
          v_rule.student_id, v_target_date, v_rule.start_hour, v_rule.num_hours, v_rule.court_id,
          p_notification_note := '(weekly recurring booking) '
        );
      exception when others then
        -- Hour got blocked/booked by someone else before this ran, or the
        -- rule's window is no longer bookable — skip this occurrence.
        null;
      end;
    end if;
  end loop;
end;
$$;

-- pg_cron requires the extension enabled on the project. Supabase projects
-- can usually enable it directly via SQL (as below); if this specific
-- project restricts extension creation, enable "pg_cron" once via
-- Dashboard → Database → Extensions, then re-run just the two statements
-- below.
create extension if not exists pg_cron with schema extensions;
select cron.schedule(
  'materialize-recurring-bookings',
  '0 3 * * *', -- daily at 03:00 UTC
  $$select public.materialize_recurring_bookings()$$
);

-- ── waitlist (clinics only — see slots.type check below) ──────────────────
create table public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references public.slots (id) on delete cascade,
  student_id uuid not null references public.profiles (id),
  dependent_id uuid references public.dependents (id),
  created_at timestamptz not null default now()
);

-- A plain `unique (slot_id, student_id, dependent_id)` table constraint
-- wouldn't catch a duplicate join when dependent_id is null (Postgres
-- treats every NULL as distinct in a unique index) — a student without a
-- dependent could otherwise join the same waitlist twice. Coalescing to a
-- sentinel UUID in an expression index closes that gap.
create unique index waitlist_entries_unique_idx on public.waitlist_entries (
  slot_id, student_id, coalesce(dependent_id, '00000000-0000-0000-0000-000000000000')
);

alter table public.waitlist_entries enable row level security;

create policy "waitlist_entries: student reads own, coach reads all"
  on public.waitlist_entries for select
  using (student_id = auth.uid() or public.is_coach());

create policy "waitlist_entries: student leaves own"
  on public.waitlist_entries for delete
  using (student_id = auth.uid() or public.is_coach());

create index waitlist_entries_slot_id_idx on public.waitlist_entries (slot_id, created_at);

alter publication supabase_realtime add table public.waitlist_entries;

create function public.join_waitlist(p_slot_id uuid, p_dependent_id uuid default null)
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

grant execute on function public.join_waitlist(uuid, uuid) to authenticated;

-- ── waitlist promotion on cancellation ─────────────────────────────────
-- cancel_booking and reject_booking both free up a clinic spot the same
-- way (decrement booked_count) — this shared helper is called from both
-- (redefined below) right after that decrement.
create function public._promote_from_waitlist(p_slot_id uuid)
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
  if v_slot.type != 'clinic' or v_slot.booked_count >= v_slot.capacity then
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

create or replace function public.cancel_booking(p_booking_id uuid)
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
  if v_booking.student_id != auth.uid() and not public.is_coach() then
    raise exception 'Not authorized';
  end if;

  update public.bookings set status = 'cancelled' where id = p_booking_id
    returning * into v_booking;
  update public.slots set booked_count = greatest(booked_count - 1, 0)
    where id = v_booking.slot_id;

  perform public._promote_from_waitlist(v_booking.slot_id);

  return v_booking;
end;
$$;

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

  update public.bookings set status = 'cancelled'
  where id = p_booking_id and status = 'pending'
  returning * into v_booking;

  if not found then
    raise exception 'Booking not found or not pending';
  end if;

  update public.slots set booked_count = greatest(booked_count - 1, 0)
  where id = v_booking.slot_id;

  perform public._promote_from_waitlist(v_booking.slot_id);

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'booking_declined', 'Booking declined', 'Your booking request was declined.', v_booking.id);

  return v_booking;
end;
$$;
