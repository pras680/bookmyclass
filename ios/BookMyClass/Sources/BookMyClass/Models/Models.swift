import Foundation

// Property names are camelCase; the Supabase client's default JSON
// decoder/encoder converts to/from the database's snake_case column names
// automatically, so no manual CodingKeys are needed here.

enum Role: String, Codable, CaseIterable { case student, coach }

/// DB `slots.type` — kept separate from the Book screen's segmented control,
/// which also offers "Stringing" as a UI shortcut to the Stringing tab
/// (stringing jobs aren't slots and have no court/capacity).
enum SlotType: String, Codable, CaseIterable, Identifiable {
    case lesson, clinic
    var id: String { rawValue }
    var displayName: String { rawValue.capitalized }
}

enum BookingStatus: String, Codable {
    case pending, confirmed, cancelled, completed
    var displayName: String {
        switch self {
        case .pending: return "Pending approval"
        case .confirmed: return "Confirmed"
        case .cancelled: return "Cancelled"
        case .completed: return "Completed"
        }
    }
}

enum NotificationType: String, Codable {
    case bookingSubmitted = "booking_submitted"
    case bookingConfirmed = "booking_confirmed"
    case bookingDeclined = "booking_declined"
    case bookingRescheduled = "booking_rescheduled"
    case waitlistPromoted = "waitlist_promoted"
}

enum StringingStatus: String, Codable, CaseIterable {
    case queued, inProgress = "in_progress", ready, pickedUp = "picked_up"
    var displayName: String {
        switch self {
        case .queued: return "Queued"
        case .inProgress: return "In progress"
        case .ready: return "Ready"
        case .pickedUp: return "Picked up"
        }
    }
}

struct Profile: Codable, Identifiable, Hashable {
    let id: UUID
    var role: Role
    var fullName: String
    var phone: String?
    var email: String?
    var memberSince: Date
}

struct Court: Codable, Identifiable, Hashable {
    let id: UUID
    var name: String
    var address: String
}

/// Postgres `date` and `time` columns are kept as raw "yyyy-MM-dd" / "HH:mm:ss"
/// strings instead of Foundation `Date` — decoding a date-only column straight
/// into `Date` silently attaches a timezone (typically UTC midnight), which
/// can shift the calendar day by one depending on the device's timezone.
/// Comparing/formatting these as plain strings (all in the device's local
/// calendar, see `DateOnly`) sidesteps that entirely.
typealias TimeString = String
typealias DateOnly = String

/// Used for every fixed-format machine string (yyyy-MM-dd, HH:mm:ss) that
/// round-trips to/from Postgres — without pinning the locale, a device set
/// to a locale with non-Latin digits (Arabic, Persian, some Indic locales)
/// would render/parse these with native digits instead of ASCII, silently
/// breaking every date/time string comparison and DB filter in the app.
private let posixLocale = Locale(identifier: "en_US_POSIX")

extension TimeString {
    /// "17:00:00" → "5:00 PM"
    var displayTime: String {
        let parser = DateFormatter()
        parser.locale = posixLocale
        parser.dateFormat = "HH:mm:ss"
        guard let date = parser.date(from: self) else { return self }
        let formatter = DateFormatter()
        formatter.dateFormat = "h:mm a"
        return formatter.string(from: date)
    }

    var secondsSinceMidnight: TimeInterval {
        let parts = split(separator: ":").compactMap { Double($0) }
        guard parts.count >= 2 else { return 0 }
        return parts[0] * 3600 + parts[1] * 60 + (parts.count > 2 ? parts[2] : 0)
    }
}

private let dateOnlyFormatter: DateFormatter = {
    let f = DateFormatter()
    f.locale = posixLocale
    f.dateFormat = "yyyy-MM-dd"
    f.calendar = Calendar(identifier: .gregorian)
    return f
}()

extension DateOnly {
    /// Midnight, device-local timezone, of this calendar day.
    var asLocalDate: Date { dateOnlyFormatter.date(from: self) ?? Date() }

    static func from(_ date: Date) -> DateOnly { dateOnlyFormatter.string(from: date) }

    var displayDate: String {
        let out = DateFormatter()
        out.dateFormat = "EEE, MMM d"
        guard let date = dateOnlyFormatter.date(from: self) else { return self }
        return out.string(from: date)
    }
}

/// An hour the coach has manually marked unavailable (e.g. lunch break) —
/// distinct from a booking; blocking an hour doesn't create a slot/booking row.
struct BlockedHour: Codable, Identifiable, Hashable {
    let id: UUID
    var coachId: UUID
    var date: DateOnly
    var startHour: Int
}

struct NewBlockedHour: Encodable {
    let coachId: UUID
    let date: DateOnly
    let startHour: Int
}

/// Client-side computed state for one hour of the day on the Book/Schedule
/// grids — never persisted, just derived from slots/bookings/blockedHours.
enum HourAvailability { case open, booked, blocked, past }

struct Slot: Codable, Identifiable, Hashable {
    let id: UUID
    var coachId: UUID
    /// Nullable since lessons no longer point at the coach-managed `courts`
    /// table — see `locationText`. Still required (non-null) for clinics.
    var courtId: UUID?
    var date: DateOnly
    var startTime: TimeString
    var endTime: TimeString
    var type: SlotType
    var capacity: Int
    var bookedCount: Int
    var price: Double
    var court: Court?
    var createdAt: Date?
    /// Free-form location the student typed at booking time (private
    /// lessons only — a condo court, a sports-centre court, etc., not a
    /// venue the coach controls). Null for clinics, which use `court` instead.
    var locationText: String?

    var isGroup: Bool { capacity > 1 }
    var spotsLabel: String { "\(bookedCount)/\(capacity) spots" }
    var isFull: Bool { bookedCount >= capacity }

    /// What to show on any screen displaying this slot — the coach-managed
    /// court for a clinic, or the student's free-form location for a lesson.
    var locationDisplay: String? {
        if let court { return "\(court.name) · \(court.address)" }
        return locationText
    }

    /// This slot's start, as a local wall-clock `Date` (device-local calendar day + time-of-day).
    var startDateTime: Date { date.asLocalDate.addingTimeInterval(startTime.secondsSinceMidnight) }
    /// Already started (or the whole day already passed) — shouldn't be offered for booking.
    var isPast: Bool { startDateTime < Date() }
}

struct Booking: Codable, Identifiable, Hashable {
    let id: UUID
    var studentId: UUID
    var slotId: UUID
    var status: BookingStatus
    var price: Double
    var paid: Bool
    var paidAt: Date?
    var confirmedBy: UUID?
    var createdAt: Date
    var slot: Slot?
    var student: Profile?

    var dependentId: UUID?

    /// A still-pending request can always be withdrawn. A confirmed one
    /// follows the README's 24-hour free-cancellation rule.
    var isCancellable: Bool {
        guard let slot else { return false }
        switch status {
        case .pending:
            return true
        case .confirmed:
            let start = slot.date.asLocalDate.addingTimeInterval(slot.startTime.secondsSinceMidnight)
            return Date() < start.addingTimeInterval(-24 * 3600)
        case .cancelled, .completed:
            return false
        }
    }

    /// Reschedule follows the same 24h window as cancel — see
    /// reschedule_booking's server-side check, which this mirrors for the
    /// UI. Lesson-only: clinics have a fixed roster/capacity that doesn't
    /// map onto "move to a different open hour" (see the RPC's comment).
    var isReschedulable: Bool {
        guard let slot, slot.type == .lesson else { return false }
        return isCancellable
    }
}

struct StringingJob: Codable, Identifiable, Hashable {
    let id: UUID
    var studentId: UUID
    var racket: String
    var stringType: String
    var tension: Int
    var notes: String?
    var status: StringingStatus
    var dropOffDate: DateOnly
    var readyByDate: DateOnly?
    var price: Double
    var paid: Bool
    var paidAt: Date?
    var confirmedBy: UUID?
    var createdAt: Date
    var student: Profile?
}

struct AppNotification: Codable, Identifiable, Hashable {
    let id: UUID
    var userId: UUID
    var type: NotificationType
    var title: String
    var body: String
    var bookingId: UUID?
    var read: Bool
    var createdAt: Date
}

/// A weekly repeat recipe (student, day/hour/duration/location) — materialized
/// into real `bookings` by the server-side `materialize_recurring_bookings`
/// cron job, ~14 days ahead of each occurrence. `dayOfWeek` matches
/// Postgres's `extract(dow from ...)` convention: 0 = Sunday … 6 = Saturday.
struct RecurringRule: Codable, Identifiable, Hashable {
    let id: UUID
    var studentId: UUID
    var dayOfWeek: Int
    var startHour: Int
    var numHours: Int
    var courtId: UUID?
    var locationText: String?
    var active: Bool
    var createdAt: Date
    var court: Court?

    var dayName: String {
        let symbols = Calendar(identifier: .gregorian).weekdaySymbols // ["Sunday", "Monday", ...]
        return symbols[dayOfWeek]
    }

    var locationDisplay: String? { court.map { "\($0.name) · \($0.address)" } ?? locationText }
}

struct NewRecurringRule: Encodable {
    let studentId: UUID
    let dayOfWeek: Int
    let startHour: Int
    let numHours: Int
    let locationText: String
}

/// A student waiting for a spot in a full clinic — see `join_waitlist`/
/// `_promote_from_waitlist` in supabase/migrations. Promotion creates a
/// normal 'pending' booking and removes the entry, so this table only ever
/// holds people still waiting.
struct WaitlistEntry: Codable, Identifiable, Hashable {
    let id: UUID
    var slotId: UUID
    var studentId: UUID
    var dependentId: UUID?
    var createdAt: Date
}

// MARK: - Insert payloads (only the columns a client is allowed to set)

struct NewStringingJob: Encodable {
    let studentId: UUID
    let racket: String
    let stringType: String
    let tension: Int
    let notes: String?
    let readyByDate: DateOnly?
    let price: Double
}

struct NewSlot: Encodable {
    let coachId: UUID
    let courtId: UUID
    let date: DateOnly
    let startTime: String
    let endTime: String
    let type: SlotType
    let capacity: Int
    let price: Double
}
