import { useAppStore } from "./state/AppStore";
import { AuthGateScreen } from "./screens/auth/AuthGateScreen";
import { RootShell } from "./screens/RootShell";

/// Top-level gate — the web counterpart of App.swift/RootView.swift's
/// signed-in check (no biometric gate on web; that's iOS-only).
export default function App() {
  const { isSignedIn } = useAppStore();
  return isSignedIn ? <RootShell /> : <AuthGateScreen />;
}
