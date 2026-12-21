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
    window.disconnectFirst = () =>
      Object.values(connections)[0].onmessage({ type: 'closed', reason: 'Done' })
    window.closedBatches = []
    window.quitCount = 0
    const callbacks = []
    window.resizeCount = 0
    window.promptLogin = () =>
      Object.values(connections)[0].onmessage({
        type: 'credentials',
        endpoint: '[web.example.org]:22',
        user: 'demo',
        hostName: 'Web',
        rejected: 'password',
        passwordAllowed: true,
        keyAllowed: true,
        nonce: 'fixture-choice',
      })
    window.draw = (text) => Object.values(connections)[0].onmessage({ type: 'data', bytes: btoa(text) })
    window.__TAURI_INTERNALS__ = {
      transformCallback: (handler) => callbacks.push(handler) - 1,
      invoke: async (cmd, { op, args, id, events, event, handler }) => {
        if (cmd === 'plugin:event|listen') {
          if (event === 'closing') window.requestQuit = callbacks[handler]
          return 1
        }
        if (cmd === 'connect') {
          connections[id] = events
          if (window.knownHost) {
            events.onmessage({ type: 'ready' })
            return
          }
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
          if (op === 'resize') window.resizeCount++
          if (op === 'system') return 'ubuntu'
          if (op === 'answer') {
            if (!args.reply) return
            if (args.nonce === 'fixture-choice') {
              window.lastChoice = args.reply[0] + ':' + args.reply[2]
              return
            }
            connections[id].onmessage({ type: 'ready' })
            connections[id].onmessage({ type: 'data', bytes: btoa('demo@lab $ \x1b[32mtest\x1b[m\r\n') })
          }
          if (op === 'monitor') return [100, 50, 1000, 400, 2400, 0.5, 1024, 500, 40, 120]
          if (op === 'data') window.historyOfInput.push([id, atob(args.data)])
          if (op === 'list')
            return { path: '/tmp', files: [{ name: '<img src=x onerror=alert()>', size: 50 }] }
          return
        }
        if (op === 'status') return { exists: !!db, maxSessions: 40 }
        if (op === 'quit') {
          window.quitCount++
          return
        }
        if (op === 'closeSessions') {
          if (window.failClose) throw 'fixture IPC failure'
          window.closedBatches.push(args.ids)
          for (const sid of args.ids) delete connections[sid]
          return
        }
        if (op === 'import')
          return {
            format: 'MobaXterm',
            encoding: 'UTF-8',
            skipped: 1,
            rows: [
              {
                host: {
                  id: crypto.randomUUID(),
                  addr: 'demo.example.org',
                  port: 2222,
                  name: 'Lab',
                  profile: 'ask',
                  group: '',
                  star: false,
                  jump: '',
                  tags: '',
                },
                user: 'dev',
                folders: ['Devices', 'Lab'],
              },
            ],
          }
        if (op === 'site') {
          window.openedSite = true
          return
        }
        if (op === 'checkUpdate') return { next: '0.3.0-beta.2', portable: true }
        if (op === 'create')
          db = {
            revision: 0,
            keys: [{ id: crypto.randomUUID(), name: 'Demo key' }],
            pins: {},
            book: { hosts: [], groups: [], profiles: [], spaces: [], snippets: [] },
          }
        if (op === 'save') {
          if (JSON.stringify(args.book).includes('fixture-password')) throw Error('Credential in metadata')
          window.catalogClean = true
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
    await click('.brand')
    await page.waitForFunction(() => window.openedSite)
    await click('[data-do=preferences]')
    await page.waitForTimeout(210)
    await snap('preferences')
    await click('[name=system]')
    await submit()
    await page.waitForSelector('.window-buttons[hidden]', { state: 'attached' })
    await click('[data-do=preferences]')
    await click('[name=system]')
    await click('[name=round]')
    await submit()
    await page.waitForSelector('.window-buttons:not([hidden])')
    await click('[data-do=preferences]')
    await click('[name=round]')
    await click('dialog [value=updates]')
    await click('dialog [value=check]')
    await page.waitForSelector('dialog [value=install]')
    await click('dialog [data-do=dismiss]')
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
      if (name !== 'Web') {
        await click('.choose-os summary')
        await click(name === 'Database' ? '[data-os=debian]' : '[data-os=linux]')
        await click('[data-color="#368af5"]')
        await page.fill('.hex', '#32aade')
        assert.equal(await page.locator('.rgb').first().inputValue(), '50')
        if (name === 'Storage') {
          await page.waitForTimeout(240)
          await snap('icons')
        }
      }
      await page.selectOption('select[name=group]', { index: 1 })
      assert.equal(await page.inputValue('[name=profile]'), 'local')
      await page.selectOption('[name=profile]', '')
      await submit()
      await submit()
    }
    await page.waitForSelector('[data-row]:nth-child(3)')
    await snap('list')
    await page.locator('[data-row]').first().dblclick()
    await accept()
    await page.keyboard.type('date')
    await page.evaluate(() => window.draw('\r\nERROR WARN OK DEBUG INFO\r\n'))
    await page.waitForFunction(() => CSS.highlights.get('ltv-danger')?.size > 0)
    await page.waitForSelector('.input-row')
    await page.evaluate(() => window.draw('\x1b[?1049h\x1b[2J\x1b[HERROR'))
    await page.waitForFunction(
      () => !document.querySelector('.input-row') && !CSS.highlights.get('ltv-danger')?.size,
    )
    for (const [width, height] of [
      [1210, 701],
      [1400, 875],
      [930, 635],
      [1493, 917],
    ]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(130)
      const count = await page.evaluate(() => window.resizeCount)
      for (let i = 0; i < 8; i++)
        await page.evaluate(
          (i) =>
            window.draw('\x1b[2J\x1b[HCPU ' + i + '%\x1b[999;1H\x1b[46mF1 Help F2 Setup F10 Quit\x1b[m'),
          i,
        )
      await page.waitForTimeout(150)
      assert.equal(await page.evaluate(() => window.resizeCount), count)
      assert.ok(
        await page.evaluate(() => {
          const screen = document.querySelector('.xterm-screen').getBoundingClientRect(),
            mount = document.querySelector('.mount').getBoundingClientRect(),
            status = document.querySelector('#status').getBoundingClientRect()
          return (
            screen.bottom <= mount.bottom + 1 &&
            screen.bottom < status.top - 3 &&
            screen.right <= mount.right + 1
          )
        }),
      )
    }
    await snap('full-screen')
    await page.evaluate(() => window.draw('\x1b[?1049l'))
    await page.waitForFunction(() => CSS.highlights.get('ltv-danger')?.size > 0)
    await page.setViewportSize({ width: 1400, height: 875 })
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
    assert.equal(await page.locator('dialog .primary:focus, .disconnect-tip').count(), 0)
    await click('dialog [data-do=dismiss]')
    assert.equal(await page.evaluate(() => historyOfInput.length), 5)
    await click('#look-button')
    await click('[data-do=scope]')
    await click('[data-do="palette:tokyo"]')
    await click('[data-do=font-up]')
    await page.waitForSelector('.pane[data-scheme=tokyo]')
    assert.equal(await page.inputValue('#point-size'), '19')
    await page.waitForTimeout(300)
    await snap('term')
    await click('[data-do="palette:default"]')
    await page.waitForSelector('.pane[data-scheme=default]')
    await click('[data-do=create-palette]')
    await fill('name', 'Night operator')
    await page.locator('[name=background]').fill('#132332')
    await page.waitForTimeout(230)
    await snap('palette')
    await submit()
    await page.waitForSelector('.pane[data-scheme^=user-]')
    assert.equal(
      await page
        .locator('.pane')
        .first()
        .evaluate((el) => el.style.backgroundColor),
      'rgb(19, 35, 50)',
    )
    await click('[data-do=edit-palette]')
    await fill('name', 'Custom blue')
    await submit()
    await page.waitForFunction(() =>
      document.querySelector('#look-button').textContent.includes('Custom blue'),
    )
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
    await page.waitForSelector('.server-os[title=Ubuntu]')
    const statusFits = await page.evaluate(() => {
      const dot = document.querySelector('.host-name .dot')
      return (
        dot &&
        getComputedStyle(dot.parentElement).overflow === 'visible' &&
        dot.getBoundingClientRect().right <= dot.parentElement.getBoundingClientRect().right + 1
      )
    })
    assert.ok(statusFits)
    await click('[data-do=import]')
    await submit()
    await page.waitForSelector('.import-entry')
    await submit()
    await page.waitForSelector('[data-row]:nth-child(4)')
    await page.waitForTimeout(250)
    await snap('beta-catalog')
    await click('[data-theme-choice=cute]')
    await page.waitForTimeout(250)
    await snap('cute')
    await click('[data-theme-choice=light]')
    await page.setViewportSize({ width: 930, height: 635 })
    await page.waitForTimeout(300)
    await snap('small')
    await page.setViewportSize({ width: 1400, height: 875 })
    await click('[data-theme-choice=dark]')
    await click('[data-row]:nth-child(4) .host-name')
    await click('[data-do=edit]')
    assert.equal(await page.inputValue('[name=profile]'), 'local')
    assert.equal(await page.inputValue('[name=localUser]'), 'dev')
    await page.waitForTimeout(300)
    await snap('server-login')
    await fill('localPassword', 'fixture-password')
    await submit()
    await page.waitForFunction(() =>
      document.querySelector('#details').textContent.includes('Сохранённый пароль'),
    )
    await click('[data-do=edit]')
    assert.equal(await page.inputValue('[name=localPassword]'), '')
    await click('[name=forgetLocal]')
    await submit()
    await page.waitForFunction(() =>
      document.querySelector('#details').textContent.includes('Спрашивать пароль'),
    )
    await click('[data-do=edit]')
    await page.selectOption('[name=localMethod]', 'key')
    await page.selectOption('[name=localKey]', { index: 1 })
    await submit()
    await page.waitForSelector('dialog[open] .wrap')
    await submit()
    await page.waitForFunction(() => document.querySelector('#details').textContent.includes('Ключ SSH'))
    assert.equal(await page.evaluate(() => window.catalogClean), true)
    for (const theme of ['dark', 'light', 'cute']) {
      await click('[data-theme-choice=' + theme + ']')
      await page.evaluate(() => window.promptLogin())
      await page.waitForSelector('dialog.host-auth')
      assert.equal(await page.isChecked('[name=remember]'), true)
      await page.waitForTimeout(270)
      await snap('retry-' + theme)
      await fill('secret', 'temporary')
      await page.selectOption('dialog [name=method]', 'key')
      assert.equal(await page.inputValue('[name=secret]'), '')
      await page.selectOption('dialog [name=selectedKey]', { index: 1 })
      await submit()
      await page.waitForFunction(() => window.lastChoice === 'key:remember')
      await page.evaluate(() => (window.lastChoice = null))
    }
    await page.evaluate(() => (window.knownHost = true))
    const countTabs = (count) =>
      page.waitForFunction((n) => document.querySelectorAll('#tabs .tab').length === n, count)
    const waitClose = () => page.waitForSelector('dialog.disconnect[open] .modal-actions .primary:focus')
    const batches = () => page.evaluate(() => closedBatches.map((ids) => ids.length))
    const addTab = async () => {
      await click('#tabs [data-do=home]')
      await click('#details [data-do=new]')
      await page.waitForSelector('#tabs .current .dot')
    }
    await click('#tabs .tab button:first-child')
    const inputCount = await page.evaluate(() => historyOfInput.length)
    for (const theme of ['dark', 'light', 'cute']) {
      await click('[data-theme-choice=' + theme + ']')
      await click('#tabs .current .close')
      await waitClose()
      assert.match(await page.textContent('.disconnect-tip'), /^\(.*Настройки → Сеансы.*\)$/)
      await page.waitForTimeout(210)
      await snap('close-' + theme)
      await page.keyboard.press('Escape')
      await page.waitForSelector('dialog:not([open])', { state: 'attached' })
      await countTabs(2)
    }
    assert.deepEqual(await batches(), [])
    await page.keyboard.press('Control+F4')
    await waitClose()
    await page.keyboard.down('Enter')
    await countTabs(1)
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    assert.equal(await page.evaluate(() => historyOfInput.length), inputCount)
    assert.deepEqual(await batches(), [1])
    await addTab()
    await addTab()
    await click('#close-all')
    await waitClose()
    await page.waitForTimeout(210)
    await snap('close-all')
    assert.match(await page.textContent('dialog .wrap'), /Вкладок: 3/)
    await page.keyboard.press('Escape')
    await countTabs(3)
    await page.keyboard.press('Control+Shift+F4')
    await waitClose()
    await page.keyboard.press('Enter')
    await countTabs(0)
    assert.deepEqual(await batches(), [1, 3])
    assert.equal(await page.locator('#output .pane').count(), 0)
    await page.waitForSelector('#catalog:not([hidden]) #find:focus')
    await addTab()
    await addTab()
    await page.evaluate(() => window.disconnectFirst())
    await click('#tabs .tab .close')
    await countTabs(1)
    assert.deepEqual(await batches(), [1, 3])
    await addTab()
    await click('[data-do=preferences]')
    await click('[name=confirmClose]')
    await page.keyboard.press('Escape')
    await click('[data-do=preferences]')
    assert.ok(await page.isChecked('[name=confirmClose]'))
    assert.ok(await page.isChecked('[name=confirmQuit]'))
    await click('[name=confirmClose]')
    await submit()
    await page.evaluate(() => window.requestQuit())
    await waitClose()
    await page.keyboard.press('Escape')
    await countTabs(2)
    await page.waitForSelector('.pane.focused .xterm-helper-textarea:focus', { state: 'attached' })
    await page.evaluate(() => window.requestQuit())
    await waitClose()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.quitCount === 1)
    await page.evaluate(() => (window.failClose = true))
    await click('#tabs .current .close')
    await page.waitForFunction(() =>
      document.querySelector('#toast').textContent.includes('закрыть сеансы'),
    )
    await countTabs(2)
    await page.evaluate(() => (window.failClose = false))
    await click('#tabs .current .close')
    await countTabs(1)
    await addTab()
    await page.locator('#tabs .tab').first().click({ button: 'middle' })
    await countTabs(1)
    await addTab()
    await click('#close-all')
    await countTabs(0)
    assert.deepEqual(await batches(), [1, 3, 1, 1, 2])
    await addTab()
    await click('[data-do=preferences]')
    assert.equal(await page.isChecked('[name=confirmClose]'), false)
    await click('[name=confirmQuit]')
    await submit()
    await page.evaluate(() => window.requestQuit())
    await page.waitForFunction(() => window.quitCount === 2)
    assert.equal(await page.locator('dialog[open]').count(), 0)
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
  console.error(e.stack)
  process.exitCode = 1
})
