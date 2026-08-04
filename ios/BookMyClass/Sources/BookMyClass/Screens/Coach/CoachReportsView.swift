import SwiftUI

struct CoachReportsView: View {
    @EnvironmentObject var store: AppStore

    private struct WeekRevenue: Identifiable { let id = UUID(); let label: String; let amount: Double }

    /// Paid revenue for each of the last 6 weeks, computed from real bookings + stringing jobs.
    private var weeklyRevenue: [WeekRevenue] {
        let cal = Calendar.current
        let now = Date()
        return (0..<6).reversed().map { weeksAgo in
            let weekStart = cal.date(byAdding: .day, value: -7 * (weeksAgo + 1), to: now)!
            let weekEnd = cal.date(byAdding: .day, value: -7 * weeksAgo, to: now)!
            let bookingSum = store.bookings
                .filter { $0.paid && $0.createdAt >= weekStart && $0.createdAt < weekEnd }
                .reduce(0) { $0 + $1.price }
            let jobSum = store.stringingJobs
                .filter { $0.paid && $0.createdAt >= weekStart && $0.createdAt < weekEnd }
                .reduce(0) { $0 + $1.price }
            return WeekRevenue(label: "W\(6 - weeksAgo)", amount: bookingSum + jobSum)
        }
    }

    private var maxRevenue: Double { max(weeklyRevenue.map(\.amount).max() ?? 1, 1) }

    private var topStudents: [(name: String, total: Double)] {
        var totals: [UUID: Double] = [:]
        var names: [UUID: String] = [:]
        for booking in store.bookings where booking.paid {
            totals[booking.studentId, default: 0] += booking.price
            if let name = booking.student?.fullName { names[booking.studentId] = name }
        }
        for job in store.stringingJobs where job.paid {
            totals[job.studentId, default: 0] += job.price
            if let name = job.student?.fullName { names[job.studentId] = name }
        }
        return totals.map { (names[$0.key] ?? "—", $0.value) }.sorted { $0.total > $1.total }
    }

    var body: some View {
        Card {
            Text("Weekly revenue").font(DS.Font.heading(15))
            VStack(alignment: .leading, spacing: DS.Space.s2) {
                ForEach(weeklyRevenue) { entry in
                    HStack {
                        Text(entry.label).font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted).frame(width: 28, alignment: .leading)
                        GeometryReader { geo in
                            Rectangle()
                                .fill(DS.Color.accent)
                                .frame(width: geo.size.width * CGFloat(entry.amount / maxRevenue))
                        }
                        .frame(height: 14)
                        Text("$\(Int(entry.amount))").font(DS.Font.body(11)).frame(width: 48, alignment: .trailing)
                    }
                }
            }
        }

        HStack(spacing: DS.Space.s2) {
            statCard(label: "Sessions this month", value: "\(store.bookings.filter { $0.status == .confirmed || $0.status == .completed }.count)")
            statCard(label: "Active students", value: "\(store.studentsForCoach.count)")
        }

        Card {
            Text("Top students by spend").font(DS.Font.heading(15))
            if topStudents.isEmpty {
                Text("No paid sessions yet.").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            }
            ForEach(Array(topStudents.enumerated()), id: \.offset) { index, entry in
                HStack {
                    Text("\(index + 1). \(entry.name)").font(DS.Font.body(13))
                    Spacer()
                    Text("$\(Int(entry.total))").font(DS.Font.body(13, weight: .semibold))
                }
            }
        }
    }

    private func statCard(label: String, value: String) -> some View {
        Card {
            Text(value).font(DS.Font.heading(20))
            Text(label).font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
        }
        .frame(maxWidth: .infinity)
    }
}
