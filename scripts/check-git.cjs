// Read the index (including new files), or every reachable revision. Only names are printed.
const fs = require('node:fs'),
  { execFileSync } = require('node:child_process')
const git = (...args) => execFileSync('git', args, { maxBuffer: 96 * 1024 * 1024 })
const history = process.argv.includes('--history')
const files = history
  ? git('rev-list', '--objects', '--all')
      .toString()
      .trim()
      .split('\n')
      .map((s) => s.split(/ (.*)/s))
  : git('ls-files', '--stage', '-z')
      .toString()
      .split('\0')
      .filter(Boolean)
      .map((s) => [s.split(' ')[1], s.slice(s.indexOf('\t') + 1)])
const ignored =
  /(^|\/)(\.env[^/]*|\.build|release|dist|target|node_modules|\.ssh|known_hosts[^/]*|id_(rsa|ed25519|ecdsa)[^/]*)($|\/)|\.(age|log|bak|kdbx|mxtsessions|moba|ini|dpapi|sig|pfx|pem|ppk|key|exe|dll|msi|zip|sqlite3?|db|rdp|p12|csv)$/i
const card = fs.existsSync('.env.local')
  ? fs.readFileSync('.env.local', 'utf8').match(/^VITE_DONATION_CARD=(\d+)/m)?.[1]
  : ''
const hidden = [card, process.env.LTV_PRIVATE_HOST].filter(Boolean)
const danger =
  /-----BEGIN (?:OPENSSH |RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{24,}|(?:https?|ssh):\/\/[^\/\s:]+:[^\/\s@]+@|(?:ssh-ed25519|ssh-rsa)\s+[A-Za-z0-9+/]{40,}|(?:^|\s)AKIA[A-Z0-9]{16}\b/
const found = new Set()
for (const [id, file] of files) {
  if (!file) continue
  if (ignored.test(file)) {
    found.add(file)
    continue
  }
  if (history && git('cat-file', '-t', id).toString().trim() !== 'blob') continue
  const bytes = git('cat-file', 'blob', id)
  if (hidden.some((value) => bytes.includes(value) || bytes.includes(Buffer.from(value, 'utf16le'))))
    found.add(file)
  if (bytes.includes(0)) continue
  const text = bytes.toString()
  if (danger.test(text) || (card && text.replace(/[ -]/g, '').includes(card))) found.add(file)
  const addressText =
    file === 'src-tauri/app.manifest'
      ? text.replace(/name="Microsoft\.Windows\.Common-Controls" version="6\.0\.0\.0"/, '')
      : text
  for (const [ip] of addressText.matchAll(/(?<![.\d])(?:\d{1,3}\.){3}\d{1,3}(?![.\d])/g)) {
    if (
      !/^(127\.0\.0\.1$|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(ip) &&
      ip.split('.').every((n) => Number(n) < 256)
    )
      found.add(file)
  }
}
if (found.size) {
  console.error('Проверь файлы перед отправкой в Git', ...found)
  process.exit(1)
}
console.log(history ? 'Проверены файлы из истории Git' : 'Проверены файлы в индексе Git')
