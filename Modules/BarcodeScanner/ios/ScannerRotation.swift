internal import AVFoundation
internal import CoreGraphics
internal import UIKit

/// Points a capture connection's output the way the interface is turned.
/// Ported from `nitro-ui-camera` (MIT).
enum ScannerRotation {
  static func apply(_ orientation: UIInterfaceOrientation, to connection: AVCaptureConnection) {
    if #available(iOS 17.0, *) {
      let angle = angle(for: orientation)
      if connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
    } else if connection.isVideoOrientationSupported, let videoOrientation = videoOrientation(for: orientation) {
      connection.videoOrientation = videoOrientation
    }
  }

  /// Degrees clockwise from the sensor's native landscape orientation.
  private static func angle(for orientation: UIInterfaceOrientation) -> CGFloat {
    switch orientation {
    case .landscapeRight: return 0
    case .landscapeLeft: return 180
    case .portraitUpsideDown: return 270
    default: return 90
    }
  }

  private static func videoOrientation(for orientation: UIInterfaceOrientation) -> AVCaptureVideoOrientation? {
    switch orientation {
    case .portrait: return .portrait
    case .portraitUpsideDown: return .portraitUpsideDown
    case .landscapeLeft: return .landscapeLeft
    case .landscapeRight: return .landscapeRight
    default: return nil
    }
  }
}
