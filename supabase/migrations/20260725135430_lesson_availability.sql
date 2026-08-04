-- Private lessons move from "coach pre-creates each slot" to computed
-- availability: every hour from 8am-10pm is open by default, minus any
-- hour already covered by a confirmed lesson booking or explicitly blocked
-- by the coach. Clinics are unaffected — the coach still creates those
-- explicitly via the existing slots flow (they have a capacity/spots
-- concept that doesn't map onto "book contiguous open hours").

create table public.blocked_hours (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id),
  date date not null,
  start_hour int not null check (start_hour between 8 and 21),
  created_at timestamptz not null default now(),
  unique (coach_id, date, start_hour)
);

alter table public.blocked_hours enable row level security;

create policy "blocked_hours: any authenticated user can read"
  on public.blocked_hours for select
  using (auth.role() = 'authenticated');

create policy "blocked_hours: coach manages"
  on public.blocked_hours for all
  using (public.is_coach())
  with check (public.is_coach());

create index blocked_hours_coach_date_idx on public.blocked_hours (coach_id, date);

alter publication supabase_realtime add table public.blocked_hours;

-- ── book_lesson_hours ───────────────────────────────────────────────────
-- Books 1+ contiguous hours on a given day as a single private-lesson
-- booking. Creates the `slots` row on demand (so cancellation, payment,
-- and every existing query/screen that reads `slots`/`bookings` keeps
-- working unchanged) rather than requiring the coach to have pre-created
-- it. `court_id` is stored for display only — it does not gate
-- availability; the coach is modeled as having one shared schedule
-- regardless of which physical court a lesson happens on.
create function public.book_lesson_hours(p_date date, p_start_hour int, p_num_hours int, p_court_id uuid)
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

  -- Lesson slots are created on demand here rather than pre-existing, so
  -- there's no row to SELECT ... FOR UPDATE to serialize concurrent
  -- bookers — lock on (coach, day) instead so two overlapping booking
  -- attempts can't both pass the conflict check.
  perform pg_advisory_xact_lock(hashtext(v_coach_id::text || p_date::text));

  select count(*) into v_conflicts
  from public.bookings b
  join public.slots s on s.id = b.slot_id
  where s.coach_id = v_coach_id
    and s.date = p_date
    and s.type = 'lesson'
    and b.status = 'confirmed'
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
  values (auth.uid(), v_slot_id, 'confirmed', v_hourly_rate * p_num_hours, false)
  returning * into v_booking;

  return v_booking;
end;
$$;

grant execute on function public.book_lesson_hours(date, int, int, uuid) to authenticated;
