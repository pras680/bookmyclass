import SwiftUI
import LocalAuthentication

/// Shared between student ProfileView and CoachSettingsView — the Face
/// ID/Touch ID toggle and "Change password" entry point, so both roles get
/// the same security surface without duplicating the logic.
struct SecuritySettingsCard: View {
    @EnvironmentObject var store: AppStore
    @State private var showChangePassword = false
    @State private var biometryType: LABiometryType = .none

    var body: some View {
        Card {
            Text("Security").font(DS.Font.heading(15))

            if biometryType != .none {
                HStack {
                    Text("Unlock with \(label)").font(DS.Font.body(13))
                    Spacer()
                    Toggle("", isOn: Binding(
                        get: { store.biometricEnabled },
                        set: { store.setBiometricEnabled($0) }
                    ))
                    .labelsHidden()
                    .tint(DS.Color.accent)
                }
            } else {
                Text("Face ID/Touch ID isn't set up on this device.")
                    .font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            }

            HR()

            GhostButton(title: "Change password") { showChangePassword = true }
        }
        .task { biometryType = BiometricAuthService.availableBiometryType() }
        .sheet(isPresented: $showChangePassword) { ChangePasswordSheet() }
    }

    private var label: String { biometryType == .faceID ? "Face ID" : "Touch ID" }
}
