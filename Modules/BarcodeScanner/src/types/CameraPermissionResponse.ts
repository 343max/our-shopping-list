import type { PermissionStatus } from './PermissionStatus'

/**
 * The camera permission as the platform reports it.
 */
export interface CameraPermissionResponse {
  /**
   * The current permission state.
   */
  status: PermissionStatus
  /**
   * False once only the system Settings can grant the permission.
   */
  canAskAgain: boolean
}
