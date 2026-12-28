/**
 * Why the barcode scanner could not start or stopped running:
 * - `permission`: the app is not allowed to use the camera.
 * - `unavailable`: the device has no usable back camera (the iOS simulator has none).
 * - `configuration`: the system refused the camera or it failed while running.
 * - `timeout`: the camera opened but sent no frames in time (Android).
 */
export type ScannerErrorCode = 'permission' | 'unavailable' | 'configuration' | 'timeout'
