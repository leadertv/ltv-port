const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
async function test() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const page = await browser.newPage({ viewport: { width: 1400, height: 875 } })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', async (r) => {
    const url = new URL(r.request().url()),
      root = path.resolve('dist')
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
    if (url.hostname === 'fixture.test' && file.startsWith(root + path.sep) && fs.existsSync(file))
      return r.fulfill({ path: file })
    return r.abort()
  })
  await page.addInitScript(() => {
    let db,
      connections = {}
    window.historyOfInput = []
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (cmd, { op, args, id, events }) => {
        if (cmd === 'plugin:event|listen') return 1
        if (cmd === 'connect') {
          connections[id] = events
          setTimeout(
            () =>
              events.onmessage({
                type: 'trust',
                profile: 'test',
                algorithm: 'Ed25519',
                endpoint: 'example.org',
                fingerprint: 'SHA256:' + 'x'.repeat(43),
                nonce: 'test',
              }),
            60,
          )
          return
        }
        if (cmd === 'stream') {
          if (op === 'answer') {
            if (!args.reply) return
            connections[id].onmessage({ type: 'ready' })
            connections[id].onmessage({ type: 'data', bytes: btoa('demo@lab $ \x1b[32mtest\x1b[m\r\n') })
          }
          if (op === 'monitor') return [100, 50, 1000, 400, 2400, 0.5, 1024, 500, 40, 120]
          if (op === 'data') window.historyOfInput.push([id, atob(args.data)])
          if (op === 'list')
            return { path: '/tmp', files: [{ name: '<img src=x onerror=alert()>', size: 50 }] }
          return
        }
        if (op === 'status') return { exists: !!db }
        if (op === 'create')
          db = {
            revision: 0,
            keys: [],
            pins: {},
            book: { hosts: [], groups: [], profiles: [], spaces: [], snippets: [] },
          }
        if (op === 'save') {
          db.book = args.book
          db.revision++
        }
        return structuredClone(db)
      },
    }
  })
  const snap = async (file) => {
    if (process.env.LTV_UI_PREVIEW) await page.screenshot({ path: '.build/' + file + '.png' })
  }
  const click = (selector) => page.locator(selector).first().click(),
    fill = (name, value) => page.locator(`[name="${name}"]`).fill(value)
  const submit = () => click('dialog[open] .modal-actions .primary')
  const accept = async () => {
    await click('[name=trust]')
    await submit()
    await page.waitForSelector('#identity .online')
  }
  try {
    await page.goto('https://fixture.test/')
    await page.waitForSelector('[name=password]')
    await snap('login')
    await fill('password', 'example test only')
    await fill('again', 'example test only')
    await click('#locked .primary')
    await page.waitForSelector('#rows .empty')
    await snap('empty')
    await click('[data-do=profiles]')
    await click('dialog [value=add]')
    await fill('name', 'Developer')
    await fill('user', 'demo')
    await submit()
    await click('[data-do=group]')
    await fill('name', 'STAGE')
    await page.selectOption('select[name=profile]', { index: 1 })
    await submit()
    for (const name of ['Web', 'Database', 'Storage']) {
      await click('[data-do=add]')
      await fill('name', name)
      await fill('addr', name.toLowerCase() + '.example.org')
      await page.selectOption('select[name=group]', { index: 1 })
      await submit()
      await submit()
    }
    await page.waitForSelector('[data-row]:nth-child(3)')
    await snap('list')
    await page.locator('[data-row]').first().dblclick()
    await accept()
    await page.keyboard.type('date')
    await page.keyboard.press('Control+c')
    await page.waitForFunction(() =>
      window.historyOfInput
        .map((x) => x[1])
        .join('')
        .endsWith('date\x03'),
    )
    await page.evaluate(() => {
      const d = new DataTransfer()
      d.setData('text/plain', 'one\ntwo')
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }),
      )
    })
    await page.waitForSelector('dialog[open] .wrap')
    await click('dialog [data-do=dismiss]')
    assert.equal(await page.evaluate(() => historyOfInput.length), 5)
    await click('#look-button')
    await click('[data-do=scope]')
    await click('[data-do="palette:tokyo"]')
    await click('[data-do=font-up]')
    await page.waitForSelector('.pane[data-scheme=tokyo]')
    assert.equal(await page.inputValue('#point-size'), '19')
    await snap('term')
    await click('#look-button')
    await click('[data-do=split]')
    await click('dialog [value=dup]')
    await accept()
    await page.waitForSelector('[data-count="2"]')
    await page.keyboard.type('ls')
    await page.waitForFunction(() => new Set(historyOfInput.map((x) => x[0])).size === 2)
    await snap('split')
    await click('[data-do=files]')
    await page.waitForSelector('.file-list bdi')
    assert.equal(await page.locator('.file-list img').count(), 0)
    await click('dialog [data-do=dismiss]')
    await click('[data-do=home]')
    await click('[data-theme-choice=light]')
    await page.setViewportSize({ width: 930, height: 635 })
    await page.waitForTimeout(300)
    await snap('small')
    await click('[data-do=lock]')
    await page.waitForSelector('#locked [name=password]')
    assert.equal(await page.locator('.xterm,[data-row]').count(), 0)
    assert.deepEqual(errors, [])
    console.log('UI smoke passed')
  } catch (e) {
    await snap('failure')
    console.error(errors)
    throw e
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
