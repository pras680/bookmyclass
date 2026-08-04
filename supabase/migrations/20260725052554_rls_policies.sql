-- BookMyClass — Row Level Security.
-- Students see/manage only their own rows; the coach sees and manages everything.

create function public.is_coach()
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'coach'
  );
$$;

alter table public.profiles enable row level security;
alter table public.courts enable row level security;
alter table public.slots enable row level security;
alter table public.recurring_rules enable row level security;
alter table public.bookings enable row level security;
alter table public.stringing_jobs enable row level security;

-- ── profiles ────────────────────────────────────────────────────────────
create policy "profiles: read own or coach reads all"
  on public.profiles for select
  using (id = auth.uid() or public.is_coach());

create policy "profiles: update own row only"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- ── courts ──────────────────────────────────────────────────────────────
-- Court info (name/address) is not sensitive — any signed-in user can read it.
create policy "courts: any authenticated user can read"
  on public.courts for select
  using (auth.role() = 'authenticated');

create policy "courts: coach manages"
  on public.courts for all
  using (public.is_coach())
  with check (public.is_coach());

-- ── slots ───────────────────────────────────────────────────────────────
create policy "slots: any authenticated user can read"
  on public.slots for select
  using (auth.role() = 'authenticated');

create policy "slots: coach manages"
  on public.slots for insert
  with check (public.is_coach());

create policy "slots: coach updates"
  on public.slots for update
  using (public.is_coach())
  with check (public.is_coach());

create policy "slots: coach deletes"
  on public.slots for delete
  using (public.is_coach());

-- ── recurring_rules ─────────────────────────────────────────────────────
create policy "recurring_rules: student reads own, coach reads all"
  on public.recurring_rules for select
  using (student_id = auth.uid() or public.is_coach());

create policy "recurring_rules: student creates own"
  on public.recurring_rules for insert
  with check (student_id = auth.uid());

create policy "recurring_rules: student or coach updates"
  on public.recurring_rules for update
  using (student_id = auth.uid() or public.is_coach())
  with check (student_id = auth.uid() or public.is_coach());

-- ── bookings ────────────────────────────────────────────────────────────
create policy "bookings: student reads own, coach reads all"
  on public.bookings for select
  using (student_id = auth.uid() or public.is_coach());

create policy "bookings: student creates own"
  on public.bookings for insert
  with check (student_id = auth.uid());

-- Students can update their own booking (e.g. cancel); the coach can update
-- any booking (e.g. flip paid after checking her bank app). Restricting
-- *which columns* a student vs. coach may touch (e.g. a student shouldn't be
-- able to set paid=true themselves) needs a trigger or column-level grants —
-- not enforced yet, so treat student-writable `paid` as an app-layer rule
-- for now, not a database guarantee.
create policy "bookings: student or coach updates"
  on public.bookings for update
  using (student_id = auth.uid() or public.is_coach())
  with check (student_id = auth.uid() or public.is_coach());

-- ── stringing_jobs ──────────────────────────────────────────────────────
create policy "stringing_jobs: student reads own, coach reads all"
  on public.stringing_jobs for select
  using (student_id = auth.uid() or public.is_coach());

create policy "stringing_jobs: student creates own"
  on public.stringing_jobs for insert
  with check (student_id = auth.uid());

create policy "stringing_jobs: student or coach updates"
  on public.stringing_jobs for update
  using (student_id = auth.uid() or public.is_coach())
  with check (student_id = auth.uid() or public.is_coach());
