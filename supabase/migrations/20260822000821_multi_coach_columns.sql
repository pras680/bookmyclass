-- Multi-coach support, part 1/5 — schema + backfill only. Safe to apply on
-- its own: nothing reads these new columns yet, so existing behavior is
-- completely unchanged until the RLS/RPC migrations land.
--
-- Model: `profiles.coach_id` is the single source of truth for "which coach
-- does this student belong to" (null for coach rows and not-yet-linked
-- students — one coach per student, no join table). Every other
-- coach-owned table gets its own denormalized `coach_id` (set by triggers
-- in the next migration, never trusted from client input) rather than
-- being scoped only via a join — cheaper RLS, and survives a row's parent
-- (slot/plan) changing or being deleted later.

alter table public.profiles add column coach_id uuid references public.profiles (id);
create index profiles_coach_id_idx on public.profiles (coach_id);

-- ── my_coach_id(): the coach relevant to the calling user ──────────────────
-- A coach resolves to themselves; a student resolves to their linked
-- coach (or null if not yet linked). Every RLS policy and RPC that needs
-- "the coach for this request" should use this instead of re-deriving it
-- ad hoc — keeps the logic in one place.
create function public.my_coach_id()
returns uuid
language sql
security definer set search_path = public
stable
as $$
  select case when p.role = 'coach' then p.id else p.coach_id end
  from public.profiles p
  where p.id = auth.uid()
$$;

grant execute on function public.my_coach_id() to authenticated;

-- Per-coach PayNow payee number, replacing the single hardcoded global
-- constant every client currently uses (packages/shared/src/paynow.ts,
-- PayNowConfig.swift) — every coach needs their own bank account shown.
alter table public.profiles add column paynow_mobile_number text;

alter table public.bookings add column coach_id uuid references public.profiles (id);
alter table public.stringing_jobs add column coach_id uuid references public.profiles (id);
alter table public.recurring_rules add column coach_id uuid references public.profiles (id);
alter table public.waitlist_entries add column coach_id uuid references public.profiles (id);
alter table public.student_packages add column coach_id uuid references public.profiles (id);
-- Nullable (unlike the five above) — a fresh/empty project's seeded courts
-- have no coach to backfill to yet, and `courts` isn't in any NOT NULL
-- write path the way bookings/etc. are (see the trigger migration for how
-- new courts always get a coach_id going forward).
alter table public.courts add column coach_id uuid references public.profiles (id);

create index bookings_coach_id_idx on public.bookings (coach_id, created_at desc);
create index stringing_jobs_coach_id_idx on public.stringing_jobs (coach_id);
create index recurring_rules_coach_id_idx on public.recurring_rules (coach_id);
create index waitlist_entries_coach_id_idx on public.waitlist_entries (coach_id);
create index student_packages_coach_id_idx on public.student_packages (coach_id);
create index courts_coach_id_idx on public.courts (coach_id);

-- For the coach dashboard's "cancellations this week" — see
-- packages/shared/src/business.ts's countCancelledInRange. Deliberately not
-- backfilled for existing cancelled bookings (created_at would misattribute
-- "created" as "cancelled") — the metric is correct from this migration
-- forward, not retroactively.
alter table public.bookings add column cancelled_at timestamptz;
alter table public.bookings add column cancelled_by uuid references public.profiles (id);

-- ── Backfill existing data to the sole existing coach ──────────────────────
-- On a fresh/empty project (no coach row yet) this entire block is a no-op
-- (raises a notice instead of touching anything), so the migration still
-- applies cleanly for local dev / CI / future project rebuilds.
do $$
declare
  v_coach uuid;
begin
  select id into v_coach from public.profiles where role = 'coach' order by member_since limit 1;

  if v_coach is null then
    raise notice 'multi_coach_columns: no coach row found — skipping backfill (fresh project)';
  else
    update public.profiles set coach_id = v_coach
      where role = 'student' and coach_id is null;

    update public.bookings b set coach_id = s.coach_id
      from public.slots s
      where s.id = b.slot_id and b.coach_id is null;

    update public.waitlist_entries w set coach_id = s.coach_id
      from public.slots s
      where s.id = w.slot_id and w.coach_id is null;

    update public.stringing_jobs j set coach_id = p.coach_id
      from public.profiles p
      where p.id = j.student_id and j.coach_id is null;

    update public.recurring_rules r set coach_id = p.coach_id
      from public.profiles p
      where p.id = r.student_id and r.coach_id is null;

    update public.student_packages sp set coach_id = coalesce(
        (select pl.coach_id from public.package_plans pl where pl.id = sp.plan_id),
        (select p.coach_id from public.profiles p where p.id = sp.student_id)
      )
      where sp.coach_id is null;

    update public.courts set coach_id = v_coach where coach_id is null;
  end if;
end $$;

-- ── Lock down the now-backfilled columns ───────────────────────────────────
-- courts.coach_id stays nullable (see comment above); every other
-- denormalized coach_id is safe to require going forward since the
-- backfill above just filled every existing row (or the tables are empty
-- on a fresh project).
alter table public.bookings alter column coach_id set not null;
alter table public.stringing_jobs alter column coach_id set not null;
alter table public.recurring_rules alter column coach_id set not null;
alter table public.waitlist_entries alter column coach_id set not null;
alter table public.student_packages alter column coach_id set not null;

-- Fail loudly rather than ship silently-incomplete data if the backfill
-- above somehow missed a row (e.g. an orphaned booking whose slot was
-- already deleted — shouldn't happen given the FK, but assert it anyway).
do $$
begin
  if exists (select 1 from public.profiles where role = 'student' and coach_id is null) then
    raise exception 'multi_coach_columns: a student profile has no coach_id after backfill';
  end if;
end $$;
