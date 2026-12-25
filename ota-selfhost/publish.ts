/**
 * Self-hosted OTA publisher for Shopping List.
 *
 * Takes the output directory of `bun run nitro-ui bundle-ota`, copies its content-addressed
 * objects into the static server root, adds the release to a fresh signed catalog and writes
 * `<projectId>/<platform>/<channel>/<fingerprint>/catalog.json` next to the objects.
 *
 * Usage:
 *   bun run ota-selfhost/publish.ts dist/ota-rel-002 --release-id rel_002 [--channel production]
 *       [--rollout 100] [--force] [--revoke rel_001] [--message "What changed"]
 *
 * Environment:
 *   OTA_STATE_DIR       runtime state (signing key, catalogs, www root).
 *                       Defaults to ~/Library/Application Support/shoppinglist-ota
 *   OTA_KEY_ID          key id from callstack.json to sign with. Defaults to the first public key.
 *   OTA_UPLOAD_TARGET   rsync destination for the www directory, default
 *                       max@343max.de:/home/max/docker/our-shopping-list/data/ota/
 *   Pass --no-upload to only write the local www directory.
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const projectRoot = resolve(import.meta.dir, '..')
const callstack = JSON.parse(readFileSync(join(projectRoot, 'callstack.json'), 'utf8')) as {
  projectId: string
  catalogBaseUrl: string
  publicKeys: Record<string, string>
}

const stateDir = process.env.OTA_STATE_DIR ?? join(homedir(), 'Library', 'Application Support', 'shoppinglist-ota')
const wwwDir = join(stateDir, 'www')
const keyId = process.env.OTA_KEY_ID ?? Object.keys(callstack.publicKeys)[0]
const publicKey = callstack.publicKeys[keyId]
if (keyId === undefined || publicKey === undefined) throw new Error(`No public key for key id ${String(keyId)} in callstack.json.`)

const args = process.argv.slice(2)
const releaseDir = args[0]
if (releaseDir === undefined) throw new Error('Usage: bun run ota-selfhost/publish.ts <bundle-ota output dir> [--release-id id] [--channel name] [--rollout percent] [--force] [--revoke id] [--message text]')

function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
function has(name: string): boolean {
  return args.includes(`--${name}`)
}

const outputDir = resolve(projectRoot, releaseDir)
const manifestPath = join(outputDir, 'release-manifest.json')
if (!existsSync(manifestPath)) throw new Error(`${manifestPath} is missing. Run \`bun run nitro-ui bundle-ota\` first.`)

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
if (fingerprint === undefined) throw new Error('release-manifest.json has no fingerprint; rebuild with the current nitro-ui CLI.')
const channel = flag('channel') ?? 'production'
const releaseId = flag('release-id') ?? manifest.releaseId
const rolloutPercent = Number(flag('rollout') ?? '100')
const forceUpdate = has('force')
const message = flag('message') ?? ''
const revoke = flag('revoke')
const expiresInDays = Number(flag('expires-days') ?? '90')
const baseUrl = callstack.catalogBaseUrl.replace(/\/+$/, '')

// 1. Copy content-addressed objects into the static server root.
mkdirSync(wwwDir, { recursive: true })
for (const folder of ['objects', 'patches', 'assets']) {
  const from = join(outputDir, folder)
  if (existsSync(from)) cpSync(from, join(wwwDir, folder), { recursive: true })
}

// 2. Build the catalog payload from the release manifest.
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

const scopeKey = `${callstack.projectId}/${manifest.platform}/${channel}/${fingerprint}`
const statePath = join(stateDir, 'catalogs', `${callstack.projectId}-${manifest.platform}-${channel}-${fingerprint.slice(0, 16)}.json`)
interface CatalogState {
  catalogVersion: number
  revokedReleaseIds: string[]
  releases: Array<Record<string, unknown>>
}
let state: CatalogState = { catalogVersion: 0, revokedReleaseIds: [], releases: [] }
if (existsSync(statePath)) state = JSON.parse(readFileSync(statePath, 'utf8')) as CatalogState

const now = new Date()
state.catalogVersion += 1
state.releases = state.releases.filter((release) => release.releaseId !== releaseId)
state.releases.unshift({
  releaseId,
  createdAt: now.toISOString(),
  rolloutPercent,
  forceUpdate,
  launchAsset,
  assets,
  metadata: message.length > 0 ? { message } : {},
})
if (revoke !== undefined && !state.revokedReleaseIds.includes(revoke)) {
  state.revokedReleaseIds.push(revoke)
}

const payload = {
  projectId: callstack.projectId,
  platform: manifest.platform,
  channel,
  fingerprint,
  frameworkId: manifest.frameworkId,
  hbcVersion: manifest.hbcVersion,
  catalogVersion: state.catalogVersion,
  expiresAt: new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000).toISOString(),
  revokedReleaseIds: state.revokedReleaseIds,
  releases: state.releases,
}
const payloadText = JSON.stringify(payload)
const privateKey = createPrivateKey(readFileSync(join(stateDir, 'signing-key.pem'), 'utf8'))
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

const catalogDir = join(wwwDir, callstack.projectId, manifest.platform, channel, fingerprint)
mkdirSync(catalogDir, { recursive: true })
writeFileSync(join(catalogDir, 'catalog.json'), `${JSON.stringify({ schemaVersion: 1, keyId, signature, payload: payloadText }, undefined, 2)}\n`)
mkdirSync(dirname(statePath), { recursive: true })
writeFileSync(statePath, `${JSON.stringify(state, undefined, 2)}\n`)

// 3. Upload the static OTA directory to the web server unless asked not to.
const uploadTarget = process.env.OTA_UPLOAD_TARGET ?? 'max@343max.de:/home/max/docker/our-shopping-list/data/ota/'
if (has('no-upload') === false) {
  const remoteDir = uploadTarget.slice(uploadTarget.indexOf(':') + 1)
  const sshHost = uploadTarget.slice(0, uploadTarget.indexOf(':'))
  const mkdir = Bun.spawnSync(['ssh', '-o', 'BatchMode=yes', sshHost, `mkdir -p ${JSON.stringify(remoteDir)}`], { stdout: 'ignore', stderr: 'pipe' })
  if (mkdir.exitCode !== 0) throw new Error(`Could not create ${remoteDir} on ${sshHost}: ${mkdir.stderr.toString()}`)
  const rsync = Bun.spawnSync(['rsync', '-az', '--delete', '-e', 'ssh -o BatchMode=yes', `${wwwDir}/`, uploadTarget], { stdout: 'pipe', stderr: 'pipe' })
  if (rsync.exitCode !== 0) throw new Error(`Upload failed: ${rsync.stderr.toString()}`)
  console.log(`  uploaded: ${wwwDir}/ -> ${uploadTarget}`)
}

const patch = launchAsset.patches[0]
console.log(`Published ${releaseId} to ${scopeKey} (catalog v${state.catalogVersion})`)
console.log(`  bundle:  ${launchAsset.compressedSize} B gzip (${launchAsset.rawSize} B bytecode)`)
if (patch !== undefined) console.log(`  patch:   ${patch.size} B from ${patch.fromSha256.slice(0, 12)}`)
console.log(`  catalog: ${baseUrl}/${scopeKey}/catalog.json`)
