import { Android, iOS } from 'nitro-core'
import type { View } from 'nitro-ui-renderer/hybrids'
import type { ScannedBarcode } from './types/ScannedBarcode'
import type { ScannerError } from './types/ScannerError'
import type { ScannerReadyInfo } from './types/ScannerReadyInfo'

export * from '#nitro/BarcodeScannerView'

/**
 * A live camera preview that detects EAN/UPC retail barcodes, QR Codes and
 * Code 128 barcodes: AVFoundation on iOS, CameraX with ML Kit on Android.
 *
 * The camera runs while the view is in a window and the app is in the
 * foreground. It never asks for permission: call
 * `BarcodeScannerPermissions.requestPermission()` first, or the view reports a
 * `permission` error. Detections of the same value within the duplicate
 * cooldown are suppressed.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridBarcodeScannerView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridBarcodeScannerView' } })
export declare class BarcodeScannerView extends View {
  public constructor()
  /**
   * Whether the camera torch is on. Ignored on devices without a torch.
   */
  torch: boolean
  /**
   * Called on the main thread when a barcode is detected. Consecutive
   * detections of the same value are throttled by the native duplicate
   * cooldown. Assigning a new callback replaces the previous one;
   * `undefined` removes it.
   */
  onScan: ((code: ScannedBarcode) => void) | undefined
  /**
   * Called on the main thread each time the preview starts showing frames.
   * Assigning a new callback replaces the previous one; `undefined` removes it.
   */
  onReady: ((info: ScannerReadyInfo) => void) | undefined
  /**
   * Called on the main thread when the camera cannot start or stops on an
   * error. Assigning a new callback replaces the previous one; `undefined`
   * removes it.
   */
  onError: ((error: ScannerError) => void) | undefined
}
