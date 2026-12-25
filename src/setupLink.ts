import { useEffect, useRef } from 'react'
import { useWindowScene } from 'nitro-ui-renderer'
import { makeConnection, type Connection } from './storage'

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Parses a setup link:
 *
 *   <bundle-identifier>://setup/?endpoint=<server url>&secret=<household code>
 *
 * For example: de.343max.shoppinglist://setup/?endpoint=https%3A%2F%2Fshoppinglist.343max.de&secret=sunny-otter-123
 *
 * iOS only delivers URLs to the app whose registered scheme they use, so the scheme itself is not checked here.
 * Returns undefined for any other URL or when endpoint/secret are missing.
 */
export function parseSetupLink(raw: string): Connection | undefined {
  const match = /^[a-z][a-z0-9+.-]*:\/\/setup\/?\?(.*)$/i.exec(raw.trim())
  if (match === null) return undefined
  const params = new Map<string, string>()
  for (const part of (match[1] ?? '').split('&')) {
    if (part.length === 0) continue
    const equals = part.indexOf('=')
    const key = decode(equals === -1 ? part : part.slice(0, equals)).toLowerCase()
    const value = equals === -1 ? '' : decode(part.slice(equals + 1))
    if (params.has(key) === false) params.set(key, value)
  }
  const endpoint = params.get('endpoint')
  // `code` is accepted as an alias for `secret`.
  const secret = params.get('secret') ?? params.get('code')
  if (endpoint === undefined || secret === undefined) return undefined
  try {
    return makeConnection(endpoint, secret)
  } catch {
    return undefined
  }
}

/**
 * Calls onLink for the setup link that launched the app (if any) and for every setup link that
 * reaches it while it runs. Other URLs and malformed setup links are ignored.
 */
export function useSetupLinks(onLink: (connection: Connection) => void) {
  const scene = useWindowScene()
  const callback = useRef(onLink)
  useEffect(() => {
    callback.current = onLink
  })
  const seenInitial = useRef<Set<string>>(new Set())
  useEffect(() => {
    const deliver = (raw: string) => {
      const connection = parseSetupLink(raw)
      if (connection !== undefined) callback.current(connection)
    }
    for (const raw of scene.initialURLs) {
      if (seenInitial.current.has(raw)) continue
      seenInitial.current.add(raw)
      deliver(raw)
    }
    const subscription = scene.addOnOpenURLListener(deliver)
    return () => subscription.remove()
  }, [scene])
}
