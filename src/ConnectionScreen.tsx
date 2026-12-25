import { useEffect, useRef, useState } from 'react'
import {
  ScrollView,
  ScrollViewContent,
  TextInput,
  useKeyboardInset,
  useSafeAreaInsets,
  View,
  type TextInputRef,
} from 'nitro-ui-renderer'
import { ApiError, fetchLists } from './api'
import { useTap } from './hooks'
import { DEFAULT_SERVER_URL, makeConnection, type Connection } from './storage'
import { Text } from './Text'
import { useTheme } from './theme'

interface ConnectionScreenProps {
  mode: 'join' | 'settings'
  initial?: Connection
  /** A connection from a setup link; the Join screen fills it in and connects with it. */
  incoming?: Connection
  onConnected(connection: Connection): void
  onForget?(): void
}

/** Onboarding when no code is saved, or the Settings screen to change code/server. */
export function ConnectionScreen({ mode, initial, incoming, onConnected, onForget }: ConnectionScreenProps) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const [serverUrl, setServerUrl] = useState(initial?.serverUrl ?? DEFAULT_SERVER_URL)
  const [code, setCode] = useState(initial?.code ?? '')
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const serverInput = useRef<TextInputRef>(null)
  const codeInput = useRef<TextInputRef>(null)
  const busyRef = useRef(false)
  const appliedIncoming = useRef<Connection | undefined>(undefined)
  const standalone = mode === 'join'

  const join = async (connection: Connection) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(undefined)
    try {
      await fetchLists(connection)
      onConnected(connection)
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setError('That code didn’t work. Check it with whoever invited you.')
      } else if (caught instanceof ApiError) {
        setError(caught.message)
      } else {
        setError('Something went wrong. Try again.')
      }
      busyRef.current = false
      setBusy(false)
    }
  }

  // A setup link fills both fields and connects right away.
  useEffect(() => {
    if (standalone === false || incoming === undefined || appliedIncoming.current === incoming) return
    appliedIncoming.current = incoming
    setServerUrl(incoming.serverUrl)
    setCode(incoming.code)
    serverInput.current?.setText(incoming.serverUrl)
    codeInput.current?.setText(incoming.code)
    void join(incoming)
  }, [incoming, standalone])

  const submit = () => {
    let connection: Connection
    try {
      connection = makeConnection(serverUrl, code)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Check the server address and code.')
      return
    }
    void join(connection)
  }

  const submitTap = useTap(submit)
  const forgetTap = useTap(() => { onForget?.() })
  const canSubmit = code.trim().length > 0 && busy === false

  return (
    <View layout={{ flex: 1, paddingBottom: insets.bottom + keyboardInset }} style={{ background: theme.background }}>
      <ScrollView contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent
          layout={{
            paddingTop: insets.top + (standalone ? 48 : 16),
            paddingHorizontal: 24,
            paddingBottom: 32,
          }}
        >
          {standalone ? (
            <>
              <Text fontSize={34} fontWeight="bold" color={theme.ink} numberOfLines={1} iosRenderer="core-text">
                Our shopping list
              </Text>
              <Text fontSize={15} lineHeight={22} color={theme.muted} layout={{ marginTop: 10 }} iosRenderer="label">
                One shared list for everyone at home. Enter the household code to join.
              </Text>
            </>
          ) : (
            <>
              <Text fontSize={26} fontWeight="bold" color={theme.ink} numberOfLines={1} iosRenderer="core-text">
                Connection
              </Text>
              <Text fontSize={14} lineHeight={20} color={theme.muted} layout={{ marginTop: 6 }} iosRenderer="label">
                Change the household code or the server this device talks to.
              </Text>
            </>
          )}

          <Text fontSize={13} fontWeight="semibold" color={theme.muted} layout={{ marginTop: 28 }} numberOfLines={1} iosRenderer="core-text">
            Server
          </Text>
          <TextInput
            ref={serverInput}
            defaultValue={serverUrl}
            placeholder="https://shoppinglist.343max.de"
            onTextChanged={({ text }) => setServerUrl(text)}
            layout={{ marginTop: 8, minHeight: 48, paddingHorizontal: 14, paddingVertical: 12 }}
            style={{ background: theme.field, cornerRadius: 12 }}
          />

          <Text fontSize={13} fontWeight="semibold" color={theme.muted} layout={{ marginTop: 18 }} numberOfLines={1} iosRenderer="core-text">
            Household code
          </Text>
          <TextInput
            ref={codeInput}
            defaultValue={code}
            placeholder="e.g. sunny-otter-123"
            onTextChanged={({ text }) => setCode(text)}
            layout={{ marginTop: 8, minHeight: 48, paddingHorizontal: 14, paddingVertical: 12 }}
            style={{ background: theme.field, cornerRadius: 12 }}
          />

          {error !== undefined && (
            <Text fontSize={14} lineHeight={20} color={theme.danger} layout={{ marginTop: 12 }} iosRenderer="label">
              {error}
            </Text>
          )}

          <View
            gestureRecognizers={submitTap}
            layout={{ height: 52, marginTop: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
            style={{ background: canSubmit ? theme.accent : theme.accentDisabled, cornerRadius: 26 }}
          >
            <Text fontSize={16} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
              {busy ? 'Checking…' : standalone ? 'Join list' : 'Save connection'}
            </Text>
          </View>

          {standalone === false && onForget !== undefined && (
            <>
              <View
                gestureRecognizers={forgetTap}
                layout={{ height: 48, marginTop: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                style={{ background: theme.dangerSoft, cornerRadius: 24 }}
              >
                <Text fontSize={15} fontWeight="semibold" color={theme.danger} numberOfLines={1} iosRenderer="core-text">
                  Forget this device
                </Text>
              </View>
              <Text fontSize={12} lineHeight={17} color={theme.muted} textAlign="center" layout={{ marginTop: 10 }} iosRenderer="label">
                Your lists stay on the server. You can join again with the code.
              </Text>
            </>
          )}
        </ScrollViewContent>
      </ScrollView>
    </View>
  )
}
