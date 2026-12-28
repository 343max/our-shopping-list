package com.margelo.nitro.app.barcodescanner

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Size
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.Observer
import com.margelo.nitro.renderer.AndroidHost

/**
 * One scanner view's CameraX preview and barcode analysis, bound to the
 * Activity's lifecycle while the view is in a window: CameraX itself closes
 * the camera while the app is in the background. Runs on the main Looper;
 * only barcode analysis leaves it.
 *
 * Camera binding, ready-timeout and error handling adapted from
 * nitro-ui-camera's CameraBinding (MIT).
 */
internal class BarcodeScannerBinding(
  private val previewView: PreviewView,
  private val onReady: (ScannerReadyInfo) -> Unit,
  private val onScan: (ScannedBarcode) -> Unit,
  private val onError: (ScannerError) -> Unit,
) {
  private val mainExecutor get() = ContextCompat.getMainExecutor(previewView.context)
  private val handler = Handler(Looper.getMainLooper())
  private val preview = Preview.Builder().build()

  @Suppress("DEPRECATION")
  private val imageAnalysis = ImageAnalysis.Builder()
    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
    .setTargetResolution(Size(1280, 720))
    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
    .build()

  private var provider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var owner: LifecycleOwner? = null
  private var analyzer: BarcodeAnalyzer? = null
  private var active = false
  private var generation = 0

  var torch = false
    set(value) {
      field = value
      applyTorch()
    }

  /**
   * Reports a camera that opened but never sends frames instead of leaving
   * the view starting forever. The emulator's back camera does that when it
   * passes through a host webcam the emulator can't read
   * (`hw.camera.back=webcam0`): its HAL logs "Unable to obtain video frame
   * from the camera" and stalls. Armed whenever frames are expected; waits
   * while the app is in the background, where CameraX closes the camera.
   */
  private val readyTimeout = object : Runnable {
    override fun run() {
      if (camera == null) return
      if (owner?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) != true) {
        handler.postDelayed(this, READY_TIMEOUT_MS)
        return
      }
      val hint = if (isEmulator) {
        " On the emulator, check the AVD's camera setting: a webcam camera needs the host's webcam, and allowing the emulator to use it; \"emulated\" always works."
      } else ""
      onError(
        ScannerError(
          ScannerErrorCode.TIMEOUT,
          "The camera opened but sent no frames within ${READY_TIMEOUT_MS / 1000} seconds.$hint",
        )
      )
    }
  }

  private fun armReadyTimeout() {
    handler.removeCallbacks(readyTimeout)
    handler.postDelayed(readyTimeout, READY_TIMEOUT_MS)
  }

  // A fresh preview stream says it's showing frames by going to STREAMING.
  // It goes back to IDLE when the camera closes, as in the background, so
  // wait for frames again from then on.
  private val streamObserver = Observer<PreviewView.StreamState> { state ->
    if (state == PreviewView.StreamState.STREAMING) {
      handler.removeCallbacks(readyTimeout)
      onReady(ScannerReadyInfo(hasTorch = camera?.cameraInfo?.hasFlashUnit() ?: false))
    } else if (camera != null) {
      armReadyTimeout()
    }
  }

  private val cameraStateObserver = Observer<CameraState> { state ->
    val error = state.error ?: return@Observer
    // Recoverable errors reopen by themselves; report the ones that don't.
    if (state.type == CameraState.Type.CLOSED || error.type == CameraState.ErrorType.CRITICAL) {
      onError(ScannerError(ScannerErrorCode.CONFIGURATION, cameraErrorMessage(error.code)))
    }
  }

  fun start() {
    if (active) return
    active = true
    val currentGeneration = ++generation
    val context = previewView.context
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      onError(
        ScannerError(
          ScannerErrorCode.PERMISSION,
          "The app isn't allowed to use the camera. Request the camera permission first.",
        )
      )
      return
    }
    previewView.previewStreamState.observeForever(streamObserver)
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      if (!active || currentGeneration != generation) return@addListener
      val ready = try {
        future.get()
      } catch (error: Exception) {
        onError(ScannerError(ScannerErrorCode.CONFIGURATION, "CameraX couldn't start: ${error.message}"))
        return@addListener
      }
      provider = ready
      bind()
    }, mainExecutor)
  }

  fun stop() {
    if (!active) return
    active = false
    generation++
    previewView.previewStreamState.removeObserver(streamObserver)
    unbind()
  }

  private fun bind() {
    val provider = provider ?: return
    unbind()
    val selector = CameraSelector.DEFAULT_BACK_CAMERA
    val hasCamera = try {
      provider.hasCamera(selector)
    } catch (_: Exception) {
      false
    }
    if (!hasCamera) {
      onError(ScannerError(ScannerErrorCode.UNAVAILABLE, "This device has no back camera."))
      return
    }
    val activity = try {
      AndroidHost.activity
    } catch (error: IllegalStateException) {
      onError(ScannerError(ScannerErrorCode.CONFIGURATION, "There's no screen to show the camera on."))
      return
    }
    preview.surfaceProvider = previewView.surfaceProvider
    val newAnalyzer = BarcodeAnalyzer(onDetected = { code -> handler.post { if (active) onScan(code) } })
    analyzer = newAnalyzer
    imageAnalysis.setAnalyzer(newAnalyzer.executor, newAnalyzer)
    val bound = try {
      provider.bindToLifecycle(activity, selector, preview, imageAnalysis)
    } catch (error: RuntimeException) {
      releaseAnalyzer()
      onError(ScannerError(ScannerErrorCode.CONFIGURATION, "The camera couldn't open: ${error.message}"))
      return
    }
    camera = bound
    owner = activity
    armReadyTimeout()
    applyTorch()
    bound.cameraInfo.cameraState.observeForever(cameraStateObserver)
  }

  private fun unbind() {
    handler.removeCallbacks(readyTimeout)
    owner = null
    val bound = camera
    camera = null
    if (bound != null) {
      if (bound.cameraInfo.hasFlashUnit()) {
        bound.cameraControl.enableTorch(false)
      }
      bound.cameraInfo.cameraState.removeObserver(cameraStateObserver)
    }
    releaseAnalyzer()
    provider?.unbind(preview, imageAnalysis)
  }

  private fun releaseAnalyzer() {
    val current = analyzer ?: return
    analyzer = null
    imageAnalysis.clearAnalyzer()
    current.close()
  }

  private fun applyTorch() {
    val camera = camera ?: return
    if (!camera.cameraInfo.hasFlashUnit()) return
    camera.cameraControl.enableTorch(torch)
  }

  private fun cameraErrorMessage(code: Int): String = when (code) {
    CameraState.ERROR_CAMERA_IN_USE, CameraState.ERROR_MAX_CAMERAS_IN_USE -> "Another app is using the camera."
    CameraState.ERROR_CAMERA_DISABLED -> "The camera is disabled by a device policy."
    CameraState.ERROR_DO_NOT_DISTURB_MODE_ENABLED -> "Do Not Disturb is blocking the camera."
    else -> "The camera stopped (CameraX error $code)."
  }

  companion object {
    private const val READY_TIMEOUT_MS = 10_000L

    // The emulator's goldfish/ranchu hardware.
    private val isEmulator = Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish"
  }
}
