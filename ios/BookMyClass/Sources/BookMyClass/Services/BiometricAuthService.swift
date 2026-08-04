import Foundation
import LocalAuthentication

/// Thin wrapper around LAContext. A fresh LAContext is used per call (Apple's
/// recommendation) rather than a shared instance, since a context is
/// invalidated after one evaluation.
enum BiometricAuthService {
    /// `.none` covers both "no biometric hardware" and "hardware present but
    /// nothing enrolled" — both cases fall back to the password screen in
    /// BiometricGateView rather than presenting a dead-end Face ID prompt.
    static func availableBiometryType() -> LABiometryType {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
            return .none
        }
        return context.biometryType
    }

    /// Prompts Face ID/Touch ID; falls back to the device passcode if
    /// biometrics are unavailable or fail, so a locked-out biometric sensor
    /// never fully strands the user (they still need the account password to
    /// have gotten this far in the first place).
    static func authenticate(reason: String) async -> Bool {
        let context = LAContext()
        var error: NSError?
        let policy: LAPolicy = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
            ? .deviceOwnerAuthenticationWithBiometrics
            : .deviceOwnerAuthentication
        guard context.canEvaluatePolicy(policy, error: &error) else { return false }
        return await withCheckedContinuation { continuation in
            context.evaluatePolicy(policy, localizedReason: reason) { success, _ in
                continuation.resume(returning: success)
            }
        }
    }
}
