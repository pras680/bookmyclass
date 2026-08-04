-- Seed static reference data that has no dependency on real auth.users rows.
-- Bookings/stringing jobs/profiles depend on real signed-up accounts and are
-- NOT seeded here — see supabase/seed_after_signup.sql for that, once you
-- have a coach account and at least one test student account.

insert into public.courts (name, address) values
  ('Court 1', 'Farrer Park Tennis Centre'),
  ('Court 3', 'Farrer Park Tennis Centre'),
  ('Court A', 'Kallang Tennis Hub');
