import UIKit
import UserNotifications

/// Requests notification permission and hands the resulting APNs device
/// token to AppStore for registration. Permission is requested from
/// `RootView` after sign-in/biometric unlock (see its `.task`), not at cold
/// launch — asking before the user has any context for why is a well-known
/// cause of the OS permission dialog being denied.
@MainActor
final class PushNotificationManager: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushNotificationManager()
    weak var store: AppStore?

    private override init() { super.init() }

    func requestAuthorizationAndRegister() async {
        UNUserNotificationCenter.current().delegate = self
        let granted = (try? await UNUserNotificationCenter.current()
            .requestAuthorization(options: [.alert, .badge, .sound])) ?? false
        guard granted else { return }
        UIApplication.shared.registerForRemoteNotifications()
    }

    func handleDeviceToken(_ data: Data) {
        let hexToken = data.map { String(format: "%02.2hhx", $0) }.joined()
        Task { await store?.registerPushToken(hexToken) }
    }

    // Show the system banner even while the app is foregrounded, so a
    // coach/student actively using the app still sees a booking event land.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .badge, .sound]
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Task { @MainActor in PushNotificationManager.shared.handleDeviceToken(deviceToken) }
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        // Expected on the Simulator (no APNs connectivity) and in any
        // environment without a valid provisioning profile — non-fatal,
        // the app must keep working without push (in-app badges still do).
        print("Push registration failed: \(error.localizedDescription)")
    }
}
