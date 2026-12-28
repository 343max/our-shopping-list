import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ACCESS = 'test-access-code'
const SCAN = 'test-scan-key'
const KNOWN_EAN = '1111111111111'
const UNKNOWN_EAN = '2222222222222'

let tmp = ''
let base = ''
let offServer: ReturnType<typeof Bun.serve>
let server: ReturnType<typeof Bun.spawn>
let offRequests: string[] = []

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'shopping-list-test-'))

  // Stub for Open Food Facts: one known product, everything else unknown.
  offServer = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      offRequests.push(url.pathname)
      if (url.pathname === `/api/v2/product/${KNOWN_EAN}.json`) {
        return Response.json({ status: 1, product: { product_name: 'Test Peanut Butter', brands: 'TestBrand, Second' } })
      }
      return Response.json({ status: 0 })
    },
  })

  // Static files served by /ota/* and /install/*
  mkdirSync(join(tmp, 'ota', 'objects'), { recursive: true })
  writeFileSync(join(tmp, 'ota', 'objects', 'abc.gz'), 'gz-bytes')
  writeFileSync(join(tmp, 'ota', 'catalog.json'), '{"ok":true}')
  mkdirSync(join(tmp, 'install'), { recursive: true })
  writeFileSync(join(tmp, 'install', 'index.html'), '<!doctype html><title>install</title>')
  writeFileSync(join(tmp, 'install', 'manifest.plist'), '<plist><dict/></plist>')
  writeFileSync(join(tmp, 'install', 'app.ipa'), 'ipa-bytes')
  mkdirSync(join(tmp, 'install', 'dev-unlisted'), { recursive: true })
  writeFileSync(join(tmp, 'install', 'dev-unlisted', 'index.html'), '<!doctype html><title>dev install</title>')

  const port = 20000 + Math.floor(Math.random() * 20000)
  base = `http://127.0.0.1:${port}`
  server = Bun.spawn([process.execPath, join(import.meta.dir, 'server.ts')], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: join(tmp, 'db.sqlite'),
      ACCESS_CODES: `${ACCESS},second-code`,
      SCAN_KEY: SCAN,
      SCAN_LIST_NAME: 'Shopping',
      OPEN_FOOD_FACTS_URL: `http://127.0.0.1:${offServer.port}`,
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })

  let up = false
  for (let attempt = 0; attempt < 100 && up === false; attempt++) {
    try {
      const response = await fetch(`${base}/api/health`)
      up = response.ok
    } catch {
      await Bun.sleep(50)
    }
  }
  if (up === false) throw new Error('Test server did not start.')
})

afterAll(() => {
  server?.kill()
  offServer?.stop(true)
  if (tmp.length > 0) rmSync(tmp, { recursive: true, force: true })
})

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${ACCESS}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, data: (await response.json()) as any }
}

async function scan(barcode: string, extra: Record<string, unknown> = {}, scanKey = SCAN) {
  const response = await fetch(`${base}/api/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Scan-Key': scanKey },
    body: JSON.stringify({ barcode, ...extra }),
  })
  return { status: response.status, data: (await response.json()) as any }
}

describe('auth', () => {
  test('health is public', async () => {
    const response = await fetch(`${base}/api/health`)
    expect(response.status).toBe(200)
    expect(((await response.json()) as any).service).toBe('our-shopping-list')
  })

  test('lists require a valid access code', async () => {
    expect((await fetch(`${base}/api/lists`)).status).toBe(401)
    expect((await call('GET', '/api/lists', undefined, { Authorization: 'Bearer wrong' })).status).toBe(401)
    expect((await call('GET', '/api/lists', undefined, { Authorization: 'Bearer second-code' })).status).toBe(200)
  })

  test('scan requires the scan key or an access code', async () => {
    expect((await scan(KNOWN_EAN, {}, 'wrong-key')).status).toBe(401)
    expect((await scan(KNOWN_EAN, {}, '')).status).toBe(401)
  })
})

describe('lists and items', () => {
  let listId = ''

  test('create a list', async () => {
    const created = await call('POST', '/api/lists', { name: 'Weekly shop' })
    expect(created.status).toBe(201)
    expect(created.data.list.name).toBe('Weekly shop')
    listId = created.data.list.id
  })

  test('add items, repeat adds increment, checked items reopen', async () => {
    const milk = await call('POST', `/api/lists/${listId}/items`, { name: 'Milk' })
    expect(milk.status).toBe(201)
    expect(milk.data.item.quantity).toBe(1)

    const again = await call('POST', `/api/lists/${listId}/items`, { name: 'milk' })
    expect(again.status).toBe(200)
    expect(again.data.outcome).toBe('incremented')
    expect(again.data.item.quantity).toBe(2)

    const bread = await call('POST', `/api/lists/${listId}/items`, { name: 'Bread', quantity: 2 })
    expect(bread.data.item.quantity).toBe(2)

    const checked = await call('PATCH', `/api/lists/${listId}/items/${bread.data.item.id}`, { checked: true })
    expect(checked.data.item.checked).toBe(true)
    expect(checked.data.list.uncheckedCount).toBe(1)
    expect(checked.data.list.checkedCount).toBe(1)

    const reopened = await call('POST', `/api/lists/${listId}/items`, { name: 'Bread' })
    expect(reopened.data.outcome).toBe('reopened')
    expect(reopened.data.item.checked).toBe(false)
  })

  test('items are listed open first, then checked', async () => {
    const detail = await call('GET', `/api/lists/${listId}`)
    const names = detail.data.items.map((item: any) => `${item.name}:${item.checked}`)
    expect(names.length).toBe(2)
    expect(names.every((entry: string) => entry.endsWith(':false'))).toBe(true)
  })

  test('clear checked and delete item', async () => {
    const detail = await call('GET', `/api/lists/${listId}`)
    const bread = detail.data.items.find((item: any) => item.name === 'Bread')
    await call('PATCH', `/api/lists/${listId}/items/${bread.id}`, { checked: true })
    const cleared = await call('POST', `/api/lists/${listId}/clear-checked`)
    expect(cleared.data.removed).toBe(1)

    const milk = detail.data.items.find((item: any) => item.name === 'Milk')
    const removed = await call('DELETE', `/api/lists/${listId}/items/${milk.id}`)
    expect(removed.status).toBe(200)
    expect(removed.data.list.uncheckedCount).toBe(0)
  })

  test('validation and rename', async () => {
    expect((await call('POST', `/api/lists/${listId}/items`, { name: 'Eggs', quantity: 0 })).status).toBe(422)
    expect((await call('POST', '/api/lists', { name: '   ' })).status).toBe(422)
    const renamed = await call('PATCH', `/api/lists/${listId}`, { name: 'Groceries' })
    expect(renamed.data.list.name).toBe('Groceries')
  })

  test('delete list', async () => {
    expect((await call('DELETE', `/api/lists/${listId}`)).status).toBe(200)
    expect((await call('GET', `/api/lists/${listId}`)).status).toBe(404)
  })
})

describe('scanner endpoint', () => {
  test('looks up a known barcode, caches it, and increments on rescan', async () => {
    offRequests.length = 0
    const first = await scan(KNOWN_EAN)
    expect(first.status).toBe(200)
    expect(first.data.outcome).toBe('added')
    expect(first.data.lookup).toBe('openfoodfacts')
    expect(first.data.product).toMatchObject({ barcode: KNOWN_EAN, name: 'Test Peanut Butter', brand: 'TestBrand' })
    expect(first.data.list.name).toBe('Shopping')
    expect(offRequests).toEqual([`/api/v2/product/${KNOWN_EAN}.json`])

    const second = await scan(KNOWN_EAN)
    expect(second.data.outcome).toBe('incremented')
    expect(second.data.lookup).toBe('cache')
    expect(second.data.item.quantity).toBe(2)
    expect(offRequests.length).toBe(1)
  })

  test('unknown barcodes fall back; an explicit name skips the lookup', async () => {
    const unknown = await scan(UNKNOWN_EAN)
    expect(unknown.data.lookup).toBe('fallback')
    expect(unknown.data.product.name).toBe('Unknown product')

    const named = await scan('3333333333333', { name: 'Mystery snack' })
    expect(named.data.lookup).toBe('provided')
    expect(named.data.item.name).toBe('Mystery snack')
  })

  test('listName creates the list, listId targets an existing one', async () => {
    const party = await scan(KNOWN_EAN, { listName: 'Party' })
    expect(party.data.list.name).toBe('Party')

    const other = await call('POST', '/api/lists', { name: 'Hardware' })
    const target = await scan('4444444444444', { listId: other.data.list.id })
    expect(target.data.list.name).toBe('Hardware')
  })

  test('an access code works as scan key, and revocations/validation behave', async () => {
    const viaAccess = await fetch(`${base}/api/scan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ACCESS}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '5555555555555' }),
    })
    expect(viaAccess.status).toBe(200)
    expect((await scan('   ')).status).toBe(422)
  })

  test('only retail GTIN/EAN codes are looked up on Open Food Facts', async () => {
    offRequests.length = 0
    for (const code of ['12345678', '123456789012', '1234567890123', '12345678901234']) {
      const result = await scan(code)
      expect(result.status).toBe(200)
    }
    expect(offRequests.length).toBe(4)

    offRequests.length = 0
    const fifteenDigits = await scan('123456789012345')
    expect(fifteenDigits.status).toBe(200)
    expect(fifteenDigits.data.lookup).toBe('fallback')
    expect(fifteenDigits.data.product.name).toBe('Unknown product')
    expect(offRequests.length).toBe(0)
  })

  test('QR payloads are stored verbatim and skip Open Food Facts', async () => {
    const qr = 'https://example.com/checkout?item=Milch & Brot=2&größe=large#fridge'
    expect(qr.length).toBeGreaterThan(32)
    offRequests.length = 0

    const first = await scan(qr, { listName: 'QR scans' })
    expect(first.status).toBe(200)
    expect(first.data.outcome).toBe('added')
    expect(first.data.lookup).toBe('fallback')
    expect(first.data.product).toEqual({ barcode: qr, name: 'Unknown product', brand: null })
    expect(first.data.item.barcode).toBe(qr)
    expect(first.data.item.name).toBe('Unknown product')
    expect(first.data.item.source).toBe('scan')
    expect(offRequests.length).toBe(0)

    const detail = await call('GET', `/api/lists/${first.data.list.id}`)
    expect(detail.data.items.some((item: any) => item.barcode === qr)).toBe(true)

    const again = await scan(qr, { listName: 'QR scans' })
    expect(again.status).toBe(200)
    expect(again.data.outcome).toBe('incremented')
    expect(again.data.lookup).toBe('fallback')
    expect(offRequests.length).toBe(0)
  })

  test('Code 128 payloads skip Open Food Facts and honor provided names', async () => {
    const code128 = 'INV-2026-00042-A'
    offRequests.length = 0
    const fallback = await scan(code128, { listName: 'Code 128' })
    expect(fallback.status).toBe(200)
    expect(fallback.data.outcome).toBe('added')
    expect(fallback.data.lookup).toBe('fallback')
    expect(fallback.data.item.barcode).toBe(code128)
    expect(fallback.data.product).toEqual({ barcode: code128, name: 'Unknown product', brand: null })
    expect(offRequests.length).toBe(0)

    const named = await scan('ORDER-9988-B', { listName: 'Code 128 named', name: 'Custom labeled code' })
    expect(named.status).toBe(200)
    expect(named.data.lookup).toBe('provided')
    expect(named.data.item.name).toBe('Custom labeled code')
    expect(named.data.item.barcode).toBe('ORDER-9988-B')
    expect(named.data.product).toEqual({ barcode: 'ORDER-9988-B', name: 'Custom labeled code', brand: null })
    expect(offRequests.length).toBe(0)
  })

  test('rejects empty, whitespace-only, control-character and overlong scan codes', async () => {
    offRequests.length = 0
    const invalid: unknown[] = [
      '',
      '   ',
      '\t\n',
      'bad\u0000code',
      'line\nbreak',
      'bell\u0007',
      'del\u007fchar',
      'x'.repeat(257),
      null,
      123,
    ]
    for (const value of invalid) {
      const result = await scan(value as string)
      expect(result.status).toBe(422)
      expect(result.data.error).toBe('barcode must be 1 to 256 printable characters.')
    }
    expect(offRequests.length).toBe(0)

    const maxLength = await scan('x'.repeat(256), { listName: 'Long codes' })
    expect(maxLength.status).toBe(200)
    expect(maxLength.data.item.barcode).toBe('x'.repeat(256))
    expect(offRequests.length).toBe(0)
  })

  test('legacy ean field fallback works and shares the same validation', async () => {
    const legacyEan = '7777777777777'
    offRequests.length = 0
    const response = await fetch(`${base}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Scan-Key': SCAN },
      body: JSON.stringify({ ean: legacyEan }),
    })
    expect(response.status).toBe(200)
    const data = (await response.json()) as any
    expect(data.product.barcode).toBe(legacyEan)
    expect(data.lookup).toBe('fallback')
    expect(offRequests).toEqual([`/api/v2/product/${legacyEan}.json`])

    const bad = await fetch(`${base}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Scan-Key': SCAN },
      body: JSON.stringify({ ean: '   ' }),
    })
    expect(bad.status).toBe(422)
  })
})

describe('static files', () => {
  test('serves OTA objects with immutable caching and catalogs without caching', async () => {
    const object = await fetch(`${base}/ota/objects/abc.gz`)
    expect(object.status).toBe(200)
    expect(object.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(object.headers.get('content-type')).toBe('application/gzip')
    expect(await object.text()).toBe('gz-bytes')

    const catalog = await fetch(`${base}/ota/catalog.json`)
    expect(catalog.status).toBe(200)
    expect(catalog.headers.get('cache-control')).toBe('no-cache')
  })

  test('serves the install page, manifest and IPA without caching', async () => {
    const page = await fetch(`${base}/install`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(page.headers.get('cache-control')).toBe('no-cache')

    const manifest = await fetch(`${base}/install/manifest.plist`)
    expect(manifest.status).toBe(200)
    expect(manifest.headers.get('content-type')).toContain('application/xml')

    const ipa = await fetch(`${base}/install/app.ipa`)
    expect(ipa.status).toBe(200)
    expect(ipa.headers.get('content-type')).toBe('application/octet-stream')
    expect(await ipa.text()).toBe('ipa-bytes')

    const head = await fetch(`${base}/install/app.ipa`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('9')
    expect(await head.text()).toBe('')

    const devPage = await fetch(`${base}/install/dev-unlisted`)
    expect(devPage.status).toBe(200)
    expect(devPage.headers.get('content-type')).toContain('text/html')
    expect(await devPage.text()).toContain('dev install')
    expect((await fetch(`${base}/install/dev-unlisted/`)).status).toBe(200)
  })

  test('missing files and traversal attempts are 404', async () => {
    expect((await fetch(`${base}/ota/missing.json`)).status).toBe(404)
    expect((await fetch(`${base}/install/missing.ipa`)).status).toBe(404)
    expect((await fetch(`${base}/ota/..%2Fdb.sqlite`)).status).toBe(404)
    expect((await fetch(`${base}/install/..%2Fota%2Fcatalog.json`)).status).toBe(404)
  })
})
