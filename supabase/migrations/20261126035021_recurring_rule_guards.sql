-- Recurring rules are written directly by students (RLS insert/update), so
-- guard what they can set:
--   * coach_id/student_id are fixed after insert — the daily
--     materialize_recurring_bookings() books against the rule's own
--     coach_id, so editing it would put lessons on another coach's calendar.
--   * the hours must be bookable — a bad rule used to fail silently every
--     night (materialize swallows per-rule errors).

create function public._guard_recurring_rule_update()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  new.coach_id := old.coach_id;
  new.student_id := old.student_id;
  return new;
end;
$$;

create trigger guard_recurring_rule_update
  before update on public.recurring_rules
  for each row execute procedure public._guard_recurring_rule_update();

revoke execute on function public._guard_recurring_rule_update() from public, anon, authenticated;

alter table public.recurring_rules
  add constraint recurring_rules_bookable_hours check (
    day_of_week between 0 and 6
    and num_hours between 1 and 6
    and start_hour >= 8
    and start_hour + num_hours <= 22
  );

alter table public.recurring_rules
  add constraint recurring_rules_location_required check (location_text is not null and length(trim(location_text)) > 0);
