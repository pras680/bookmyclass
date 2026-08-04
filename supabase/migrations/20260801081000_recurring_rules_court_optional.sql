-- Follow-up to 20260801080000_lesson_location_text.sql: recurring_rules.court_id
-- was added `not null` in Phase 5 (20260731090000), before lessons moved to a
-- free-form location_text instead of a courts-table court. A rule created
-- from the "Make it weekly" flow now has no real Court to supply, so this
-- relaxes the constraint the same way slots.court_id already was. Confirmed
-- zero rows exist (no rule survives this session's own migration testing).
alter table public.recurring_rules alter column court_id drop not null;
