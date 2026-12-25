/**
 * Self-hosted OTA publisher for Shopping List.
 *
 * Takes the output directory of `bun run nitro-ui bundle-ota`, copies its content-addressed
 * objects into the target OTA directory, adds the release to the signed catalog and writes
 * `<target>/<projectId>/<platform>/<channel>/<fingerprint>/catalog.json`.
 *
 * The catalog state is read from the live catalog, so this script keeps no local state and can
 * run on the server (or anywhere else) without a checkout history. The signing key never leaves
 * the machine that runs this script.
 *
 * Usage:
 *   bun run ota-selfhost/publish.ts <bundle-ota output dir> --target-dir <ota data dir>
 *     [--release-id rel_123] [--channel production] [--rollout 100] [--force]
 *     [--revoke rel_old] [--message "What changed"] [--expires-days 90]
 *     [--callstack <callstack.json>] [--key-file <signing-key.pem>]
 *
 * Environment:
 *   OTA_SIGNING_KEY   PEM content of the Ed25519 signing key (alternative to --key-file)
 *   OTA_KEY_ID        key id from callstack.json to sign with (default: first public key)
 *   OTA_TARGET_DIR    alternative to --target-dir
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const releaseDirArg = args.find((arg) => arg.startsWith('--') === false)
if (releaseDirArg === undefined) {
  console.error('Usage: bun run ota-selfhost/publish.ts <bundle-ota output dir> --target-dir <ota data dir> [options]')
  process.exit(1)
}

function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
function has(name: string): boolean {
  return args.includes(`--${name}`)
}

const scriptRoot = resolve(import.meta.dir, '..')
const callstackPath = resolve(flag('callstack') ?? join(scriptRoot, 'callstack.json'))
const callstack = JSON.parse(readFileSync(callstackPath, 'utf8')) as {
  projectId: string
  catalogBaseUrl: string
  publicKeys: Record<string, string>
}
const keyId = process.env.OTA_KEY_ID ?? Object.keys(callstack.publicKeys)[0]
const publicKey = keyId === undefined ? undefined : callstack.publicKeys[keyId]
if (keyId === undefined || publicKey === undefined) throw new Error(`No public key for key id ${String(keyId)} in ${callstackPath}.`)

const outputDir = resolve(process.cwd(), releaseDirArg)
const manifestPath = join(outputDir, 'release-manifest.json')
if (!existsSync(manifestPath)) throw new Error(`${manifestPath} is missing. Run \`bun run nitro-ui bundle-ota\` first.`)
const targetDir = resolve(flag('target-dir') ?? process.env.OTA_TARGET_DIR ?? join(homedir(), 'Library', 'Application Support', 'shoppinglist-ota', 'www'))

const keyText = flag('key-file') !== undefined ? readFileSync(resolve(process.cwd(), flag('key-file') as string), 'utf8') : process.env.OTA_SIGNING_KEY
if (keyText === undefined || keyText.trim().length === 0) {
  throw new Error('Provide the signing key with --key-file <path> or the OTA_SIGNING_KEY environment variable.')
}

interface ReleaseManifest {
  schemaVersion: number
  releaseId: string
  platform: 'ios' | 'android'
  fingerprint?: string
  frameworkId: string
  hbcVersion: number
  embeddedBaseSha256: string
  launchAsset: {
    sha256: string
    rawSize: number
    compressedSize: number
    encoding: 'gzip'
    objectPath: string
    patches: Array<{ algorithm: 'bsdiff-zlib'; fromSha256: string; toSha256: string; objectPath: string; size: number }>
  }
  assets: Array<
    | { kind: 'bitmap'; name: string; format: string; variants: Record<string, { sha256: string; size: number; objectPath: string; embedded: boolean }> }
    | { kind: 'font'; name: string; format: string; sha256: string; size: number; objectPath: string; embedded: boolean }
  >
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ReleaseManifest
const fingerprint = manifest.fingerprint
if (fingerprint === undefined) throw new Error('release-manifest.json has no fingerprint; build with the current nitro-ui CLI.')
const channel = flag('channel') ?? 'production'
const releaseId = flag('release-id') ?? manifest.releaseId
const rolloutPercent = Number(flag('rollout') ?? '100')
const forceUpdate = has('force')
const message = flag('message') ?? ''
const revoke = flag('revoke')
const expiresInDays = Number(flag('expires-days') ?? '90')
const baseUrl = callstack.catalogBaseUrl.replace(/\/+$/, '')
const scopeKey = `${callstack.projectId}/${manifest.platform}/${channel}/${fingerprint}`
const catalogUrl = `${baseUrl}/${scopeKey}/catalog.json`

// 1. Read the live catalog (if any) so the catalog version keeps increasing and older releases stay listed.
interface ExistingPayload {
  projectId: string
  platform: string
  channel: string
  fingerprint: string
  catalogVersion: number
  revokedReleaseIds?: string[]
  releases?: Array<Record<string, unknown>>
}
let existing: ExistingPayload | undefined
{
  const response = await fetch(catalogUrl, { headers: { Accept: 'application/json' } })
  if (response.status === 404 || response.status === 204) {
    existing = undefined
  } else if (response.ok === false) {
    throw new Error(`Could not read the current catalog at ${catalogUrl} (HTTP ${response.status}). Refusing to reset the catalog version.`)
  } else {
    const envelope = (await response.json()) as { payload?: unknown }
    if (typeof envelope.payload !== 'string') throw new Error(`Unexpected catalog response from ${catalogUrl}.`)
    const payload = JSON.parse(envelope.payload) as ExistingPayload
    if (payload.projectId !== callstack.projectId || payload.platform !== manifest.platform || payload.channel !== channel || payload.fingerprint !== fingerprint) {
      throw new Error(`Catalog at ${catalogUrl} belongs to another scope; refusing to overwrite it.`)
    }
    existing = payload
  }
}

// 2. Copy content-addressed objects into the static OTA directory.
mkdirSync(targetDir, { recursive: true })
for (const folder of ['objects', 'patches', 'assets']) {
  const from = join(outputDir, folder)
  if (existsSync(from)) cpSync(from, join(targetDir, folder), { recursive: true })
}

// 3. Build the catalog release entry from the bundle-ota manifest.
const launchAsset = {
  sha256: manifest.launchAsset.sha256,
  rawSize: manifest.launchAsset.rawSize,
  compressedSize: manifest.launchAsset.compressedSize,
  encoding: manifest.launchAsset.encoding,
  url: `${baseUrl}/${manifest.launchAsset.objectPath}`,
  patches: manifest.launchAsset.patches.map((patch) => ({
    algorithm: patch.algorithm,
    fromSha256: patch.fromSha256,
    toSha256: patch.toSha256,
    url: `${baseUrl}/${patch.objectPath}`,
    size: patch.size,
  })),
}
const assets: Array<{ name: string; kind: 'bitmap' | 'font'; scale: number; sha256: string; size: number; url: string }> = []
for (const asset of manifest.assets) {
  if (asset.kind === 'font') {
    assets.push({ name: asset.name, kind: 'font', scale: 0, sha256: asset.sha256, size: asset.size, url: `${baseUrl}/${asset.objectPath}` })
    continue
  }
  for (const [scale, variant] of Object.entries(asset.variants)) {
    assets.push({ name: asset.name, kind: 'bitmap', scale: Number(scale), sha256: variant.sha256, size: variant.size, url: `${baseUrl}/${variant.objectPath}` })
  }
}

const now = new Date()
const catalogVersion = (existing?.catalogVersion ?? 0) + 1
const revokedReleaseIds = [...(existing?.revokedReleaseIds ?? [])]
if (revoke !== undefined && revokedReleaseIds.includes(revoke) === false) revokedReleaseIds.push(revoke)
const releases = [
  {
    releaseId,
    createdAt: now.toISOString(),
    rolloutPercent,
    forceUpdate,
    launchAsset,
    assets,
    metadata: message.length > 0 ? { message } : {},
  },
  ...(existing?.releases ?? []).filter((release) => release.releaseId !== releaseId),
]

const payload = {
  projectId: callstack.projectId,
  platform: manifest.platform,
  channel,
  fingerprint,
  frameworkId: manifest.frameworkId,
  hbcVersion: manifest.hbcVersion,
  catalogVersion,
  expiresAt: new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000).toISOString(),
  revokedReleaseIds,
  releases,
}
const payloadText = JSON.stringify(payload)

// 4. Sign the payload and verify the signature with the public key from callstack.json.
const privateKey = createPrivateKey(keyText)
const signature = sign(null, Buffer.from(payloadText, 'utf8'), privateKey).toString('base64')
// callstack.json stores the raw 32-byte Ed25519 key; wrap it in an SPKI header for verification.
const publicKeyObject = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'base64')]),
  format: 'der',
  type: 'spki',
})
if (!verify(null, Buffer.from(payloadText, 'utf8'), publicKeyObject, Buffer.from(signature, 'base64'))) {
  throw new Error('Signature does not verify with the public key in callstack.json. Signing key and callstack.json belong to different key pairs.')
}

// 5. Write the catalog next to the objects.
const catalogPath = join(targetDir, ...scopeKey.split('/'), 'catalog.json')
mkdirSync(dirname(catalogPath), { recursive: true })
writeFileSync(catalogPath, `${JSON.stringify({ schemaVersion: 1, keyId, signature, payload: payloadText }, undefined, 2)}\n`)

const patch = launchAsset.patches[0]
console.log(`Published ${releaseId} to ${scopeKey} (catalog v${catalogVersion})`)
console.log(`  bundle:  ${launchAsset.compressedSize} B gzip (${launchAsset.rawSize} B bytecode)`)
if (patch !== undefined) console.log(`  patch:   ${patch.size} B from ${patch.fromSha256.slice(0, 12)}`)
console.log(`  catalog: ${catalogUrl} -> ${catalogPath}`)
