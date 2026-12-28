import type { ScannerErrorCode } from './ScannerErrorCode'

/**
 * A camera problem reported by the scanner view.
 */
export interface ScannerError {
  /**
   * The kind of failure, described by {@linkcode ScannerErrorCode}.
   */
  code: ScannerErrorCode
  /**
   * A human-readable explanation of the failure.
   */
  message: string
}
