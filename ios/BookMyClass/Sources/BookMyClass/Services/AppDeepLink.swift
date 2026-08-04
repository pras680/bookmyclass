import Foundation

/// Custom URL scheme (`bookmyclass://`) registered in project.yml's
/// CFBundleURLTypes — used for the Supabase password-recovery email link.
/// The scheme itself must also be set as the redirect URL in the Supabase
/// Dashboard (Auth → URL Configuration) or the recovery email will link
/// back to Supabase's own placeholder page instead of the app.
enum AppDeepLink {
    static let scheme = "bookmyclass"
    static let passwordReset = URL(string: "\(scheme)://reset-password")!
}
