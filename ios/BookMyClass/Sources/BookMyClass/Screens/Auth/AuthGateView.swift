import SwiftUI

/// Shown instead of RootView while there's no Supabase Auth session.
struct AuthGateView: View {
    @EnvironmentObject var store: AppStore
    @State private var mode: Mode = .signIn

    enum Mode { case signIn, signUp }

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text("BookMyClass").font(DS.Font.heading(28))
                Text(mode == .signIn ? "Sign in to continue." : "Create a student account.")
                    .font(DS.Font.body(13)).foregroundStyle(DS.Color.textMuted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(DS.Space.s4)

            HR()

            ScrollView {
                VStack(alignment: .leading, spacing: DS.Space.s4) {
                    if mode == .signIn {
                        SignInForm()
                    } else {
                        SignUpForm()
                    }

                    if let error = store.authErrorMessage {
                        Text(error).font(DS.Font.body(12)).foregroundStyle(DS.Color.accent)
                    }

                    HStack(spacing: 4) {
                        Text(mode == .signIn ? "New here?" : "Already have an account?")
                            .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                        GhostButton(title: mode == .signIn ? "Create an account" : "Sign in") {
                            store.authErrorMessage = nil
                            mode = mode == .signIn ? .signUp : .signIn
                        }
                    }

                    if mode == .signUp {
                        Text("Coach account? Ask your coach — coach accounts aren't self-serve in this app.")
                            .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
                    }
                }
                .padding(DS.Space.s4)
            }
        }
        .background(DS.Color.bg)
    }
}

private struct SignInForm: View {
    @EnvironmentObject var store: AppStore
    @State private var email = ""
    @State private var password = ""
    @State private var showResetSheet = false

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s3) {
            AuthField(label: "Email", text: $email, keyboard: .emailAddress)
            AuthField(label: "Password", text: $password, isSecure: true)
            PrimaryButton(title: store.isAuthBusy ? "Signing in…" : "Sign In", disabled: store.isAuthBusy || email.isEmpty || password.isEmpty) {
                Task { await store.signIn(email: email, password: password) }
            }
            GhostButton(title: "Forgot password?") {
                store.authErrorMessage = nil
                showResetSheet = true
            }
        }
        .sheet(isPresented: $showResetSheet) { PasswordResetRequestView() }
    }
}

private struct SignUpForm: View {
    @EnvironmentObject var store: AppStore
    @State private var fullName = ""
    @State private var phone = ""
    @State private var email = ""
    @State private var password = ""

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s3) {
            AuthField(label: "Full name", text: $fullName)
            AuthField(label: "Phone", text: $phone, keyboard: .phonePad)
            AuthField(label: "Email", text: $email, keyboard: .emailAddress)
            AuthField(label: "Password (min. 6 characters)", text: $password, isSecure: true)
            PrimaryButton(
                title: store.isAuthBusy ? "Creating account…" : "Create Account",
                disabled: store.isAuthBusy || fullName.isEmpty || email.isEmpty || password.count < 6
            ) {
                Task { await store.signUp(email: email, password: password, fullName: fullName, phone: phone) }
            }
            Text("If email confirmation is on for this project, check your inbox before signing in.")
                .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
        }
    }
}

private struct AuthField: View {
    let label: String
    @Binding var text: String
    var keyboard: UIKeyboardType = .default
    var isSecure: Bool = false

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            Group {
                if isSecure {
                    SecureField("", text: $text)
                } else {
                    TextField("", text: $text)
                        .keyboardType(keyboard)
                        .autocapitalization(.none)
                        .autocorrectionDisabled()
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(DS.Color.surface)
            .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        }
    }
}
