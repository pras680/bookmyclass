-- BookMyClass — RPC functions.
-- Moves multi-step / authorization-sensitive writes server-side so they're
-- atomic (slot capacity vs. booking count can't race) and so a student can't
-- forge coach-only actions (e.g. marking their own booking paid) by calling
-- the REST API directly instead of going through the app UI. Closes the gap
-- noted in supabase/README.md.

-- ── book_slot ───────────────────────────────────────────────────────────
create function public.book_slot(p_slot_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_slot public.slots;
  v_booking public.bookings;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_slot from public.slots where id = p_slot_id for update;
  if not found then
    raise exception 'Slot not found';
  end if;
  if v_slot.booked_count >= v_slot.capacity then
    raise exception 'Slot is full';
  end if;

  update public.slots set booked_count = booked_count + 1 where id = p_slot_id;

  insert into public.bookings (student_id, slot_id, status, price, paid)
  values (auth.uid(), p_slot_id, 'confirmed', v_slot.price, false)
  returning * into v_booking;

  return v_booking;
end;
$$;

grant execute on function public.book_slot(uuid) to authenticated;

-- ── cancel_booking ──────────────────────────────────────────────────────
create function public.cancel_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer set search_path = public
as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found';
  end if;
  if v_booking.student_id != auth.uid() and not public.is_coach() then
    raise exception 'Not authorized';
  end if;

  update public.bookings set status = 'cancelled' where id = p_booking_id
    returning * into v_booking;
  update public.slots set booked_count = greatest(booked_count - 1, 0)
    where id = v_booking.slot_id;

  return v_booking;
end;
$$;

grant execute on function public.cancel_booking(uuid) to authenticated;

-- ── mark_booking_paid ───────────────────────────────────────────────────
-- Coach-only: the manual PayNow reconciliation step.
create function public.mark_booking_paid(p_booking_id uuid)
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
    set paid = true, paid_at = now(), confirmed_by = auth.uid()
    where id = p_booking_id
    returning * into v_booking;

  if not found then
    raise exception 'Booking not found';
  end if;

  return v_booking;
end;
$$;

grant execute on function public.mark_booking_paid(uuid) to authenticated;

-- ── mark_stringing_paid ─────────────────────────────────────────────────
create function public.mark_stringing_paid(p_job_id uuid)
returns public.stringing_jobs
language plpgsql
security definer set search_path = public
as $$
declare
  v_job public.stringing_jobs;
begin
  if not public.is_coach() then
    raise exception 'Only the coach can confirm payment';
  end if;

  update public.stringing_jobs
    set paid = true, paid_at = now(), confirmed_by = auth.uid()
    where id = p_job_id
    returning * into v_job;

  if not found then
    raise exception 'Stringing job not found';
  end if;

  return v_job;
end;
$$;

grant execute on function public.mark_stringing_paid(uuid) to authenticated;
