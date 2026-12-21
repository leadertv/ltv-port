;(async () => {
  const $ = (s) => document.querySelector(s)
  const wait = async (s) => {
    for (let i = 0; i < 200; i++) {
      if ($(s)) return $(s)
      await new Promise((r) => setTimeout(r, 25))
    }
    throw Error()
  }
  const click = async (s) => (await wait(s)).click()
  const submit = () => click('dialog[open] .modal-actions .primary')
  const set = async (name, value) => ((await wait(`[name="${name}"]`)).value = value)
  let stage = 1
  try {
    const pw = crypto.randomUUID()
    await set('password', pw)
    await set('again', pw)
    await click('#locked .primary')
    stage = 2
    await wait('#rows .empty')
    await click('[data-do=preferences]')
    await click('[name=system]')
    await submit()
    await wait('.window-buttons[hidden]')
    await click('[data-do=preferences]')
    await click('[name=system]')
    await submit()
    await wait('.window-buttons:not([hidden])')
    await click('[data-do=quick]')
    stage = 3
    await set('target', 'demo@127.0.0.1:TEST_PORT')
    await submit()
    stage = 4
    await click('[name=trust]')
    await submit()
    stage = 5
    await set('f0', crypto.randomUUID())
    await submit()
    stage = 6
    await wait('#identity .online')
    await click('#look-button')
    await click('[data-do="palette:tokyo"]')
    stage = 7
    await wait('.pane[data-scheme=tokyo]')
    await click('header [data-do=lock]')
    stage = 8
    await wait('#locked [name=password]')
    if ($('.xterm') || $('[name=again]')) throw Error()
    stage = 0
  } catch {}
  await window.__TAURI_INTERNALS__.invoke('test_done', { stage })
})()
