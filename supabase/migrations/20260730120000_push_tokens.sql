-- Push notifications (Phase 1c). Supabase has no built-in push sender, so
-- this adds: a table of per-device APNs tokens, and a trigger that forwards
-- every new `notifications` row (already populated by book_slot/
-- book_lesson_hours/approve_booking/reject_booking, see
-- 20260725141210_booking_approval_notifications.sql) to a Supabase Edge
-- Function (supabase/functions/send-push) which calls APNs directly.
--
-- Using a trigger on `notifications` rather than editing each of those RPCs
-- individually means every current AND future notification-writing code
-- path (e.g. a later waitlist-promotion feature) gets push for free.

create extension if not exists pg_net with schema extensions;

create table public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_token text not null,
  platform text not null default 'ios',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, device_token)
);

alter table public.push_tokens enable row level security;

-- A user manages only their own device tokens. The Edge Function reads
-- across all users via the service-role key (bypasses RLS), so no broader
-- select policy is needed here.
create policy "push_tokens: manage own"
  on public.push_tokens for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create index push_tokens_user_id_idx on public.push_tokens (user_id);

-- The Edge Function URL and the service-role key it's called with are read
-- from Supabase Vault (Dashboard → Project Settings → Vault) rather than
-- hardcoded in this migration, so credentials can rotate without a new
-- migration and aren't sitting in plain text in the schema. Set them once via:
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/send-push', 'send_push_function_url');
--   select vault.create_secret('<service-role-key>', 'supabase_service_role_key');
create or replace function public.notify_push()
returns trigger
language plpgsql
security definer set search_path = public, extensions, vault
as $$
declare
  v_function_url text;
  v_service_key text;
begin
  select decrypted_secret into v_function_url from vault.decrypted_secrets where name = 'send_push_function_url';
  select decrypted_secret into v_service_key from vault.decrypted_secrets where name = 'supabase_service_role_key';

  -- Vault secrets not configured yet (e.g. a fresh local/dev project) —
  -- skip the push send rather than failing the insert that triggered this;
  -- the in-app notification row itself must still be written either way.
  if v_function_url is null or v_service_key is null then
    return new;
  end if;

  perform net.http_post(
    url := v_function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_service_key
    ),
    body := jsonb_build_object(
      'user_id', new.user_id,
      'title', new.title,
      'body', new.body,
      'booking_id', new.booking_id
    )
  );

  return new;
end;
$$;

create trigger notifications_push_trigger
  after insert on public.notifications
  for each row execute function public.notify_push();
