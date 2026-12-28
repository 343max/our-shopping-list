internal import AVFoundation
internal import CoreGraphics
internal import NitroModules
internal import NitroUIRenderer

/// A live camera preview that detects barcodes. The camera runs while the
/// view is in a window, so it stops when its screen is covered or closed.
final class HybridBarcodeScannerView: HybridBarcodeScannerViewSpec {
  typealias AllowedChildrenType = Never

  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []
  private let preview = ScannerPreviewView(frame: .zero)
  var view: ScannerPreviewView { preview }

  private let scanner = BarcodeScannerSession()
  private var inWindow = false

  var torch: Bool = false {
    didSet {
      if torch != oldValue { scanner.setTorch(torch) }
    }
  }

  var onScan: (any Callback<(ScannedBarcode), Void>)?
  var onReady: (any Callback<(ScannerReadyInfo), Void>)?
  var onError: (any Callback<(ScannerError), Void>)?

  override init() throws {
    try super.init()
    preview.previewLayer.session = scanner.session
    scanner.onScan = { [weak self] code in self?.onScan?(code) }
    scanner.onReady = { [weak self] info in self?.onReady?(info) }
    scanner.onError = { [weak self] error in self?.onError?(error) }
    preview.onWindowChange = { [weak self] inWindow in
      guard let self, inWindow != self.inWindow else { return }
      self.inWindow = inWindow
      if inWindow {
        self.scanner.start()
      } else {
        self.scanner.stop()
      }
    }
    preview.onOrientationChange = { [weak self] orientation in
      self?.scanner.setOrientation(orientation)
    }
  }
}
