-- BookMyClass — core schema.
-- Single-coach app: role lives on `profiles`, no separate coaches table.

create extension if not exists pgcrypto;

-- ── profiles ────────────────────────────────────────────────────────────
-- One row per auth.users row. Created automatically by the trigger below.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'student' check (role in ('student', 'coach')),
  full_name text not null,
  phone text,
  email text,
  member_since timestamptz not null default now()
);

-- Auto-create a profile when someone signs up. Role/name are read from
-- auth signup metadata (`options.data` in supabase-swift's signUp call).
create function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, role, full_name, phone, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'role', 'student'),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.email),
    new.raw_user_meta_data ->> 'phone',
    new.email
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ── courts ──────────────────────────────────────────────────────────────
create table public.courts (
  id uuid primary key default gen_random_uuid(),
  name text not null,        -- e.g. "Court 3"
  address text not null      -- e.g. "Farrer Park Tennis Centre"
);

-- ── slots ───────────────────────────────────────────────────────────────
create table public.slots (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.profiles (id),
  court_id uuid not null references public.courts (id),
  date date not null,
  start_time time not null,
  end_time time not null,
  type text not null check (type in ('lesson', 'clinic')),
  capacity int not null default 1 check (capacity > 0),
  booked_count int not null default 0 check (booked_count >= 0),
  price numeric(10, 2) not null check (price >= 0),
  created_at timestamptz not null default now(),
  constraint booked_count_within_capacity check (booked_count <= capacity)
);

-- ── recurring_rules ─────────────────────────────────────────────────────
-- A weekly repeat definition tied to a slot template ("Make it weekly").
create table public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id),
  slot_template_id uuid not null references public.slots (id),
  day_of_week int not null check (day_of_week between 0 and 6),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ── bookings ────────────────────────────────────────────────────────────
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id),
  slot_id uuid not null references public.slots (id),
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled', 'completed')),
  price numeric(10, 2) not null check (price >= 0),
  paid boolean not null default false,
  paid_at timestamptz,
  confirmed_by uuid references public.profiles (id), -- coach who manually confirmed payment
  created_at timestamptz not null default now()
);

-- ── stringing_jobs ──────────────────────────────────────────────────────
create table public.stringing_jobs (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id),
  racket text not null,
  string_type text not null,
  tension int not null check (tension between 20 and 80),
  notes text,
  status text not null default 'queued' check (status in ('queued', 'in_progress', 'ready', 'picked_up')),
  drop_off_date date not null default current_date,
  ready_by_date date,
  price numeric(10, 2) not null check (price >= 0),
  paid boolean not null default false,
  paid_at timestamptz,
  confirmed_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create index bookings_student_id_idx on public.bookings (student_id);
create index bookings_slot_id_idx on public.bookings (slot_id);
create index stringing_jobs_student_id_idx on public.stringing_jobs (student_id);
create index slots_coach_id_date_idx on public.slots (coach_id, date);
create index recurring_rules_student_id_idx on public.recurring_rules (student_id);
