-- Multi-coach support, part 3/5 — RLS rewrite.
--
-- The single most important thing about this file: every "any
-- authenticated user can read" / blanket "coach reads all" policy below is
-- DROPPED, not left in place. Postgres OR-combines multiple permissive
-- policies for the same command — leaving the old blanket SELECT policy
-- next to a new scoped one would mean the OLD one still wins (any signed-in
-- user, or any coach, would still see every row), silently defeating the
-- whole point of this migration. Every `create policy` below is paired
-- with an explicit `drop policy` of what it replaces.

-- ── profiles ────────────────────────────────────────────────────────────
drop policy "profiles: read own or coach reads all" on public.profiles;
drop policy "profiles: any authenticated user can read the coach's profile" on public.profiles;

-- A user can read: their own row; their own linked coach's row (so a
-- student can see "Coach Mei" at checkout); or, if they're a coach, any of
-- their own students' rows. No longer "any coach can read any profile" or
-- "any signed-in user can read any coach's profile" — those meant a
-- student could browse every coach in the system, and Coach B could read
-- Coach A's roster.
create policy "profiles: own row, own coach, or own students"
  on public.profiles for select
  using (
    id = auth.uid()
    or id = (select public.my_coach_id())
    or (public.is_coach() and coach_id = auth.uid())
  );

-- "profiles: update own row only" is unchanged — the new
-- guard_profile_privileged_columns trigger (previous migration) is what
-- actually stops a student from rewriting their own role/coach_id/invite_code
-- through it.

-- ── courts ──────────────────────────────────────────────────────────────
drop policy "courts: any authenticated user can read" on public.courts;
drop policy "courts: coach manages" on public.courts;

create policy "courts: read own coach's courts"
  on public.courts for select
  using (coach_id = (select public.my_coach_id()));

create policy "courts: coach manages own"
  on public.courts for all
  using (public.is_coach() and coach_id = auth.uid())
  with check (public.is_coach() and coach_id = auth.uid());

-- ── slots ───────────────────────────────────────────────────────────────
drop policy "slots: any authenticated user can read" on public.slots;
drop policy "slots: coach manages" on public.slots;
drop policy "slots: coach updates" on public.slots;
drop policy "slots: coach deletes" on public.slots;

create policy "slots: read own coach's slots"
  on public.slots for select
  using (coach_id = (select public.my_coach_id()));

create policy "slots: coach inserts own"
  on public.slots for insert
  with check (public.is_coach() and coach_id = auth.uid());

create policy "slots: coach updates own"
  on public.slots for update
  using (public.is_coach() and coach_id = auth.uid())
  with check (public.is_coach() and coach_id = auth.uid());

create policy "slots: coach deletes own"
  on public.slots for delete
  using (public.is_coach() and coach_id = auth.uid());

-- ── blocked_hours ───────────────────────────────────────────────────────
drop policy "blocked_hours: any authenticated user can read" on public.blocked_hours;
drop policy "blocked_hours: coach manages" on public.blocked_hours;

create policy "blocked_hours: read own coach's blocked hours"
  on public.blocked_hours for select
  using (coach_id = (select public.my_coach_id()));

create policy "blocked_hours: coach manages own"
  on public.blocked_hours for all
  using (public.is_coach() and coach_id = auth.uid())
  with check (public.is_coach() and coach_id = auth.uid());

-- ── recurring_rules ─────────────────────────────────────────────────────
drop policy "recurring_rules: student reads own, coach reads all" on public.recurring_rules;
drop policy "recurring_rules: student creates own" on public.recurring_rules;
drop policy "recurring_rules: student or coach updates" on public.recurring_rules;
drop policy "recurring_rules: student deletes own" on public.recurring_rules;

create policy "recurring_rules: student reads own, coach reads own students'"
  on public.recurring_rules for select
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

create policy "recurring_rules: student creates own"
  on public.recurring_rules for insert
  with check (student_id = auth.uid());

create policy "recurring_rules: student or own coach updates"
  on public.recurring_rules for update
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()))
  with check (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

create policy "recurring_rules: student or own coach deletes"
  on public.recurring_rules for delete
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

-- ── bookings ────────────────────────────────────────────────────────────
drop policy "bookings: student reads own, coach reads all" on public.bookings;
drop policy "bookings: student creates own" on public.bookings;
drop policy "bookings: student or coach updates" on public.bookings;

create policy "bookings: student reads own, coach reads own students'"
  on public.bookings for select
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

create policy "bookings: student creates own"
  on public.bookings for insert
  with check (student_id = auth.uid());

create policy "bookings: student or own coach updates"
  on public.bookings for update
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()))
  with check (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

-- ── stringing_jobs ──────────────────────────────────────────────────────
drop policy "stringing_jobs: student reads own, coach reads all" on public.stringing_jobs;
drop policy "stringing_jobs: student creates own" on public.stringing_jobs;
drop policy "stringing_jobs: student or coach updates" on public.stringing_jobs;

create policy "stringing_jobs: student reads own, coach reads own students'"
  on public.stringing_jobs for select
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

create policy "stringing_jobs: student creates own"
  on public.stringing_jobs for insert
  with check (student_id = auth.uid());

create policy "stringing_jobs: student or own coach updates"
  on public.stringing_jobs for update
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()))
  with check (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

-- ── waitlist_entries ────────────────────────────────────────────────────
drop policy "waitlist_entries: student reads own, coach reads all" on public.waitlist_entries;
drop policy "waitlist_entries: student leaves own" on public.waitlist_entries;

create policy "waitlist_entries: student reads own, coach reads own students'"
  on public.waitlist_entries for select
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

create policy "waitlist_entries: student or own coach removes"
  on public.waitlist_entries for delete
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

-- ── package_plans ───────────────────────────────────────────────────────
drop policy "package_plans: any authenticated user can read active ones, coach reads all" on public.package_plans;
drop policy "package_plans: coach manages" on public.package_plans;

create policy "package_plans: read own coach's plans"
  on public.package_plans for select
  using (coach_id = (select public.my_coach_id()) and (active or public.is_coach()));

create policy "package_plans: coach manages own"
  on public.package_plans for all
  using (public.is_coach() and coach_id = auth.uid())
  with check (public.is_coach() and coach_id = auth.uid());

-- ── student_packages ────────────────────────────────────────────────────
drop policy "student_packages: student reads own, coach reads all" on public.student_packages;
drop policy "student_packages: student purchases own" on public.student_packages;
drop policy "student_packages: coach can set one up for a student" on public.student_packages;

create policy "student_packages: student reads own, coach reads own students'"
  on public.student_packages for select
  using (student_id = auth.uid() or (public.is_coach() and coach_id = auth.uid()));

create policy "student_packages: student purchases own"
  on public.student_packages for insert
  with check (student_id = auth.uid());

create policy "student_packages: coach sets one up for a student"
  on public.student_packages for insert
  with check (public.is_coach() and coach_id = auth.uid());

-- ── dependents ──────────────────────────────────────────────────────────
-- No denormalized coach_id here (low-volume table, always read via a
-- parent who already carries one) — scoped via a join to the parent's
-- own coach_id instead.
drop policy "dependents: parent manages own, coach reads all" on public.dependents;

create policy "dependents: parent manages own, own coach reads"
  on public.dependents for select
  using (
    parent_id = auth.uid()
    or (
      public.is_coach()
      and exists (
        select 1 from public.profiles p
        where p.id = dependents.parent_id and p.coach_id = auth.uid()
      )
    )
  );

-- ── Reviewer aid — run after applying, expect zero rows containing a
-- blanket predicate with no coach_id check:
--
-- select tablename, policyname, cmd, qual, with_check from pg_policies
-- where schemaname = 'public'
--   and (
--     qual like '%auth.role() = ''authenticated''%'
--     or (qual like '%is_coach()%' and qual not like '%coach_id%' and qual not like '%my_coach_id%')
--   )
-- order by tablename, policyname;
