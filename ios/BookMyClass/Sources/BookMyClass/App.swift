import SwiftUI

@main
struct BookMyClassApp: App {
    @StateObject private var store = AppStore()
    @Environment(\.scenePhase) private var scenePhase
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            Group {
                if store.isPasswordRecoveryActive {
                    SetNewPasswordView()
                } else if store.isSignedIn {
                    if store.profile != nil {
                        if store.isBiometricLocked {
                            BiometricGateView()
                        } else {
                            RootView()
                        }
                    } else {
                        AccountLoadingView()
                    }
                } else {
                    AuthGateView()
                }
            }
            .environmentObject(store)
            .preferredColorScheme(.light) // Modernist system is designed light-only for now
            .onOpenURL { url in
                Task { try? await supabase.auth.session(from: url) }
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .active { store.relockIfNeeded() }
            }
            .task { PushNotificationManager.shared.store = store }
        }
    }
}

/// Shown between "session exists" and "profile loaded". Never a bare
/// silent spinner — a failed fetch surfaces here with a retry/sign-out
/// escape hatch instead of hanging forever with the error swallowed.
private struct AccountLoadingView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        VStack(spacing: DS.Space.s4) {
            if let error = store.errorMessage {
                Text("Couldn't load your account").font(DS.Font.heading(17))
                Text(error).font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
                    .multilineTextAlignment(.center)
                PrimaryButton(title: "Try Again") {
                    store.errorMessage = nil
                    Task { await store.fetchProfile() }
                }
                .fixedSize()
                GhostButton(title: "Sign Out") { Task { await store.signOut() } }
            } else {
                ProgressView("Loading account…")
            }
        }
        .padding(DS.Space.s6)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(DS.Color.bg)
    }
}
