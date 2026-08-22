-- Removes the temporary diagnostic function from the previous migration —
-- was only ever needed to eyeball the RLS policy set via REST during
-- verification of the multi-coach migration, not a permanent fixture.
drop function if exists public._diag_policy_audit();
