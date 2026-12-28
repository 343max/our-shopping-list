package com.margelo.nitro.app.barcodescanner

import android.content.Context
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.resolved
import com.margelo.nitro.renderer.AndroidHost

/** The camera permission, on the main Looper like the rest of the UI. */
@Keep
@DoNotStrip
class HybridBarcodeScannerPermissions : HybridBarcodeScannerPermissionsSpec() {
  // Read lazily: AndroidHost.context throws until the Activity attaches.
  private val context: Context get() = AndroidHost.context.applicationContext
  private val camera = BarcodePermission { context }

  override fun getPermission(): Promise<CameraPermissionResponse> = Promise.resolved(camera.current())

  override fun requestPermission(): Promise<CameraPermissionResponse> = camera.request()

  companion object : HybridBarcodeScannerPermissionsSpec.Companion {
    override fun constructor() = HybridBarcodeScannerPermissions()
  }
}
