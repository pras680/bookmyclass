-- Prerequisite schema for both Phase 5 (reschedule/recurring/waitlist, which
-- carries a booking's dependent_id across a reschedule and copies the
-- coach's default_meeting_link onto newly-created lesson slots) and Phase 6
-- (family/dependent accounts) — applied first so later migrations in this
-- batch can reference these columns/tables.

-- ── dependents ──────────────────────────────────────────────────────────
-- A lightweight "book for my child" model: a dependent is a named profile
-- owned by a parent, with no separate login of its own. Bookings still
-- belong to the parent's auth user (student_id = parent, unchanged RLS/
-- ownership everywhere) — dependent_id on bookings just records *who the
-- session is actually for*, for display. This avoids giving every child
-- their own Supabase Auth account/credentials just to book a lesson.
create table public.dependents (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles (id) on delete cascade,
  full_name text not null,
  created_at timestamptz not null default now()
);

alter table public.dependents enable row level security;

create policy "dependents: parent manages own, coach reads all"
  on public.dependents for select
  using (parent_id = auth.uid() or public.is_coach());

create policy "dependents: parent inserts own"
  on public.dependents for insert
  with check (parent_id = auth.uid());

create policy "dependents: parent deletes own"
  on public.dependents for delete
  using (parent_id = auth.uid());

create index dependents_parent_id_idx on public.dependents (parent_id);

alter table public.bookings add column dependent_id uuid references public.dependents (id);

-- ── video-call links ────────────────────────────────────────────────────
-- A per-slot link (coach sets explicitly when creating a clinic) and a
-- per-coach default (copied onto every newly-created lesson slot, since
-- students — not the coach — create those on demand via book_lesson_hours).
alter table public.slots add column meeting_link text;
alter table public.profiles add column default_meeting_link text;
