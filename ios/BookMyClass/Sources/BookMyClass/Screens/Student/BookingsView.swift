import SwiftUI

struct BookingsView: View {
    @EnvironmentObject var store: AppStore
    @State private var cancelTarget: Booking?
    @State private var payTarget: Booking?
    @State private var rescheduleTarget: Booking?

    /// "yyyy-MM-dd" + "HH:mm:ss" concatenate into a correctly-orderable
    /// string, so same-day bookings still sort by time, not just by date.
    private func sortKey(_ booking: Booking) -> String {
        guard let slot = booking.slot else { return "" }
        return slot.date + "T" + slot.startTime
    }

    private var upcoming: [Booking] {
        store.bookings.filter { $0.status == .pending || $0.status == .confirmed }
            .sorted { sortKey($0) < sortKey($1) }
    }
    private var past: [Booking] {
        store.bookings.filter { $0.status == .cancelled || $0.status == .completed }
            .sorted { sortKey($0) > sortKey($1) }
    }

    var body: some View {
        SectionKicker(text: "Upcoming")
        VStack(spacing: DS.Space.s3) {
            if upcoming.isEmpty {
                Text("No upcoming sessions.").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            }
            ForEach(upcoming) { booking in
                BookingCard(
                    booking: booking,
                    onCancel: { cancelTarget = booking },
                    onPay: { payTarget = booking },
                    onReschedule: { rescheduleTarget = booking }
                )
            }
        }

        SectionKicker(text: "Past")
        VStack(spacing: DS.Space.s3) {
            ForEach(past) { booking in
                BookingCard(booking: booking, onCancel: nil, onPay: nil, onReschedule: nil)
                    .opacity(0.55)
            }
        }
        .confirmationDialog(
            cancelTarget?.status == .pending ? "Withdraw this booking request?" : "Cancel this booking?",
            isPresented: Binding(get: { cancelTarget != nil }, set: { if !$0 { cancelTarget = nil } }),
            titleVisibility: .visible
        ) {
            Button(cancelTarget?.status == .pending ? "Withdraw request" : "Confirm cancellation", role: .destructive) {
                if let target = cancelTarget {
                    Task { await store.cancel(target) }
                }
                cancelTarget = nil
            }
            Button("Keep booking", role: .cancel) { cancelTarget = nil }
        } message: {
            Text(cancelTarget?.status == .pending
                 ? "Your coach hasn't reviewed this request yet."
                 : "This booking is outside the 24-hour window, so it can be cancelled without a fee.")
        }
        .sheet(item: $payTarget) { booking in
            PayNowInfoSheet(amount: booking.price).environmentObject(store)
        }
        .sheet(item: $rescheduleTarget) { booking in
            RescheduleBookingView(booking: booking).environmentObject(store)
        }
    }
}

struct BookingCard: View {
    let booking: Booking
    let onCancel: (() -> Void)?
    let onPay: (() -> Void)?
    let onReschedule: (() -> Void)?

    var body: some View {
        Card {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(booking.slot?.type == .clinic ? "Group clinic" : "Private lesson")
                        .font(DS.Font.heading(15))
                    if let slot = booking.slot {
                        Text("\(slot.date.displayDate) · \(slot.startTime.displayTime)–\(slot.endTime.displayTime)")
                            .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                        if let location = slot.locationDisplay { LocationLabel(text: location) }
                    }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: DS.Space.s2) {
                    Text("$\(Int(booking.price))").font(DS.Font.heading(15))
                    statusArea
                }
            }
        }
    }

    @ViewBuilder private var statusArea: some View {
        switch booking.status {
        case .pending:
            Tag(text: "Pending approval", style: .accent2)
            if booking.isReschedulable, let onReschedule {
                SecondaryButton(title: "Reschedule", action: onReschedule).fixedSize()
            }
            if let onCancel {
                SecondaryButton(title: "Withdraw", action: onCancel).fixedSize()
            }
        case .confirmed:
            if booking.slot == nil {
                Tag(text: "—", style: .neutral)
            } else {
                if !booking.paid, let onPay {
                    SecondaryButton(title: "Pay with PayNow", action: onPay).fixedSize()
                } else if booking.paid {
                    Tag(text: "Paid", style: .neutral)
                }
                if booking.isCancellable {
                    if let onReschedule, booking.isReschedulable {
                        SecondaryButton(title: "Reschedule", action: onReschedule).fixedSize()
                    }
                    if let onCancel {
                        SecondaryButton(title: "Cancel booking", action: onCancel).fixedSize()
                    }
                } else {
                    Tag(text: "Within 24h", style: .outline)
                }
            }
        case .completed:
            Tag(text: booking.paid ? "Completed · Paid" : "Completed", style: .neutral)
        case .cancelled:
            Tag(text: "Cancelled", style: .neutral)
        }
    }
}
