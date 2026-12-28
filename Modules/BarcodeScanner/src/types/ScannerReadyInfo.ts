/**
 * Information reported when the camera preview starts showing frames.
 */
export interface ScannerReadyInfo {
  /**
   * Whether the active camera has a torch that can be switched on.
   */
  hasTorch: boolean
}
