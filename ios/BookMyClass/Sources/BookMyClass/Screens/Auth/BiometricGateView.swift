import SwiftUI
import LocalAuthentication

/// Full-screen lock shown whenever a valid Supabase session exists but the
/// local biometric check hasn't passed yet this launch/foreground (App.swift
/// inserts this between "signed in" and RootView). A failed or unavailable
/// biometric prompt falls back to re-entering the password rather than
/// signing the user out — losing Face ID access shouldn't lock a student out
/// of their account.
struct BiometricGateView: View {
    @EnvironmentObject var store: AppStore
    @State private var isAuthenticating = false
    @State private var showPasswordFallback = false
    @State private var biometryType: LABiometryType = .none

    var body: some View {
        Group {
            if showPasswordFallback {
                PasswordFallbackView(onUnlocked: { store.unlockBiometricGate() })
            } else {
                lockScreen
            }
        }
        .task { biometryType = BiometricAuthService.availableBiometryType() }
    }

    private var lockScreen: some View {
        VStack(spacing: DS.Space.s4) {
            Spacer()
            Text(symbol)
                .font(.system(size: 44))
            VStack(spacing: 4) {
                Text("BookMyClass").font(DS.Font.heading(20))
                Text("Signed in as \(store.profile?.fullName ?? "you")")
                    .font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            }
            Spacer()
            PrimaryButton(title: isAuthenticating ? "Verifying…" : "Unlock with \(label)", disabled: isAuthenticating) {
                attemptUnlock()
            }
            .fixedSize()
            GhostButton(title: "Use password instead") { showPasswordFallback = true }
                .padding(.bottom, DS.Space.s6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(DS.Color.bg)
        .task { attemptUnlock() }
    }

    private var label: String { biometryType == .faceID ? "Face ID" : biometryType == .touchID ? "Touch ID" : "passcode" }
    private var symbol: String { biometryType == .faceID ? "👤" : biometryType == .touchID ? "🔒" : "🔑" }

    private func attemptUnlock() {
        guard !isAuthenticating else { return }
        isAuthenticating = true
        Task {
            let success = await BiometricAuthService.authenticate(reason: "Unlock BookMyClass")
            isAuthenticating = false
            if success {
                store.unlockBiometricGate()
            } else {
                showPasswordFallback = true
            }
        }
    }
}

/// Re-enters the account password to unlock, for anyone without biometrics
/// enrolled/available, or who cancelled/failed the Face ID/Touch ID prompt.
private struct PasswordFallbackView: View {
    @EnvironmentObject var store: AppStore
    let onUnlocked: () -> Void
    @State private var password = ""

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s4) {
            Spacer()
            Text("Enter your password").font(DS.Font.heading(20))
            Text(store.session?.user.email ?? "").font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            SecureField("Password", text: $password)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(DS.Color.surface)
                .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
            if let error = store.authErrorMessage {
                Text(error).font(DS.Font.body(12)).foregroundStyle(DS.Color.accent)
            }
            PrimaryButton(title: store.isAuthBusy ? "Checking…" : "Unlock", disabled: store.isAuthBusy || password.isEmpty) {
                Task {
                    guard let email = store.session?.user.email else { return }
                    // Re-running signIn re-validates the password against Supabase
                    // without disturbing the existing session on success.
                    await store.signIn(email: email, password: password)
                    if store.authErrorMessage == nil { onUnlocked() }
                }
            }
            Spacer()
        }
        .padding(DS.Space.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(DS.Color.bg)
    }
}
