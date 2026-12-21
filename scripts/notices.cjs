const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const host = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (\S+)/m)[1]
const packages = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--locked',
      '--offline',
      '--manifest-path',
      'src-tauri/Cargo.toml',
      '--format-version',
      '1',
      '--filter-platform',
      host,
    ],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  ),
).packages
const texts = new Map()
const list = ['LTV Port · Third-party notices', 'Icons, typeface and client libraries']
function add(name, file) {
  const data = fs.readFileSync(file, 'utf8').trim().replace(/\r\n/g, '\n')
  if (!data || data.includes('\0')) throw Error(`Invalid notice in ${name}`)
  if (!texts.has(data)) texts.set(data, new Set())
  texts.get(data).add(name)
}
for (const file of [
  'docs/design/Exo2-OFL.txt',
  'docs/design/Lucide-LICENSE.txt',
  'node_modules/@xterm/xterm/LICENSE',
  'node_modules/@xterm/addon-fit/LICENSE',
  'node_modules/@xterm/addon-search/LICENSE',
  'node_modules/@tauri-apps/api/LICENSE-MIT',
  'node_modules/simple-icons/LICENSE.md',
]) {
  list.push(file)
  add(file, file)
}
list.push(
  'Simple Icons · https://simpleicons.org/ · Brand names and logos belong to their respective owners.',
  '\nRust dependencies and build tools · Source archives for each version are available from crates.io.',
)
for (const pkg of packages) {
  if (!pkg.source) continue
  if (!pkg.source.startsWith('registry+https://github.com/rust-lang/crates.io-index'))
    throw Error('Review non-registry package before distribution')
  const name = `${pkg.name} ${pkg.version}`,
    dir = path.dirname(pkg.manifest_path)
  list.push(
    `\n${name} · ${pkg.license || 'See source'}\nhttps://crates.io/crates/${pkg.name}/${pkg.version}`,
  )
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[sc]e|notice|copyright|copying|unlicense)([._-]|$)/i.test(f.name))
  for (const file of files) add(name, path.join(dir, file.name))
  if (!files.length && pkg.authors?.length) list.push(pkg.authors.join(', '))
}
for (const [text, items] of texts) list.push('\n' + '='.repeat(72), [...items].join(', ') + '\n', text)
fs.writeFileSync('release/THIRD-PARTY.txt', list.join('\n') + '\n', 'utf8')
