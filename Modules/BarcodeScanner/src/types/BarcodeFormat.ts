/**
 * The symbology of a barcode detected by the camera.
 */
export enum BarcodeFormat {
  /** EAN-13 retail product barcode (13 digits). */
  EAN13 = 0,
  /** EAN-8 retail product barcode (8 digits). */
  EAN8 = 1,
  /** UPC-A retail product barcode; the decoded value is reported as a 13-digit EAN-13 with a leading zero. */
  UPCA = 2,
  /** UPC-E compressed retail barcode. */
  UPCE = 3,
  /** QR Code. */
  QRCODE = 4,
  /** Code 128 linear barcode. */
  CODE128 = 5,
}
