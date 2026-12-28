internal import AVFoundation

extension AVMetadataObject.ObjectType {
  /// Converts a detected metadata value in this symbology into a
  /// `ScannedBarcode`, normalizing UPC-A to a 13-digit EAN-13 value. Returns
  /// nil for empty values or unsupported symbologies.
  func scannedBarcode(from value: String) -> ScannedBarcode? {
    guard value.isEmpty == false else { return nil }
    switch self {
    case .ean13:
      // UPC-A is reported by AVFoundation as EAN-13; make sure a 12-digit
      // value is still normalized to the canonical 13-digit form.
      var normalized = value
      if normalized.count == 12, normalized.allSatisfy({ $0.isNumber }) {
        normalized = "0" + normalized
      }
      return ScannedBarcode(value: normalized, format: .ean13)
    case .ean8:
      return ScannedBarcode(value: value, format: .ean8)
    case .upce:
      return ScannedBarcode(value: value, format: .upce)
    case .qr:
      return ScannedBarcode(value: value, format: .qrcode)
    case .code128:
      return ScannedBarcode(value: value, format: .code128)
    default:
      return nil
    }
  }
}
