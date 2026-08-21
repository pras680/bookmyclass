-- Same payment lifecycle as bookings (see
-- 20260821133957_payment_status_workflow.sql) applied to stringing_jobs,
-- for the redesigned Stringing tab's payment badges/actions. Reuses the
-- exact same state machine for consistency across the app rather than
-- inventing a separate one.
alter table public.stringing_jobs add column payment_status text not null default 'unpaid'
  check (payment_status in ('unpaid', 'awaiting_confirmation', 'paid', 'cancelled'));

update public.stringing_jobs set payment_status = 'paid' where paid = true;

-- ── mark_stringing_payment_awaiting: student self-reports payment ─────────
create function public.mark_stringing_payment_awaiting(p_job_id uuid)
returns public.stringing_jobs
language plpgsql
security definer set search_path = public
as $$
declare
  v_job public.stringing_jobs;
begin
  select * into v_job from public.stringing_jobs where id = p_job_id;
  if not found then
    raise exception 'Stringing job not found';
  end if;
  if v_job.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_job.payment_status != 'unpaid' then
    raise exception 'Payment is already %', v_job.payment_status;
  end if;

  update public.stringing_jobs set payment_status = 'awaiting_confirmation' where id = p_job_id
    returning * into v_job;

  insert into public.notifications (user_id, type, title, body, booking_id)
  select p.id, 'payment_marked_paid', 'Payment marked as paid',
    'A student marked a stringing job as paid — confirm it once you''ve checked your bank app.', null
  from public.profiles p where p.role = 'coach';

  return v_job;
end;
$$;

grant execute on function public.mark_stringing_payment_awaiting(uuid) to authenticated;

-- ── cancel_stringing_payment ────────────────────────────────────────────
create function public.cancel_stringing_payment(p_job_id uuid)
returns public.stringing_jobs
language plpgsql
security definer set search_path = public
as $$
declare
  v_job public.stringing_jobs;
begin
  select * into v_job from public.stringing_jobs where id = p_job_id;
  if not found then
    raise exception 'Stringing job not found';
  end if;
  if v_job.student_id != auth.uid() then
    raise exception 'Not authorized';
  end if;
  if v_job.payment_status not in ('unpaid', 'awaiting_confirmation') then
    raise exception 'Payment is already %', v_job.payment_status;
  end if;

  update public.stringing_jobs set payment_status = 'cancelled' where id = p_job_id
    returning * into v_job;

  return v_job;
end;
$$;

grant execute on function public.cancel_stringing_payment(uuid) to authenticated;

-- ── mark_stringing_paid: now also advances payment_status ─────────────────
create or replace function public.mark_stringing_paid(p_job_id uuid)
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
    set paid = true, paid_at = now(), confirmed_by = auth.uid(), payment_status = 'paid'
    where id = p_job_id
    returning * into v_job;

  if not found then
    raise exception 'Stringing job not found';
  end if;

  return v_job;
end;
$$;
