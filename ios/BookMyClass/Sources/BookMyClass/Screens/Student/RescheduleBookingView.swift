import SwiftUI

/// Reuses the same contiguous-hour-picker interaction as BookView's lesson
/// flow, against the same shared `store.visibleMonth`/`selectedDate` state
/// (this app has no precedent for sheet-local calendar state, and since this
/// is a modal, there's no risk of it fighting with the Book tab's own
/// calendar while open).
struct RescheduleBookingView: View {
    @EnvironmentObject var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let booking: Booking

    @State private var selectedHours: Set<Int> = []
    @State private var isSubmitting = false
    @State private var locationText: String

    init(booking: Booking) {
        self.booking = booking
        _locationText = State(initialValue: booking.slot?.locationText ?? "")
    }

    private var selectedDay: DateOnly { DateOnly.from(store.selectedDate) }
    private var markedDates: Set<Date> { Set(store.slots.map { $0.date.asLocalDate }) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: DS.Space.s4) {
                    if let slot = booking.slot {
                        Card {
                            Text("Currently booked").font(DS.Font.body(11, weight: .semibold)).foregroundStyle(DS.Color.textMuted)
                            Text("\(slot.date.displayDate) · \(slot.startTime.displayTime)–\(slot.endTime.displayTime)")
                                .font(DS.Font.heading(15))
                            if let location = slot.locationDisplay { LocationLabel(text: location) }
                        }
                    }

                    Card {
                        MonthCalendarView(visibleMonth: $store.visibleMonth, selectedDate: $store.selectedDate, markedDates: markedDates)
                    }
                    .onChange(of: store.visibleMonth) { _, newMonth in
                        Task {
                            await store.fetchSlots(for: newMonth)
                            await store.fetchBlockedHours(for: newMonth)
                        }
                    }
                    .onChange(of: store.selectedDate) { _, _ in selectedHours = [] }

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
                        LocationField(text: $locationText, suggestions: store.pastLocationSuggestions)

                        let trimmedLocation = locationText.trimmingCharacters(in: .whitespacesAndNewlines)
                        PrimaryButton(
                            title: isSubmitting ? "Rescheduling…" : "Confirm New Time",
                            disabled: isSubmitting || trimmedLocation.isEmpty
                        ) {
                            isSubmitting = true
                            Task {
                                let success = await store.rescheduleBooking(
                                    booking, date: selectedDay, startHour: sortedHours.first!, numHours: sortedHours.count,
                                    locationText: trimmedLocation
                                )
                                isSubmitting = false
                                if success { dismiss() }
                            }
                        }
                    }
                }
                .padding(DS.Space.s4)
            }
            .background(DS.Color.bg)
            .navigationTitle("Reschedule")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
    }

    private func hourButton(_ hour: Int) -> some View {
        let availability = store.hourAvailability(date: selectedDay, hour: hour)
        let isSelected = selectedHours.contains(hour)
        return Button {
            toggle(hour)
        } label: {
            Text(String(format: "%02d:00:00", hour).displayTime)
                .font(DS.Font.body(12))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
        }
        .foregroundStyle(availability != .open ? DS.Color.textMuted.opacity(0.5) : (isSelected ? DS.Color.bg : DS.Color.text))
        .background(backgroundColor(availability, isSelected: isSelected))
        .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        .disabled(availability != .open)
    }

    private func backgroundColor(_ availability: HourAvailability, isSelected: Bool) -> Color {
        switch availability {
        case .open: return isSelected ? DS.Color.neutral900 : DS.Color.surface
        case .booked: return DS.Color.accent100
        case .blocked: return DS.Color.neutral100
        case .past: return DS.Color.surface.opacity(0.5)
        }
    }

    /// Same contiguous-block-only selection rule as BookView.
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
}
