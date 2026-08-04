import SwiftUI

/// The coach previously had no settings surface at all (only the top-bar
/// "Sign Out" ghost button) — this gives them the same Face ID/Touch ID
/// toggle and password change that students get on Profile.
struct CoachSettingsView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        Card {
            Text(store.profile?.fullName ?? "").font(DS.Font.heading(18))
            Text(store.profile?.email ?? "—").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            Text(store.profile?.phone ?? "—").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
        }

        SecuritySettingsCard()
    }
}
