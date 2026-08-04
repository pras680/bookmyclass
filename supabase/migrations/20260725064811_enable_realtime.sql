-- Broadcast changes on these tables over Supabase Realtime so both the
-- Student and Coach apps see new bookings/payments/slots without polling.
alter publication supabase_realtime add table public.slots;
alter publication supabase_realtime add table public.bookings;
alter publication supabase_realtime add table public.stringing_jobs;
