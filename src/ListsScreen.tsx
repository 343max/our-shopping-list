import { useCallback, useEffect, useRef, useState } from 'react'
import { useOTA } from 'nitro-ota'
import { useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { ScrollView, ScrollViewContent, useSafeAreaInsets, View } from 'nitro-ui-renderer'
import { ApiError, fetchLists, type ListSummary } from './api'
import { useConnection } from './connection'
import { formatRelativeTime } from './format'
import { useTap } from './hooks'
import { NewListSheet } from './NewListSheet'
import type { Routes } from './routes'
import { Text } from './Text'
import { useTheme } from './theme'

const POLL_INTERVAL_MS = 3000

function ListCard({ list, open }: { list: ListSummary; open(): void }) {
  const theme = useTheme()
  const tap = useTap(open)

  let pillLabel = 'Empty'
  let pillBackground = theme.field
  let pillText = theme.muted
  if (list.uncheckedCount > 0) {
    pillLabel = `${list.uncheckedCount} to buy`
    pillBackground = theme.accent
    pillText = theme.onAccent
  } else if (list.checkedCount > 0) {
    pillLabel = 'All done'
    pillBackground = theme.accentSoft
    pillText = theme.onAccentSoft
  }

  return (
    <View gestureRecognizers={tap} layout={{ padding: 16, rowGap: 8 }} style={{ background: theme.card, cornerRadius: 18 }}>
      <View layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 10 }}>
        <Text fontSize={18} fontWeight="semibold" color={theme.ink} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>
          {list.name}
        </Text>
        <View layout={{ paddingHorizontal: 10, paddingVertical: 5 }} style={{ background: pillBackground, cornerRadius: 13 }}>
          <Text fontSize={12} fontWeight="semibold" color={pillText} numberOfLines={1} iosRenderer="core-text">
            {pillLabel}
          </Text>
        </View>
      </View>
      {list.preview.length > 0 ? (
        <Text key="preview" fontSize={14} lineHeight={19} color={theme.muted} numberOfLines={2} iosRenderer="label">
          {list.preview.join('  ·  ')}
        </Text>
      ) : (
        <Text key="empty" fontSize={14} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
          Nothing to buy yet.
        </Text>
      )}
      <View layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
        <View layout={{ flex: 1 }}>
          {list.checkedCount > 0 && (
            <Text fontSize={12} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
              {`${list.checkedCount} in basket`}
            </Text>
          )}
        </View>
        <Text fontSize={12} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
          {`Updated ${formatRelativeTime(list.updatedAt)}`}
        </Text>
      </View>
    </View>
  )
}

export function ListsScreen() {
  const navigation = useNavigation<StackNavigationProp<Routes, 'Lists'>>()
  const { connection, forget } = useConnection()
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const [lists, setLists] = useState<ListSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const requestSeq = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(async () => {
    if (connection === undefined) return
    const seq = ++requestSeq.current
    try {
      const result = await fetchLists(connection)
      if (mounted.current === false || seq !== requestSeq.current) return
      setLists(result)
      setError(null)
    } catch (caught) {
      if (mounted.current === false || seq !== requestSeq.current) return
      if (caught instanceof ApiError && caught.status === 401) {
        forget()
        return
      }
      setError(caught instanceof ApiError ? caught.message : 'Could not reach the server.')
    }
  }, [connection, forget])

  useEffect(() => {
    mounted.current = true
    void load()
    const timer = setInterval(() => { void load() }, POLL_INTERVAL_MS)
    return () => {
      mounted.current = false
      clearInterval(timer)
    }
  }, [load])

  const ota = useOTA({ checkOnMount: true, autoDownload: true })
  useEffect(() => {
    // The list overview is usable, so an OTA release that booted us is healthy.
    ota.confirmReady()
  }, [ota.confirmReady])
  const restartTap = useTap(ota.reload)
  const runningRelease = ota.state?.runningReleaseId ?? ''

  const newListTap = useTap(() => setCreating(true))
  const scanTap = useTap(() => navigation.push('Scan'))
  const settingsTap = useTap(() => navigation.push('Settings'))
  const retryTap = useTap(() => { void load() })

  const totalToBuy = lists?.reduce((sum, list) => sum + list.uncheckedCount, 0) ?? 0
  const summary = lists === null
    ? 'Loading…'
    : `${lists.length} ${lists.length === 1 ? 'list' : 'lists'} · ${totalToBuy} ${totalToBuy === 1 ? 'item' : 'items'} to buy`

  let content
  if (lists === null) {
    if (error !== null) {
      content = (
        <View key="load-error" layout={{ flex: 1, paddingHorizontal: 32, justifyContent: 'center', alignItems: 'center' }}>
          <Text fontSize={18} fontWeight="semibold" textAlign="center" iosRenderer="label">
            Can’t reach the shopping list.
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
      )
    } else {
      content = (
        <View key="loading" layout={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <Text fontSize={15} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
            Loading…
          </Text>
        </View>
      )
    }
  } else if (lists.length === 0) {
    content = (
      <View key="empty" layout={{ flex: 1, paddingHorizontal: 36, justifyContent: 'center', alignItems: 'center' }}>
        <Text fontSize={19} fontWeight="semibold" textAlign="center" iosRenderer="label">
          No lists yet
        </Text>
        <Text fontSize={14} lineHeight={20} color={theme.muted} textAlign="center" layout={{ marginTop: 6 }} iosRenderer="label">
          Create one for your next shop, a party or the hardware store. Everyone with the household code sees it.
        </Text>
      </View>
    )
  } else {
    content = (
      <ScrollView key="lists" contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false}>
        <ScrollViewContent layout={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 16, rowGap: 10 }}>
          {lists.map((list) => (
            <ListCard
              key={list.id}
              list={list}
              open={() => navigation.push('ListDetail', { listId: list.id, name: list.name })}
            />
          ))}
        </ScrollViewContent>
      </ScrollView>
    )
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.background }}>
      <View layout={{ paddingTop: insets.top + 16, paddingHorizontal: 20, paddingBottom: 8 }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
          <Text fontSize={32} fontWeight="bold" color={theme.ink} numberOfLines={1} iosRenderer="core-text" layout={{ flex: 1 }}>
            Our lists
          </Text>
          <View
            gestureRecognizers={settingsTap}
            layout={{ paddingHorizontal: 13, paddingVertical: 8 }}
            style={{ background: theme.accentSoft, cornerRadius: 16 }}
          >
            <Text fontSize={13} fontWeight="semibold" color={theme.onAccentSoft} numberOfLines={1} iosRenderer="core-text">
              Settings
            </Text>
          </View>
        </View>
        <Text fontSize={14} color={theme.muted} layout={{ marginTop: 5 }} numberOfLines={1} iosRenderer="core-text">
          {summary}
        </Text>
        {runningRelease.length > 0 && (
          <Text fontSize={11} color={theme.muted} layout={{ marginTop: 3 }} numberOfLines={1} iosRenderer="core-text">
            {`Running over-the-air release ${runningRelease}`}
          </Text>
        )}
      </View>

      {ota.status === 'ready' && (
        <View
          gestureRecognizers={restartTap}
          layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 10, marginHorizontal: 20, marginTop: 4, marginBottom: 6, paddingHorizontal: 14, paddingVertical: 10 }}
          style={{ background: theme.accentSoft, cornerRadius: 14 }}
        >
          <View layout={{ flex: 1, rowGap: 1 }}>
            <Text fontSize={14} fontWeight="semibold" color={theme.onAccentSoft} numberOfLines={1} iosRenderer="core-text">
              Update ready
            </Text>
            <Text fontSize={12} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
              Downloaded over the air. Restart to apply.
            </Text>
          </View>
          <View layout={{ paddingHorizontal: 12, paddingVertical: 7 }} style={{ background: theme.accent, cornerRadius: 16 }}>
            <Text fontSize={13} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
              Restart
            </Text>
          </View>
        </View>
      )}

      {lists !== null && error !== null && (
        <View
          gestureRecognizers={retryTap}
          layout={{ marginHorizontal: 20, marginTop: 4, marginBottom: 6, paddingHorizontal: 14, paddingVertical: 10 }}
          style={{ background: theme.dangerSoft, cornerRadius: 12 }}
        >
          <Text fontSize={13} color={theme.danger} numberOfLines={1} iosRenderer="core-text">
            {`${error} Tap to retry.`}
          </Text>
        </View>
      )}

      {content}

      <View layout={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 12 }}>
        <View layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 10 }}>
          <View
            gestureRecognizers={scanTap}
            layout={{ height: 52, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
            style={{ background: theme.accentSoft, cornerRadius: 26 }}
          >
            <Text fontSize={16} fontWeight="semibold" color={theme.onAccentSoft} numberOfLines={1} iosRenderer="core-text">
              Scan
            </Text>
          </View>
          <View
            gestureRecognizers={newListTap}
            layout={{ flex: 1, height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
            style={{ background: theme.accent, cornerRadius: 26 }}
          >
            <Text fontSize={16} fontWeight="semibold" color={theme.onAccent} numberOfLines={1} iosRenderer="core-text">
              +  New list
            </Text>
          </View>
        </View>
      </View>

      {creating && (
        <NewListSheet
          onClose={() => setCreating(false)}
          onCreated={(list) => {
            setCreating(false)
            setLists((current) => (current === null ? [list] : [list, ...current.filter((entry) => entry.id !== list.id)]))
            navigation.push('ListDetail', { listId: list.id, name: list.name })
          }}
        />
      )}
    </View>
  )
}
