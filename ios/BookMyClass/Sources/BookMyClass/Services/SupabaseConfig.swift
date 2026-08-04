import Foundation
import Supabase

/// Project ref kklomyxlcewefqmefiaw. The anon key is safe to ship in the app —
/// it's a public client key, not a secret; every table it can touch is gated
/// by the RLS policies in supabase/migrations, not by keeping this key private.
enum SupabaseConfig {
    static let url = URL(string: "https://kklomyxlcewefqmefiaw.supabase.co")!
    static let anonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtrbG9teXhsY2V3ZWZxbWVmaWF3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ5NDkwNjAsImV4cCI6MjEwMDUyNTA2MH0.dwpcVh3O462SSECaWA1uNB3oQP4UPsQCtaOmKRdnrR0"
}

/// Postgres/PostgREST returns `timestamptz` values like
/// "2026-07-25T12:19:19.116277+00:00" — fractional seconds plus a
/// colon-separated offset. Foundation's plain `.iso8601` decoding strategy
/// can't parse that (it chokes on the fractional seconds) and throws
/// silently, which is exactly what broke profile loading after signup:
/// the decode failed, `profile` never got set, and the app sat on an
/// infinite loading spinner with the error swallowed. This tries a small
/// set of formats so it survives Postgres's variable fractional-second
/// precision (it truncates trailing zeros) and the always-present offset.
private func makeSupabaseDecoder() -> JSONDecoder {
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase

    let withFractional = ISO8601DateFormatter()
    withFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

    let withoutFractional = ISO8601DateFormatter()
    withoutFractional.formatOptions = [.withInternetDateTime]

    decoder.dateDecodingStrategy = .custom { dateDecoder in
        let container = try dateDecoder.singleValueContainer()
        let string = try container.decode(String.self)
        if let date = withFractional.date(from: string) { return date }
        if let date = withoutFractional.date(from: string) { return date }
        throw DecodingError.dataCorruptedError(
            in: container,
            debugDescription: "Unrecognized date format: \(string)"
        )
    }
    return decoder
}

private func makeSupabaseEncoder() -> JSONEncoder {
    let encoder = JSONEncoder()
    encoder.keyEncodingStrategy = .convertToSnakeCase
    encoder.dateEncodingStrategy = .iso8601
    return encoder
}

let supabase = SupabaseClient(
    supabaseURL: SupabaseConfig.url,
    supabaseKey: SupabaseConfig.anonKey,
    options: SupabaseClientOptions(
        db: SupabaseClientOptions.DatabaseOptions(
            encoder: makeSupabaseEncoder(),
            decoder: makeSupabaseDecoder()
        )
    )
)
