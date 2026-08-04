import SwiftUI

// MARK: - Buttons
// Matches .btn-primary / .btn-secondary / .btn-ghost — flush-left labels, 0 radius, never centered.

struct PrimaryButton: View {
    let title: String
    var disabled = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(DS.Font.heading(14))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, DS.Space.s2)
                .padding(.horizontal, DS.Space.s3 * 1.2)
        }
        .foregroundStyle(DS.Color.bg)
        .background(disabled ? DS.Color.accent.opacity(0.45) : DS.Color.accent)
        .disabled(disabled)
    }
}

struct SecondaryButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(DS.Font.heading(14))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, DS.Space.s2)
                .padding(.horizontal, DS.Space.s3 * 1.2)
        }
        .foregroundStyle(DS.Color.text)
        .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
    }
}

struct GhostButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(DS.Font.heading(14))
        }
        .foregroundStyle(DS.Color.accent)
    }
}

// MARK: - Divider (2px rule, a signature of this system — not a 1px hairline)

struct HR: View {
    var body: some View {
        Rectangle().fill(DS.Color.divider).frame(height: 2)
    }
}

// MARK: - Card

struct Card<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s2) { content }
            .padding(DS.Space.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(DS.Color.surface)
    }
}

// MARK: - Tags

enum TagStyle { case accent, accent2, neutral, outline }

struct Tag: View {
    let text: String
    var style: TagStyle = .neutral

    var body: some View {
        Text(text)
            .font(DS.Font.body(11))
            .tracking(0.2)
            .padding(.horizontal, 10)
            .padding(.vertical, 3)
            .background(background)
            .foregroundStyle(foreground)
            .overlay(
                style == .outline ? Rectangle().strokeBorder(DS.Color.accent, lineWidth: 1) : nil
            )
    }

    private var background: SwiftUI.Color {
        switch style {
        case .accent: return DS.Color.accent100
        case .accent2: return DS.Color.accent2_100
        case .neutral: return DS.Color.neutral100
        case .outline: return .clear
        }
    }
    private var foreground: SwiftUI.Color {
        switch style {
        case .accent: return DS.Color.accent800
        case .accent2: return DS.Color.accent2_800
        case .neutral: return DS.Color.neutral800
        case .outline: return DS.Color.accent
        }
    }
}

// MARK: - Segmented control

struct SegmentedControl<T: Hashable>: View {
    let options: [(T, String)]
    @Binding var selection: T

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(options.enumerated()), id: \.offset) { index, option in
                let (value, label) = option
                Button {
                    selection = value
                } label: {
                    Text(label)
                        .font(DS.Font.body(13))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .frame(maxWidth: .infinity)
                }
                .foregroundStyle(selection == value ? DS.Color.bg : DS.Color.text)
                .background(selection == value ? DS.Color.accent : .clear)
                .overlay(
                    index > 0 ? HStack { Rectangle().fill(DS.Color.divider).frame(width: 1); Spacer() } : nil,
                    alignment: .leading
                )
            }
        }
        .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
    }
}

// MARK: - Section title (h6-style kicker used above list groups)

struct SectionKicker: View {
    let text: String
    var body: some View {
        Text(text.uppercased())
            .font(DS.Font.body(11, weight: .semibold))
            .tracking(1.2)
            .foregroundStyle(DS.Color.textMuted)
    }
}
