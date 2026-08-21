-- Payment lifecycle for bookings — adds a richer state machine on top of
-- the existing paid/paid_at/confirmed_by columns so a student can
-- self-report a PayNow payment (pending the coach's manual confirmation —
-- PayNow has no verification API, see PayNowQRBuilder.swift) or flag that a
-- session's payment doesn't apply because the class didn't happen.
-- `paid` keeps its existing meaning ("coach-confirmed paid"); payment_status
-- adds the states in between:
--   unpaid -> awaiting_confirmation -> paid
--   unpaid | awaiting_confirmation -> cancelled
alter table public.bookings add column payment_status text not null default 'unpaid'
  check (payment_status in ('unpaid', 'awaiting_confirmation', 'paid', 'cancelled'));

update public.bookings set payment_status = 'paid' where paid = true;

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'booking_submitted', 'booking_confirmed', 'booking_declined', 'booking_rescheduled',
    'waitlist_promoted', 'payment_marked_paid', 'payment_cancelled'
  ));

-- ── mark_payment_awaiting: student self-reports a PayNow payment ──────────
-- Doesn't touch `paid` — that only flips once the coach confirms via
-- mark_booking_paid, same manual-reconciliation model as before.
create function public.mark_payment_awaiting(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
  v_coach_id uuid;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found';
  end if;
  if v_booking.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_booking.status not in ('confirmed', 'completed') then
    raise exception 'Only a confirmed booking can be marked paid';
  end if;
  if v_booking.payment_status != 'unpaid' then
    raise exception 'Payment is already %', v_booking.payment_status;
  end if;

  update public.bookings set payment_status = 'awaiting_confirmation' where id = p_booking_id
    returning * into v_booking;

  select coach_id into v_coach_id from public.slots where id = v_booking.slot_id;
  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_coach_id, 'payment_marked_paid', 'Payment marked as paid',
    'A student marked a booking as paid — confirm it on Payments once you''ve checked your bank app.',
    v_booking.id
  );

  return v_booking;
end;
$$;

grant execute on function public.mark_payment_awaiting(uuid) to authenticated;

-- ── cancel_payment: student flags "this class didn't happen" ──────────────
-- Distinct from cancel_booking: the session's booking status is left alone
-- (it already happened, or is still confirmed) — this only voids payment.
create function public.cancel_payment(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
  v_coach_id uuid;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found';
  end if;
  if v_booking.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_booking.status not in ('confirmed', 'completed') then
    raise exception 'Only a confirmed booking''s payment can be cancelled';
  end if;
  if v_booking.payment_status not in ('unpaid', 'awaiting_confirmation') then
    raise exception 'Payment is already %', v_booking.payment_status;
  end if;

  update public.bookings set payment_status = 'cancelled' where id = p_booking_id
    returning * into v_booking;

  select coach_id into v_coach_id from public.slots where id = v_booking.slot_id;
  insert into public.notifications (user_id, type, title, body, booking_id)
  values (
    v_coach_id, 'payment_cancelled', 'Payment marked cancelled',
    'A student marked a booking''s payment as cancelled (class didn''t happen).',
    v_booking.id
  );

  return v_booking;
end;
$$;

grant execute on function public.cancel_payment(uuid) to authenticated;

-- ── mark_booking_paid: now also advances payment_status ────────────────────
-- Unrestricted by payment_status (same permissiveness as before this
-- migration) — the coach can confirm directly off their bank app even if
-- the student never called mark_payment_awaiting, and can also recover
-- from a student's mistaken cancel_payment call.
create or replace function public.mark_booking_paid(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can confirm payment';
  end if;

  update public.bookings
    set paid = true, paid_at = now(), confirmed_by = auth.uid(), payment_status = 'paid'
    where id = p_booking_id
    returning * into v_booking;

  if not found then
    raise exception 'Booking not found';
  end if;

  return v_booking;
end;
$$;
