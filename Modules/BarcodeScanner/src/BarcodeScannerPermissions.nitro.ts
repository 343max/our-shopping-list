import { Android, iOS, type HybridObject } from 'nitro-core'
import type { CameraPermissionResponse } from './types/CameraPermissionResponse'

export * from '#nitro/BarcodeScannerPermissions'

/**
 * The camera permission the barcode scanner needs:
 * `NSCameraUsageDescription` on iOS, `android.permission.CAMERA` on Android.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridBarcodeScannerPermissions' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridBarcodeScannerPermissions' } })
export declare class BarcodeScannerPermissions extends HybridObject {
  public constructor()
  /**
   * Reads the camera permission without prompting.
   */
  getPermission(): Promise<CameraPermissionResponse>
  /**
   * Asks for the camera permission, prompting when the system still can.
   * Resolves with the resulting permission state. Rejects when the app does
   * not declare the permission or there is no screen to prompt over.
   */
  requestPermission(): Promise<CameraPermissionResponse>
}
