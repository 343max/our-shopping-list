package com.margelo.nitro.app.barcodescanner

import android.content.Context
import android.graphics.Canvas
import androidx.camera.view.PreviewView
import com.margelo.nitro.renderer.NitroViewGroup

/**
 * The scanner view's native view: a CameraX `PreviewView` filling it, and
 * word of when it enters or leaves a window, so the camera only runs while
 * it can be seen.
 *
 * Ported from nitro-ui-camera's CameraContainer (MIT).
 */
internal class BarcodeScannerContainer(context: Context) : NitroViewGroup(context) {
  val previewView = PreviewView(context).apply {
    scaleType = PreviewView.ScaleType.FILL_CENTER
    // A TextureView, so the preview clips and stacks like any other view.
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
  }

  var onWindowChange: ((Boolean) -> Unit)? = null

  init {
    addView(previewView)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    onWindowChange?.invoke(true)
  }

  override fun onDetachedFromWindow() {
    onWindowChange?.invoke(false)
    super.onDetachedFromWindow()
  }

  // The preview isn't a nitro-ui view, so it has no layout node: it fills this view.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val width = MeasureSpec.getSize(widthMeasureSpec)
    val height = MeasureSpec.getSize(heightMeasureSpec)
    setMeasuredDimension(width, height)
    previewView.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
    )
  }

  // PreviewView fills by scaling its TextureView past its own edges, and
  // clipChildren only clips each child to its own (scaled) bounds; nitro-ui
  // turns it off anyway. Clip at this view's edge so the preview never draws
  // over its neighbours, whatever the scale type, facing or rotation.
  override fun dispatchDraw(canvas: Canvas) {
    val save = canvas.save()
    canvas.clipRect(0, 0, width, height)
    super.dispatchDraw(canvas)
    canvas.restoreToCount(save)
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    previewView.layout(0, 0, r - l, b - t)
  }
}
