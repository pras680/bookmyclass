// DB row shapes — field names are snake_case on purpose: this mirrors the
// Postgres columns exactly (see supabase/migrations), because supabase-js
// returns PostgREST JSON as-is with no case conversion (unlike the iOS
// client, which runs a convertFromSnakeCase decoder — see
// ios/BookMyClass/Sources/BookMyClass/Services/SupabaseConfig.swift). Both
// platforms end up representing the same rows; only the property casing
// differs per platform convention.

export type Role = "student" | "coach";

/// DB `slots.type` — kept separate from the Book screen's segmented
/// control, which also offers "Stringing" as a UI shortcut to the
/// Stringing tab (stringing jobs aren't slots and have no court/capacity).
export type SlotType = "lesson" | "clinic";

export type BookingStatus = "pending" | "confirmed" | "cancelled" | "completed";

export const bookingStatusDisplayName: Record<BookingStatus, string> = {
  pending: "Pending approval",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  completed: "Completed",
};

/// A booking's payment lifecycle, layered on top of `paid`/`paid_at`/
/// `confirmed_by` (which keep their existing meaning — `paid` is only ever
/// true once the coach has manually confirmed via mark_booking_paid; PayNow
/// has no verification API, see PayNowQRBuilder in business.ts). Valid
/// transitions: unpaid -> awaiting_confirmation -> paid, or
/// unpaid | awaiting_confirmation -> cancelled — see
/// supabase/migrations/20260821133957_payment_status_workflow.sql.
export type PaymentStatus = "unpaid" | "awaiting_confirmation" | "paid" | "cancelled";

export const paymentStatusDisplayName: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  awaiting_confirmation: "Awaiting confirmation",
  paid: "Paid",
  cancelled: "Payment cancelled",
};

export type NotificationType =
  | "booking_submitted"
  | "booking_confirmed"
  | "booking_declined"
  | "booking_rescheduled"
  | "waitlist_promoted"
  | "payment_marked_paid"
  | "payment_cancelled"
  | "package_refund_requested"
  | "package_refund_approved"
  | "package_refund_rejected";

export type StringingStatus = "queued" | "in_progress" | "ready" | "picked_up";

export const stringingStatusDisplayName: Record<StringingStatus, string> = {
  queued: "Queued",
  in_progress: "In progress",
  ready: "Ready",
  picked_up: "Picked up",
};

/// Postgres `date` and `time` columns, kept as raw "yyyy-MM-dd" /
/// "HH:mm:ss" strings — see business.ts for why (mirrors the iOS
/// DateOnly/TimeString rationale in Models.swift: parsing straight into a
/// JS `Date` silently attaches a timezone and can shift the calendar day).
export type DateOnly = string;
export type TimeString = string;

export interface Profile {
  id: string;
  role: Role;
  full_name: string;
  phone: string | null;
  email: string | null;
  member_since: string; // timestamptz
  default_meeting_link: string | null;

  // Added for the Claude Design redesign's Profile tab (see
  // supabase/migrations/20260821135454_profile_richer_fields.sql). Coach
  // fields: bio/specialty/hourly_rate/certifications/invite_code. Student
  // fields: skill_level/racquet/emergency_contact/birthday.
  // preferred_locations applies to both roles.
  bio: string | null;
  specialty: string | null;
  /// Coach's per-hour lesson price; null -> LESSON_HOURLY_RATE fallback
  /// (mirrors _create_lesson_booking, which is what actually prices it).
  hourly_rate: number | null;
  certifications: string[];
  preferred_locations: string[];
  skill_level: string | null;
  racquet: string | null;
  emergency_contact: string | null;
  birthday: DateOnly | null;
  /// A coach's own signup code, shown on their Profile tab. Real and
  /// enforced: a student's signup is rejected unless it names a valid
  /// coach's invite_code (see supabase/migrations/20260822*_invite_code_signup.sql).
  invite_code: string | null;
  /// Nullable — null for coach rows and for a student who somehow isn't
  /// linked yet. The single source of truth for "which coach does this
  /// student belong to" (see my_coach_id() in the multi-coach migrations).
  coach_id: string | null;
  /// Coach's own PayNow-registered mobile number (E.164) — replaces the
  /// old hardcoded global PAYNOW_PAYEE_MOBILE_NUMBER constant in paynow.ts.
  /// Null until the coach sets it on their Profile tab.
  paynow_mobile_number: string | null;
}

export interface Court {
  id: string;
  name: string;
  address: string;
  /// Nullable only because a fresh/empty project's seed courts have no
  /// coach to backfill to yet — every court created through the app always
  /// gets one (see the courts insert trigger in the multi-coach migration).
  coach_id: string | null;
}

/// An hour the coach has manually marked unavailable (e.g. lunch break) —
/// distinct from a booking; blocking an hour doesn't create a slot/booking row.
export interface BlockedHour {
  id: string;
  coach_id: string;
  date: DateOnly;
  start_hour: number;
}

export interface Slot {
  id: string;
  coach_id: string;
  /// Nullable since lessons no longer point at the coach-managed `courts`
  /// table — see `location_text`. Still required (non-null) for clinics.
  court_id: string | null;
  date: DateOnly;
  start_time: TimeString;
  end_time: TimeString;
  type: SlotType;
  capacity: number;
  booked_count: number;
  price: number;
  created_at: string;
  /// Free-form location the student typed at booking time (private lessons
  /// only). Null for clinics, which use `court` instead.
  location_text: string | null;
  meeting_link: string | null;
  /// Clinics only: set by cancel_clinic (a clinic that has bookings is
  /// kept, not deleted). Cancelled clinics occupy nothing.
  cancelled_at: string | null;
  court?: Court | null;
}

/// One row of coach_busy_hours(): an occupied private-lesson time for the
/// caller's coach, with no student or location attached. `booking_id` is
/// set only for the caller's own bookings.
export interface BusyHour {
  date: DateOnly;
  start_time: TimeString;
  end_time: TimeString;
  booking_id: string | null;
}

export interface Booking {
  id: string;
  student_id: string;
  slot_id: string;
  status: BookingStatus;
  price: number;
  paid: boolean;
  paid_at: string | null;
  confirmed_by: string | null;
  payment_status: PaymentStatus;
  created_at: string;
  dependent_id: string | null;

  /// Denormalized from the slot at insert time (see the multi-coach
  /// migrations) — the single source of truth for RLS/RPC ownership
  /// checks, not just derivable via slot.coach_id.
  coach_id: string;
  /// Set by cancel_booking/reject_booking only (never by reschedule_booking
  /// — a reschedule isn't a cancellation). Used by the coach dashboard's
  /// "cancellations this week" metric; pre-migration cancelled bookings
  /// have this null (not backfilled — created_at would misattribute).
  cancelled_at: string | null;
  cancelled_by: string | null;

  /// Non-null when this lesson was paid for out of a package's prepaid
  /// hours instead of per-session (price is 0 in that case) — see
  /// supabase/migrations/20260821161138_package_hours.sql.
  package_id: string | null;
  package_hours_consumed: number | null;
  /// Set only when a student cancels an already-*confirmed* package
  /// booking — the coach must approve (hour refunded) or reject (hour
  /// stays spent). Null otherwise, including for a withdrawn still-pending
  /// request or a coach-initiated cancellation (both refund immediately,
  /// no approval step).
  package_refund_status: PackageRefundStatus | null;

  /// On a reschedule *request*: the confirmed booking it proposes to
  /// replace. The original stays confirmed until the coach approves this
  /// (original cancelled) or declines it (original kept, flagged below).
  rescheduled_from: string | null;
  /// On the *original*: 'pending' while a request for it is open,
  /// 'declined' after the coach turned it down (student keeps it via
  /// dismiss_reschedule_decline, or cancels it — free, even inside 24h).
  reschedule_status: RescheduleStatus | null;

  slot?: Slot | null;
  student?: Profile | null;
  /// Who the session is for, when booked for a family member.
  dependent?: Pick<Dependent, "full_name"> | null;
}

export type PackageRefundStatus = "pending" | "approved" | "rejected";
export type RescheduleStatus = "pending" | "declined";

/// The coach's catalog of package offerings (e.g. "8 sessions / $600").
export interface PackagePlan {
  id: string;
  coach_id: string;
  name: string;
  num_hours: number;
  price: number;
  active: boolean;
  created_at: string;
}

// Every remaining coach-owned table below also carries a denormalized
// coach_id (see the multi-coach migrations) — set by a BEFORE INSERT
// trigger from the row's slot/plan/student, never trusted from client
// input, and the basis for that table's RLS scoping.

/// A student's purchased instance of a plan — denormalized snapshot of the
/// plan's name/hours/price at purchase time, plus its own remaining_hours
/// balance that depletes as the student books lessons against it.
export interface StudentPackage {
  id: string;
  student_id: string;
  coach_id: string;
  plan_id: string | null;
  plan_name: string;
  total_hours: number;
  remaining_hours: number;
  price: number;
  payment_status: PaymentStatus;
  paid: boolean;
  paid_at: string | null;
  confirmed_by: string | null;
  created_at: string;
  student?: Profile | null;
}

export interface StringingJob {
  id: string;
  student_id: string;
  coach_id: string;
  racket: string;
  string_type: string;
  tension: number;
  notes: string | null;
  status: StringingStatus;
  drop_off_date: DateOnly;
  ready_by_date: DateOnly | null;
  price: number;
  paid: boolean;
  paid_at: string | null;
  confirmed_by: string | null;
  payment_status: PaymentStatus;
  created_at: string;
  student?: Profile | null;
}

export interface AppNotification {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  booking_id: string | null;
  read: boolean;
  created_at: string;
}

/// A weekly repeat recipe (student, day/hour/duration/location) —
/// materialized into real `bookings` by the server-side
/// `materialize_recurring_bookings` cron job. `day_of_week` matches
/// Postgres's `extract(dow from ...)` convention: 0 = Sunday … 6 = Saturday.
export interface RecurringRule {
  id: string;
  student_id: string;
  coach_id: string;
  day_of_week: number;
  start_hour: number;
  num_hours: number;
  court_id: string | null;
  location_text: string | null;
  active: boolean;
  created_at: string;
  court?: Court | null;
}

/// A student waiting for a spot in a full clinic — see `join_waitlist`/
/// `_promote_from_waitlist` in supabase/migrations.
export interface WaitlistEntry {
  id: string;
  slot_id: string;
  student_id: string;
  coach_id: string;
  dependent_id: string | null;
  created_at: string;
}

export interface Dependent {
  id: string;
  parent_id: string;
  full_name: string;
  created_at: string;
}

/// Client-side computed state for one hour of the day on the Book/Schedule
/// grids — never persisted, just derived from slots/bookings/blockedHours.
export type HourAvailability = "open" | "booked" | "blocked" | "past";

/// A coach's "this week" (Sunday–Saturday) utilization tile on the Home
/// dashboard — see computeWeekUtilization in business.ts. `null` percent
/// means every bookable hour was blocked (denominator of 0), not `NaN`.
export interface WeekUtilization {
  totalBookableHours: number;
  blockedHours: number;
  bookedHours: number;
  openHours: number;
  utilizationPercent: number | null;
}
