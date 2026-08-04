import SwiftUI

struct ProfileView: View {
    @EnvironmentObject var store: AppStore

    private var initials: String {
        (store.profile?.fullName ?? "").split(separator: " ").compactMap { $0.first }.map(String.init).joined()
    }

    private var paidTotal: Double {
        store.bookings.filter { $0.paid }.reduce(0) { $0 + $1.price }
            + store.stringingJobs.filter { $0.paid }.reduce(0) { $0 + $1.price }
    }

    var body: some View {
        HStack(spacing: DS.Space.s3) {
            Text(initials)
                .font(DS.Font.heading(20))
                .foregroundStyle(DS.Color.bg)
                .frame(width: 56, height: 56)
                .background(DS.Color.accent)
            VStack(alignment: .leading, spacing: 2) {
                Text(store.profile?.fullName ?? "").font(DS.Font.heading(18))
                Text("Member since \(memberSinceLabel)").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            }
        }

        Card {
            Text("Contact").font(DS.Font.heading(15))
            Text(store.profile?.phone ?? "—").font(DS.Font.body(13))
            Text(store.profile?.email ?? "—").font(DS.Font.body(13))
        }

        Card {
            Text("Payment history").font(DS.Font.heading(15))
            Text("Total paid: $\(Int(paidTotal))").font(DS.Font.body(13))
        }

        if !store.recurringRules.isEmpty {
            Card {
                Text("Weekly bookings").font(DS.Font.heading(15))
                ForEach(store.recurringRules) { rule in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(rule.dayName)s, \(String(format: "%02d:00:00", rule.startHour).displayTime)")
                                .font(DS.Font.body(13))
                            if let location = rule.locationDisplay {
                                LocationLabel(text: location)
                            }
                        }
                        Spacer()
                        GhostButton(title: "Cancel") { Task { await store.cancelRecurringRule(rule) } }
                    }
                }
                Text("A booking is created automatically about 2 weeks ahead of each occurrence — check Bookings for pending requests.")
                    .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
            }
        }

        SecuritySettingsCard()
    }

    private var memberSinceLabel: String {
        guard let date = store.profile?.memberSince else { return "—" }
        let f = DateFormatter(); f.dateFormat = "MMM yyyy"
        return f.string(from: date)
    }
}
