import SwiftUI

enum StudentTab: String, CaseIterable {
    case book = "Book", bookings = "Bookings", stringing = "Stringing", profile = "Profile"

    var systemImage: String {
        switch self {
        case .book: return "calendar"
        case .bookings: return "list.bullet"
        case .stringing: return "scissors"
        case .profile: return "person.crop.circle"
        }
    }
}

enum CoachTab: String, CaseIterable {
    case overview = "Overview", schedule = "Schedule", approvals = "Approvals", payments = "Payments", reports = "Reports", settings = "Settings"

    var systemImage: String {
        switch self {
        case .overview: return "square.grid.2x2"
        case .schedule: return "calendar"
        case .approvals: return "checkmark.circle"
        case .payments: return "dollarsign.circle"
        case .reports: return "chart.bar"
        case .settings: return "gearshape"
        }
    }
}

struct RootView: View {
    @EnvironmentObject var store: AppStore
    @State private var studentTab: StudentTab = .book
    @State private var coachTab: CoachTab = .overview

    var body: some View {
        VStack(spacing: 0) {
            topBar
            HR()
            content
                .frame(maxHeight: .infinity)
            HR()
            tabBar
        }
        .background(DS.Color.bg)
        .task {
            await store.refreshAll()
            // Requested here (post sign-in, post biometric unlock), not at
            // cold launch, so the OS permission dialog has context.
            await PushNotificationManager.shared.requestAuthorizationAndRegister()
        }
        .onChange(of: studentTab) { _, newTab in
            if newTab == .bookings { Task { await store.markAllNotificationsRead() } }
        }
        .onChange(of: coachTab) { _, newTab in
            if newTab == .approvals { Task { await store.markAllNotificationsRead() } }
        }
        .alert("Something went wrong", isPresented: Binding(
            get: { store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } }
        )) {
            Button("OK") { store.errorMessage = nil }
        } message: {
            Text(store.errorMessage ?? "")
        }
    }

    private var topBar: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(DS.Font.heading(20))
                Text(store.isCoach ? "Coach" : "Student").font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
            }
            Spacer()
            GhostButton(title: "Sign Out") { Task { await store.signOut() } }
        }
        .padding(DS.Space.s4)
    }

    private var title: String {
        store.isCoach ? coachTab.rawValue : studentTab.rawValue
    }

    @ViewBuilder private var content: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: DS.Space.s4) {
                if store.isCoach {
                    switch coachTab {
                    case .overview: CoachOverviewView()
                    case .schedule: CoachScheduleView()
                    case .approvals: CoachApprovalsView()
                    case .payments: CoachPaymentsView()
                    case .reports: CoachReportsView()
                    case .settings: CoachSettingsView()
                    }
                } else {
                    switch studentTab {
                    case .book: BookView()
                    case .bookings: BookingsView()
                    case .stringing: StringingView()
                    case .profile: ProfileView()
                    }
                }
            }
            .padding(DS.Space.s4)
        }
    }

    /// Coach sees a badge on Approvals (pending requests to review); a
    /// student sees one on Bookings (a request was just confirmed/declined).
    private var badgeCount: Int { store.unreadNotificationCount }

    /// Icon-over-label, deliberately roomier than a typical iOS tab bar
    /// (more vertical padding), and the active tab gets a full-bleed accent
    /// fill rather than just a tinted label — bold and unmissable, but
    /// contained entirely within the tab bar's own strip, so it never
    /// intrudes on the content above.
    @ViewBuilder private var tabBar: some View {
        if store.isCoach {
            HStack(spacing: 0) {
                ForEach(CoachTab.allCases, id: \.self) { tab in
                    tabButton(
                        label: tab.rawValue, systemImage: tab.systemImage, isActive: tab == coachTab,
                        badge: tab == .approvals ? badgeCount : 0
                    ) { coachTab = tab }
                }
            }
        } else {
            HStack(spacing: 0) {
                ForEach(StudentTab.allCases, id: \.self) { tab in
                    tabButton(
                        label: tab.rawValue, systemImage: tab.systemImage, isActive: tab == studentTab,
                        badge: tab == .bookings ? badgeCount : 0
                    ) { studentTab = tab }
                }
            }
        }
    }

    private func tabButton(label: String, systemImage: String, isActive: Bool, badge: Int, action: @escaping () -> Void) -> some View {
        let foreground = isActive ? DS.Color.bg : DS.Color.text
        return Button(action: action) {
            ZStack(alignment: .topTrailing) {
                VStack(spacing: 5) {
                    Image(systemName: systemImage)
                        .font(.system(size: 19, weight: isActive ? .semibold : .regular))
                    Text(label)
                        .font(DS.Font.body(10, weight: isActive ? .bold : .regular))
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, DS.Space.s3)
                .foregroundStyle(foreground)

                if badge > 0 {
                    Text("\(badge)")
                        .font(DS.Font.body(9, weight: .bold))
                        .foregroundStyle(isActive ? DS.Color.accent : DS.Color.bg)
                        .padding(.horizontal, 4)
                        .padding(.vertical, 1)
                        .background(isActive ? DS.Color.bg : DS.Color.accent)
                        .clipShape(Capsule())
                        .offset(x: -10, y: 6)
                }
            }
        }
        .background(isActive ? DS.Color.accent : Color.clear)
    }
}
