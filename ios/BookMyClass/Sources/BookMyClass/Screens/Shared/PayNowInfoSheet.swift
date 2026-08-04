import SwiftUI
import UIKit
import CoreImage.CIFilterBuiltins

/// Purely informational — shown from a confirmed-but-unpaid booking card on
/// Bookings. Payment itself is manual/off-app (PayNow has no API): the coach
/// checks her bank app and flips `paid` from the Payments screen. This sheet
/// just displays the QR + a "Got it" dismiss; it doesn't call any RPC.
struct PayNowInfoSheet: View {
    @EnvironmentObject var store: AppStore
    @Environment(\.dismiss) private var dismiss
    let amount: Double

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: DS.Space.s4) {
                Card {
                    Text("Pay with PayNow").font(DS.Font.heading(15))
                    PayNowQRCodeView()
                        .frame(width: 200, height: 200)
                        .frame(maxWidth: .infinity)
                    Text("PayNow · \(store.coachProfile?.fullName ?? "Coach")")
                        .font(DS.Font.body(11))
                        .foregroundStyle(DS.Color.textMuted)
                        .frame(maxWidth: .infinity, alignment: .center)
                    HR()
                    HStack {
                        Text("Amount due").font(DS.Font.body(12)).foregroundStyle(DS.Color.textMuted)
                        Spacer()
                        Text("$\(Int(amount))").font(DS.Font.heading(17))
                    }
                    Text("Enter this amount in your banking app — this QR doesn't carry the amount automatically.")
                        .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
                }
                Text("The coach confirms payment manually after checking her bank app — there's no automatic PayNow verification.")
                    .font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted)
                PrimaryButton(title: "Got it") { dismiss() }
            }
            .padding(DS.Space.s4)
            .navigationTitle("Pay with PayNow")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
            }
        }
    }
}

/// Renders a real, scannable PayNow QR code (see PayNowQRBuilder) using
/// CoreImage's built-in QR generator — no third-party QR library needed.
struct PayNowQRCodeView: View {
    var body: some View {
        if let uiImage = Self.render(PayNowQRBuilder.staticPayload(mobileNumber: PayNowConfig.payeeMobileNumber)) {
            Image(uiImage: uiImage)
                .interpolation(.none) // keep QR modules crisp when scaled up from the tiny native CIImage
                .resizable()
                .scaledToFit()
                .overlay(Rectangle().strokeBorder(DS.Color.divider, lineWidth: 1))
        } else {
            Rectangle().fill(DS.Color.surface)
                .overlay(Text("QR unavailable").font(DS.Font.body(11)).foregroundStyle(DS.Color.textMuted))
        }
    }

    private static func render(_ payload: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(payload.utf8)
        filter.correctionLevel = "M"
        guard let outputImage = filter.outputImage else { return nil }
        // The native CIImage is one point per QR module (a handful of
        // pixels total) — scale up before rasterizing or it renders blurry.
        let scaled = outputImage.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
        guard let cgImage = CIContext().createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cgImage)
    }
}
