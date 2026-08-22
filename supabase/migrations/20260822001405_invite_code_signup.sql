-- Multi-coach support, part 5/5 — invite-code student signup.
--
-- IMPORTANT subtlety this design accounts for: a Postgres trigger
-- exception raised on the `auth.users` insert *does* abort the whole
-- signup (no orphaned auth row left behind), but Supabase's GoTrue does
-- NOT surface the raised message to the client — it returns a generic
-- "Database error saving new user" / 500. So the trigger's raise below is
-- defense-in-depth only; the actual user-facing validation happens
-- client-side via lookup_invite_code() *before* calling signUp, with the
-- web client mapping that generic error string to friendly copy as a
-- fallback (see web/src/state/AppStore.tsx's signUp).

-- ── lookup_invite_code: pre-flight validation, callable before signup ─────
-- Must be callable by `anon` — there's no session yet at this point.
create function public.lookup_invite_code(p_code text)
returns table (coach_id uuid, coach_name text)
language sql
security definer set search_path = public
stable
as $$
  select id, full_name
  from public.profiles
  where role = 'coach' and invite_code = upper(trim(p_code))
$$;

grant execute on function public.lookup_invite_code(text) to anon, authenticated;

-- ── handle_new_user: resolve and set the new student's coach_id ──────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_role text;
  v_code text;
  v_coach_id uuid;
  v_coach_count int;
begin
  v_role := coalesce(new.raw_user_meta_data ->> 'role', 'student');
  v_code := nullif(upper(trim(new.raw_user_meta_data ->> 'invite_code')), '');

  if v_role = 'student' then
    if v_code is not null then
      select id into v_coach_id from public.profiles where role = 'coach' and invite_code = v_code;
      if v_coach_id is null then
        raise exception 'INVALID_INVITE_CODE';
      end if;
    else
      -- No code given — soft-fallback while there's exactly one coach in
      -- the system (keeps today's iOS app, which never sends a code,
      -- working), and starts hard-failing the instant a 2nd coach exists,
      -- which is exactly when it needs fixing anyway.
      select count(*) into v_coach_count from public.profiles where role = 'coach';
      if v_coach_count = 1 then
        select id into v_coach_id from public.profiles where role = 'coach';
        raise warning 'handle_new_user: signup with no invite code, linked to sole coach %', v_coach_id;
      else
        raise exception 'INVALID_INVITE_CODE';
      end if;
    end if;
  end if;

  insert into public.profiles (id, role, full_name, phone, email, invite_code, coach_id)
  values (
    new.id,
    v_role,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.email),
    new.raw_user_meta_data ->> 'phone',
    new.email,
    case when v_role = 'coach'
      then 'COACH-' || upper(substr(md5(new.id::text), 1, 4))
      else null
    end,
    case when v_role = 'student' then v_coach_id else null end
  );
  return new;
end;
$$;
