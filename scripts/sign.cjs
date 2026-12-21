// Developer-only signing. The application contains just the pinned public verification key.
const {
  generateKeyPairSync,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  createHash,
} = require('node:crypto')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs'),
  path = require('node:path')
if (process.platform !== 'win32') throw Error('Requires Windows DPAPI')
const root = path.join(process.env.LOCALAPPDATA, 'LTV Port Signing')
const keyFile = path.join(root, 'beta-signing.dpapi')
const pin = 'src-tauri/update-public.txt'
function protect(bytes, action) {
  const source = `Add-Type -AssemblyName System.Security
 $ErrorActionPreference='Stop'
 $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
 $result=[Security.Cryptography.ProtectedData]::${action}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 [Console]::Write([Convert]::ToBase64String($result))`
  const data = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', source], {
    input: bytes.toString('base64'),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  return Buffer.from(data.toString(), 'base64')
}
const publicPart = (key) => createPublicKey(key).export({ format: 'jwk' }).x
if (process.argv[2] === '--init') {
  if (fs.existsSync(keyFile) || fs.existsSync(pin))
    throw Error('Refusing to overwrite an existing signing identity')
  const { privateKey } = generateKeyPairSync('ed25519')
  fs.mkdirSync(root, { recursive: true })
  const der = privateKey.export({ type: 'pkcs8', format: 'der' })
  fs.writeFileSync(keyFile, protect(der, 'Protect'), { flag: 'wx' })
  der.fill(0)
  fs.writeFileSync(pin, Buffer.from(publicPart(privateKey), 'base64url').toString('base64') + '\n', {
    flag: 'wx',
  })
  process.exit(0)
}
const secret = protect(fs.readFileSync(keyFile), 'Unprotect')
const key = createPrivateKey({ key: secret, format: 'der', type: 'pkcs8' })
secret.fill(0)
if (publicPart(key) !== Buffer.from(fs.readFileSync(pin, 'utf8').trim(), 'base64').toString('base64url'))
  throw Error('Verification key mismatch')
const version = require('../package.json').version
for (const extension of ['.zip', '-setup.exe']) {
  const name = `LTV-Port-${version}-windows-x64${extension}`
  const file = path.join('release', name)
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const message = Buffer.from(`LTV Port update v1\n${name}\n${hash}\n`)
  const signature = sign(null, message, key)
  if (!verify(null, message, createPublicKey(key), signature)) throw Error('Signature failed')
  fs.writeFileSync(file + '.sig', signature.toString('base64') + '\n')
}
console.log('Verified both Ed25519 signatures')
