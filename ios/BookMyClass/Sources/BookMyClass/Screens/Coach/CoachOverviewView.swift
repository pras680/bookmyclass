import SwiftUI

struct CoachOverviewView: View {
    @EnvironmentObject var store: AppStore

    private var recentActivity: [String] {
        let bookingLines = store.bookings.prefix(5).map { booking -> (Date, String) in
            let name = booking.student?.fullName ?? "A student"
            let what = booking.slot?.type == .clinic ? "a Group clinic" : "a Private lesson"
            let location = booking.slot?.locationDisplay.map { " at \($0)" } ?? ""
            return (booking.createdAt, "\(name) booked \(what)\(location)")
        }
        let jobLines = store.stringingJobs.prefix(5).map { job -> (Date, String) in
            let name = job.student?.fullName ?? "A student"
            return (job.createdAt, "\(name) requested stringing: \(job.racket)")
        }
        return (bookingLines + jobLines).sorted { $0.0 > $1.0 }.prefix(5).map { $0.1 }
    }

    private var quote: QuoteOfTheDay.Quote { QuoteOfTheDay.today }

    private var firstName: String {
        (store.profile?.fullName ?? "Coach").split(separator: " ").first.map(String.init) ?? "Coach"
    }

    /// Greeting copy + emoji swap through the day so the hero banner isn't
    /// static — a small, cheap way to make the app feel alive rather than
    /// like a fixed dashboard screenshot.
    private var greeting: (text: String, emoji: String) {
        switch Calendar.current.component(.hour, from: Date()) {
        case 5..<12: return ("Good morning", "☀️")
        case 12..<17: return ("Good afternoon", "🌤️")
        case 17..<21: return ("Good evening", "🌇")
        default: return ("Working late", "🌙")
        }
    }

    private var summaryLine: String {
        switch store.sessionsToday {
        case 0: return "No sessions today — a good day to plan ahead."
        case 1: return "You've got 1 session today."
        default: return "You've got \(store.sessionsToday) sessions today."
        }
    }

    var body: some View {
        heroBanner

        HStack(spacing: DS.Space.s2) {
            statCard(label: "Sessions today", value: "\(store.sessionsToday)", style: .filled)
            statCard(label: "Revenue this week", value: "$\(Int(store.revenueThisWeek))", style: .dark)
            statCard(label: "Outstanding", value: "$\(Int(store.outstandingBalance))", style: .tinted)
        }

        Card {
            HStack(alignment: .top, spacing: DS.Space.s3) {
                Text("❝").font(.system(size: 30, weight: .heavy)).foregroundStyle(DS.Color.accent2)
                VStack(alignment: .leading, spacing: 4) {
                    Text("QUOTE OF THE DAY").font(DS.Font.body(10, weight: .semibold)).tracking(1).foregroundStyle(DS.Color.textMuted)
                    Text(quote.text).font(DS.Font.body(14)).italic()
                    if let author = quote.author {
                        Text("— \(author)").font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
                    }
                }
            }
        }
        .overlay(Rectangle().fill(DS.Color.accent2).frame(width: 4), alignment: .leading)

        SGSportsNewsScroll()

        SectionKicker(text: "Today's schedule")
        VStack(spacing: DS.Space.s3) {
            let todays = store.bookings.filter {
                $0.status == .confirmed && ($0.slot.map { Calendar.current.isDateInToday($0.date.asLocalDate) } ?? false)
            }
            if todays.isEmpty {
                Card {
                    Text("🎾 Nothing on the books today — enjoy the downtime.")
                        .font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
                }
            }
            ForEach(todays) { booking in
                Card {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(booking.slot?.type == .clinic ? "Group clinic" : "Private lesson").font(DS.Font.heading(14))
                            if let slot = booking.slot {
                                Text("\(slot.startTime.displayTime)–\(slot.endTime.displayTime)").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                                if let location = slot.locationDisplay { LocationLabel(text: location) }
                            }
                            if let studentName = booking.student?.fullName {
                                Text(studentName).font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                            }
                        }
                        Spacer()
                        Tag(text: "Confirmed", style: .accent)
                    }
                }
            }
        }

        SectionKicker(text: "Recent activity")
        Card {
            if recentActivity.isEmpty {
                Text("Nothing yet.").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            }
            ForEach(recentActivity, id: \.self) { line in
                Text(line).font(DS.Font.body(12))
            }
        }
    }

    /// Bleeds past the screen's usual 16pt side padding (negative horizontal
    /// padding) so it reads as a real banner, not just another card.
    private var heroBanner: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(greeting.text), \(firstName)").font(DS.Font.heading(22)).foregroundStyle(DS.Color.bg)
                    Text(summaryLine).font(DS.Font.body(13)).foregroundStyle(DS.Color.bg.opacity(0.85))
                }
                Spacer()
                Text(greeting.emoji).font(.system(size: 30))
            }
        }
        .padding(DS.Space.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(DS.Color.accent)
        .padding(.horizontal, -DS.Space.s4)
    }

    private enum StatStyle { case filled, dark, tinted }

    private func statCard(label: String, value: String, style: StatStyle) -> some View {
        let (bg, fg, mutedFg): (Color, Color, Color) = {
            switch style {
            case .filled: return (DS.Color.accent, DS.Color.bg, DS.Color.bg.opacity(0.8))
            case .dark: return (DS.Color.neutral900, DS.Color.bg, DS.Color.bg.opacity(0.65))
            case .tinted: return (DS.Color.accent2_100, DS.Color.accent2_800, DS.Color.accent2_800.opacity(0.75))
            }
        }()
        return VStack(alignment: .leading, spacing: DS.Space.s2) {
            Text(value).font(DS.Font.heading(20)).foregroundStyle(fg)
            Text(label).font(DS.Font.body(11)).foregroundStyle(mutedFg)
        }
        .padding(DS.Space.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(bg)
    }
}
