package com.margelo.nitro.app.barcodescanner

import com.google.mlkit.vision.barcode.common.Barcode

/**
 * Maps an ML Kit barcode format to the scanner's public format.
 * UPC-A is reported as EAN-13, matching iOS.
 */
internal fun BarcodeFormat.Companion.fromMLKitBarcodeFormat(@Barcode.BarcodeFormat format: Int): BarcodeFormat? =
  when (format) {
    Barcode.FORMAT_EAN_13, Barcode.FORMAT_UPC_A -> BarcodeFormat.EAN13
    Barcode.FORMAT_EAN_8 -> BarcodeFormat.EAN8
    Barcode.FORMAT_UPC_E -> BarcodeFormat.UPCE
    Barcode.FORMAT_QR_CODE -> BarcodeFormat.QRCODE
    Barcode.FORMAT_CODE_128 -> BarcodeFormat.CODE128
    else -> null
  }
