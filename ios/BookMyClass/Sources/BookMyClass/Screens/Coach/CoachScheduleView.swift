import SwiftUI

struct CoachScheduleView: View {
    @EnvironmentObject var store: AppStore
    @State private var showingAddClinic = false
    @State private var showingBlockDays = false

    private var selectedDay: DateOnly { DateOnly.from(store.selectedDate) }

    private var slotsForSelectedDay: [Slot] {
        store.slots.filter { $0.date == selectedDay }.sorted { $0.startTime < $1.startTime }
    }

    private var markedDates: Set<Date> {
        Set(store.slots.map { $0.date.asLocalDate })
    }

    /// True when every bookable hour (8am–9pm) on the selected day is
    /// blocked — regardless of whether that happened via bulk Block Days or
    /// one hour at a time here. Drives the quick "Unblock Day" action and
    /// hides "Add Clinic", since there's no valid hour left to schedule one.
    private var isSelectedDayFullyBlocked: Bool {
        AppStore.bookableHourRange.allSatisfy { hour in
            store.blockedHours.contains { $0.date == selectedDay && $0.startHour == hour }
        }
    }

    var body: some View {
        if showingAddClinic {
            AddClinicSlotView(onDone: { showingAddClinic = false })
        } else if showingBlockDays {
            BlockDaysView(onDone: { showingBlockDays = false })
        } else {
            Card {
                MonthCalendarView(visibleMonth: $store.visibleMonth, selectedDate: $store.selectedDate, markedDates: markedDates)
            }
            .onChange(of: store.visibleMonth) { _, newMonth in
                Task {
                    await store.fetchSlots(for: newMonth)
                    await store.fetchBlockedHours(for: newMonth)
                }
            }

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(selectedDay.displayDate).font(DS.Font.heading(15))
                    if isSelectedDayFullyBlocked {
                        Tag(text: "Day blocked", style: .accent)
                    }
                }
                Spacer()
                GhostButton(title: "Block Days") { showingBlockDays = true }
                if isSelectedDayFullyBlocked {
                    GhostButton(title: "Unblock Day") {
                        Task { await store.unblockDays([selectedDay]) }
                    }
                } else {
                    GhostButton(title: "Add Clinic") { showingAddClinic = true }
                }
            }

            SectionKicker(text: "Booked sessions")
            VStack(spacing: 0) {
                if slotsForSelectedDay.isEmpty {
                    Text("No bookings or clinics on this day yet.").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
                }
                ForEach(slotsForSelectedDay) { slot in
                    HStack(alignment: .top) {
                        Text(slot.startTime.displayTime)
                            .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                            .frame(width: 72, alignment: .leading)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(slot.type == .clinic ? "Group clinic" : "Private lesson")
                                .font(DS.Font.body(13, weight: .semibold))
                            if let location = slot.locationDisplay { LocationLabel(text: location) }
                        }
                        Spacer()
                        if slot.isFull {
                            let waiting = store.waitlistEntries.filter { $0.slotId == slot.id }.count
                            Tag(text: waiting > 0 ? "Full · \(waiting) waiting" : "Full", style: .accent)
                        } else if slot.bookedCount > 0 {
                            Tag(text: slot.spotsLabel, style: .accent2)
                        } else {
                            Tag(text: "Open", style: .neutral)
                        }
                    }
                    .padding(.vertical, DS.Space.s2)
                    Rectangle().fill(DS.Color.divider).frame(height: 1)
                }
            }

            SectionKicker(text: "Lesson hour availability")
            Card {
                Text("Tap an open hour to block it (e.g. lunch break); tap a blocked hour to reopen it. Booked hours can't be changed here.")
                    .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
                let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 4)
                LazyVGrid(columns: columns, spacing: 6) {
                    ForEach(Array(AppStore.bookableHourRange), id: \.self) { hour in
                        availabilityHourButton(hour)
                    }
                }
            }
        }
    }

    private func availabilityHourButton(_ hour: Int) -> some View {
        let availability = store.hourAvailability(date: selectedDay, hour: hour)
        return Button {
            Task {
                switch availability {
                case .open:
                    await store.blockHour(date: selectedDay, hour: hour)
                case .blocked:
                    if let blocked = store.blockedHours.first(where: { $0.date == selectedDay && $0.startHour == hour }) {
                        await store.unblockHour(blocked)
                    }
                case .booked, .past:
                    break
                }
            }
        } label: {
            Text(String(format: "%02d:00:00", hour).displayTime)
                .font(DS.Font.body(12))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
        }
        .foregroundStyle(foreground(for: availability))
        .background(background(for: availability))
        .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        .disabled(availability == .booked || availability == .past)
    }

    private func foreground(for availability: HourAvailability) -> Color {
        switch availability {
        case .open: return DS.Color.text
        case .booked, .past: return DS.Color.textMuted.opacity(0.5)
        case .blocked: return DS.Color.bg
        }
    }

    private func background(for availability: HourAvailability) -> Color {
        switch availability {
        case .open: return DS.Color.surface
        case .booked: return DS.Color.accent100
        case .blocked: return DS.Color.neutral900.opacity(0.85)
        case .past: return DS.Color.surface.opacity(0.5)
        }
    }
}

/// Clinics are still coach-scheduled explicitly (unlike private lessons,
/// which students book directly against computed hourly availability) —
/// a clinic has a capacity/spots concept a plain open/booked hour doesn't.
private struct AddClinicSlotView: View {
    @EnvironmentObject var store: AppStore
    let onDone: () -> Void

    @State private var courtId: UUID?
    @State private var startHour = 17
    @State private var durationMinutes = 90
    @State private var capacity = "6"
    @State private var price = "35"
    @State private var isSaving = false

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s4) {
            GhostButton(title: "← Back", action: onDone)
            Text("New clinic · \(DateOnly.from(store.selectedDate).displayDate)").font(DS.Font.heading(17))

            field(label: "Court") {
                Picker("Court", selection: $courtId) {
                    ForEach(store.courts) { court in
                        Text(court.name).tag(Optional(court.id))
                    }
                }
                .pickerStyle(.menu)
                .tint(DS.Color.text)
            }

            field(label: "Start time") {
                let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 4)
                LazyVGrid(columns: columns, spacing: 6) {
                    ForEach(availableHours, id: \.self) { hour in
                        hourButton(hour)
                    }
                }
            }
            field(label: "Duration") {
                Stepper(value: $durationMinutes, in: 30...180, step: 30) {
                    Text("\(durationMinutes) min").font(DS.Font.body(14))
                }
            }
            field(label: "Capacity (spots)") { styledTextField("6", text: $capacity).keyboardType(.numberPad) }
            field(label: "Price per spot ($)") { styledTextField("35", text: $price).keyboardType(.decimalPad) }

            if let blockedHour = firstBlockedHourInRange {
                Text("That time overlaps a blocked hour (\(String(format: "%02d:00:00", blockedHour).displayTime)) — pick a different start time or a shorter duration.")
                    .font(DS.Font.body(11)).foregroundStyle(DS.Color.accent)
            }

            PrimaryButton(title: isSaving ? "Saving…" : "Save Clinic", disabled: isSaving || courtId == nil || firstBlockedHourInRange != nil) {
                guard let court = store.courts.first(where: { $0.id == courtId }) else { return }
                isSaving = true
                Task {
                    let success = await store.addSlot(
                        court: court,
                        startTime: String(format: "%02d:00:00", startHour),
                        endTime: endTimeString,
                        type: .clinic,
                        capacity: Int(capacity) ?? 6,
                        price: Double(price) ?? 0
                    )
                    isSaving = false
                    if success { onDone() }
                }
            }
        }
        .onAppear {
            if courtId == nil { courtId = store.courts.first?.id }
            if isPastHour(startHour) || isBlockedHour(startHour),
               let firstAvailable = availableHours.first(where: { !isPastHour($0) && !isBlockedHour($0) }) {
                startHour = firstAvailable
            }
        }
    }

    /// Bookable window is 8 AM–9 PM.
    private var availableHours: [Int] { Array(8...21) }

    private func isPastHour(_ hour: Int) -> Bool {
        let dayStart = Calendar.current.startOfDay(for: store.selectedDate)
        let candidate = dayStart.addingTimeInterval(TimeInterval(hour) * 3600)
        return candidate < Date()
    }

    private func isBlockedHour(_ hour: Int) -> Bool {
        store.hourAvailability(date: DateOnly.from(store.selectedDate), hour: hour) == .blocked
    }

    /// The first hour (start hour through wherever the clinic's duration
    /// actually ends, which can run past a whole-hour boundary) that's
    /// blocked — nil means the whole span is clear. Checked in addition to
    /// the start-hour picker already excluding blocked hours, since a
    /// clinic's duration can still run *into* a later blocked hour even
    /// when its start hour is open.
    private var firstBlockedHourInRange: Int? {
        let endMinutesTotal = startHour * 60 + durationMinutes
        let lastHourTouched = (endMinutesTotal - 1) / 60
        guard lastHourTouched >= startHour else { return nil }
        return (startHour...lastHourTouched).first { isBlockedHour($0) }
    }

    private func hourButton(_ hour: Int) -> some View {
        let isPast = isPastHour(hour)
        let isBlocked = isBlockedHour(hour)
        let isDisabled = isPast || isBlocked
        let isSelected = hour == startHour
        return Button {
            startHour = hour
        } label: {
            Text(String(format: "%02d:00:00", hour).displayTime)
                .font(DS.Font.body(12))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
        }
        .foregroundStyle(isDisabled ? DS.Color.textMuted.opacity(0.5) : (isSelected ? DS.Color.bg : DS.Color.text))
        .background(isSelected && !isDisabled ? DS.Color.neutral900 : (isBlocked ? DS.Color.neutral100 : DS.Color.surface))
        .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        .disabled(isDisabled)
    }

    private var endTimeString: String {
        let endMinutesTotal = startHour * 60 + durationMinutes
        return String(format: "%02d:%02d:00", endMinutesTotal / 60, endMinutesTotal % 60)
    }

    private func styledTextField(_ placeholder: String, text: Binding<String>) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(DS.Color.surface)
            .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
    }

    private func field<Content: View>(label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            content()
        }
    }
}

/// Blocks or unblocks a whole day (or several at once) in one action instead
/// of tapping each of the ~14 bookable hours individually on the main
/// Schedule view — e.g. marking off a vacation, a tournament weekend, or any
/// stretch of days entirely unavailable for lessons, and reversing that just
/// as easily. Doesn't touch existing bookings either way.
private struct BlockDaysView: View {
    private enum Mode: String, CaseIterable { case block = "Block", unblock = "Unblock" }

    @EnvironmentObject var store: AppStore
    let onDone: () -> Void

    @State private var mode: Mode = .block
    @State private var visibleMonth = Calendar.current.startOfDay(for: Date())
    /// MonthCalendarView's `selectedDate` binding is required even in
    /// multi-select mode (a `@Binding` can't itself be optional) — this
    /// placeholder is never read here.
    @State private var unusedSelectedDate = Date()
    @State private var selectedDates: Set<Date> = []
    @State private var isSaving = false

    /// Days with at least one blocked hour, dotted on the calendar the same
    /// way "has slots" is elsewhere — mainly useful in Unblock mode, to see
    /// at a glance which days there's actually something to reopen.
    private var blockedDates: Set<Date> {
        Set(store.blockedHours.map { $0.date.asLocalDate })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s4) {
            GhostButton(title: "← Back", action: finish)
            Text(mode == .block ? "Block days" : "Unblock days").font(DS.Font.heading(17))

            SegmentedControl(options: Mode.allCases.map { ($0, $0.rawValue) }, selection: $mode)
                .onChange(of: mode) { _, _ in selectedDates = [] }

            Text(mode == .block
                 ? "Tap one or more days to mark them fully unavailable — blocks every bookable hour (8am–9pm) on each. Students won't be able to book lessons then; sessions already booked aren't affected."
                 : "Tap one or more days (dotted = currently has blocked hours) to fully reopen them. Sessions already booked aren't affected.")
                .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)

            Card {
                MonthCalendarView(
                    visibleMonth: $visibleMonth,
                    selectedDate: $unusedSelectedDate,
                    markedDates: blockedDates,
                    multiSelectedDates: $selectedDates
                )
            }
            .task { await store.fetchBlockedHours(for: visibleMonth) }
            .onChange(of: visibleMonth) { _, newMonth in
                Task { await store.fetchBlockedHours(for: newMonth) }
            }

            if !selectedDates.isEmpty {
                Text("\(selectedDates.count) day\(selectedDates.count == 1 ? "" : "s") selected")
                    .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            }

            PrimaryButton(
                title: buttonTitle,
                disabled: isSaving || selectedDates.isEmpty
            ) {
                isSaving = true
                Task {
                    let dates = selectedDates.map { DateOnly.from($0) }
                    let success = mode == .block ? await store.blockDays(dates) : await store.unblockDays(dates)
                    isSaving = false
                    if success { finish() }
                }
            }
        }
    }

    private var buttonTitle: String {
        if isSaving { return mode == .block ? "Blocking…" : "Unblocking…" }
        let verb = mode == .block ? "Block" : "Unblock"
        return "\(verb) \(selectedDates.count) day\(selectedDates.count == 1 ? "" : "s")"
    }

    /// Blocking/unblocking here can leave `store.blockedHours` holding data
    /// for whatever month this view's own calendar last navigated to —
    /// resync it to the main Schedule screen's month before handing back,
    /// so its hour-availability grid doesn't show stale data.
    private func finish() {
        Task { await store.fetchBlockedHours(for: store.visibleMonth) }
        onDone()
    }
}
