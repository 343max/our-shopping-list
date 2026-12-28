package com.margelo.nitro.app.barcodescanner

import com.google.mlkit.vision.barcode.common.Barcode

/**
 * Converts an ML Kit barcode to the generated scanner result, normalizing
 * UPC-A to a 13-digit EAN-13 and ignoring empty values.
 */
internal fun Barcode.toScannedBarcode(): ScannedBarcode? {
  val rawValue = rawValue ?: return null
  if (rawValue.isEmpty()) return null
  val mappedFormat = BarcodeFormat.fromMLKitBarcodeFormat(format) ?: return null
  val value = if (format == Barcode.FORMAT_UPC_A) "0$rawValue" else rawValue
  return ScannedBarcode(value = value, format = mappedFormat)
}
