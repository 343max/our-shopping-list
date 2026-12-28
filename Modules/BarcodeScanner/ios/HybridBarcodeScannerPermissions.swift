internal import AVFoundation
internal import Foundation
internal import NitroModules

/// The camera permission, read and asked through `AVCaptureDevice`. iOS
/// prompts once: after any answer, a denial can only be changed in Settings.
/// Ported from `nitro-ui-camera` (MIT).
final class HybridBarcodeScannerPermissions: HybridBarcodeScannerPermissionsSpec {
  private var pendingRequest: (any Promise<CameraPermissionResponse>)?

  private static var current: CameraPermissionResponse {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: return CameraPermissionResponse(status: .granted, canAskAgain: true)
    case .notDetermined: return CameraPermissionResponse(status: .undetermined, canAskAgain: true)
    // `.restricted` is a device policy (parental controls, MDM): the app can't ask.
    default: return CameraPermissionResponse(status: .denied, canAskAgain: false)
    }
  }

  func getPermission() throws -> any Promise<CameraPermissionResponse> {
    Promise___BarcodeScanner__CameraPermissionResponse.resolved(with: Self.current)
  }

  func requestPermission() throws -> any Promise<CameraPermissionResponse> {
    guard Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") != nil else {
      // iOS ends the app if it prompts without one.
      throw RuntimeError(
        "This app's Info.plist has no NSCameraUsageDescription, which iOS requires before asking for the camera."
      )
    }
    if AVCaptureDevice.authorizationStatus(for: .video) != .notDetermined {
      return Promise___BarcodeScanner__CameraPermissionResponse.resolved(with: Self.current)
    }
    if let pendingRequest { return pendingRequest }
    let promise = Promise___BarcodeScanner__CameraPermissionResponse.pending()
    pendingRequest = promise
    AVCaptureDevice.requestAccess(for: .video) { [weak self] _ in
      DispatchQueue.main.async { [weak self] in
        self?.pendingRequest = nil
        promise.resolve(result: Self.current)
      }
    }
    return promise
  }
}
