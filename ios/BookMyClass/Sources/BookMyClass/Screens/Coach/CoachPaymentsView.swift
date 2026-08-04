import SwiftUI

struct CoachPaymentsView: View {
    @EnvironmentObject var store: AppStore
    @State private var filter: PaymentFilter = .all

    enum PaymentFilter: String, CaseIterable { case all = "All", unpaid = "Unpaid" }

    private enum Kind { case booking(Booking), job(StringingJob) }

    private struct PaymentRow: Identifiable {
        let id: UUID
        let student: String
        let item: String
        let paid: Bool
        let amount: Double
        let kind: Kind
    }

    private var rows: [PaymentRow] {
        // Pending requests aren't approved sessions yet — they belong on Approvals, not here.
        let bookingRows = store.bookings.filter { $0.status == .confirmed || $0.status == .completed }.map { booking in
            let itemLabel = [booking.slot?.type.displayName, booking.slot?.court?.name]
                .compactMap { $0 }.joined(separator: " · ")
            return PaymentRow(
                id: booking.id, student: booking.student?.fullName ?? "—",
                item: itemLabel.isEmpty ? "Session" : itemLabel,
                paid: booking.paid, amount: booking.price, kind: .booking(booking)
            )
        }
        let jobRows = store.stringingJobs.map { job in
            PaymentRow(
                id: job.id, student: job.student?.fullName ?? "—",
                item: "Stringing · \(job.racket)", paid: job.paid, amount: job.price, kind: .job(job)
            )
        }
        let all = bookingRows + jobRows
        return filter == .all ? all : all.filter { !$0.paid }
    }

    var body: some View {
        SegmentedControl(options: PaymentFilter.allCases.map { ($0, $0.rawValue) }, selection: $filter)

        VStack(spacing: 0) {
            HStack {
                Text("Student").font(DS.Font.body(11, weight: .semibold)).frame(maxWidth: .infinity, alignment: .leading)
                Text("Item").font(DS.Font.body(11, weight: .semibold)).frame(maxWidth: .infinity, alignment: .leading)
                Text("Status").font(DS.Font.body(11, weight: .semibold))
            }
            .foregroundStyle(DS.Color.textMuted)
            .padding(.vertical, DS.Space.s2)
            Rectangle().fill(DS.Color.divider).frame(height: 2)

            if rows.isEmpty {
                Text("Nothing to show.").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted).padding(.vertical, DS.Space.s3)
            }

            ForEach(rows) { row in
                HStack {
                    Text(row.student).font(DS.Font.body(13)).frame(maxWidth: .infinity, alignment: .leading)
                    Text(row.item).font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted).frame(maxWidth: .infinity, alignment: .leading)
                    if row.paid {
                        Tag(text: "Paid", style: .neutral)
                    } else {
                        Button {
                            Task {
                                switch row.kind {
                                case .booking(let booking): await store.markPaid(booking)
                                case .job(let job): await store.markJobPaid(job)
                                }
                            }
                        } label: {
                            Tag(text: "Mark Paid", style: .outline)
                        }
                    }
                }
                .padding(.vertical, DS.Space.s2)
                Rectangle().fill(DS.Color.divider).frame(height: 1)
            }
        }

        Card {
            Text("Your PayNow QR").font(DS.Font.heading(14))
            PayNowQRCodeView().frame(width: 100, height: 100)
            Text("Shown to students at checkout — amount isn't encoded, students enter it themselves")
                .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
        }
    }
}
