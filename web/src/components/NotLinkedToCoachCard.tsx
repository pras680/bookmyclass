/// Shown instead of a screen's normal content when a student's
/// profile.coach_id is null — shouldn't happen in the ordinary signup
/// flow (invite code is required), but guards a pre-migration account the
/// backfill somehow missed, or any future admin action that unlinks
/// someone. See AppStore.tsx's isLinkedToCoach.
export function NotLinkedToCoachCard() {
  return (
    <div className="card">
      <p className="card-title">You're not linked to a coach yet</p>
      <p className="text-muted">Ask your coach for their invite code to get linked to their schedule.</p>
    </div>
  );
}
