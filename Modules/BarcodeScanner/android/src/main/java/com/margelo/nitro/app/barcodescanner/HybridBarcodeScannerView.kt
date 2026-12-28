package com.margelo.nitro.app.barcodescanner

import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.invoke
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

/**
 * A barcode scanner preview on CameraX and ML Kit. The camera runs while the
 * view is in a window, so it stops when its screen is covered or closed.
 */
@Keep
@DoNotStrip
class HybridBarcodeScannerView
private constructor(
  private val container: BarcodeScannerContainer,
  override val nativeState: ViewState,
) : HybridBarcodeScannerViewSpec(), NativeView, ViewOperations by nativeState {
  private val binding = BarcodeScannerBinding(
    container.previewView,
    onReady = { info -> onReady?.invoke(info) },
    onScan = { code -> onScan?.invoke(code) },
    onError = { error -> onError?.invoke(error) },
  )

  override var torch: Boolean
    get() = binding.torch
    set(value) {
      binding.torch = value
    }

  override var onScan: Callback<(code: ScannedBarcode) -> Unit>? = null
  override var onReady: Callback<(info: ScannerReadyInfo) -> Unit>? = null
  override var onError: Callback<(error: ScannerError) -> Unit>? = null

  init {
    nativeState.bind(this)
    container.onWindowChange = { inWindow -> if (inWindow) binding.start() else binding.stop() }
  }

  companion object : HybridBarcodeScannerViewSpec.Companion {
    override fun constructor(): HybridBarcodeScannerView {
      val container = BarcodeScannerContainer(AndroidHost.context)
      return HybridBarcodeScannerView(container, ViewState(container))
    }
  }
}
