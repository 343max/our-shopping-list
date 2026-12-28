internal import AVFoundation
internal import Foundation
internal import NitroModules
internal import UIKit

/// The capture session behind one scanner view. Every session change runs on
/// its own serial queue, as Apple asks (`startRunning` blocks); events go
/// back to the main thread, where the view and JavaScript live.
final class BarcodeScannerSession: NSObject, AVCaptureMetadataOutputObjectsDelegate {
  let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "nitroui.barcodescanner.session", qos: .userInitiated)
  private let metadataOutput = AVCaptureMetadataOutput()

  // Owned by `queue`.
  private var input: AVCaptureDeviceInput?
  private var outputAdded = false
  private var wanted = false
  private var desiredTorch = false
  private var orientation: UIInterfaceOrientation = .portrait
  private var lastEmission: (value: String, time: CFTimeInterval)?
  private var runtimeErrorObserver: (any NSObjectProtocol)?

  /// Main thread.
  var onScan: ((ScannedBarcode) -> Void)?
  var onReady: ((ScannerReadyInfo) -> Void)?
  var onError: ((ScannerError) -> Void)?

  override init() {
    super.init()
    session.sessionPreset = .high
    metadataOutput.setMetadataObjectsDelegate(self, queue: queue)
    runtimeErrorObserver = NotificationCenter.default.addObserver(
      forName: AVCaptureSession.runtimeErrorNotification, object: session, queue: .main
    ) { [weak self] notification in
      let error = notification.userInfo?[AVCaptureSessionErrorKey] as? NSError
      self?.onError?(ScannerError(
        code: .configuration,
        message: "The camera stopped: \(error?.localizedDescription ?? "unknown error")."
      ))
    }
  }

  deinit {
    if let runtimeErrorObserver { NotificationCenter.default.removeObserver(runtimeErrorObserver) }
    let session = session
    queue.async { session.stopRunning() }
  }

  func start() {
    queue.async { [weak self] in
      guard let self else { return }
      self.wanted = true
      self.configureAndRun()
    }
  }

  func stop() {
    queue.async { [weak self] in
      guard let self else { return }
      self.wanted = false
      if self.session.isRunning { self.session.stopRunning() }
      self.applyTorch(false, to: self.input?.device)
    }
  }

  func setTorch(_ on: Bool) {
    queue.async { [weak self] in
      guard let self else { return }
      self.desiredTorch = on
      if self.session.isRunning {
        self.applyTorch(on, to: self.input?.device)
      }
    }
  }

  func setOrientation(_ orientation: UIInterfaceOrientation) {
    queue.async { [weak self] in
      guard let self else { return }
      self.orientation = orientation
      if let connection = self.metadataOutput.connection(with: .video) {
        ScannerRotation.apply(orientation, to: connection)
      }
    }
  }

  // MARK: Queue only

  private func configureAndRun() {
    guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else {
      return fail(.permission, "The app isn't allowed to use the camera. Request the camera permission first.")
    }
    guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else {
      #if targetEnvironment(simulator)
      return fail(.unavailable, "The iOS simulator has no camera.")
      #else
      return fail(.unavailable, "This device has no back camera.")
      #endif
    }

    if input?.device != device {
      let next: AVCaptureDeviceInput
      do {
        next = try AVCaptureDeviceInput(device: device)
      } catch {
        return fail(.configuration, "The camera couldn't open: \(error.localizedDescription)")
      }
      session.beginConfiguration()
      if let input { session.removeInput(input) }
      guard session.canAddInput(next) else {
        if let input { session.addInput(input) }
        session.commitConfiguration()
        return fail(.configuration, "The camera couldn't be added to the capture session.")
      }
      session.addInput(next)
      input = next
      if !outputAdded {
        guard session.canAddOutput(metadataOutput) else {
          session.commitConfiguration()
          return fail(.configuration, "The camera can't scan barcodes in this session.")
        }
        session.addOutput(metadataOutput)
        outputAdded = true
      }
      session.commitConfiguration()
    }

    let desiredTypes: [AVMetadataObject.ObjectType] = [.ean13, .ean8, .upce, .qr, .code128]
    let supported = desiredTypes.filter { metadataOutput.availableMetadataObjectTypes.contains($0) }
    if supported.isEmpty {
      return fail(.configuration, "This camera supports none of the barcode formats.")
    }
    if metadataOutput.metadataObjectTypes != supported {
      metadataOutput.metadataObjectTypes = supported
    }
    if let connection = metadataOutput.connection(with: .video) {
      ScannerRotation.apply(orientation, to: connection)
    }

    if !session.isRunning { session.startRunning() }
    guard session.isRunning else { return }
    applyTorch(desiredTorch, to: device)
    DispatchQueue.main.async { [weak self] in
      self?.onReady?(ScannerReadyInfo(hasTorch: device.hasTorch))
    }
  }

  private func applyTorch(_ on: Bool, to device: AVCaptureDevice?) {
    guard let device, device.hasTorch else { return }
    do {
      try device.lockForConfiguration()
      if on {
        try device.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel)
      } else {
        device.torchMode = .off
      }
      device.unlockForConfiguration()
    } catch {
      // Another app holds the configuration lock; the torch stays as it was.
    }
  }

  private func fail(_ code: ScannerErrorCode, _ message: String) {
    DispatchQueue.main.async { [weak self] in
      self?.onError?(ScannerError(code: code, message: message))
    }
  }

  // MARK: AVCaptureMetadataOutputObjectsDelegate

  func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    for object in metadataObjects {
      guard let readable = object as? AVMetadataMachineReadableCodeObject,
            let value = readable.stringValue,
            let code = readable.type.scannedBarcode(from: value) else {
        continue
      }
      let now = CACurrentMediaTime()
      if let lastEmission, lastEmission.value == code.value, now - lastEmission.time < 1.5 {
        continue
      }
      lastEmission = (value: code.value, time: now)
      DispatchQueue.main.async { [weak self] in
        self?.onScan?(code)
      }
      return
    }
  }
}
