/**
 * Renders the /install/ bundle served at https://shoppinglist.343max.de/install/:
 * index.html (Install button + in-browser setup-link builder), manifest.plist and icon.png.
 *
 * Usage:
 *   bun run ota-selfhost/build-install.ts --version 1.0.0 --build 42 --out dist/install [--base-url https://shoppinglist.343max.de]
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}

const version = (flag('version') ?? '1.0.0').trim()
const build = (flag('build') ?? '1').trim()
const baseUrl = (flag('base-url') ?? 'https://shoppinglist.343max.de').replace(/\/+$/, '')
const installPath = (() => {
  const value = (flag('path') ?? '/install').trim().replace(/^\/+|\/+$/g, '')
  return value.length === 0 ? '' : `/${value}`
})()
const scheme = (flag('scheme') ?? 'de.343max.shoppinglist').trim()
const bundleId = (flag('bundle-id') ?? 'de.343max.shoppinglist').trim()
const title = (flag('title') ?? 'Shopping List').trim()
const outDir = resolve(process.cwd(), flag('out') ?? 'dist/install')
const iconPath = resolve(process.cwd(), flag('icon') ?? 'ios/NitroUI/Assets.xcassets/AppIcon.appiconset/AppIcon.png')
const templates = join(import.meta.dir, 'install-page')

function xml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
function html(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
function json(value: string): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c')
}

const installBaseUrl = `${baseUrl}${installPath}`
const ipaUrl = `${installBaseUrl}/app.ipa`
const iconUrl = `${installBaseUrl}/icon.png`
const installLink = `itms-services://?action=download-manifest&url=${encodeURIComponent(`${installBaseUrl}/manifest.plist`)}`

const manifest = readFileSync(join(templates, 'manifest.plist.template'), 'utf8')
  .replaceAll('{{IPA_URL}}', xml(ipaUrl))
  .replaceAll('{{BUNDLE_ID}}', xml(bundleId))
  .replaceAll('{{VERSION}}', xml(version))
  .replaceAll('{{TITLE}}', xml(title))

const page = readFileSync(join(templates, 'template.html'), 'utf8')
  .replaceAll('{{TITLE}}', html(title))
  .replaceAll('{{ICON_URL}}', html(iconUrl))
  .replaceAll('{{VERSION}}', html(version))
  .replaceAll('{{BUILD}}', html(build))
  .replaceAll('{{INSTALL_LINK}}', html(installLink))
  .replaceAll('{{ENDPOINT_JSON}}', json(baseUrl))
  .replaceAll('{{SCHEME_JSON}}', json(scheme))

mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'index.html'), page)
writeFileSync(join(outDir, 'manifest.plist'), manifest)
copyFileSync(iconPath, join(outDir, 'icon.png'))
console.log(`Install page for ${title} ${version} (${build}) written to ${outDir}`)
