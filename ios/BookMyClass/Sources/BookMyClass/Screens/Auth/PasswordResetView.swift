import SwiftUI

/// "Forgot password?" flow — presented as a sheet from AuthGateView. Only
/// sends the reset email; the actual password change happens in
/// SetNewPasswordView once the user taps the emailed link.
struct PasswordResetRequestView: View {
    @EnvironmentObject var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    @State private var sent = false

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: DS.Space.s4) {
                if sent {
                    Text("Check your email")
                        .font(DS.Font.heading(17))
                    Text("If an account exists for \(email), we've sent a link to reset your password.")
                        .font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
                    PrimaryButton(title: "Done") { dismiss() }
                } else {
                    Text("Enter the email on your account and we'll send you a reset link.")
                        .font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Email").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                        TextField("", text: $email)
                            .keyboardType(.emailAddress)
                            .autocapitalization(.none)
                            .autocorrectionDisabled()
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(DS.Color.surface)
                            .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
                    }
                    if let error = store.authErrorMessage {
                        Text(error).font(DS.Font.body(12)).foregroundStyle(DS.Color.accent)
                    }
                    PrimaryButton(
                        title: store.isAuthBusy ? "Sending…" : "Send reset link",
                        disabled: store.isAuthBusy || email.isEmpty
                    ) {
                        Task {
                            let ok = await store.resetPassword(email: email)
                            if ok { sent = true }
                        }
                    }
                }
            }
            .padding(DS.Space.s4)
            .navigationTitle("Reset password")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { store.authErrorMessage = nil; dismiss() }
                }
            }
        }
    }
}

/// Shown in front of everything else (see App.swift) while
/// `store.isPasswordRecoveryActive` is true, i.e. the app was opened via the
/// emailed recovery link and has a short-lived recovery session.
struct SetNewPasswordView: View {
    @EnvironmentObject var store: AppStore
    @State private var newPassword = ""
    @State private var confirmPassword = ""

    private var mismatch: Bool { !confirmPassword.isEmpty && newPassword != confirmPassword }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Set a new password").font(DS.Font.heading(24))
                Text("Choose a new password for your account.")
                    .font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(DS.Space.s4)

            HR()

            VStack(alignment: .leading, spacing: DS.Space.s3) {
                passwordField(label: "New password (min. 6 characters)", text: $newPassword)
                passwordField(label: "Confirm new password", text: $confirmPassword)
                if mismatch {
                    Text("Passwords don't match.").font(DS.Font.body(12)).foregroundStyle(DS.Color.accent)
                }
                if let error = store.authErrorMessage {
                    Text(error).font(DS.Font.body(12)).foregroundStyle(DS.Color.accent)
                }
                PrimaryButton(
                    title: store.isAuthBusy ? "Saving…" : "Save password",
                    disabled: store.isAuthBusy || newPassword.count < 6 || mismatch
                ) {
                    Task { await store.updatePassword(newPassword: newPassword) }
                }
            }
            .padding(DS.Space.s4)

            Spacer()
        }
        .background(DS.Color.bg)
    }

    private func passwordField(label: String, text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            SecureField("", text: text)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(DS.Color.surface)
                .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        }
    }
}

/// "Change password" from Profile/Coach Settings for an already-signed-in
/// user — reuses the same `updatePassword` RPC as the recovery flow, just
/// presented as a dismissible sheet instead of a full-screen takeover.
struct ChangePasswordSheet: View {
    @EnvironmentObject var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var saved = false

    private var mismatch: Bool { !confirmPassword.isEmpty && newPassword != confirmPassword }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: DS.Space.s4) {
                if saved {
                    Text("Password updated.").font(DS.Font.heading(15))
                    PrimaryButton(title: "Done") { dismiss() }
                } else {
                    passwordField(label: "New password (min. 6 characters)", text: $newPassword)
                    passwordField(label: "Confirm new password", text: $confirmPassword)
                    if mismatch {
                        Text("Passwords don't match.").font(DS.Font.body(12)).foregroundStyle(DS.Color.accent)
                    }
                    if let error = store.authErrorMessage {
                        Text(error).font(DS.Font.body(12)).foregroundStyle(DS.Color.accent)
                    }
                    PrimaryButton(
                        title: store.isAuthBusy ? "Saving…" : "Save password",
                        disabled: store.isAuthBusy || newPassword.count < 6 || mismatch
                    ) {
                        Task {
                            let ok = await store.updatePassword(newPassword: newPassword)
                            if ok { saved = true }
                        }
                    }
                }
            }
            .padding(DS.Space.s4)
            .navigationTitle("Change password")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { store.authErrorMessage = nil; dismiss() }
                }
            }
        }
    }

    private func passwordField(label: String, text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            SecureField("", text: text)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(DS.Color.surface)
                .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        }
    }
}
