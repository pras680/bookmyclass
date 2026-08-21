-- Package hours — students can prepay for a bulk block of lesson hours
-- (e.g. "8 sessions") instead of paying per session. Scoped to private
-- lessons only (book_lesson_hours) — clinics have a fixed capacity/price
-- model that doesn't map cleanly onto hour consumption.
--
-- Two tables:
--   package_plans    — the coach's catalog of offerings (name/hours/price).
--   student_packages — a student's purchased instance of a plan, with its
--                      own remaining_hours balance. Purchase payment reuses
--                      the exact same unpaid/awaiting_confirmation/paid/
--                      cancelled state machine as bookings/stringing_jobs
--                      (see 20260821133957_payment_status_workflow.sql).
--
-- Consumption model: booking a lesson against a package deducts
-- num_hours from remaining_hours immediately (same "reserve now" model as
-- slot capacity), and that booking's price becomes 0 — nothing left to
-- collect. A student cancelling an already-*confirmed* package-funded
-- booking does NOT auto-refund the hour: it sets package_refund_status to
-- 'pending' and notifies the coach, who must approve (hour refunded) or
-- reject (hour stays spent — the late-cancellation case). Withdrawing a
-- still-*pending* (not yet coach-approved) request, or the coach cancelling
-- it themselves, refunds the hour immediately — no self-approval needed.

create table public.package_plans (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id),
  name text not null,
  num_hours int not null check (num_hours > 0),
  price numeric(10, 2) not null check (price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.package_plans enable row level security;

create policy "package_plans: any authenticated user can read active ones, coach reads all"
  on public.package_plans for select
  using (active or public.is_coach());

create policy "package_plans: coach manages"
  on public.package_plans for all
  using (public.is_coach())
  with check (public.is_coach());

create table public.student_packages (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id),
  plan_id uuid references public.package_plans (id),
  -- Denormalized snapshot at purchase time so a later plan edit/deactivation
  -- doesn't rewrite history for packages already bought.
  plan_name text not null,
  total_hours numeric(6, 2) not null check (total_hours > 0),
  remaining_hours numeric(6, 2) not null check (remaining_hours >= 0),
  price numeric(10, 2) not null check (price >= 0),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'awaiting_confirmation', 'paid', 'cancelled')),
  paid boolean not null default false,
  paid_at timestamptz,
  confirmed_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

alter table public.student_packages enable row level security;

create policy "student_packages: student reads own, coach reads all"
  on public.student_packages for select
  using (student_id = auth.uid() or public.is_coach());

create policy "student_packages: student purchases own"
  on public.student_packages for insert
  with check (student_id = auth.uid());

create policy "student_packages: coach can set one up for a student"
  on public.student_packages for insert
  with check (public.is_coach());

create index student_packages_student_id_idx on public.student_packages (student_id);

alter table public.bookings add column package_id uuid references public.student_packages (id);
alter table public.bookings add column package_hours_consumed numeric(6, 2);
alter table public.bookings add column package_refund_status text
  check (package_refund_status in ('pending', 'approved', 'rejected'));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'booking_submitted', 'booking_confirmed', 'booking_declined', 'booking_rescheduled',
    'waitlist_promoted', 'payment_marked_paid', 'payment_cancelled',
    'package_refund_requested', 'package_refund_approved', 'package_refund_rejected'
  ));

alter publication supabase_realtime add table public.package_plans;
alter publication supabase_realtime add table public.student_packages;

-- ── purchase_package: student buys an instance of an active plan ──────────
create function public.purchase_package(p_plan_id uuid)
returns public.student_packages
language plpgsql
security definer set search_path = public
as $$
declare
  v_plan public.package_plans;
  v_pkg public.student_packages;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_plan from public.package_plans where id = p_plan_id and active;
  if not found then
    raise exception 'That package plan is not available';
  end if;

  insert into public.student_packages (student_id, plan_id, plan_name, total_hours, remaining_hours, price)
  values (auth.uid(), v_plan.id, v_plan.name, v_plan.num_hours, v_plan.num_hours, v_plan.price)
  returning * into v_pkg;

  return v_pkg;
end;
$$;

grant execute on function public.purchase_package(uuid) to authenticated;

-- ── package purchase payment lifecycle — mirrors mark_payment_awaiting/
-- cancel_payment/mark_booking_paid for bookings exactly. ────────────────
create function public.mark_package_payment_awaiting(p_package_id uuid)
returns public.student_packages
language plpgsql
security definer set search_path = public
as $$
declare
  v_pkg public.student_packages;
  v_coach_id uuid;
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

  select id into v_coach_id from public.profiles where role = 'coach' limit 1;
  if v_coach_id is not null then
    insert into public.notifications (user_id, type, title, body, booking_id)
    values (
      v_coach_id, 'payment_marked_paid', 'Package payment marked as paid',
      'A student marked a "' || v_pkg.plan_name || '" package as paid — confirm it once you''ve checked your bank app.',
      null
    );
  end if;

  return v_pkg;
end;
$$;

grant execute on function public.mark_package_payment_awaiting(uuid) to authenticated;

create function public.cancel_package_purchase(p_package_id uuid)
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
  if v_pkg.payment_status not in ('unpaid', 'awaiting_confirmation') then
    raise exception 'Payment is already %', v_pkg.payment_status;
  end if;

  update public.student_packages set payment_status = 'cancelled' where id = p_package_id
    returning * into v_pkg;

  return v_pkg;
end;
$$;

grant execute on function public.cancel_package_purchase(uuid) to authenticated;

create function public.confirm_package_paid(p_package_id uuid)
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
    where id = p_package_id
    returning * into v_pkg;

  if not found then
    raise exception 'Package not found';
  end if;

  return v_pkg;
end;
$$;

grant execute on function public.confirm_package_paid(uuid) to authenticated;

-- ── _create_lesson_booking: optional p_package_id — pay with package hours
-- instead of the per-session rate. ─────────────────────────────────────
drop function if exists public._create_lesson_booking(uuid, date, int, int, text, text);

create function public._create_lesson_booking(
  p_student_id uuid, p_date date, p_start_hour int, p_num_hours int, p_location_text text,
  p_notification_note text default null, p_package_id uuid default null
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

-- ── book_lesson_hours: thread p_package_id through ─────────────────────
drop function if exists public.book_lesson_hours(date, int, int, text, uuid);

create function public.book_lesson_hours(
  p_date date, p_start_hour int, p_num_hours int, p_location_text text,
  p_dependent_id uuid default null, p_package_id uuid default null
)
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

  v_booking := public._create_lesson_booking(auth.uid(), p_date, p_start_hour, p_num_hours, p_location_text, p_package_id := p_package_id);

  if p_dependent_id is not null then
    update public.bookings set dependent_id = p_dependent_id where id = v_booking.id
      returning * into v_booking;
  end if;

  return v_booking;
end;
$$;

grant execute on function public.book_lesson_hours(date, int, int, text, uuid, uuid) to authenticated;

-- ── cancel_booking: package-aware ──────────────────────────────────────
-- Student cancelling an already-confirmed package booking doesn't
-- auto-refund — see file header. Withdrawing a still-pending request, or
-- the coach cancelling, refunds immediately.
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

  v_is_coach := public.is_coach();
  if v_booking.student_id != auth.uid() and not v_is_coach then
    raise exception 'Not authorized';
  end if;

  if v_booking.package_id is not null and not v_is_coach and v_booking.status = 'confirmed' then
    -- Student cancelling a confirmed, already-approved session — hold the
    -- hour pending the coach's call.
    update public.bookings set status = 'cancelled', package_refund_status = 'pending'
      where id = p_booking_id
      returning * into v_booking;
    update public.slots set booked_count = greatest(booked_count - 1, 0) where id = v_booking.slot_id;

    insert into public.notifications (user_id, type, title, body, booking_id)
    select s.coach_id, 'package_refund_requested', 'Package hour refund requested',
      'A student cancelled a package-funded session — approve to refund the hour, or reject to keep it spent.',
      v_booking.id
    from public.slots s where s.id = v_booking.slot_id;
  else
    update public.bookings set status = 'cancelled' where id = p_booking_id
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

-- ── reject_booking: refund package hours (session never happened) ─────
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

-- ── approve/reject_package_refund: coach decides on a pending request ──
create function public.approve_package_refund(p_booking_id uuid)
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
  where id = p_booking_id and package_refund_status = 'pending'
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

grant execute on function public.approve_package_refund(uuid) to authenticated;

create function public.reject_package_refund(p_booking_id uuid)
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
  where id = p_booking_id and package_refund_status = 'pending'
  returning * into v_booking;

  if not found then
    raise exception 'No pending refund request for that booking';
  end if;

  insert into public.notifications (user_id, type, title, body, booking_id)
  values (v_booking.student_id, 'package_refund_rejected', 'Package hour not refunded', 'Your coach kept the hour as spent for that cancelled session.', v_booking.id);

  return v_booking;
end;
$$;

grant execute on function public.reject_package_refund(uuid) to authenticated;
