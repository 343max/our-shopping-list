internal import AVFoundation
internal import CoreGraphics
internal import UIKit

/// The preview: a view backed by an `AVCaptureVideoPreviewLayer`, which
/// tells its owner when it enters or leaves a window, so the camera only
/// runs while it can be seen.
final class ScannerPreviewView: UIView {
  override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

  var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }

  var onWindowChange: ((Bool) -> Void)?
  var onOrientationChange: ((UIInterfaceOrientation) -> Void)?

  private var reportedOrientation: UIInterfaceOrientation?

  override init(frame: CGRect) {
    super.init(frame: frame)
    previewLayer.videoGravity = .resizeAspectFill
    backgroundColor = .black
    clipsToBounds = true
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  var interfaceOrientation: UIInterfaceOrientation {
    window?.windowScene?.interfaceOrientation ?? .portrait
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    onWindowChange?(window != nil)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let orientation = interfaceOrientation
    if let connection = previewLayer.connection {
      ScannerRotation.apply(orientation, to: connection)
    }
    if orientation != reportedOrientation {
      reportedOrientation = orientation
      onOrientationChange?(orientation)
    }
  }
}
