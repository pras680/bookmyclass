import SwiftUI

private enum BookFilter: String, CaseIterable { case lesson = "Lesson", stringing = "Stringing", clinic = "Clinic" }

struct BookView: View {
    @EnvironmentObject var store: AppStore
    @State private var filter: BookFilter = .lesson
    /// The in-progress hour selection for a lesson — cleared whenever the
    /// selected calendar day changes so a stale selection can't be booked
    /// against a different day.
    @State private var selectedHours: Set<Int> = []
    @State private var isSubmitting = false
    @State private var showSubmittedAlert = false
    @State private var makeItWeekly = false
    @State private var locationText = ""

    private var selectedDay: DateOnly { DateOnly.from(store.selectedDate) }

    private var clinicSlotsForSelectedDay: [Slot] {
        store.slots.filter { $0.date == selectedDay && $0.type == .clinic }
    }

    private var markedDates: Set<Date> {
        Set(store.slots.map { $0.date.asLocalDate })
    }

    var body: some View {
        Group {
            SegmentedControl(
                options: BookFilter.allCases.map { ($0, $0.rawValue) },
                selection: $filter
            )

            Card {
                MonthCalendarView(visibleMonth: $store.visibleMonth, selectedDate: $store.selectedDate, markedDates: markedDates)
            }
            .onChange(of: store.visibleMonth) { _, newMonth in
                Task {
                    await store.fetchSlots(for: newMonth)
                    await store.fetchBlockedHours(for: newMonth)
                }
            }
            .onChange(of: store.selectedDate) { _, _ in
                selectedHours = []
            }

            switch filter {
            case .lesson: lessonContent
            case .clinic: clinicContent
            case .stringing:
                Card {
                    Text("Racket stringing doesn't use time slots.").font(DS.Font.body(13))
                    Text("Head to the Stringing tab to submit a request.").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                }
            }
        }
        .alert("Booking request sent", isPresented: $showSubmittedAlert) {
            Button("OK") {}
        } message: {
            Text("Your coach will review it and you'll be notified once it's confirmed.")
        }
    }

    // MARK: - Lesson: computed availability, contiguous multi-hour select

    @ViewBuilder private var lessonContent: some View {
        Card {
            Text("Tap one or more hours — they must be back-to-back.")
                .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 4)
            LazyVGrid(columns: columns, spacing: 6) {
                ForEach(Array(AppStore.bookableHourRange), id: \.self) { hour in
                    hourButton(hour)
                }
            }
        }

        if !selectedHours.isEmpty {
            let sortedHours = selectedHours.sorted()
            let numHours = sortedHours.count
            let totalPrice = Double(numHours) * AppStore.lessonHourlyRate
            Card {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(numHours) hour\(numHours == 1 ? "" : "s") selected").font(DS.Font.heading(15))
                        Text("\(hourLabel(sortedHours.first!)) – \(hourLabel(sortedHours.last! + 1))")
                            .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                    }
                    Spacer()
                    Text("$\(Int(totalPrice))").font(DS.Font.heading(15))
                }

                LocationField(text: $locationText, suggestions: store.pastLocationSuggestions)

                Button {
                    makeItWeekly.toggle()
                } label: {
                    HStack(spacing: 6) {
                        Text(makeItWeekly ? "☑" : "☐").font(DS.Font.body(14))
                        Text("Make it weekly — repeat this time every week").font(DS.Font.body(12))
                    }
                }
                .foregroundStyle(DS.Color.text)

                let trimmedLocation = locationText.trimmingCharacters(in: .whitespacesAndNewlines)
                PrimaryButton(
                    title: isSubmitting ? "Submitting…" : "Confirm Booking",
                    disabled: isSubmitting || trimmedLocation.isEmpty
                ) {
                    isSubmitting = true
                    Task {
                        let success = await store.bookLessonHours(
                            date: selectedDay, startHour: sortedHours.first!, numHours: numHours, locationText: trimmedLocation
                        )
                        if success && makeItWeekly {
                            let dayOfWeek = Calendar.current.component(.weekday, from: store.selectedDate) - 1
                            await store.createRecurringRule(
                                dayOfWeek: dayOfWeek, startHour: sortedHours.first!, numHours: numHours, locationText: trimmedLocation
                            )
                        }
                        isSubmitting = false
                        if success {
                            // Full reset back to the landing state of this tab —
                            // selection, weekly toggle, and location all clear
                            // once the request is confirmed submitted.
                            selectedHours = []
                            makeItWeekly = false
                            locationText = ""
                            showSubmittedAlert = true
                        }
                    }
                }
            }
        }
    }

    private func hourLabel(_ hour: Int) -> String {
        String(format: "%02d:00:00", hour == 24 ? 0 : hour).displayTime
    }

    private func hourButton(_ hour: Int) -> some View {
        let availability = store.hourAvailability(date: selectedDay, hour: hour)
        let isSelected = selectedHours.contains(hour)
        return Button {
            toggle(hour)
        } label: {
            Text(hourLabel(hour))
                .font(DS.Font.body(12))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
        }
        .foregroundStyle(labelColor(availability, isSelected: isSelected))
        .background(backgroundColor(availability, isSelected: isSelected))
        .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        .disabled(availability != .open)
    }

    private func labelColor(_ availability: HourAvailability, isSelected: Bool) -> Color {
        if availability != .open { return DS.Color.textMuted.opacity(0.5) }
        return isSelected ? DS.Color.bg : DS.Color.text
    }

    private func backgroundColor(_ availability: HourAvailability, isSelected: Bool) -> Color {
        switch availability {
        case .open: return isSelected ? DS.Color.neutral900 : DS.Color.surface
        case .booked: return DS.Color.accent100
        case .blocked: return DS.Color.neutral100
        case .past: return DS.Color.surface.opacity(0.5)
        }
    }

    /// Keeps the selection a single contiguous block: extending only works
    /// from either edge, and tapping a middle hour of the current selection
    /// restarts the selection at just that hour rather than leaving a gap.
    private func toggle(_ hour: Int) {
        if selectedHours.contains(hour) {
            if hour == selectedHours.min() || hour == selectedHours.max() {
                selectedHours.remove(hour)
            } else {
                selectedHours = [hour]
            }
            return
        }
        guard let lo = selectedHours.min(), let hi = selectedHours.max() else {
            selectedHours = [hour]
            return
        }
        selectedHours = (hour == lo - 1 || hour == hi + 1) ? selectedHours.union([hour]) : [hour]
    }

    // MARK: - Clinic: existing pre-created slot flow

    @ViewBuilder private var clinicContent: some View {
        VStack(spacing: DS.Space.s3) {
            if clinicSlotsForSelectedDay.isEmpty {
                Text("No open clinics on \(selectedDay.displayDate).")
                    .font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            }
            ForEach(clinicSlotsForSelectedDay) { slot in
                SlotCard(
                    slot: slot,
                    isSubmitting: isSubmitting,
                    waitlistEntry: store.waitlistEntries.first { $0.slotId == slot.id },
                    onBook: {
                        isSubmitting = true
                        Task {
                            let success = await store.book(slot)
                            isSubmitting = false
                            if success { showSubmittedAlert = true }
                        }
                    },
                    onJoinWaitlist: {
                        isSubmitting = true
                        Task {
                            await store.joinWaitlist(slot)
                            isSubmitting = false
                        }
                    },
                    onLeaveWaitlist: { entry in
                        isSubmitting = true
                        Task {
                            await store.leaveWaitlist(entry)
                            isSubmitting = false
                        }
                    }
                )
            }
        }
    }
}

struct SlotCard: View {
    let slot: Slot
    var isSubmitting: Bool = false
    /// Non-nil if the current student already has a waitlist spot for this
    /// (full) clinic — join_waitlist only makes sense for clinics, never
    /// private lessons (SlotCard is only ever shown for clinic slots today).
    var waitlistEntry: WaitlistEntry? = nil
    let onBook: () -> Void
    var onJoinWaitlist: (() -> Void)? = nil
    var onLeaveWaitlist: ((WaitlistEntry) -> Void)? = nil

    var body: some View {
        Card {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(slot.startTime.displayTime) – \(slot.endTime.displayTime)").font(DS.Font.heading(15))
                    Text(slot.type == .clinic ? "Group clinic" : "Private lesson")
                        .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                    if let location = slot.locationDisplay { LocationLabel(text: location) }
                    if slot.isGroup {
                        Tag(text: slot.spotsLabel, style: .accent)
                    }
                    if slot.isPast {
                        Tag(text: "Past", style: .neutral)
                    }
                    if waitlistEntry != nil {
                        Tag(text: "You're on the waitlist", style: .outline)
                    }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: DS.Space.s2) {
                    Text("$\(Int(slot.price))").font(DS.Font.heading(15))
                    if slot.isFull && !slot.isPast, let entry = waitlistEntry, let onLeaveWaitlist {
                        SecondaryButton(title: isSubmitting ? "…" : "Leave Waitlist") { onLeaveWaitlist(entry) }
                            .fixedSize()
                    } else if slot.isFull && !slot.isPast, let onJoinWaitlist {
                        SecondaryButton(title: isSubmitting ? "…" : "Join Waitlist", action: onJoinWaitlist)
                            .fixedSize()
                    } else {
                        PrimaryButton(
                            title: isSubmitting ? "Submitting…" : (slot.isGroup ? "Join" : "Book"),
                            disabled: slot.isFull || slot.isPast || isSubmitting,
                            action: onBook
                        )
                        .fixedSize()
                    }
                }
            }
        }
    }
}
