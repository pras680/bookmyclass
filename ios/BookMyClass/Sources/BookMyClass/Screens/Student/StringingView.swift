import SwiftUI

struct StringingView: View {
    @EnvironmentObject var store: AppStore
    @State private var showingNewRequest = false

    var body: some View {
        if showingNewRequest {
            StringingNewRequestView(onDone: { showingNewRequest = false })
        } else {
            list
        }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: DS.Space.s4) {
            VStack(spacing: DS.Space.s3) {
                if store.stringingJobs.isEmpty {
                    Text("No stringing jobs yet.").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
                }
                ForEach(store.stringingJobs) { job in
                    StringingJobCard(job: job)
                }
            }
            SecondaryButton(title: "New Stringing Request") { showingNewRequest = true }
        }
    }
}

struct StringingJobCard: View {
    let job: StringingJob

    var body: some View {
        Card {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(job.racket).font(DS.Font.heading(15))
                    Text("\(job.stringType) · \(job.tension) lbs").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                    Text("Drop-off \(job.dropOffDate.displayDate)" + (job.readyByDate.map { " · Ready by \($0.displayDate)" } ?? ""))
                        .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: DS.Space.s2) {
                    Text("$\(Int(job.price))").font(DS.Font.heading(15))
                    Tag(text: job.status.displayName, style: statusStyle)
                    Tag(text: job.paid ? "Paid" : "Unpaid", style: job.paid ? .neutral : .outline)
                }
            }
        }
    }

    private var statusStyle: TagStyle {
        switch job.status {
        case .queued: return .neutral
        case .inProgress: return .accent2
        case .ready, .pickedUp: return .accent
        }
    }
}
