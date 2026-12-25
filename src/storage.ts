import { MMKV } from 'nitro-mmkv'

export const DEFAULT_SERVER_URL = 'https://shoppinglist.343max.de'

export interface Connection {
  serverUrl: string
  code: string
}

const storage = new MMKV({ id: 'shopping-list' })
const CONNECTION_KEY = 'connection.v1'

export function makeConnection(serverUrl: string, code: string): Connection {
  let url = serverUrl.trim()
  if (url.length === 0) throw new Error('Enter the server address.')
  if (/^https?:\/\//i.test(url) === false) url = `https://${url}`
  url = url.replace(/\/+$/, '')
  const trimmedCode = code.trim()
  if (trimmedCode.length === 0) throw new Error('Enter the household code.')
  return { serverUrl: url, code: trimmedCode }
}

export function loadConnection(): Connection | undefined {
  try {
    const raw = storage.getString(CONNECTION_KEY)
    if (raw === undefined) return undefined
    const parsed = JSON.parse(raw) as Partial<Connection> | null
    if (
      typeof parsed?.serverUrl === 'string' &&
      typeof parsed.code === 'string' &&
      parsed.serverUrl.length > 0 &&
      parsed.code.length > 0
    ) {
      return { serverUrl: parsed.serverUrl, code: parsed.code }
    }
  } catch (error) {
    console.warn('Could not read the saved connection.', error)
  }
  return undefined
}

export function saveConnection(connection: Connection) {
  try {
    storage.set(CONNECTION_KEY, JSON.stringify(connection))
  } catch (error) {
    console.warn('Could not save the connection.', error)
  }
}

export function clearConnection() {
  try {
    storage.remove(CONNECTION_KEY)
  } catch (error) {
    console.warn('Could not clear the connection.', error)
  }
}
