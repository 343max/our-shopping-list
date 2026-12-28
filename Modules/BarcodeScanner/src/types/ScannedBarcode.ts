import type { BarcodeFormat } from './BarcodeFormat'

/**
 * A barcode detected by the camera.
 */
export interface ScannedBarcode {
  /**
   * The decoded value: normalized digits for retail codes (UPC-A is prefixed with `0` to form an EAN-13), or the verbatim text for QR Code and Code 128.
   */
  value: string
  /**
   * The symbology that produced {@linkcode ScannedBarcode.value}.
   */
  format: BarcodeFormat
}
