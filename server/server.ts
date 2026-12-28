/**
 * Our Shopping List — backend API
 *
 * A single-file Bun server with SQLite storage, shared household lists and a scanner endpoint.
 * Run with: bun run server/server.ts
 */
import { Database } from 'bun:sqlite'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'

const PORT = Number(process.env.PORT ?? 3000)
const DB_PATH = process.env.DB_PATH ?? join(import.meta.dir, 'data', 'shopping-list.db')
const ACCESS_CODES = (process.env.ACCESS_CODES ?? '').split(',').map((code) => code.trim()).filter((code) => code.length > 0)
const SCAN_KEY = (process.env.SCAN_KEY ?? '').trim()
const SCAN_LIST_NAME = (process.env.SCAN_LIST_NAME ?? 'Shopping').trim() || 'Shopping'
const OFF_URL = (process.env.OPEN_FOOD_FACTS_URL ?? 'https://world.openfoodfacts.org').replace(/\/+$/, '')
// Static files written by ota-selfhost/publish.ts: signed catalogs and content-addressed OTA objects.
const OTA_DIR = (process.env.OTA_DIR ?? join(dirname(DB_PATH), 'ota')).replace(/\/+$/, '')
// Static install page files (index.html, manifest.plist, app.ipa, icon.png) written by the deploy script.
const INSTALL_DIR = (process.env.INSTALL_DIR ?? join(dirname(DB_PATH), 'install')).replace(/\/+$/, '')
const SERVICE = 'our-shopping-list'

if (ACCESS_CODES.length === 0) {
  console.error('ACCESS_CODES must be set (comma-separated list of household codes).')
  process.exit(1)
}

mkdirSync(dirname(DB_PATH), { recursive: true })
const db = new Database(DB_PATH)
db.exec('PRAGMA journal_mode = WAL;')
db.exec('PRAGMA foreign_keys = ON;')
db.exec(`
  CREATE TABLE IF NOT EXISTS lists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    note TEXT,
    barcode TEXT,
    source TEXT NOT NULL DEFAULT 'app',
    checked INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    checked_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS items_list_id ON items(list_id);
  CREATE TABLE IF NOT EXISTS products (
    barcode TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    brand TEXT,
    fetched_at INTEGER NOT NULL
  );
`)

// ---------------------------------------------------------------------------
// Types & row mapping
// ---------------------------------------------------------------------------

interface ListRow {
  id: string
  name: string
  created_at: number
  updated_at: number
}

interface ItemRow {
  id: string
  list_id: string
  name: string
  quantity: number
  note: string | null
  barcode: string | null
  source: string
  checked: number
  created_at: number
  updated_at: number
  checked_at: number | null
}

interface Item {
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

interface ListSummary {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  uncheckedCount: number
  checkedCount: number
  preview: string[]
}

function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    listId: row.list_id,
    name: row.name,
    quantity: row.quantity,
    note: row.note,
    barcode: row.barcode,
    source: row.source,
    checked: row.checked === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    checkedAt: row.checked_at,
  }
}

const listQueries = {
  all: db.query<ListRow, []>('SELECT * FROM lists ORDER BY updated_at DESC, created_at DESC'),
  byId: db.query<ListRow, [string]>('SELECT * FROM lists WHERE id = ?'),
  byName: db.query<ListRow, [string]>('SELECT * FROM lists WHERE lower(name) = lower(?) LIMIT 1'),
  insert: db.query<unknown, [string, string, number, number]>('INSERT INTO lists (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)'),
  rename: db.query<unknown, [string, number, string]>('UPDATE lists SET name = ?, updated_at = ? WHERE id = ?'),
  touch: db.query<unknown, [number, string]>('UPDATE lists SET updated_at = ? WHERE id = ?'),
  remove: db.query<unknown, [string]>('DELETE FROM lists WHERE id = ?'),
}

const itemQueries = {
  byList: db.query<ItemRow, [string]>(
    'SELECT * FROM items WHERE list_id = ? ORDER BY checked ASC, CASE WHEN checked = 0 THEN created_at END ASC, checked_at DESC',
  ),
  byId: db.query<ItemRow, [string, string]>('SELECT * FROM items WHERE list_id = ? AND id = ?'),
  byBarcode: db.query<ItemRow, [string, string]>(
    'SELECT * FROM items WHERE list_id = ? AND barcode = ? ORDER BY checked ASC, created_at ASC LIMIT 1',
  ),
  byName: db.query<ItemRow, [string, string]>(
    'SELECT * FROM items WHERE list_id = ? AND lower(name) = lower(?) ORDER BY checked ASC, created_at ASC LIMIT 1',
  ),
  counts: db.query<{ unchecked: number | null; checked: number | null }, [string]>(
    'SELECT SUM(CASE WHEN checked = 0 THEN 1 ELSE 0 END) AS unchecked, SUM(CASE WHEN checked = 1 THEN 1 ELSE 0 END) AS checked FROM items WHERE list_id = ?',
  ),
  preview: db.query<{ name: string }, [string]>('SELECT name FROM items WHERE list_id = ? AND checked = 0 ORDER BY created_at ASC LIMIT 4'),
  insert: db.query<unknown, [string, string, string, number, string | null, string | null, string, number, number]>(
    'INSERT INTO items (id, list_id, name, quantity, note, barcode, source, checked, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)',
  ),
  remove: db.query<unknown, [string, string]>('DELETE FROM items WHERE list_id = ? AND id = ?'),
  clearChecked: db.query<unknown, [string]>('DELETE FROM items WHERE list_id = ? AND checked = 1'),
}

const productQueries = {
  byBarcode: db.query<{ barcode: string; name: string; brand: string | null; fetched_at: number }, [string]>(
    'SELECT * FROM products WHERE barcode = ?',
  ),
  upsert: db.query<unknown, [string, string, string | null, number]>(
    'INSERT INTO products (barcode, name, brand, fetched_at) VALUES (?, ?, ?, ?) ON CONFLICT(barcode) DO UPDATE SET name = excluded.name, brand = excluded.brand, fetched_at = excluded.fetched_at',
  ),
}

function summarizeList(row: ListRow): ListSummary {
  const counts = itemQueries.counts.get(row.id)
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    uncheckedCount: counts?.unchecked ?? 0,
    checkedCount: counts?.checked ?? 0,
    preview: itemQueries.preview.all(row.id).map((item) => item.name),
  }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function fail(message: string, status: number): Response {
  return json({ error: message }, status)
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json()
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
    return body as Record<string, unknown>
  } catch {
    return null
  }
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

function matches(value: string, expected: string): boolean {
  return timingSafeEqual(digest(value), digest(expected))
}

function bearerToken(req: Request): string {
  const header = req.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match?.[1]?.trim() ?? ''
}

function isAccessCode(token: string): boolean {
  if (token.length === 0) return false
  return ACCESS_CODES.some((code) => matches(token, code))
}

/** Access codes unlock the app API; the scan key (or an access code) unlocks /api/scan. */
function isAuthorized(req: Request, allowScanKey: boolean): boolean {
  const token = bearerToken(req)
  if (isAccessCode(token)) return true
  if (!allowScanKey) return false
  const scanKey = (req.headers.get('x-scan-key') ?? '').trim()
  return SCAN_KEY.length > 0 && (matches(scanKey, SCAN_KEY) || matches(token, SCAN_KEY))
}

const STATIC_CONTENT_TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.gz': 'application/gzip',
  '.notapat1': 'application/octet-stream',
  '.ipa': 'application/octet-stream',
  '.plist': 'application/xml; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

/** Serves a public static file from baseDir. Rejects traversal and missing files with 404. */
async function serveStaticFile(baseDir: string, relative: string, cacheControl: (relative: string) => string, head = false): Promise<Response> {
  let decoded: string
  try {
    decoded = decodeURIComponent(relative)
  } catch {
    return fail('Not found.', 404)
  }
  if (decoded.length === 0 || decoded.includes('\0') || decoded.includes('..') || decoded.startsWith('/')) {
    return fail('Not found.', 404)
  }
  let filePath = join(baseDir, decoded)
  if (filePath.startsWith(`${baseDir}${sep}`) === false) return fail('Not found.', 404)
  if (decoded.endsWith('/') === false && (await Bun.file(filePath).exists()) === false) {
    // Folders such as /install/dev/ serve their index.html at the normalized path.
    const indexPath = join(filePath, 'index.html')
    if ((await Bun.file(indexPath).exists()) === true) {
      filePath = indexPath
      decoded = `${decoded}/index.html`
    }
  }
  const file = Bun.file(filePath)
  if ((await file.exists()) === false) return fail('Not found.', 404)
  const dot = decoded.lastIndexOf('.')
  const extension = dot === -1 ? '' : decoded.slice(dot).toLowerCase()
  return new Response(head ? null : file, {
    headers: {
      'content-type': STATIC_CONTENT_TYPES[extension] ?? 'application/octet-stream',
      'content-length': String(file.size),
      'cache-control': cacheControl(decoded),
    },
  })
}

/** OTA catalogs are revalidated; content-addressed objects, patches and assets never change. */
function otaCacheControl(relative: string): string {
  const immutable = relative.startsWith('objects/') || relative.startsWith('patches/') || relative.startsWith('assets/')
  return immutable ? 'public, max-age=31536000, immutable' : 'no-cache'
}

function requireString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length < min || trimmed.length > max) return null
  return trimmed
}

/** Validates a scanned code verbatim: 1–256 printable characters, no control chars, not whitespace-only. */
function requireScanCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.length < 1 || value.length > 256) return null
  if (value.trim().length === 0) return null
  if (/[\u0000-\u001F\u007F-\u009F]/.test(value)) return null
  return value
}

/** Retail GTIN/EAN codes are digits only, 8, 12, 13 or 14 characters long. */
function isRetailGtin(barcode: string): boolean {
  return /^\d{8}$|^\d{12,14}$/.test(barcode)
}

function requireQuantity(value: unknown): number | null {
  if (typeof value !== 'number' || Number.isInteger(value) === false) return null
  if (value < 1 || value > 99) return null
  return value
}

// ---------------------------------------------------------------------------
// Product lookup (Open Food Facts) with a local cache
// ---------------------------------------------------------------------------

interface ProductInfo {
  barcode: string
  name: string
  brand: string | null
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

async function fetchOpenFoodFacts(barcode: string): Promise<{ name: string; brand: string | null } | null> {
  const fields = 'product_name,product_name_de,product_name_en,generic_name,generic_name_de,generic_name_en,abbreviated_product_name,brands'
  const url = `${OFF_URL}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${fields}`
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'OurShoppingList/1.0 (https://shopping.343max.de)' },
      signal: AbortSignal.timeout(8000),
    })
    if (response.ok === false) return null
    const data = (await response.json()) as { product?: Record<string, unknown> }
    const product = data.product
    if (product === undefined || product === null) return null
    const name =
      nonEmpty(product.product_name_de) ??
      nonEmpty(product.product_name) ??
      nonEmpty(product.product_name_en) ??
      nonEmpty(product.generic_name_de) ??
      nonEmpty(product.generic_name) ??
      nonEmpty(product.abbreviated_product_name) ??
      nonEmpty(product.generic_name_en)
    if (name === undefined) return null
    const brand = nonEmpty(product.brands)?.split(',')[0]?.trim() ?? null
    return { name, brand }
  } catch (error) {
    console.warn(`Product lookup failed for ${barcode}:`, error instanceof Error ? error.message : error)
    return null
  }
}

const PRODUCT_CACHE_MS = 30 * 24 * 60 * 60 * 1000

async function resolveProduct(barcode: string, providedName: string | undefined): Promise<{ product: ProductInfo; lookup: string }> {
  if (providedName !== undefined) {
    return { product: { barcode, name: providedName, brand: null }, lookup: 'provided' }
  }
  const cached = productQueries.byBarcode.get(barcode) ?? undefined
  if (isRetailGtin(barcode) === false) {
    if (cached !== undefined) {
      return { product: { barcode, name: cached.name, brand: cached.brand }, lookup: 'cache' }
    }
    return { product: { barcode, name: 'Unknown product', brand: null }, lookup: 'fallback' }
  }
  const now = Date.now()
  if (cached !== undefined && now - cached.fetched_at < PRODUCT_CACHE_MS) {
    return { product: { barcode, name: cached.name, brand: cached.brand }, lookup: 'cache' }
  }
  const fresh = await fetchOpenFoodFacts(barcode)
  if (fresh !== null) {
    productQueries.upsert.run(barcode, fresh.name, fresh.brand, now)
    return { product: { barcode, name: fresh.name, brand: fresh.brand }, lookup: 'openfoodfacts' }
  }
  if (cached !== undefined) {
    return { product: { barcode, name: cached.name, brand: cached.brand }, lookup: 'cache' }
  }
  return { product: { barcode, name: 'Unknown product', brand: null }, lookup: 'fallback' }
}

// ---------------------------------------------------------------------------
// List & item operations
// ---------------------------------------------------------------------------

function createList(name: string): ListRow {
  const now = Date.now()
  const id = randomUUID()
  listQueries.insert.run(id, name, now, now)
  return { id, name, created_at: now, updated_at: now }
}

function findOrCreateScanList(name: string): ListRow {
  return listQueries.byName.get(name) ?? createList(name)
}

type AddOutcome = 'added' | 'incremented' | 'reopened'

interface AddResult {
  item: Item
  outcome: AddOutcome
  created: boolean
}

/**
 * Adds an item to a list. An unchecked item with the same barcode (or name) is increased,
 * a checked one comes back to the shopping side.
 */
function addItem(
  listId: string,
  options: { name: string; quantity: number; note: string | null; barcode: string | null; source: string },
): AddResult {
  const now = Date.now()
  const existing = options.barcode !== null
    ? (itemQueries.byBarcode.get(listId, options.barcode) ?? itemQueries.byName.get(listId, options.name) ?? undefined)
    : itemQueries.byName.get(listId, options.name) ?? undefined

  if (existing !== undefined) {
    let outcome: AddOutcome
    let quantity: number
    let checked = existing.checked
    let checkedAt = existing.checked_at
    if (existing.checked === 1) {
      outcome = 'reopened'
      quantity = options.quantity
      checked = 0
      checkedAt = null
    } else {
      outcome = 'incremented'
      quantity = Math.min(99, existing.quantity + options.quantity)
    }
    db.query<unknown, [number, number | null, number, string | null, number, string, string]>(
      'UPDATE items SET quantity = ?, checked = ?, checked_at = ?, barcode = COALESCE(barcode, ?), updated_at = ? WHERE list_id = ? AND id = ?',
    ).run(quantity, checked, checkedAt, options.barcode, now, listId, existing.id)
    listQueries.touch.run(now, listId)
    const updated = itemQueries.byId.get(listId, existing.id) as ItemRow
    return { item: toItem(updated), outcome, created: false }
  }

  const id = randomUUID()
  itemQueries.insert.run(
    id,
    listId,
    options.name,
    options.quantity,
    options.note,
    options.barcode,
    options.source,
    now,
    now,
  )
  listQueries.touch.run(now, listId)
  const created = itemQueries.byId.get(listId, id) as ItemRow
  return { item: toItem(created), outcome: 'added', created: true }
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

async function handleAddItem(req: Request, list: ListRow): Promise<Response> {
  const body = await readBody(req)
  if (body === null) return fail('Expected a JSON object.', 400)
  const name = requireString(body.name, 1, 120)
  if (name === null) return fail('Item name must be 1 to 120 characters.', 422)
  const quantity = body.quantity === undefined ? 1 : requireQuantity(body.quantity)
  if (quantity === null) return fail('Quantity must be a whole number from 1 to 99.', 422)
  const note = body.note === undefined || body.note === null ? null : requireString(body.note, 0, 300)
  if (body.note !== undefined && body.note !== null && note === null) return fail('Note must be at most 300 characters.', 422)
  const barcode = body.barcode === undefined || body.barcode === null ? null : requireString(body.barcode, 1, 32)
  const source = body.source === 'scan' ? 'scan' : 'app'
  const result = addItem(list.id, { name, quantity, note, barcode, source })
  return json({ item: result.item, outcome: result.outcome, list: summarizeList(listQueries.byId.get(list.id) as ListRow) }, result.created ? 201 : 200)
}

async function handleScan(req: Request): Promise<Response> {
  const body = await readBody(req)
  if (body === null) return fail('Expected a JSON object.', 400)
  const rawBarcode = body.barcode ?? body.ean
  const barcode = requireScanCode(rawBarcode)
  if (barcode === null) {
    return fail('barcode must be 1 to 256 printable characters.', 422)
  }
  const providedName = nonEmpty(body.name)
  if (body.name !== undefined && body.name !== null && providedName === undefined) {
    return fail('name must be a non-empty string when set.', 422)
  }

  let list: ListRow | undefined
  const listId = requireString(body.listId, 1, 64)
  if (body.listId !== undefined) {
    if (listId === null) return fail('listId must be a string.', 422)
    list = listQueries.byId.get(listId) ?? undefined
    if (list === undefined) return fail('List not found.', 404)
  } else {
    const listName = body.listName === undefined ? SCAN_LIST_NAME : requireString(body.listName, 1, 80)
    if (listName === null) return fail('listName must be 1 to 80 characters.', 422)
    list = findOrCreateScanList(listName)
  }

  const { product, lookup } = await resolveProduct(barcode, providedName)
  const result = addItem(list.id, { name: product.name, quantity: 1, note: null, barcode, source: 'scan' })
  // Re-read the list: a scan can create it, and its updated_at changed.
  const updatedList = listQueries.byId.get(list.id) as ListRow
  console.log(`Scan ${barcode} -> "${product.name}" (${lookup}) -> list "${updatedList.name}" [${result.outcome}]`)
  return json({
    ok: true,
    outcome: result.outcome,
    item: result.item,
    list: summarizeList(updatedList),
    lookup,
    product,
  })
}

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const method = req.method.toUpperCase()

  if (method === 'GET' && path === '/api/health') {
    return json({ ok: true, service: SERVICE, time: new Date().toISOString() })
  }
  if ((method === 'GET' || method === 'HEAD') && path.startsWith('/ota/')) {
    return serveStaticFile(OTA_DIR, path.slice('/ota/'.length), otaCacheControl, method === 'HEAD')
  }
  if ((method === 'GET' || method === 'HEAD') && (path === '/install' || path.startsWith('/install/'))) {
    const relative = path === '/install' ? 'index.html' : path.slice('/install/'.length)
    return serveStaticFile(INSTALL_DIR, relative, () => 'no-cache', method === 'HEAD')
  }
  if (path.startsWith('/api/') === false) return fail('Not found.', 404)

  if (method === 'POST' && path === '/api/scan') {
    if (isAuthorized(req, true) === false) return fail('Missing or invalid scan key.', 401)
    return handleScan(req)
  }

  if (isAuthorized(req, false) === false) return fail('Missing or invalid access code.', 401)

  if (path === '/api/lists') {
    if (method === 'GET') {
      return json({ lists: listQueries.all.all().map(summarizeList) })
    }
    if (method === 'POST') {
      const body = await readBody(req)
      if (body === null) return fail('Expected a JSON object.', 400)
      const name = requireString(body.name, 1, 80)
      if (name === null) return fail('List name must be 1 to 80 characters.', 422)
      const list = createList(name)
      return json({ list: summarizeList(list) }, 201)
    }
    return fail('Method not allowed.', 405)
  }

  const listMatch = /^\/api\/lists\/([^/]+)$/.exec(path)
  if (listMatch !== null) {
    const listId = decodeURIComponent(listMatch[1] as string)
    const list = listQueries.byId.get(listId) ?? undefined
    if (list === undefined) return fail('List not found.', 404)
    if (method === 'GET') {
      const items = itemQueries.byList.all(listId).map(toItem)
      return json({ list: summarizeList(list), items })
    }
    if (method === 'PATCH') {
      const body = await readBody(req)
      if (body === null) return fail('Expected a JSON object.', 400)
      const name = requireString(body.name, 1, 80)
      if (name === null) return fail('List name must be 1 to 80 characters.', 422)
      listQueries.rename.run(name, Date.now(), listId)
      return json({ list: summarizeList(listQueries.byId.get(listId) as ListRow) })
    }
    if (method === 'DELETE') {
      listQueries.remove.run(listId)
      return json({ ok: true })
    }
    return fail('Method not allowed.', 405)
  }

  const itemsMatch = /^\/api\/lists\/([^/]+)\/items$/.exec(path)
  if (itemsMatch !== null) {
    const listId = decodeURIComponent(itemsMatch[1] as string)
    const list = listQueries.byId.get(listId) ?? undefined
    if (list === undefined) return fail('List not found.', 404)
    if (method === 'POST') return handleAddItem(req, list)
    return fail('Method not allowed.', 405)
  }

  const clearMatch = /^\/api\/lists\/([^/]+)\/clear-checked$/.exec(path)
  if (clearMatch !== null) {
    const listId = decodeURIComponent(clearMatch[1] as string)
    const list = listQueries.byId.get(listId) ?? undefined
    if (list === undefined) return fail('List not found.', 404)
    if (method === 'POST') {
      const before = itemQueries.counts.get(listId)?.checked ?? 0
      itemQueries.clearChecked.run(listId)
      const now = Date.now()
      listQueries.touch.run(now, listId)
      return json({ ok: true, removed: before, list: summarizeList(listQueries.byId.get(listId) as ListRow) })
    }
    return fail('Method not allowed.', 405)
  }

  const itemMatch = /^\/api\/lists\/([^/]+)\/items\/([^/]+)$/.exec(path)
  if (itemMatch !== null) {
    const listId = decodeURIComponent(itemMatch[1] as string)
    const itemId = decodeURIComponent(itemMatch[2] as string)
    const list = listQueries.byId.get(listId) ?? undefined
    if (list === undefined) return fail('List not found.', 404)
    const item = itemQueries.byId.get(listId, itemId) ?? undefined
    if (item === undefined) return fail('Item not found.', 404)

    if (method === 'PATCH') {
      const body = await readBody(req)
      if (body === null) return fail('Expected a JSON object.', 400)
      const now = Date.now()
      let name = item.name
      let quantity = item.quantity
      let note = item.note
      let checked = item.checked
      let checkedAt = item.checked_at

      if (body.name !== undefined) {
        const next = requireString(body.name, 1, 120)
        if (next === null) return fail('Item name must be 1 to 120 characters.', 422)
        name = next
      }
      if (body.quantity !== undefined) {
        const next = requireQuantity(body.quantity)
        if (next === null) return fail('Quantity must be a whole number from 1 to 99.', 422)
        quantity = next
      }
      if (body.note !== undefined) {
        if (body.note === null || body.note === '') {
          note = null
        } else {
          const next = requireString(body.note, 0, 300)
          if (next === null) return fail('Note must be at most 300 characters.', 422)
          note = next
        }
      }
      if (body.checked !== undefined) {
        if (typeof body.checked !== 'boolean') return fail('checked must be true or false.', 422)
        checked = body.checked ? 1 : 0
        checkedAt = body.checked ? now : null
      }
      db.query<unknown, [string, number, string | null, number, number | null, number, string, string]>(
        'UPDATE items SET name = ?, quantity = ?, note = ?, checked = ?, checked_at = ?, updated_at = ? WHERE list_id = ? AND id = ?',
      ).run(name, quantity, note, checked, checkedAt, now, listId, itemId)
      listQueries.touch.run(now, listId)
      const updated = itemQueries.byId.get(listId, itemId) as ItemRow
      return json({ item: toItem(updated), list: summarizeList(listQueries.byId.get(listId) as ListRow) })
    }

    if (method === 'DELETE') {
      itemQueries.remove.run(listId, itemId)
      listQueries.touch.run(Date.now(), listId)
      return json({ ok: true, list: summarizeList(listQueries.byId.get(listId) as ListRow) })
    }
    return fail('Method not allowed.', 405)
  }

  return fail('Not found.', 404)
}

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    try {
      return await route(req)
    } catch (error) {
      console.error('Unhandled error:', error)
      return fail('Internal server error.', 500)
    }
  },
})

console.log(`${SERVICE} API listening on :${server.port} (db: ${DB_PATH}, scan list: "${SCAN_LIST_NAME}")`)

function shutdown() {
  server.stop(true)
  db.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
