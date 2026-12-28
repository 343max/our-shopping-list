package com.margelo.nitro.app.barcodescanner

import android.os.SystemClock
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Detects barcodes in CameraX analysis frames with ML Kit. Analysis runs on
 * its own single-thread executor; detections are reported on that thread via
 * [onDetected], and the owner hops to the main Looper.
 */
internal class BarcodeAnalyzer(private val onDetected: (ScannedBarcode) -> Unit) : ImageAnalysis.Analyzer {
  private val analysisExecutor = Executors.newSingleThreadExecutor()
  private val scanner: BarcodeScanner = BarcodeScanning.getClient(
    BarcodeScannerOptions.Builder()
      .setBarcodeFormats(
        Barcode.FORMAT_EAN_13,
        Barcode.FORMAT_EAN_8,
        Barcode.FORMAT_UPC_A,
        Barcode.FORMAT_UPC_E,
        Barcode.FORMAT_QR_CODE,
        Barcode.FORMAT_CODE_128
      )
      .build()
  )
  private val closed = AtomicBoolean(false)
  private var lastValue: String? = null
  private var lastEmittedAtMs = 0L

  val executor: Executor
    get() = analysisExecutor

  override fun analyze(image: ImageProxy) {
    try {
      if (closed.get()) return
      val mediaImage = image.image ?: return
      val inputImage = InputImage.fromMediaImage(mediaImage, image.imageInfo.rotationDegrees)
      val barcodes = Tasks.await(scanner.process(inputImage))
      for (barcode in barcodes) {
        val scanned = barcode.toScannedBarcode() ?: continue
        if (!shouldEmit(scanned.value)) continue
        onDetected(scanned)
        break
      }
    } catch (_: Exception) {
      // A failed frame (for example while the scanner is closing) is dropped;
      // the next frame is analyzed when available.
    } finally {
      image.close()
    }
  }

  /**
   * Stops receiving frames and releases the ML Kit client after any in-flight
   * analysis finishes. Safe to call more than once.
   */
  fun close() {
    if (!closed.compareAndSet(false, true)) return
    analysisExecutor.execute { scanner.close() }
    analysisExecutor.shutdown()
  }

  private fun shouldEmit(value: String): Boolean {
    val now = SystemClock.elapsedRealtime()
    if (value == lastValue && now - lastEmittedAtMs < DUPLICATE_SUPPRESSION_MS) {
      return false
    }
    lastValue = value
    lastEmittedAtMs = now
    return true
  }

  companion object {
    private const val DUPLICATE_SUPPRESSION_MS = 1_500L
  }
}
