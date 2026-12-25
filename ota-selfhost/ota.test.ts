import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync, verify } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname } from 'node:path'

function rawPublicKeyBase64(publicKeyPem: string): string {
  // SPKI DER for Ed25519 ends with the raw 32-byte key.
  const der = Buffer.from(publicKeyPem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64')
  return der.subarray(der.length - 32).toString('base64')
}

function makeRelease(dir: string, releaseId: string, patchFrom?: string) {
  mkdirSync(join(dir, 'objects'), { recursive: true })
  mkdirSync(join(dir, 'patches'), { recursive: true })
  writeFileSync(join(dir, 'objects', `${releaseId}.hbc.gz`), `bundle-${releaseId}`)
  const patches = []
  if (patchFrom !== undefined) {
    writeFileSync(join(dir, 'patches', `${releaseId}.patch`), 'patch-bytes')
    patches.push({ algorithm: 'bsdiff-zlib', fromSha256: patchFrom, toSha256: 'to-sha', objectPath: `patches/${releaseId}.patch`, size: 11 })
  }
  const manifest = {
    schemaVersion: 1,
    releaseId,
    platform: 'ios',
    fingerprint: 'fp-test',
    frameworkId: 'nitro',
    hbcVersion: 99,
    embeddedBaseSha256: 'embedded',
    launchAsset: {
      sha256: 'launch-sha',
      rawSize: 100,
      compressedSize: 50,
      encoding: 'gzip',
      objectPath: `objects/${releaseId}.hbc.gz`,
      patches,
    },
    assets: [
      { kind: 'bitmap', name: 'icon', format: 'png', variants: { '2': { sha256: 'icon-sha', size: 10, objectPath: 'assets/icon.png', embedded: true } } },
      { kind: 'font', name: 'Inter', format: 'ttf', sha256: 'font-sha', size: 20, objectPath: 'assets/inter.ttf', embedded: true },
    ],
  }
  writeFileSync(join(dir, 'release-manifest.json'), JSON.stringify(manifest))
}

describe('publish.ts', () => {
  test('publishes a signed catalog, reads the live version back and keeps older releases', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ota-publish-test-'))
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const keyId = 'test-key'
    const targetDir = join(tmp, 'www')

    // Serve the target dir like the backend does, so publish.ts can read its own catalog back.
    const types: Record<string, string> = { '.json': 'application/json', '.gz': 'application/gzip', '.patch': 'application/octet-stream' }
    const server = Bun.serve({
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname.replace(/^\/ota\//, '')
        const file = Bun.file(join(targetDir, path))
        if (existsSync(join(targetDir, path)) === false) return new Response('not found', { status: 404 })
        return new Response(file, { headers: { 'content-type': types[extname(path)] ?? 'application/octet-stream' } })
      },
    })

    const callstackPath = join(tmp, 'callstack.json')
    writeFileSync(
      callstackPath,
      JSON.stringify({
        projectId: 'shoppinglist',
        catalogBaseUrl: `http://127.0.0.1:${server.port}/ota`,
        publicKeys: { [keyId]: rawPublicKeyBase64(publicPem) },
      }),
    )

    try {
      const run = async (releaseId: string, extra: string[] = [], patchFrom?: string) => {
        const releaseDir = join(tmp, releaseId)
        makeRelease(releaseDir, releaseId, patchFrom)
        const child = Bun.spawn([process.execPath, join(import.meta.dir, 'publish.ts'), releaseDir, '--target-dir', targetDir, '--callstack', callstackPath, '--release-id', releaseId, ...extra], {
          env: { ...process.env, OTA_SIGNING_KEY: privatePem, OTA_KEY_ID: keyId },
          stdout: 'pipe',
          stderr: 'pipe',
        })
        const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
        if (exitCode !== 0) throw new Error(`publish.ts failed: ${stderr}`)
        return stdout
      }

      await run('rel-1', ['--message', 'first'], 'base-sha')
      const catalogPath = join(targetDir, 'shoppinglist', 'ios', 'production', 'fp-test', 'catalog.json')
      expect(existsSync(catalogPath)).toBe(true)
      expect(existsSync(join(targetDir, 'objects', 'rel-1.hbc.gz'))).toBe(true)
      expect(existsSync(join(targetDir, 'patches', 'rel-1.patch'))).toBe(true)

      const envelope1 = JSON.parse(readFileSync(catalogPath, 'utf8')) as { schemaVersion: number; keyId: string; signature: string; payload: string }
      expect(envelope1.schemaVersion).toBe(1)
      expect(envelope1.keyId).toBe(keyId)
      expect(verify(null, Buffer.from(envelope1.payload), publicKey, Buffer.from(envelope1.signature, 'base64'))).toBe(true)
      const payload1 = JSON.parse(envelope1.payload)
      expect(payload1.catalogVersion).toBe(1)
      expect(payload1.releases.length).toBe(1)
      expect(payload1.releases[0].releaseId).toBe('rel-1')
      expect(payload1.releases[0].metadata.message).toBe('first')
      expect(payload1.releases[0].launchAsset.url).toBe(`http://127.0.0.1:${server.port}/ota/objects/rel-1.hbc.gz`)
      expect(payload1.releases[0].launchAsset.patches.length).toBe(1)
      expect(payload1.releases[0].assets.length).toBe(2)

      const output = await run('rel-2', ['--message', 'second'], 'rel-1-sha')
      expect(output).toContain('catalog v2')
      const envelope2 = JSON.parse(readFileSync(catalogPath, 'utf8')) as { signature: string; payload: string }
      expect(verify(null, Buffer.from(envelope2.payload), publicKey, Buffer.from(envelope2.signature, 'base64'))).toBe(true)
      const payload2 = JSON.parse(envelope2.payload)
      expect(payload2.catalogVersion).toBe(2)
      expect(payload2.releases.map((release: any) => release.releaseId)).toEqual(['rel-2', 'rel-1'])
      expect(payload2.releases[0].launchAsset.patches[0].fromSha256).toBe('rel-1-sha')

      await run('rel-2', ['--revoke', 'rel-1'])
      const payload3 = JSON.parse((JSON.parse(readFileSync(catalogPath, 'utf8')) as { payload: string }).payload)
      expect(payload3.catalogVersion).toBe(3)
      expect(payload3.releases.map((release: any) => release.releaseId)).toEqual(['rel-2', 'rel-1'])
      expect(payload3.revokedReleaseIds).toEqual(['rel-1'])
    } finally {
      server.stop(true)
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
