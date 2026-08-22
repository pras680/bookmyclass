-- Multi-coach support, part 2/5 — write-time coach_id derivation +
-- integrity guards. Must land before the RLS/RPC migrations so every
-- insert path (RPCs, and the direct-REST inserts some tables still allow)
-- produces a correct, trustworthy coach_id from day one.
--
-- Every trigger below UNCONDITIONALLY OVERWRITES whatever coach_id the
-- client sent — never trust it, since RLS "with check" alone can't stop a
-- client from setting a technically-permitted but wrong value (e.g. a
-- student's own coach_id used correctly, but on the wrong table's row).

-- ── bookings: coach_id comes from the slot being booked ────────────────────
create function public._set_booking_coach_id()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  select coach_id into new.coach_id from public.slots where id = new.slot_id;
  if new.coach_id is null then
    raise exception 'Slot not found';
  end if;
  return new;
end;
$$;

create trigger set_booking_coach_id
  before insert on public.bookings
  for each row execute procedure public._set_booking_coach_id();

-- ── waitlist_entries: same pattern, also from the slot ─────────────────────
create function public._set_waitlist_coach_id()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  select coach_id into new.coach_id from public.slots where id = new.slot_id;
  if new.coach_id is null then
    raise exception 'Slot not found';
  end if;
  return new;
end;
$$;

create trigger set_waitlist_coach_id
  before insert on public.waitlist_entries
  for each row execute procedure public._set_waitlist_coach_id();

-- ── stringing_jobs: coach comes from the requesting student's own link ─────
-- Stringing jobs aren't tied to a slot, so this is the one place a
-- student's own profiles.coach_id is the only source of truth.
create function public._set_stringing_job_coach_id()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  select coach_id into new.coach_id from public.profiles where id = new.student_id;
  if new.coach_id is null then
    raise exception 'You are not linked to a coach yet — ask your coach for their invite code.';
  end if;
  return new;
end;
$$;

create trigger set_stringing_job_coach_id
  before insert on public.stringing_jobs
  for each row execute procedure public._set_stringing_job_coach_id();

-- ── recurring_rules: same pattern as stringing_jobs ─────────────────────────
-- Deliberately NOT re-derived at materialization time (see
-- materialize_recurring_bookings in the RPC migration) — a rule stays
-- pinned to whichever coach it was created under, even if a future
-- "switch coach" feature ever changes the student's current coach_id.
create function public._set_recurring_rule_coach_id()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  select coach_id into new.coach_id from public.profiles where id = new.student_id;
  if new.coach_id is null then
    raise exception 'You are not linked to a coach yet — ask your coach for their invite code.';
  end if;
  return new;
end;
$$;

create trigger set_recurring_rule_coach_id
  before insert on public.recurring_rules
  for each row execute procedure public._set_recurring_rule_coach_id();

-- ── student_packages: from the plan being purchased, or the acting coach
-- when a coach sets one up directly — cross-checked against the student's
-- own coach link either way, so a package can never end up associated
-- with a different coach than the student actually belongs to. ───────────
create function public._set_student_package_coach_id()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_student_coach uuid;
  v_plan_coach uuid;
begin
  select coach_id into v_student_coach from public.profiles where id = new.student_id;

  if new.plan_id is not null then
    select coach_id into v_plan_coach from public.package_plans where id = new.plan_id;
    new.coach_id := v_plan_coach;
  elsif public.is_coach() then
    new.coach_id := auth.uid();
  else
    new.coach_id := v_student_coach;
  end if;

  if new.coach_id is null then
    raise exception 'You are not linked to a coach yet — ask your coach for their invite code.';
  end if;
  if v_student_coach is not null and new.coach_id != v_student_coach then
    raise exception 'That package belongs to a different coach';
  end if;

  return new;
end;
$$;

create trigger set_student_package_coach_id
  before insert on public.student_packages
  for each row execute procedure public._set_student_package_coach_id();

-- ── courts: from the acting coach ──────────────────────────────────────────
create function public._set_court_coach_id()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if public.is_coach() then
    new.coach_id := auth.uid();
  end if;
  if new.coach_id is null then
    raise exception 'Courts must belong to a coach';
  end if;
  return new;
end;
$$;

create trigger set_court_coach_id
  before insert on public.courts
  for each row execute procedure public._set_court_coach_id();

-- ── slots: a clinic slot's court must belong to the same coach ────────────
create function public._check_slot_court_coach()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_court_coach uuid;
begin
  if new.court_id is not null then
    select coach_id into v_court_coach from public.courts where id = new.court_id;
    if v_court_coach is distinct from new.coach_id then
      raise exception 'That court belongs to a different coach';
    end if;
  end if;
  return new;
end;
$$;

create trigger check_slot_court_coach
  before insert or update on public.slots
  for each row execute procedure public._check_slot_court_coach();

-- ── profiles: block a client from changing their own role/coach_id/
-- invite_code via a normal update — these are only ever set by
-- handle_new_user (trigger, security definer) or an admin acting directly
-- in the database, never by the account itself. Without this, the
-- existing "update own row only" policy would otherwise let a student
-- PATCH their way into being a coach, or hop to a different coach_id. ────
create function public._guard_profile_privileged_columns()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if current_setting('role', true) = 'service_role' then
    return new;
  end if;
  if new.role is distinct from old.role
    or new.coach_id is distinct from old.coach_id
    or new.invite_code is distinct from old.invite_code
  then
    raise exception 'That field can only be changed by an administrator';
  end if;
  return new;
end;
$$;

create trigger guard_profile_privileged_columns
  before update on public.profiles
  for each row execute procedure public._guard_profile_privileged_columns();
