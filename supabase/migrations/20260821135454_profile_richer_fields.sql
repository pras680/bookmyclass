-- Richer profile fields for the redesigned Profile tab (Claude Design
-- handoff in claude-design/). All nullable/defaulted — role determines
-- which a screen actually shows (coach: specialty/hourly_rate/
-- certifications/invite_code; student: skill_level/racquet/
-- emergency_contact/birthday), same single `profiles` table as before
-- (this app is still single-coach — invite_code is cosmetic/display-only
-- for now, not yet enforced as a real multi-coach linking mechanism; see
-- the handoff conversation for that scope decision).
alter table public.profiles add column bio text;
alter table public.profiles add column specialty text;
alter table public.profiles add column hourly_rate text;
alter table public.profiles add column certifications text[] not null default '{}';
alter table public.profiles add column preferred_locations text[] not null default '{}';
alter table public.profiles add column skill_level text;
alter table public.profiles add column racquet text;
alter table public.profiles add column emergency_contact text;
alter table public.profiles add column birthday date;
alter table public.profiles add column invite_code text unique;

-- Backfill a display invite code for any existing coach row(s).
update public.profiles
  set invite_code = 'COACH-' || upper(substr(md5(id::text), 1, 4))
  where role = 'coach' and invite_code is null;

-- Auto-generate an invite code for future coach signups too (mirrors
-- handle_new_user's pattern — trigger-driven, not client-set).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, role, full_name, phone, email, invite_code)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'role', 'student'),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.email),
    new.raw_user_meta_data ->> 'phone',
    new.email,
    case when coalesce(new.raw_user_meta_data ->> 'role', 'student') = 'coach'
      then 'COACH-' || upper(substr(md5(new.id::text), 1, 4))
      else null
    end
  );
  return new;
end;
$$;
