import SwiftUI

/// Modernist design-system tokens, ported 1:1 from `_ds/modernist-.../styles.css`.
/// Keep this the single source of truth for color/type/space in the app —
/// retune here, not in individual views.
enum DS {
    enum Color {
        static let bg = SwiftUI.Color(hex: 0xF3F2F2)
        static let surface = SwiftUI.Color(hex: 0xEAE9E9)
        static let text = SwiftUI.Color(hex: 0x201E1D)
        static let accent = SwiftUI.Color(hex: 0xEC3013)
        static let accent2 = SwiftUI.Color(hex: 0xE15B47)
        static let divider = SwiftUI.Color(hex: 0x201E1D).opacity(0.4)
        static let textMuted = SwiftUI.Color(hex: 0x201E1D).opacity(0.55)

        static let accent100 = SwiftUI.Color(hex: 0xFFF2EF)
        static let accent800 = SwiftUI.Color(hex: 0x7C1405)
        static let accent2_100 = SwiftUI.Color(hex: 0xFFF2EF)
        static let accent2_800 = SwiftUI.Color(hex: 0x71261B)
        static let neutral100 = SwiftUI.Color(hex: 0xF8F4F4)
        static let neutral800 = SwiftUI.Color(hex: 0x444141)
        static let neutral900 = SwiftUI.Color(hex: 0x2D2B2B)
    }

    enum Space {
        static let s1: CGFloat = 4
        static let s2: CGFloat = 8
        static let s3: CGFloat = 12
        static let s4: CGFloat = 16
        static let s6: CGFloat = 24
        static let s8: CGFloat = 32
    }

    /// Radius is 0 everywhere in this system by design — no rounded corners.
    static let radius: CGFloat = 0

    enum Font {
        // Archivo isn't a system font; fall back to the closest system weight/geometry
        // until the real Archivo .ttf files are added to the asset catalog.
        static func heading(_ size: CGFloat) -> SwiftUI.Font {
            .system(size: size, weight: .heavy, design: .default)
        }
        static func body(_ size: CGFloat = 15, weight: SwiftUI.Font.Weight = .regular) -> SwiftUI.Font {
            .system(size: size, weight: weight, design: .default)
        }
    }
}

extension SwiftUI.Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}
