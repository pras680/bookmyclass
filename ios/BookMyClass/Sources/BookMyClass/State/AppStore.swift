import Foundation
import Combine
import Supabase

/// Single source of app state, now backed by the real Supabase project
/// (schema in supabase/migrations). Screens read/write through this store
/// only — no view talks to `supabase` directly.
@MainActor
final class AppStore: ObservableObject {
    // Auth
    @Published var session: Session?
    @Published var profile: Profile?
    @Published var authErrorMessage: String?
    @Published var isAuthBusy = false
    /// Set when the app is opened via a Supabase password-recovery deep link
    /// (`AuthChangeEvent.passwordRecovery`) — while true, the app shows the
    /// "set new password" screen in front of everything else, since the
    /// session at that point is a short-lived recovery session, not a normal
    /// signed-in one.
    @Published var isPasswordRecoveryActive = false
    /// Whether a valid session exists but the local biometric check hasn't
    /// passed yet this launch/foreground — gates RootView behind BiometricGateView.
    @Published var isBiometricLocked = false
    /// Persisted per-user (keyed by user id, since the same device may sign
    /// different students in over time). Read on sign-in, written from the
    /// Face ID/Touch ID toggle in Profile/Coach Settings.
    @Published var biometricEnabled = false

    // Data
    @Published var courts: [Court] = []
    @Published var slots: [Slot] = []
    @Published var bookings: [Booking] = []
    @Published var stringingJobs: [StringingJob] = []
    @Published var studentsForCoach: [Profile] = []
    @Published var coachProfile: Profile?
    @Published var blockedHours: [BlockedHour] = []
    @Published var notifications: [AppNotification] = []
    @Published var recurringRules: [RecurringRule] = []
    @Published var waitlistEntries: [WaitlistEntry] = []

    /// Bookable window for private lessons; matches book_lesson_hours' own check.
    static let bookableHourRange = 8..<22
    static let lessonHourlyRate: Double = 80

    // UI state shared across screens
    @Published var visibleMonth: Date = Calendar.current.startOfDay(for: Date())
    @Published var selectedDate: Date = Calendar.current.startOfDay(for: Date())
    @Published var errorMessage: String?

    var isSignedIn: Bool { session != nil }
    var isCoach: Bool { profile?.role == .coach }
    /// Scoped to the signed-in user by RLS, so this alone is the right badge count for either role.
    var unreadNotificationCount: Int { notifications.filter { !$0.read }.count }

    private var authTask: Task<Void, Never>?
    private var realtimeChannel: RealtimeChannelV2?
    private var realtimeListenerTasks: [Task<Void, Never>] = []
    /// Tracks which user we last ran `onSignedIn()` for. `authStateChanges`
    /// fires on every auth event, including periodic token refreshes — not
    /// just actual sign-ins. Without this guard, a token refresh would
    /// re-run onSignedIn(), which re-subscribes Realtime and spawns a fresh
    /// set of listener Tasks without cancelling the old ones (a slow task
    /// leak causing repeated/duplicate refetches over a long session).
    private var lastSignedInUserId: UUID?

    init() {
        authTask = Task { [weak self] in
            guard let self else { return }
            for await (event, session) in supabase.auth.authStateChanges {
                self.session = session
                // A password-recovery deep link opens a short-lived recovery
                // session — route to the "set new password" screen instead
                // of treating it as a normal sign-in.
                if event == .passwordRecovery {
                    self.isPasswordRecoveryActive = true
                }
                if let session {
                    if self.lastSignedInUserId != session.user.id {
                        self.lastSignedInUserId = session.user.id
                        self.loadBiometricPreference(for: session.user.id)
                        // Recovery sessions shouldn't drop the user straight into
                        // RootView behind the biometric gate before they've set
                        // a new password.
                        self.isBiometricLocked = self.biometricEnabled && !self.isPasswordRecoveryActive
                        await self.onSignedIn()
                    }
                } else {
                    self.lastSignedInUserId = nil
                    self.clearData()
                }
            }
        }
    }

    deinit {
        authTask?.cancel()
    }

    private func onSignedIn() async {
        await fetchProfile()
        await fetchCourts()
        await fetchSlots(for: visibleMonth)
        await fetchBookings()
        await fetchStringingJobs()
        await fetchBlockedHours(for: visibleMonth)
        await fetchNotifications()
        await fetchCoachProfile()
        await fetchRecurringRules()
        await fetchWaitlistEntries()
        if isCoach { await fetchStudentsForCoach() }
        await subscribeRealtime()
    }

    private func clearData() {
        profile = nil
        courts = []; slots = []; bookings = []; stringingJobs = []; studentsForCoach = []
        blockedHours = []; notifications = []; recurringRules = []; waitlistEntries = []
        realtimeListenerTasks.forEach { $0.cancel() }
        realtimeListenerTasks = []
        let channel = realtimeChannel
        Task { await channel?.unsubscribe() }
        realtimeChannel = nil
    }

    /// Call when a tab/screen appears — cheap safety net alongside Realtime
    /// in case a change event is missed (e.g. app was backgrounded).
    func refreshAll() async {
        await fetchSlots(for: visibleMonth)
        await fetchBookings()
        await fetchStringingJobs()
        await fetchBlockedHours(for: visibleMonth)
        await fetchNotifications()
        await fetchRecurringRules()
        await fetchWaitlistEntries()
        if isCoach { await fetchStudentsForCoach() }
    }

    // MARK: - Auth

    func signUp(email: String, password: String, fullName: String, phone: String) async {
        isAuthBusy = true; authErrorMessage = nil
        defer { isAuthBusy = false }
        do {
            try await supabase.auth.signUp(
                email: email,
                password: password,
                data: [
                    "role": .string("student"),
                    "full_name": .string(fullName),
                    "phone": .string(phone),
                ]
            )
        } catch {
            authErrorMessage = error.localizedDescription
        }
    }

    func signIn(email: String, password: String) async {
        isAuthBusy = true; authErrorMessage = nil
        defer { isAuthBusy = false }
        do {
            try await supabase.auth.signIn(email: email, password: password)
        } catch {
            authErrorMessage = error.localizedDescription
        }
    }

    func signOut() async {
        try? await supabase.auth.signOut()
    }

    /// Supabase's reset flow is enumeration-safe by default (it doesn't
    /// reveal whether the email exists) — the UI must not add anything that
    /// leaks that, e.g. a different message for "email not found."
    @discardableResult
    func resetPassword(email: String) async -> Bool {
        isAuthBusy = true; authErrorMessage = nil
        defer { isAuthBusy = false }
        do {
            try await supabase.auth.resetPasswordForEmail(email, redirectTo: AppDeepLink.passwordReset)
            return true
        } catch {
            authErrorMessage = error.localizedDescription
            return false
        }
    }

    /// Called from the "set new password" screen while `isPasswordRecoveryActive`
    /// is true (a recovery session established via `session(from:)` in App.swift).
    @discardableResult
    func updatePassword(newPassword: String) async -> Bool {
        isAuthBusy = true; authErrorMessage = nil
        defer { isAuthBusy = false }
        do {
            try await supabase.auth.update(user: UserAttributes(password: newPassword))
            isPasswordRecoveryActive = false
            return true
        } catch {
            authErrorMessage = error.localizedDescription
            return false
        }
    }

    // MARK: - Biometric lock

    private func biometricDefaultsKey(for userId: UUID) -> String { "biometricEnabled.\(userId.uuidString)" }

    private func loadBiometricPreference(for userId: UUID) {
        biometricEnabled = UserDefaults.standard.bool(forKey: biometricDefaultsKey(for: userId))
    }

    func setBiometricEnabled(_ enabled: Bool) {
        biometricEnabled = enabled
        if let userId = session?.user.id {
            UserDefaults.standard.set(enabled, forKey: biometricDefaultsKey(for: userId))
        }
    }

    /// Called on scenePhase → .active. Only re-locks if the user opted in;
    /// a fresh sign-in already sets isBiometricLocked in the auth loop above.
    func relockIfNeeded() {
        if biometricEnabled, session != nil, !isPasswordRecoveryActive {
            isBiometricLocked = true
        }
    }

    func unlockBiometricGate() {
        isBiometricLocked = false
    }

    // MARK: - Push notifications

    /// Upserts so re-registering the same token (e.g. relaunch) doesn't
    /// duplicate rows — the token can also legitimately change across
    /// installs/devices, so this is additive per (user, token), not
    /// one-row-per-user.
    func registerPushToken(_ deviceToken: String) async {
        guard let userId = session?.user.id else { return }
        struct NewPushToken: Encodable { let userId: UUID; let deviceToken: String }
        do {
            try await supabase.from("push_tokens")
                .upsert(NewPushToken(userId: userId, deviceToken: deviceToken), onConflict: "user_id,device_token")
                .execute()
        } catch {
            // Non-fatal — push is additive, never a hard dependency of the
            // booking flow (in-app notifications still work without it).
        }
    }

    // MARK: - Fetching

    func fetchProfile() async {
        guard let userId = session?.user.id else { return }
        do {
            profile = try await supabase.from("profiles")
                .select()
                .eq("id", value: userId)
                .single()
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load profile: \(error.localizedDescription)"
        }
    }

    func fetchCourts() async {
        do {
            courts = try await supabase.from("courts").select().order("name").execute().value
        } catch {
            errorMessage = "Couldn't load courts: \(error.localizedDescription)"
        }
    }

    /// Fetches every slot in the visible month (drives the calendar).
    func fetchSlots(for month: Date) async {
        let range = Self.monthRange(containing: month)
        do {
            slots = try await supabase.from("slots")
                .select("*, court:courts(*)")
                .gte("date", value: Self.dateOnly(range.start))
                .lt("date", value: Self.dateOnly(range.end))
                .order("date")
                .order("start_time")
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load slots: \(error.localizedDescription)"
        }
    }

    func fetchBookings() async {
        do {
            // RLS restricts this to the caller's own rows unless they're the coach.
            // `bookings` has two FKs to `profiles` (student_id, confirmed_by), so the
            // embed must be qualified by constraint name or PostgREST rejects the
            // query as ambiguous (PGRST201) — this previously broke every fetch here.
            bookings = try await supabase.from("bookings")
                .select("*, slot:slots(*, court:courts(*)), student:profiles!bookings_student_id_fkey(*)")
                .order("created_at", ascending: false)
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load bookings: \(error.localizedDescription)"
        }
    }

    func fetchStringingJobs() async {
        do {
            // Same ambiguous-embed issue as fetchBookings() above — qualify by FK name.
            stringingJobs = try await supabase.from("stringing_jobs")
                .select("*, student:profiles!stringing_jobs_student_id_fkey(*)")
                .order("created_at", ascending: false)
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load stringing jobs: \(error.localizedDescription)"
        }
    }

    func fetchCoachProfile() async {
        do {
            coachProfile = try await supabase.from("profiles")
                .select()
                .eq("role", value: "coach")
                .limit(1)
                .single()
                .execute()
                .value
        } catch {
            // Fine to be empty before any coach account exists yet.
        }
    }

    func fetchBlockedHours(for month: Date) async {
        let range = Self.monthRange(containing: month)
        do {
            blockedHours = try await supabase.from("blocked_hours")
                .select()
                .gte("date", value: Self.dateOnly(range.start))
                .lt("date", value: Self.dateOnly(range.end))
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load blocked hours: \(error.localizedDescription)"
        }
    }

    func fetchNotifications() async {
        do {
            notifications = try await supabase.from("notifications")
                .select()
                .order("created_at", ascending: false)
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load notifications: \(error.localizedDescription)"
        }
    }

    /// Called when the relevant tab (Bookings for a student, Approvals for
    /// the coach) appears — clears the badge for notifications already seen.
    func markAllNotificationsRead() async {
        let unreadIds = notifications.filter { !$0.read }.map(\.id)
        guard !unreadIds.isEmpty else { return }
        do {
            try await supabase.from("notifications")
                .update(["read": true])
                .in("id", values: unreadIds)
                .execute()
            for index in notifications.indices { notifications[index].read = true }
        } catch {
            errorMessage = "Couldn't update notifications: \(error.localizedDescription)"
        }
    }

    func fetchRecurringRules() async {
        do {
            // RLS scopes this to the caller's own rules unless they're the coach.
            recurringRules = try await supabase.from("recurring_rules")
                .select("*, court:courts(*)")
                .order("created_at", ascending: false)
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load recurring bookings: \(error.localizedDescription)"
        }
    }

    func fetchWaitlistEntries() async {
        do {
            waitlistEntries = try await supabase.from("waitlist_entries")
                .select()
                .order("created_at")
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load waitlist: \(error.localizedDescription)"
        }
    }

    func fetchStudentsForCoach() async {
        do {
            studentsForCoach = try await supabase.from("profiles")
                .select()
                .eq("role", value: "student")
                .order("full_name")
                .execute()
                .value
        } catch {
            errorMessage = "Couldn't load students: \(error.localizedDescription)"
        }
    }

    // MARK: - Writes (via RPC — see supabase/migrations/…_rpc_functions.sql)

    /// Every write below returns whether it actually succeeded — callers
    /// (sheets/forms) must check this before dismissing or clearing their
    /// input, otherwise a failed write (e.g. slot filled up, network blip)
    /// silently discards what the user typed with no way to retry.
    @discardableResult
    func book(_ slot: Slot) async -> Bool {
        struct Params: Encodable { let pSlotId: UUID }
        do {
            let _: Booking = try await supabase.rpc("book_slot", params: Params(pSlotId: slot.id)).execute().value
            await fetchSlots(for: visibleMonth)
            await fetchBookings()
            return true
        } catch {
            errorMessage = "Couldn't book that slot: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func cancel(_ booking: Booking) async -> Bool {
        struct Params: Encodable { let pBookingId: UUID }
        do {
            let _: Booking = try await supabase.rpc("cancel_booking", params: Params(pBookingId: booking.id)).execute().value
            await fetchSlots(for: visibleMonth)
            await fetchBookings()
            return true
        } catch {
            errorMessage = "Couldn't cancel: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func markPaid(_ booking: Booking) async -> Bool {
        struct Params: Encodable { let pBookingId: UUID }
        do {
            let _: Booking = try await supabase.rpc("mark_booking_paid", params: Params(pBookingId: booking.id)).execute().value
            await fetchBookings()
            return true
        } catch {
            errorMessage = "Couldn't confirm payment: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func markJobPaid(_ job: StringingJob) async -> Bool {
        struct Params: Encodable { let pJobId: UUID }
        do {
            let _: StringingJob = try await supabase.rpc("mark_stringing_paid", params: Params(pJobId: job.id)).execute().value
            await fetchStringingJobs()
            return true
        } catch {
            errorMessage = "Couldn't confirm payment: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func submitStringingRequest(racket: String, string: String, tension: Int, notes: String) async -> Bool {
        guard let userId = session?.user.id else { return false }
        let job = NewStringingJob(
            studentId: userId, racket: racket, stringType: string, tension: tension,
            notes: notes.isEmpty ? nil : notes,
            readyByDate: DateOnly.from(Date().addingTimeInterval(2 * 24 * 3600)), price: 45
        )
        do {
            try await supabase.from("stringing_jobs").insert(job).execute()
            await fetchStringingJobs()
            return true
        } catch {
            errorMessage = "Couldn't submit request: \(error.localizedDescription)"
            return false
        }
    }

    /// Coach-only — creates a bookable slot on the selected calendar date.
    @discardableResult
    func addSlot(court: Court, startTime: String, endTime: String, type: SlotType, capacity: Int, price: Double) async -> Bool {
        guard let coachId = session?.user.id else { return false }
        let slot = NewSlot(
            coachId: coachId, courtId: court.id, date: DateOnly.from(selectedDate),
            startTime: startTime, endTime: endTime, type: type, capacity: capacity, price: price
        )
        do {
            try await supabase.from("slots").insert(slot).execute()
            await fetchSlots(for: visibleMonth)
            return true
        } catch {
            errorMessage = "Couldn't add slot: \(error.localizedDescription)"
            return false
        }
    }

    /// Books `numHours` contiguous hours starting at `startHour` on `date` as
    /// one private-lesson booking. Availability (existing bookings, blocked
    /// hours, capacity) is checked atomically server-side — see
    /// supabase/migrations/…_lesson_availability.sql. `locationText` is the
    /// student's own free-form location (a condo court, a sports-centre
    /// court, etc.) — private lessons happen wherever the student is, not a
    /// venue the coach controls, unlike clinics.
    @discardableResult
    func bookLessonHours(date: DateOnly, startHour: Int, numHours: Int, locationText: String) async -> Bool {
        struct Params: Encodable { let pDate: DateOnly; let pStartHour: Int; let pNumHours: Int; let pLocationText: String }
        do {
            let _: Booking = try await supabase.rpc(
                "book_lesson_hours",
                params: Params(pDate: date, pStartHour: startHour, pNumHours: numHours, pLocationText: locationText)
            ).execute().value
            await fetchSlots(for: visibleMonth)
            await fetchBookings()
            return true
        } catch {
            errorMessage = "Couldn't book that time: \(error.localizedDescription)"
            return false
        }
    }

    /// Distinct locations the student has typed before, most recent first —
    /// powers the suggestion chips on Book, derived from already-loaded
    /// bookings rather than a separate query.
    var pastLocationSuggestions: [String] {
        var seen = Set<String>()
        var ordered: [String] = []
        for booking in bookings.sorted(by: { $0.createdAt > $1.createdAt }) {
            guard let text = booking.slot?.locationText, !text.isEmpty, !seen.contains(text) else { continue }
            seen.insert(text)
            ordered.append(text)
            if ordered.count >= 8 { break }
        }
        return ordered
    }

    /// Moves a lesson booking to a new time (and lets the student adjust the
    /// location) — server-side this cancels the old slot claim and creates a
    /// fresh 'pending' booking (see reschedule_booking), so the coach
    /// re-reviews the new time.
    @discardableResult
    func rescheduleBooking(_ booking: Booking, date: DateOnly, startHour: Int, numHours: Int, locationText: String) async -> Bool {
        struct Params: Encodable { let pBookingId: UUID; let pDate: DateOnly; let pStartHour: Int; let pNumHours: Int; let pLocationText: String }
        do {
            let _: Booking = try await supabase.rpc(
                "reschedule_booking",
                params: Params(pBookingId: booking.id, pDate: date, pStartHour: startHour, pNumHours: numHours, pLocationText: locationText)
            ).execute().value
            await fetchSlots(for: visibleMonth)
            await fetchBookings()
            return true
        } catch {
            errorMessage = "Couldn't reschedule: \(error.localizedDescription)"
            return false
        }
    }

    /// Inserted directly (not an RPC) — recurring_rules' RLS already permits
    /// a student to insert/delete their own rows. `materialize_recurring_bookings`
    /// (a daily Supabase cron job) turns this into real bookings ~14 days ahead.
    @discardableResult
    func createRecurringRule(dayOfWeek: Int, startHour: Int, numHours: Int, locationText: String) async -> Bool {
        guard let userId = session?.user.id else { return false }
        let rule = NewRecurringRule(studentId: userId, dayOfWeek: dayOfWeek, startHour: startHour, numHours: numHours, locationText: locationText)
        do {
            try await supabase.from("recurring_rules").insert(rule).execute()
            await fetchRecurringRules()
            return true
        } catch {
            errorMessage = "Couldn't set up the weekly booking: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func cancelRecurringRule(_ rule: RecurringRule) async -> Bool {
        do {
            try await supabase.from("recurring_rules").delete().eq("id", value: rule.id).execute()
            await fetchRecurringRules()
            return true
        } catch {
            errorMessage = "Couldn't cancel the weekly booking: \(error.localizedDescription)"
            return false
        }
    }

    /// Only valid for a full clinic slot — the server checks this too
    /// (join_waitlist raises if the slot still has open spots).
    @discardableResult
    func joinWaitlist(_ slot: Slot) async -> Bool {
        struct Params: Encodable { let pSlotId: UUID }
        do {
            let _: WaitlistEntry = try await supabase.rpc("join_waitlist", params: Params(pSlotId: slot.id)).execute().value
            await fetchWaitlistEntries()
            return true
        } catch {
            errorMessage = "Couldn't join the waitlist: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func leaveWaitlist(_ entry: WaitlistEntry) async -> Bool {
        do {
            try await supabase.from("waitlist_entries").delete().eq("id", value: entry.id).execute()
            await fetchWaitlistEntries()
            return true
        } catch {
            errorMessage = "Couldn't leave the waitlist: \(error.localizedDescription)"
            return false
        }
    }

    /// Coach-only — marks an hour unavailable without creating a booking.
    @discardableResult
    func blockHour(date: DateOnly, hour: Int) async -> Bool {
        guard let coachId = session?.user.id else { return false }
        do {
            try await supabase.from("blocked_hours")
                .insert(NewBlockedHour(coachId: coachId, date: date, startHour: hour))
                .execute()
            await fetchBlockedHours(for: visibleMonth)
            return true
        } catch {
            errorMessage = "Couldn't block that hour: \(error.localizedDescription)"
            return false
        }
    }

    /// Blocks every bookable hour (see `bookableHourRange`) across all given
    /// dates in one batch — "block a whole day" (or several at once)
    /// instead of tapping each of the ~14 hours individually. Upserts with
    /// `ignoreDuplicates` so re-blocking a day that's already partially
    /// blocked doesn't fail on the hours that are already blocked rows.
    @discardableResult
    func blockDays(_ dates: [DateOnly]) async -> Bool {
        guard let coachId = session?.user.id, !dates.isEmpty else { return false }
        let rows = dates.flatMap { date in
            Self.bookableHourRange.map { hour in NewBlockedHour(coachId: coachId, date: date, startHour: hour) }
        }
        do {
            try await supabase.from("blocked_hours")
                .upsert(rows, onConflict: "coach_id,date,start_hour", ignoreDuplicates: true)
                .execute()
            await fetchBlockedHours(for: visibleMonth)
            return true
        } catch {
            errorMessage = "Couldn't block those days: \(error.localizedDescription)"
            return false
        }
    }

    /// The bulk counterpart to `blockDays` — clears every blocked hour (not
    /// just some) across all given dates in one request, so "Unblock days"
    /// fully reopens a day regardless of how it got blocked (in bulk or one
    /// hour at a time).
    @discardableResult
    func unblockDays(_ dates: [DateOnly]) async -> Bool {
        guard let coachId = session?.user.id, !dates.isEmpty else { return false }
        do {
            try await supabase.from("blocked_hours")
                .delete()
                .eq("coach_id", value: coachId)
                .in("date", values: dates)
                .execute()
            await fetchBlockedHours(for: visibleMonth)
            return true
        } catch {
            errorMessage = "Couldn't unblock those days: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func unblockHour(_ blocked: BlockedHour) async -> Bool {
        do {
            try await supabase.from("blocked_hours").delete().eq("id", value: blocked.id).execute()
            await fetchBlockedHours(for: visibleMonth)
            return true
        } catch {
            errorMessage = "Couldn't unblock that hour: \(error.localizedDescription)"
            return false
        }
    }

    /// Open/booked/blocked/past for one hour on one day — the single source
    /// of truth both Book (student) and Schedule (coach) render from.
    func hourAvailability(date: DateOnly, hour: Int) -> HourAvailability {
        let candidateStart = date.asLocalDate.addingTimeInterval(TimeInterval(hour) * 3600)
        if candidateStart < Date() { return .past }

        // A pending request already reserved this hour server-side (book_lesson_hours
        // increments booked_count immediately), so it must show as unavailable here too.
        let bookedHere = bookings.contains { booking in
            guard booking.status == .pending || booking.status == .confirmed,
                  let slot = booking.slot, slot.type == .lesson, slot.date == date else { return false }
            let slotStartHour = Int(slot.startTime.secondsSinceMidnight / 3600)
            let slotEndHour = Int(slot.endTime.secondsSinceMidnight / 3600)
            return hour >= slotStartHour && hour < slotEndHour
        }
        if bookedHere { return .booked }

        if blockedHours.contains(where: { $0.date == date && $0.startHour == hour }) { return .blocked }
        return .open
    }

    // MARK: - Coach approval

    @discardableResult
    func approveBooking(_ booking: Booking) async -> Bool {
        struct Params: Encodable { let pBookingId: UUID }
        do {
            let _: Booking = try await supabase.rpc("approve_booking", params: Params(pBookingId: booking.id)).execute().value
            await fetchBookings()
            return true
        } catch {
            errorMessage = "Couldn't approve booking: \(error.localizedDescription)"
            return false
        }
    }

    @discardableResult
    func rejectBooking(_ booking: Booking) async -> Bool {
        struct Params: Encodable { let pBookingId: UUID }
        do {
            let _: Booking = try await supabase.rpc("reject_booking", params: Params(pBookingId: booking.id)).execute().value
            await fetchSlots(for: visibleMonth)
            await fetchBookings()
            return true
        } catch {
            errorMessage = "Couldn't decline booking: \(error.localizedDescription)"
            return false
        }
    }

    // MARK: - Realtime

    private func subscribeRealtime() async {
        realtimeListenerTasks.forEach { $0.cancel() }
        realtimeListenerTasks = []
        await realtimeChannel?.unsubscribe()

        let channel = supabase.channel("bookmyclass-changes")
        let bookingChanges = channel.postgresChange(AnyAction.self, schema: "public", table: "bookings")
        let slotChanges = channel.postgresChange(AnyAction.self, schema: "public", table: "slots")
        let jobChanges = channel.postgresChange(AnyAction.self, schema: "public", table: "stringing_jobs")
        let blockedChanges = channel.postgresChange(AnyAction.self, schema: "public", table: "blocked_hours")
        let notificationChanges = channel.postgresChange(AnyAction.self, schema: "public", table: "notifications")
        let recurringRuleChanges = channel.postgresChange(AnyAction.self, schema: "public", table: "recurring_rules")
        let waitlistChanges = channel.postgresChange(AnyAction.self, schema: "public", table: "waitlist_entries")
        await channel.subscribe()
        realtimeChannel = channel

        realtimeListenerTasks = [
            Task { [weak self] in
                for await _ in bookingChanges { await self?.fetchBookings() }
            },
            Task { [weak self] in
                for await _ in slotChanges { await self?.fetchSlots(for: self?.visibleMonth ?? Date()) }
            },
            Task { [weak self] in
                for await _ in jobChanges { await self?.fetchStringingJobs() }
            },
            Task { [weak self] in
                for await _ in blockedChanges { await self?.fetchBlockedHours(for: self?.visibleMonth ?? Date()) }
            },
            Task { [weak self] in
                for await _ in notificationChanges { await self?.fetchNotifications() }
            },
            Task { [weak self] in
                for await _ in recurringRuleChanges { await self?.fetchRecurringRules() }
            },
            Task { [weak self] in
                for await _ in waitlistChanges { await self?.fetchWaitlistEntries() }
            },
        ]
    }

    // MARK: - Derived (coach dashboard)

    var sessionsToday: Int {
        let cal = Calendar.current
        return bookings.filter { booking in
            guard booking.status == .confirmed, let date = booking.slot?.date else { return false }
            return cal.isDateInToday(date.asLocalDate)
        }.count
    }

    var revenueThisWeek: Double {
        let cal = Calendar.current
        guard let weekAgo = cal.date(byAdding: .day, value: -7, to: Date()) else { return 0 }
        return bookings.filter { $0.createdAt >= weekAgo && $0.paid }.reduce(0) { $0 + $1.price }
    }

    /// Pending requests aren't a commitment yet, so they don't count as owed.
    var outstandingBalance: Double {
        bookings.filter { !$0.paid && ($0.status == .confirmed || $0.status == .completed) }.reduce(0) { $0 + $1.price }
            + stringingJobs.filter { !$0.paid }.reduce(0) { $0 + $1.price }
    }

    // MARK: - Date helpers

    static func monthRange(containing date: Date) -> (start: Date, end: Date) {
        let cal = Calendar.current
        let comps = cal.dateComponents([.year, .month], from: date)
        let start = cal.date(from: comps)!
        let end = cal.date(byAdding: .month, value: 1, to: start)!
        return (start, end)
    }

    static func dateOnly(_ date: Date) -> String { DateOnly.from(date) }
}
