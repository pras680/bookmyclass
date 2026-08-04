import SwiftUI

struct CoachApprovalsView: View {
    @EnvironmentObject var store: AppStore
    @State private var actioningId: UUID?

    private var pendingBookings: [Booking] {
        store.bookings.filter { $0.status == .pending }.sorted { $0.createdAt < $1.createdAt }
    }

    var body: some View {
        if pendingBookings.isEmpty {
            Card {
                Text("No pending requests.").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            }
        } else {
            VStack(spacing: DS.Space.s3) {
                ForEach(pendingBookings) { booking in
                    ApprovalCard(
                        booking: booking,
                        isBusy: actioningId == booking.id,
                        onApprove: { act(booking) { await store.approveBooking(booking) } },
                        onDecline: { act(booking) { await store.rejectBooking(booking) } }
                    )
                }
            }
        }
    }

    private func act(_ booking: Booking, _ operation: @escaping () async -> Bool) {
        actioningId = booking.id
        Task {
            _ = await operation()
            actioningId = nil
        }
    }
}

private struct ApprovalCard: View {
    let booking: Booking
    let isBusy: Bool
    let onApprove: () -> Void
    let onDecline: () -> Void

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 4) {
                Text(booking.student?.fullName ?? "A student").font(DS.Font.heading(15))
                Text(booking.slot?.type == .clinic ? "Group clinic" : "Private lesson")
                    .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                if let slot = booking.slot {
                    Text("\(slot.date.displayDate) · \(slot.startTime.displayTime)–\(slot.endTime.displayTime)")
                        .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                    if let location = slot.locationDisplay { LocationLabel(text: location) }
                }
                Text("$\(Int(booking.price))").font(DS.Font.heading(15))
            }
            HStack(spacing: DS.Space.s2) {
                SecondaryButton(title: isBusy ? "…" : "Decline", action: onDecline)
                PrimaryButton(title: isBusy ? "…" : "Approve", disabled: isBusy, action: onApprove)
            }
        }
    }
}
