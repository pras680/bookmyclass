-- The coach's name isn't sensitive and needs to show up at student checkout
-- ("with Coach Mei") — the original policy only let you read your own row
-- or, if you're the coach, everyone's. Add: anyone signed in can read the
-- coach's row specifically.
create policy "profiles: any authenticated user can read the coach's profile"
  on public.profiles for select
  using (role = 'coach');
