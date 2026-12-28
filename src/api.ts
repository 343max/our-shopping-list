import type { Connection } from './storage'

export interface ListSummary {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  uncheckedCount: number
  checkedCount: number
  preview: string[]
}

export interface Item {
  id: string
  listId: string
  name: string
  quantity: number
  note: string | null
  barcode: string | null
  source: string
  checked: boolean
  createdAt: number
  updatedAt: number
  checkedAt: number | null
}

export interface ListDetail {
  list: ListSummary
  items: Item[]
}

export interface ItemMutationResult {
  item: Item
  list: ListSummary
}

export interface AddItemResult extends ItemMutationResult {
  outcome: 'added' | 'incremented' | 'reopened'
}

export interface ScanResult extends ItemMutationResult {
  ok: true
  outcome: 'added' | 'incremented' | 'reopened'
  lookup: string
  product: {
    barcode: string
    name: string
    brand: string | null
  }
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(
  connection: Connection,
  path: string,
  init?: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown },
): Promise<T> {
  const url = `${connection.serverUrl.replace(/\/+$/, '')}${path}`
  const run = async (): Promise<T> => {
    let response: Awaited<ReturnType<typeof fetch>>
    try {
      response = await fetch(url, {
        method: init?.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${connection.code}`,
          ...(init?.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      })
    } catch (error) {
      throw new ApiError('Could not reach the server.', 0)
    }
    if (response.ok === false) {
      let message = `Request failed (HTTP ${response.status}).`
      try {
        const data = (await response.json()) as { error?: unknown }
        if (typeof data.error === 'string' && data.error.length > 0) message = data.error
      } catch {
        // Keep the generic message when the body is not JSON.
      }
      throw new ApiError(message, response.status)
    }
    return (await response.json()) as T
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ApiError('The server took too long to answer.', 0)), 15000)
  })
  try {
    return await Promise.race([run(), timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Open items first (newest first, so just-added items are on top), then checked items (most recently checked first). */
export function sortItems(items: readonly Item[]): Item[] {
  return [...items].sort((a, b) => {
    if (a.checked !== b.checked) return a.checked ? 1 : -1
    if (a.checked === false) return b.createdAt - a.createdAt
    return (b.checkedAt ?? 0) - (a.checkedAt ?? 0)
  })
}

export async function fetchLists(connection: Connection): Promise<ListSummary[]> {
  const data = await request<{ lists: ListSummary[] }>(connection, '/api/lists')
  return data.lists
}

export async function createList(connection: Connection, name: string): Promise<ListSummary> {
  const data = await request<{ list: ListSummary }>(connection, '/api/lists', { method: 'POST', body: { name } })
  return data.list
}

export async function deleteList(connection: Connection, listId: string): Promise<void> {
  await request<{ ok: true }>(connection, `/api/lists/${encodeURIComponent(listId)}`, { method: 'DELETE' })
}

export async function fetchList(connection: Connection, listId: string): Promise<ListDetail> {
  return request<ListDetail>(connection, `/api/lists/${encodeURIComponent(listId)}`)
}

export async function addItem(connection: Connection, listId: string, name: string): Promise<AddItemResult> {
  return request<AddItemResult>(connection, `/api/lists/${encodeURIComponent(listId)}/items`, {
    method: 'POST',
    body: { name },
  })
}

export async function scanBarcode(
  connection: Connection,
  barcode: string,
  options?: { listId?: string; listName?: string },
): Promise<ScanResult> {
  return request<ScanResult>(connection, '/api/scan', {
    method: 'POST',
    body: {
      barcode,
      ...(options?.listId !== undefined ? { listId: options.listId } : {}),
      ...(options?.listName !== undefined ? { listName: options.listName } : {}),
    },
  })
}

export async function updateItem(
  connection: Connection,
  listId: string,
  itemId: string,
  changes: { checked?: boolean; name?: string; quantity?: number; note?: string | null },
): Promise<ItemMutationResult> {
  return request<ItemMutationResult>(
    connection,
    `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`,
    { method: 'PATCH', body: changes },
  )
}

export async function deleteItem(
  connection: Connection,
  listId: string,
  itemId: string,
): Promise<{ list: ListSummary }> {
  return request<{ ok: true; list: ListSummary }>(
    connection,
    `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' },
  )
}

export async function clearChecked(connection: Connection, listId: string): Promise<{ removed: number; list: ListSummary }> {
  return request<{ ok: true; removed: number; list: ListSummary }>(
    connection,
    `/api/lists/${encodeURIComponent(listId)}/clear-checked`,
    { method: 'POST' },
  )
}
