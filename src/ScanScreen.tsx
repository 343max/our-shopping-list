import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BarcodeScannerPermissions,
  BarcodeScannerView,
  type CameraPermissionResponse,
  type ScannedBarcode,
  type ScannerError,
  type ScannerReadyInfo,
} from 'app-barcodescanner'
import { Linking } from 'nitro-links'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { Application, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import { ApiError, scanBarcode, type ScanResult } from './api'
import { useConnection, useConnectionOrThrow } from './connection'
import { useTap } from './hooks'
import type { Routes } from './routes'
import { Text } from './Text'
import { useTheme } from './theme'

const BANNER_DURATION_MS = 2800

interface Banner {
  kind: 'success' | 'error'
  text: string
}

function describeScan(result: ScanResult): string {
  const name = result.product.name.length > 0 ? result.product.name : result.item.name
  if (result.outcome === 'added') return `Added ${name}`
  if (result.outcome === 'incremented') return `${name} ×${result.item.quantity}`
  return `${name} back on the list`
}

/** Full-screen camera scanner that adds each scanned barcode to a list via POST /api/scan. */
export function ScanScreen({ route }: { route: { params?: Routes['Scan'] } }) {
  const navigation = useNavigation<StackNavigationProp<Routes, 'Scan'>>()
  const connection = useConnectionOrThrow()
  const { forget } = useConnection()
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const listId = route.params?.listId
  const listName = route.params?.listName

  const [permissions] = useState<BarcodeScannerPermissions | null>(() => {
    try {
      return new BarcodeScannerPermissions()
    } catch (caught) {
      // An older app binary whose JavaScript was updated (dev server or OTA) lacks the module.
      console.warn('BarcodeScanner native module is unavailable.', caught)
      return null
    }
  })
  const [permission, setPermission] = useState<CameraPermissionResponse | null>(null)
  const [permissionError, setPermissionError] = useState<string | null>(null)
  const [requesting, setRequesting] = useState(false)
  const [hasTorch, setHasTorch] = useState(false)
  const [torch, setTorch] = useState(false)
  const [cameraError, setCameraError] = useState<ScannerError | null>(null)
  const [cameraKey, setCameraKey] = useState(0)
  const [banner, setBanner] = useState<Banner | null>(null)

  const mounted = useRef(true)
  const requestingRef = useRef(false)
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const scanQueue = useRef<Promise<void>>(Promise.resolve())
  const isMounted = useCallback(() => mounted.current, [])

  const checkPermission = useCallback(async () => {
    if (permissions === null || requestingRef.current) return
    try {
      const result = await permissions.getPermission()
      if (mounted.current === false) return
      if (result.status !== 'granted') {
        setHasTorch(false)
        setTorch(false)
      }
      setPermission(result)
      setPermissionError(null)
    } catch (caught) {
      if (mounted.current === false) return
      setPermissionError(
        caught instanceof Error && caught.message.length > 0
          ? caught.message
          : 'Could not check camera access.',
      )
    }
  }, [permissions])

  useEffect(() => {
    mounted.current = true
    void checkPermission()
    // Returning from the system Settings app re-checks the permission.
    const subscription = Application.addOnStateChangedListener((state) => {
      if (state === 'active') void checkPermission()
    })
    return () => {
      mounted.current = false
      subscription.remove()
      if (bannerTimer.current !== undefined) {
        clearTimeout(bannerTimer.current)
        bannerTimer.current = undefined
      }
    }
  }, [checkPermission])

  const allowCamera = async () => {
    if (permissions === null || requestingRef.current) return
    requestingRef.current = true
    setRequesting(true)
    setPermissionError(null)
    try {
      const result = await permissions.requestPermission()
      if (mounted.current === false) return
      setPermission(result)
      setPermissionError(null)
    } catch (caught) {
      if (mounted.current === false) return
      setPermissionError(
        caught instanceof Error && caught.message.length > 0
          ? caught.message
          : 'Could not ask for camera access. Check Settings and try again.',
      )
    } finally {
      requestingRef.current = false
      if (mounted.current) setRequesting(false)
    }
  }

  const openSettings = async () => {
    setPermissionError(null)
    try {
      await Linking.openSettings()
    } catch {
      if (mounted.current) setPermissionError('Could not open Settings.')
    }
  }

  const showBanner = useCallback((next: Banner) => {
    if (mounted.current === false) return
    if (bannerTimer.current !== undefined) clearTimeout(bannerTimer.current)
    setBanner(next)
    bannerTimer.current = setTimeout(() => {
      bannerTimer.current = undefined
      if (mounted.current) setBanner(null)
    }, BANNER_DURATION_MS)
  }, [])

  const handleScan = useCallback((code: ScannedBarcode) => {
    const value = code.value
    // Serialize scan requests so quick successive scans cannot race each other.
    scanQueue.current = scanQueue.current.then(async () => {
      if (isMounted() === false) return
      const options: { listId?: string; listName?: string } = {}
      if (listId !== undefined) options.listId = listId
      if (listName !== undefined) options.listName = listName
      try {
        const result = await scanBarcode(connection, value, options)
        if (isMounted() === false) return
        showBanner({ kind: 'success', text: describeScan(result) })
      } catch (caught) {
        if (isMounted() === false) return
        if (caught instanceof ApiError && caught.status === 401) {
          forget()
          return
        }
        showBanner({
          kind: 'error',
          text: caught instanceof ApiError ? caught.message : 'Could not add the scanned item.',
        })
      }
    })
  }, [connection, forget, isMounted, listId, listName, showBanner])

  const handleReady = useCallback((info: ScannerReadyInfo) => {
    if (mounted.current === false) return
    setCameraError(null)
    setHasTorch(info.hasTorch)
    if (info.hasTorch === false) setTorch(false)
  }, [])

  const handleCameraError = useCallback((error: ScannerError) => {
    if (mounted.current === false) return
    setHasTorch(false)
    setTorch(false)
    if (error.code === 'permission') {
      setCameraError(null)
      setPermission({ status: 'denied', canAskAgain: false })
      setPermissionError(error.message.length > 0 ? error.message : null)
      return
    }
    setCameraError(error)
  }, [])

  const retryCamera = useCallback(() => {
    setCameraError(null)
    setHasTorch(false)
    setTorch(false)
    setCameraKey((current) => current + 1)
  }, [])

  const toggleTorch = useCallback(() => {
    if (hasTorch === false) return
    setTorch((current) => !current)
  }, [hasTorch])

  const closeTap = useTap(() => { navigation.goBack() })
  const allowTap = useTap(() => { void allowCamera() })
  const checkTap = useTap(() => { void checkPermission() })
  const settingsTap = useTap(() => { void openSettings() })
  const retryTap = useTap(retryCamera)
  const torchTap = useTap(toggleTorch)

  const closeButton = (dark: boolean) => (
    <View
      gestureRecognizers={closeTap}
      layout={{ height: 44, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center' }}
      style={{ background: dark ? 'rgba(0, 0, 0, 0.55)' : theme.accentSoft, cornerRadius: 22 }}
    >
      <Text
        fontSize={14}
        fontWeight="semibold"
        color={dark ? '#FFFFFF' : theme.onAccentSoft}
        numberOfLines={1}
        iosRenderer="core-text"
      >
        Close
      </Text>
    </View>
  )

  if (permissions === null) {
    return (
      <View layout={{ flex: 1 }} style={{ background: theme.background }}>
        <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' }}>
          {closeButton(false)}
        </View>
        <View
          layout={{
            flex: 1,
            paddingHorizontal: 32,
            paddingBottom: insets.bottom + 24,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <Text fontSize={20} fontWeight="bold" textAlign="center" iosRenderer="label">
            App update required
          </Text>
          <Text fontSize={15} lineHeight={22} color={theme.muted} textAlign="center" layout={{ marginTop: 8 }} iosRenderer="label">
            This app build doesn’t include the barcode scanner yet. Reinstall the app, then try again.
          </Text>
        </View>
      </View>
    )
  }

  if (permission === null || permission.status !== 'granted') {
    if (permission === null && permissionError === null) {
      return (
        <View layout={{ flex: 1 }} style={{ background: theme.background }}>
          <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' }}>
            {closeButton(false)}
          </View>
          <View layout={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <Text fontSize={15} color={theme.muted} numberOfLines={1} iosRenderer="label">
              Checking camera access…
            </Text>
          </View>
        </View>
      )
    }

    let title = 'Allow camera access'
    let body = 'Scan barcodes with the camera and add them straight to your shopping list.'
    if (permission === null) {
      title = 'Camera access'
      body = 'Could not check whether the camera is allowed.'
    } else if (permission.status === 'denied') {
      body = permission.canAskAgain
        ? 'Camera access is off. Allow the camera to scan barcodes into your list.'
        : 'Camera access is off. Turn it on in Settings to scan barcodes into your list.'
    }
    const canAsk = permission !== null && permission.canAskAgain && permission.status !== 'granted'
    const needsSettings = permission?.status === 'denied' && permission.canAskAgain === false

    return (
      <View layout={{ flex: 1 }} style={{ background: theme.background }}>
        <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' }}>
          {closeButton(false)}
        </View>
        <View
          layout={{
            flex: 1,
            paddingHorizontal: 32,
            paddingBottom: insets.bottom + 24,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <Text fontSize={20} fontWeight="bold" textAlign="center" iosRenderer="label">
            {title}
          </Text>
          <Text fontSize={15} lineHeight={22} color={theme.muted} textAlign="center" layout={{ marginTop: 8 }} iosRenderer="label">
            {body}
          </Text>
          {permissionError !== null && (
            <Text fontSize={13} lineHeight={19} color={theme.danger} textAlign="center" layout={{ marginTop: 10 }} iosRenderer="label">
              {permissionError}
            </Text>
          )}
          <View layout={{ alignSelf: 'stretch', marginTop: 24, rowGap: 10 }}>
            {permission === null ? (
              <View
                gestureRecognizers={checkTap}
                layout={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                style={{ background: theme.accent, cornerRadius: 26 }}
              >
                <Text fontSize={16} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
                  Try again
                </Text>
              </View>
            ) : canAsk ? (
              <View
                gestureRecognizers={allowTap}
                layout={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                style={{ background: requesting ? theme.accentDisabled : theme.accent, cornerRadius: 26 }}
              >
                <Text fontSize={16} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
                  {requesting ? 'Asking…' : 'Allow camera'}
                </Text>
              </View>
            ) : needsSettings ? (
              <View
                gestureRecognizers={settingsTap}
                layout={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                style={{ background: theme.accent, cornerRadius: 26 }}
              >
                <Text fontSize={16} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
                  Open Settings
                </Text>
              </View>
            ) : null}
            {permission !== null && permission.canAskAgain === false && (
              <View
                gestureRecognizers={checkTap}
                layout={{ height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                style={{ background: theme.field, cornerRadius: 24 }}
              >
                <Text fontSize={15} fontWeight="semibold" color={theme.muted} numberOfLines={1} iosRenderer="core-text">
                  Check again
                </Text>
              </View>
            )}
          </View>
        </View>
      </View>
    )
  }

  if (cameraError !== null) {
    let errorTitle = 'Camera problem'
    let errorBody = 'The camera couldn’t start. Try again.'
    let errorDetail: string | null = cameraError.message.trim().length > 0 ? cameraError.message : null
    let canRetry = true
    if (cameraError.code === 'unavailable') {
      errorTitle = 'Camera not available'
      errorBody = 'Camera isn’t available on this device.'
      errorDetail = null
      canRetry = false
    } else if (cameraError.code === 'timeout') {
      errorTitle = 'Camera didn’t start'
      errorBody = 'The camera took too long to start. Try again.'
    }

    return (
      <View layout={{ flex: 1 }} style={{ background: theme.background }}>
        <View layout={{ paddingTop: insets.top + 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' }}>
          {closeButton(false)}
        </View>
        <View
          layout={{
            flex: 1,
            paddingHorizontal: 32,
            paddingBottom: insets.bottom + 24,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <Text fontSize={20} fontWeight="bold" textAlign="center" iosRenderer="label">
            {errorTitle}
          </Text>
          <Text fontSize={15} lineHeight={22} color={theme.muted} textAlign="center" layout={{ marginTop: 8 }} iosRenderer="label">
            {errorBody}
          </Text>
          {errorDetail !== null && (
            <Text fontSize={13} lineHeight={19} color={theme.muted} textAlign="center" layout={{ marginTop: 8 }} iosRenderer="label">
              {errorDetail}
            </Text>
          )}
          <View layout={{ alignSelf: 'stretch', marginTop: 24 }}>
            {canRetry ? (
              <View
                gestureRecognizers={retryTap}
                layout={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                style={{ background: theme.accent, cornerRadius: 26 }}
              >
                <Text fontSize={16} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
                  Try again
                </Text>
              </View>
            ) : (
              <View
                gestureRecognizers={closeTap}
                layout={{ height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                style={{ background: theme.accent, cornerRadius: 26 }}
              >
                <Text fontSize={16} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
                  Close
                </Text>
              </View>
            )}
          </View>
        </View>
      </View>
    )
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: '#000000' }}>
      <BarcodeScannerView
        key={cameraKey}
        layout={{ flex: 1 }}
        torch={torch}
        onScan={handleScan}
        onReady={handleReady}
        onError={handleCameraError}
      />

      <View
        layout={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          flexDirection: 'row',
          alignItems: 'center',
          columnGap: 10,
          paddingTop: insets.top + 10,
          paddingHorizontal: 16,
        }}
      >
        {closeButton(true)}
        <View layout={{ flex: 1 }} />
        {hasTorch && (
          <View
            gestureRecognizers={torchTap}
            layout={{ height: 44, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center' }}
            style={{ background: torch ? theme.accent : 'rgba(0, 0, 0, 0.55)', cornerRadius: 22 }}
          >
            <Text
              fontSize={14}
              fontWeight="semibold"
              color={torch ? theme.onAccent : '#FFFFFF'}
              numberOfLines={1}
              iosRenderer="core-text"
            >
              {torch ? 'Light on' : 'Light off'}
            </Text>
          </View>
        )}
      </View>

      <View
        isUserInteractionEnabled={false}
        layout={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <View
          layout={{ width: 240, height: 240, borderWidth: 2 }}
          style={{ borderColor: 'rgba(255, 255, 255, 0.85)', cornerRadius: 24 }}
        />
      </View>

      <View
        isUserInteractionEnabled={false}
        layout={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          alignItems: 'center',
          rowGap: 10,
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 20,
        }}
      >
        {banner !== null && (
          <View
            layout={{ paddingHorizontal: 16, paddingVertical: 11 }}
            style={{ background: banner.kind === 'success' ? theme.accentSoft : theme.dangerSoft, cornerRadius: 16 }}
          >
            <Text
              fontSize={14}
              fontWeight="semibold"
              color={banner.kind === 'success' ? theme.onAccentSoft : theme.danger}
              textAlign="center"
              numberOfLines={2}
              iosRenderer="label"
            >
              {banner.text}
            </Text>
          </View>
        )}
        <View
          layout={{ paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', rowGap: 2 }}
          style={{ background: 'rgba(0, 0, 0, 0.55)', cornerRadius: 18 }}
        >
          <Text fontSize={14} fontWeight="semibold" color="#FFFFFF" textAlign="center" numberOfLines={1} iosRenderer="core-text">
            Point the camera at a barcode
          </Text>
          {listName !== undefined && listName.length > 0 && (
            <Text fontSize={12} color="rgba(255, 255, 255, 0.82)" textAlign="center" numberOfLines={1} iosRenderer="core-text">
              {`Adding to ${listName}`}
            </Text>
          )}
        </View>
      </View>
    </View>
  )
}
