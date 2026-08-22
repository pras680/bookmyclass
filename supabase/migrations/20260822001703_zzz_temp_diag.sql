-- TEMPORARY — for interactive RLS-policy verification only, dropped by the
-- next migration immediately after use. Not part of the permanent schema.
create function public._diag_policy_audit()
returns table(tablename text, policyname text, cmd text, qual text, with_check text)
language sql security definer set search_path = public stable as $$
  select tablename, policyname, cmd, qual::text, with_check::text
  from pg_policies where schemaname='public' order by tablename, policyname
$$;
