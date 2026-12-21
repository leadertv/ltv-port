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
    if ($('[name=remember]')) throw Error()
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
    // Same local SSH listener as the quick test. A saved host can remember its own login.
    stage = 9
    await set('password', pw)
    await click('#locked .primary')
    await wait('#rows .empty')
    await click('[data-do=add]')
    await set('name', 'Demo')
    await set('addr', '127.0.0.1')
    await set('port', 'TEST_PORT')
    await submit()
    await wait('#rows [data-row]')
    await click('#details [data-do=connect]')
    stage = 10
    await set('account', 'demo')
    await set('secret', crypto.randomUUID())
    if (!$('[name=remember]').checked) throw Error()
    await submit()
    await wait('#identity .online')
    await click('header [data-do=lock]')
    stage = 11
    await set('password', pw)
    await click('#locked .primary')
    await wait('#rows [data-row]')
    if (!$('#details').textContent.includes('Сохранённый пароль')) throw Error()
    await click('#details [data-do=connect]')
    stage = 12
    await wait('#identity .online')
    if ($('dialog[open] [name=secret]')) throw Error()
    stage = 13
    // Open forty real PTYs on the temporary loopback server and refuse the 41st.
    for (let i = 1; i < 40; i++) {
      await click('#tabs [data-do=home]')
      await wait('#catalog:not([hidden])')
      await click('#details [data-do=new]')
      await wait(`#tabs .tab:nth-child(${i + 2}).current .dot`)
    }
    if (document.querySelectorAll('#tabs .tab .dot').length !== 40) throw Error()
    const tabs = $('#tabs')
    const offset = tabs.scrollLeft
    tabs.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, cancelable: true }))
    if (tabs.scrollLeft >= offset) throw Error()
    stage = 14
    await click('#tabs [data-do=home]')
    await wait('#catalog:not([hidden])')
    await click('#details [data-do=new]')
    await wait('#toast:not([hidden])')
    if (!$('#toast').textContent.includes('40') || document.querySelectorAll('.pane').length !== 40)
      throw Error()
    stage = 15
    await click('#close-all')
    const primary = await wait('dialog.disconnect .modal-actions .primary')
    if (primary !== document.activeElement || !$('dialog .disconnect-tip')) throw Error()
    await submit()
    await wait('#close-all[hidden]')
    if ($('.pane') || $('#catalog').hidden || $('dialog[open]')) throw Error()
    await window.__TAURI_INTERNALS__.invoke('test_idle')
    await click('header [data-do=lock]')
    await wait('#locked [name=password]')
    stage = 0
  } catch {}
  await window.__TAURI_INTERNALS__.invoke('test_done', { stage })
})()
