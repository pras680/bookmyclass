import Foundation

/// The coach's real PayNow-registered mobile number, in E.164 format
/// (country code + number, no spaces/dashes/leading zeros — e.g. a Singapore
/// mobile "9123 4567" becomes "+6591234567").
///
/// PLACEHOLDER — this must be replaced with the coach's real PayNow-linked
/// mobile number before this is used with real students. A wrong number
/// here silently routes real payments to the wrong bank account; there is
/// no in-app way to catch that mistake, since PayNow has no verification
/// API (see PayNowQRBuilder.swift).
enum PayNowConfig {
    static let payeeMobileNumber = "+6500000000"
}
