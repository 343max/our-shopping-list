import { registerView, viewPropsSetters, type SharedViewProps } from 'nitro-ui-renderer'
import { BarcodeScannerView as NativeBarcodeScannerView } from './BarcodeScannerView.nitro'
import type { ScannedBarcode } from './types/ScannedBarcode'
import type { ScannerError } from './types/ScannerError'
import type { ScannerReadyInfo } from './types/ScannerReadyInfo'

/**
 * Props for the native {@linkcode BarcodeScannerView} component.
 */
export interface BarcodeScannerViewProps extends Omit<SharedViewProps, 'children'> {
  /**
   * Whether the camera torch is on. Defaults to `false`. Ignored on devices
   * without a torch.
   */
  torch?: boolean
  /**
   * Called on the main thread when a barcode is detected.
   */
  onScan?: (code: ScannedBarcode) => void
  /**
   * Called on the main thread each time the preview starts showing frames.
   */
  onReady?: (info: ScannerReadyInfo) => void
  /**
   * Called on the main thread when the camera cannot start or stops on an error.
   */
  onError?: (error: ScannerError) => void
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    BarcodeScannerView: { view: NativeBarcodeScannerView; props: BarcodeScannerViewProps }
  }
}

/**
 * A native camera preview that detects barcodes and reports them through
 * {@linkcode BarcodeScannerViewProps.onScan}.
 */
export const BarcodeScannerView = registerView('BarcodeScannerView', () => new NativeBarcodeScannerView(), {
  ...viewPropsSetters,
  torch: (view, torch) => { view.torch = torch === true },
  onScan: (view, onScan) => { view.onScan = onScan },
  onReady: (view, onReady) => { view.onReady = onReady },
  onError: (view, onError) => { view.onError = onError },
})
