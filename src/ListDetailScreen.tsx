import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import {
  List,
  ListDataSource,
  TextInput,
  useKeyboardInset,
  useSafeAreaInsets,
  View,
  type ListItem,
  type ListRenderers,
  type TextInputRef,
} from 'nitro-ui-renderer'
import {
  addItem,
  ApiError,
  clearChecked,
  deleteItem,
  fetchList,
  sortItems,
  updateItem,
  type Item,
  type ListDetail,
} from './api'
import { useConnection, useConnectionOrThrow } from './connection'
import { useTap } from './hooks'
import type { Routes } from './routes'
import { Text } from './Text'
import { useTheme } from './theme'

const POLL_INTERVAL_MS = 2000

// The native list animates snapshots: rows keep their identity, so checking an item
// slides its cell from "To buy" down to "In basket".
type Rows = {
  section: { title: string; showClear: boolean }
  item: { item: Item }
  hint: { text: string }
}

type SectionRow = ListItem<Rows, 'section'>
type ItemRowItem = ListItem<Rows, 'item'>
type HintRowItem = ListItem<Rows, 'hint'>

const listConfig = {
  isContentEqualByType: {
    section: (before: SectionRow, after: SectionRow) =>
      before.data.title === after.data.title && before.data.showClear === after.data.showClear,
    hint: (before: HintRowItem, after: HintRowItem) => before.data.text === after.data.text,
    item: (before: ItemRowItem, after: ItemRowItem) => {
      const a = before.data.item
      const b = after.data.item
      return (
        a.name === b.name &&
        a.quantity === b.quantity &&
        a.note === b.note &&
        a.barcode === b.barcode &&
        a.source === b.source &&
        a.checked === b.checked
      )
    },
  },
}

function buildRows(detail: ListDetail): ListItem<Rows>[] {
  const open = detail.items.filter((item) => item.checked === false)
  const checked = detail.items.filter((item) => item.checked)
  const rows: ListItem<Rows>[] = [
    { type: 'section', key: 'open', data: { title: `To buy · ${open.length}`, showClear: false } },
  ]
  if (open.length === 0) {
    rows.push({
      type: 'hint',
      key: 'open-hint',
      data: {
        text: checked.length > 0
          ? 'Everything is in the basket.'
          : 'Nothing on this list yet. Add something below or scan a barcode.',
      },
    })
  } else {
    for (const item of open) {
      rows.push({ type: 'item', key: item.id, data: { item } })
    }
  }
  if (checked.length > 0) {
    rows.push({ type: 'section', key: 'basket', data: { title: `In basket · ${checked.length}`, showClear: true } })
    for (const item of checked) {
      rows.push({ type: 'item', key: item.id, data: { item } })
    }
  }
  return rows
}

function SectionHeaderRow({ title, showClear, clear }: { title: string; showClear: boolean; clear(): void }) {
  const theme = useTheme()
  const clearTap = useTap(clear)
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
      <Text fontSize={13} fontWeight="semibold" color={theme.muted} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>
        {title}
      </Text>
      {showClear && (
        <View gestureRecognizers={clearTap} layout={{ paddingHorizontal: 8, paddingVertical: 6 }}>
          <Text fontSize={13} fontWeight="semibold" color={theme.accent} numberOfLines={1} iosRenderer="core-text">
            Clear
          </Text>
        </View>
      )}
    </View>
  )
}

function HintRow({ text }: { text: string }) {
  const theme = useTheme()
  return (
    <View layout={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 4 }}>
      <View layout={{ padding: 18, alignItems: 'center' }} style={{ background: theme.card, cornerRadius: 16 }}>
        <Text fontSize={14} lineHeight={20} color={theme.muted} textAlign="center" iosRenderer="label">
          {text}
        </Text>
      </View>
    </View>
  )
}

function ItemRow({ item, onToggle, onRemove }: { item: Item; onToggle(item: Item): void; onRemove(item: Item): void }) {
  const theme = useTheme()
  // A recognizer belongs to one view, so the circle and the text block each get their own.
  const circleTap = useTap(() => onToggle(item))
  const bodyTap = useTap(() => onToggle(item))
  const removeTap = useTap(() => onRemove(item))
  const hasMeta = item.quantity > 1 || item.source === 'scan' || item.note !== null

  return (
    <View layout={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 4 }}>
      <View
        layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 11, paddingLeft: 12, paddingRight: 6, paddingVertical: 10 }}
        style={{ background: theme.card, cornerRadius: 16 }}
      >
        <View
          gestureRecognizers={circleTap}
          layout={{ width: 30, height: 30, justifyContent: 'center', alignItems: 'center', borderWidth: 2 }}
          style={{
            background: item.checked ? theme.accent : theme.card,
            borderColor: item.checked ? theme.accent : theme.line,
            cornerRadius: 15,
          }}
        >
          {item.checked && (
            <Text fontSize={15} fontWeight="bold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
              ✓
            </Text>
          )}
        </View>
        <View gestureRecognizers={bodyTap} layout={{ flex: 1, rowGap: 4, paddingVertical: 1 }}>
          <Text
            fontSize={16}
            fontWeight="semibold"
            color={item.checked ? theme.checkedText : theme.ink}
            numberOfLines={2}
            iosRenderer="label"
          >
            {item.name}
          </Text>
          {hasMeta && (
            <View layout={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6, rowGap: 4 }}>
              {item.quantity > 1 && (
                <View layout={{ paddingHorizontal: 7, paddingVertical: 2 }} style={{ background: theme.accentSoft, cornerRadius: 8 }}>
                  <Text fontSize={11} fontWeight="semibold" color={theme.onAccentSoft} numberOfLines={1} iosRenderer="core-text">
                    {`×${item.quantity}`}
                  </Text>
                </View>
              )}
              {item.source === 'scan' && (
                <View layout={{ paddingHorizontal: 7, paddingVertical: 2 }} style={{ background: theme.scanBg, cornerRadius: 8 }}>
                  <Text fontSize={11} fontWeight="semibold" color={theme.scanText} numberOfLines={1} iosRenderer="core-text">
                    {item.barcode !== null ? `Scanned · ${item.barcode}` : 'Scanned'}
                  </Text>
                </View>
              )}
              {item.note !== null && (
                <Text fontSize={12} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
                  {item.note}
                </Text>
              )}
            </View>
          )}
        </View>
        <View
          gestureRecognizers={removeTap}
          layout={{ width: 36, height: 36, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text fontSize={20} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
            ×
          </Text>
        </View>
      </View>
    </View>
  )
}

export function ListDetailScreen({ route }: { route: { params: Routes['ListDetail'] } }) {
  const { listId } = route.params
  const navigation = useNavigation<StackNavigationProp<Routes, 'ListDetail'>>()
  const connection = useConnectionOrThrow()
  const { forget } = useConnection()
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const keyboardInset = useKeyboardInset()
  const [detail, setDetail] = useState<ListDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const input = useRef<TextInputRef>(null)
  const busyRef = useRef(0)
  const addingRef = useRef(false)
  const mounted = useRef(true)
  const requestSeq = useRef(0)
  const firstSync = useRef(true)
  const [source] = useState(() => new ListDataSource<Rows>(listConfig))

  // Keep the native list in sync with state. The first snapshot is applied without animation;
  // every later change (check, add, delete, scan) is animated by the native list.
  useEffect(() => {
    if (detail === null) return
    source.replaceData(buildRows(detail), firstSync.current === false)
    firstSync.current = false
  }, [detail, source])

  const applyDetail = (updater: (current: ListDetail) => ListDetail) => {
    setDetail((current) => (current === null ? current : updater(current)))
  }

  const load = useCallback(async (silent: boolean) => {
    if (silent && busyRef.current > 0) return
    const seq = ++requestSeq.current
    try {
      const result = await fetchList(connection, listId)
      if (mounted.current === false || seq !== requestSeq.current || busyRef.current > 0) return
      setDetail({ list: result.list, items: sortItems(result.items) })
      setError(null)
    } catch (caught) {
      if (mounted.current === false || seq !== requestSeq.current) return
      if (caught instanceof ApiError && caught.status === 401) {
        forget()
        return
      }
      setError(caught instanceof ApiError ? caught.message : 'Could not reach the server.')
    }
  }, [connection, forget, listId])

  useEffect(() => {
    mounted.current = true
    void load(false)
    const timer = setInterval(() => { void load(true) }, POLL_INTERVAL_MS)
    return () => {
      mounted.current = false
      clearInterval(timer)
    }
  }, [load])

  const handleUnauthorized = (caught: unknown): boolean => {
    if (caught instanceof ApiError && caught.status === 401) {
      forget()
      return true
    }
    return false
  }

  const toggle = async (item: Item) => {
    const nextChecked = !item.checked
    busyRef.current += 1
    applyDetail((current) => ({
      list: current.list,
      items: sortItems(current.items.map((entry) => (
        entry.id === item.id
          ? { ...entry, checked: nextChecked, checkedAt: nextChecked ? Date.now() : null }
          : entry
      ))),
    }))
    let failure: string | null = null
    try {
      const result = await updateItem(connection, listId, item.id, { checked: nextChecked })
      applyDetail((current) => ({
        list: result.list,
        items: sortItems(current.items.map((entry) => (entry.id === result.item.id ? result.item : entry))),
      }))
      setError(null)
    } catch (caught) {
      if (handleUnauthorized(caught)) return
      failure = caught instanceof ApiError ? caught.message : 'Could not update the item.'
    } finally {
      busyRef.current -= 1
    }
    if (failure !== null && mounted.current) {
      setError(failure)
      void load(false)
    }
  }

  const add = async () => {
    const name = draft.trim()
    if (name.length === 0 || addingRef.current) return
    addingRef.current = true
    setAdding(true)
    busyRef.current += 1
    let failure: string | null = null
    try {
      const result = await addItem(connection, listId, name)
      applyDetail((current) => ({
        list: result.list,
        items: sortItems([...current.items.filter((entry) => entry.id !== result.item.id), result.item]),
      }))
      input.current?.setText('')
      setDraft('')
      setError(null)
    } catch (caught) {
      if (handleUnauthorized(caught)) return
      failure = caught instanceof ApiError ? caught.message : 'Could not add the item.'
    } finally {
      busyRef.current -= 1
      addingRef.current = false
      if (mounted.current) setAdding(false)
    }
    if (failure !== null && mounted.current) setError(failure)
  }

  const remove = async (item: Item) => {
    busyRef.current += 1
    let failure: string | null = null
    try {
      const result = await deleteItem(connection, listId, item.id)
      applyDetail((current) => ({
        list: result.list,
        items: current.items.filter((entry) => entry.id !== item.id),
      }))
      setError(null)
    } catch (caught) {
      if (handleUnauthorized(caught)) return
      failure = caught instanceof ApiError ? caught.message : 'Could not remove the item.'
    } finally {
      busyRef.current -= 1
    }
    if (failure !== null && mounted.current) setError(failure)
  }

  const clearBought = async () => {
    busyRef.current += 1
    let failure: string | null = null
    try {
      const result = await clearChecked(connection, listId)
      applyDetail((current) => ({
        list: result.list,
        items: current.items.filter((entry) => entry.checked === false),
      }))
      setError(null)
    } catch (caught) {
      if (handleUnauthorized(caught)) return
      failure = caught instanceof ApiError ? caught.message : 'Could not clear the basket.'
    } finally {
      busyRef.current -= 1
    }
    if (failure !== null && mounted.current) setError(failure)
  }

  // The list cells call into the newest handlers through this ref; the renderers stay stable.
  const actionsRef = useRef({ toggle, remove, clearBought })
  useEffect(() => {
    actionsRef.current = { toggle, remove, clearBought }
  })

  const renderers = useMemo<ListRenderers<Rows>>(() => ({
    section: ({ item }) => (
      <SectionHeaderRow
        title={item.data.title}
        showClear={item.data.showClear}
        clear={() => { void actionsRef.current.clearBought() }}
      />
    ),
    item: ({ item }) => (
      <ItemRow
        item={item.data.item}
        onToggle={(entry) => { void actionsRef.current.toggle(entry) }}
        onRemove={(entry) => { void actionsRef.current.remove(entry) }}
      />
    ),
    hint: ({ item }) => <HintRow text={item.data.text} />,
  }), [])

  const addTap = useTap(() => { void add() })
  const scanTap = useTap(() => navigation.push('Scan', { listId, listName: route.params.name }))
  const retryTap = useTap(() => { void load(false) })
  const canAdd = draft.trim().length > 0 && adding === false

  if (detail === null) {
    return (
      <View layout={{ flex: 1, paddingBottom: insets.bottom }} style={{ background: theme.background }}>
        {error === null ? (
          <View layout={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <Text fontSize={15} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
              Loading…
            </Text>
          </View>
        ) : (
          <View layout={{ flex: 1, paddingHorizontal: 32, justifyContent: 'center', alignItems: 'center' }}>
            <Text fontSize={18} fontWeight="semibold" textAlign="center" iosRenderer="label">
              Can’t load this list.
            </Text>
            <Text fontSize={14} lineHeight={20} color={theme.muted} textAlign="center" layout={{ marginTop: 6 }} iosRenderer="label">
              {error}
            </Text>
            <View
              gestureRecognizers={retryTap}
              layout={{ marginTop: 18, paddingHorizontal: 20, paddingVertical: 11 }}
              style={{ background: theme.accent, cornerRadius: 22 }}
            >
              <Text fontSize={15} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
                Try again
              </Text>
            </View>
          </View>
        )}
      </View>
    )
  }

  return (
    <View layout={{ flex: 1, paddingBottom: insets.bottom + keyboardInset }} style={{ background: theme.background }}>
      {error !== null && (
        <View
          gestureRecognizers={retryTap}
          layout={{ marginTop: insets.top + 8, marginHorizontal: 16, marginBottom: 2, paddingHorizontal: 12, paddingVertical: 9 }}
          style={{ background: theme.dangerSoft, cornerRadius: 12 }}
        >
          <Text fontSize={13} color={theme.danger} numberOfLines={1} iosRenderer="core-text">
            {`${error} Tap to retry.`}
          </Text>
        </View>
      )}

      <List
        dataSource={source}
        renderers={renderers}
        layout={{ flex: 1 }}
        estimatedItemSize={64}
        contentPadding={{ top: error === null ? insets.top + 2 : 4, bottom: 12 }}
        showsVerticalScrollIndicator={false}
      />

      <View layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 }}>
        <TextInput
          ref={input}
          placeholder="Add item"
          onTextChanged={({ text }) => setDraft(text)}
          layout={{ flex: 1, minHeight: 46, paddingHorizontal: 14, paddingVertical: 11 }}
          style={{ background: theme.field, cornerRadius: 23 }}
        />
        <View
          gestureRecognizers={scanTap}
          layout={{ height: 46, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center' }}
          style={{ background: theme.accentSoft, cornerRadius: 23 }}
        >
          <Text fontSize={15} fontWeight="semibold" color={theme.onAccentSoft} numberOfLines={1} iosRenderer="core-text">
            Scan
          </Text>
        </View>
        <View
          gestureRecognizers={addTap}
          layout={{ height: 46, paddingHorizontal: 18, justifyContent: 'center', alignItems: 'center' }}
          style={{ background: canAdd ? theme.accent : theme.accentDisabled, cornerRadius: 23 }}
        >
          <Text fontSize={15} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
            {adding ? 'Adding…' : 'Add'}
          </Text>
        </View>
      </View>
    </View>
  )
}
