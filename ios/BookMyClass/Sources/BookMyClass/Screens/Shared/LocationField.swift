import SwiftUI

/// Free-form location input for private lessons (a condo court, a
/// sports-centre court, etc.) — unlike clinics, a lesson happens wherever
/// the student is, not a venue the coach manages. `suggestions` (typically
/// `AppStore.pastLocationSuggestions`) are the student's own past entries,
/// tappable to refill the field instead of retyping.
struct LocationField: View {
    @Binding var text: String
    var suggestions: [String] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Location").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
            TextField("e.g. Sunrise Condo tennis court, Block 5", text: $text)
                .textFieldStyle(.plain)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(DS.Color.surface)
                .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))

            if !suggestions.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(suggestions, id: \.self) { suggestion in
                            Button { text = suggestion } label: {
                                Text(suggestion)
                                    .font(DS.Font.body(11))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(DS.Color.surface)
                                    .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
                            }
                            .foregroundStyle(DS.Color.text)
                        }
                    }
                }
            }
        }
    }
}

/// Shown on every slot/booking/schedule row (via `Slot.locationDisplay`,
/// which prefers a clinic's coach-managed `Court` and falls back to a
/// lesson's free-form `locationText`) — the 📍-plus-muted-text style used
/// throughout the app for "where this session is."
struct LocationLabel: View {
    let text: String
    var body: some View {
        HStack(spacing: 4) {
            Text("📍").font(.system(size: 10))
            Text(text).font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
        }
    }
}
