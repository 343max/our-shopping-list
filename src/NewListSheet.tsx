import { useEffect, useRef, useState } from 'react'
import { Keyboard, TextInput, useKeyboardInset, useSafeAreaInsets, View, type TextInputRef } from 'nitro-ui-renderer'
import { ApiError, createList, type ListSummary } from './api'
import { useConnectionOrThrow } from './connection'
import { useTap } from './hooks'
import { Text } from './Text'
import { useTheme } from './theme'

interface NewListSheetProps {
  onClose(): void
  onCreated(list: ListSummary): void
}

/** Bottom sheet over the lists screen that creates a new list. */
export function NewListSheet({ onClose, onCreated }: NewListSheetProps) {
  const connection = useConnectionOrThrow()
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const input = useRef<TextInputRef>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    const timer = setTimeout(() => { input.current?.focus() }, 250)
    return () => {
      mounted.current = false
      clearTimeout(timer)
    }
  }, [])

  const canCreate = name.trim().length > 0 && busy === false

  const create = async () => {
    if (canCreate === false) return
    setBusy(true)
    setError(undefined)
    try {
      const list = await createList(connection, name.trim())
      void Keyboard.dismiss()
      onCreated(list)
    } catch (caught) {
      if (mounted.current === false) return
      setError(caught instanceof ApiError ? caught.message : 'Could not create the list.')
      setBusy(false)
    }
  }

  const createTap = useTap(() => { void create() })
  const cancelTap = useTap(() => {
    if (busy) return
    void Keyboard.dismiss()
    onClose()
  })

  return (
    <View
      layout={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', paddingBottom: insets.bottom + keyboardInset }}
      style={{ background: 'rgba(8, 20, 16, 0.42)' }}
    >
      <View
        layout={{ marginHorizontal: 12, marginBottom: 8, padding: 18, rowGap: 12 }}
        style={{ background: theme.card, cornerRadius: 24 }}
      >
        <Text fontSize={19} fontWeight="bold" color={theme.ink} numberOfLines={1} iosRenderer="core-text">
          New list
        </Text>
        <Text fontSize={13} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
          Name it so everyone knows what to add.
        </Text>
        <TextInput
          ref={input}
          defaultValue=""
          placeholder="e.g. Weekly shop"
          onTextChanged={({ text }) => setName(text)}
          layout={{ minHeight: 48, paddingHorizontal: 14, paddingVertical: 12 }}
          style={{ background: theme.field, cornerRadius: 14 }}
        />
        {error !== undefined && (
          <Text fontSize={13} color={theme.danger} numberOfLines={1} iosRenderer="core-text">
            {error}
          </Text>
        )}
        <View layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 10, marginTop: 2 }}>
          <View
            gestureRecognizers={cancelTap}
            layout={{ height: 48, paddingHorizontal: 18, justifyContent: 'center', alignItems: 'center' }}
            style={{ background: theme.field, cornerRadius: 24 }}
          >
            <Text fontSize={15} fontWeight="semibold" color={theme.muted} numberOfLines={1} iosRenderer="core-text">
              Cancel
            </Text>
          </View>
          <View layout={{ flex: 1 }} />
          <View
            gestureRecognizers={createTap}
            layout={{ height: 48, paddingHorizontal: 22, justifyContent: 'center', alignItems: 'center' }}
            style={{ background: canCreate ? theme.accent : theme.accentDisabled, cornerRadius: 24 }}
          >
            <Text fontSize={15} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
              {busy ? 'Creating…' : 'Create list'}
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}
