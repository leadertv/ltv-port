import { credentials } from './access.js'
import { serverIcon, detect } from './systems.js'
import { terminalTheme } from './look.js'
import { watchOutput } from './highlights.js'
import {
  $,
  state,
  esc,
  uid,
  icon,
  btn,
  ib,
  led,
  glyph,
  control,
  stream,
  current,
  online,
  book,
  get,
  resolve,
  address,
  endpoint,
  badge,
  envName,
  theme,
  notify,
  run,
  input,
  check,
  select,
  choice,
  form,
  dismiss,
  modal,
  confirmAction,
  confirmDisconnect,
  refresh,
  save,
} from './ui.js'
import { invoke, Channel } from '@tauri-apps/api/core'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { defaults, applyAppearance, adjust } from './look.js'
import { status, monitor } from './tools.js'
export const attached = (s) => !!state.data && state.sessions.includes(s)
export function enqueue(s, op, args, n = 0) {
  if (!s.ready || s.closed || s.closing) return
  if (s.pending + n > 1048576) {
    notify('Очередь ввода заполнена. Ввод отклонён')
    return
  }
  s.pending += n
  s.queue = s.queue
    .then(async () => {
      if (s.ready && !s.closing && attached(s)) await stream(s, op, args)
    })
    .catch(() => {
      if (attached(s)) notify('Ввод прерван')
    })
    .finally(() => (s.pending -= n))
}
export function send(s, bytes) {
  if (bytes.length + s.pending > 1048576) {
    notify('Слишком большой ввод. Используй SFTP')
    return
  }
  for (let i = 0; i < bytes.length; i += 16384) {
    const chunk = bytes.subarray(i, i + 16384)
    enqueue(s, 'data', { data: btoa(String.fromCharCode(...chunk)) }, chunk.length)
  }
}
export async function paste(s, text) {
  if (!s?.ready || !text || !attached(s)) return
  if (text.length > 200000) throw 'Слишком большой текст. Используй SFTP'
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(text))
    throw 'Вставка управляющих символов запрещена'
  if (
    /[\r\n\t]/.test(text) &&
    !(await confirmAction(
      'Вставить в ' + s.target + '?',
      text.replace(/\r\n?/g, '\n').replace(/\n/g, '↵\n').replace(/\t/g, '⇥'),
      'Вставить',
    ))
  )
    return
  if (s === current() && s.ready && attached(s)) {
    s.term.paste(text)
    s.term.focus()
  }
}
export async function broadcast(text = '') {
  const list = state.sessions.filter((s) => s.ready)
  if (!list.length) throw 'Сначала подключись к серверу'
  const f = await form(
    'Отправить команду',
    `<label class="form-field">Команда<textarea name="text" rows="4" spellcheck="false" maxlength="16000" required>${esc(text)}</textarea></label>` +
      list.map((s, i) => check(s.id, `${i + 1} · ${s.target}`, s === current())).join(''),
    'Проверить',
  )
  if (!f) return
  if (/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(f.text))
    throw 'В команде есть управляющие символы'
  const targets = list.filter((s) => f[s.id])
  if (!targets.length) throw 'Выбери получателей'
  if (
    !(await confirmAction(
      `Выполнить в ${targets.length} сессиях?`,
      targets.map((s) => s.target).join('\n') + '\n\n' + f.text,
      'Выполнить',
    ))
  )
    return
  if (targets.some((s) => !attached(s) || !s.ready || s.pending > 0))
    throw 'Состав сеансов изменился или ввод ещё не завершён'
  const data = new TextEncoder().encode(f.text.replace(/\n/g, '\r') + '\r')
  targets.forEach((s) => send(s, data))
}
export function fit(s) {
  if (!attached(s) || !s.term.element || s.el.hidden || !s.mount.clientWidth) return
  s.fit.fit()
  s.highlight?.schedule()
}
export function repaint() {
  for (const s of state.sessions) {
    const p = s.appearance || defaults
    if (s.palette !== p.palette) {
      s.palette = p.palette
      s.el.dataset.scheme = p.palette
      s.term.options.theme = terminalTheme(p.palette)
      s.el.style.backgroundColor = s.term.options.theme.background
      s.el.style.setProperty('--screen-bg', s.term.options.theme.background)
    }
    if (s.term.options.fontSize !== p.size) s.term.options.fontSize = p.size
    fit(s)
  }
}
export function makeTerminal(s) {
  const el = (s.el = document.createElement('section'))
  el.className = 'pane'
  el.hidden = true
  el.innerHTML = `<button class="pane-title" data-do="tab:${s.id}">${esc(s.target)}</button><div class="mount"></div><div class="end" hidden></div>`
  s.mount = el.querySelector('.mount')
  $('#output').append(el)
  const term = (s.term = new Terminal({
    fontSize: defaults.size,
    fontFamily: 'Consolas, "Cascadia Mono", monospace',
    lineHeight: 1.13,
    cursorBlink: true,
    scrollback: 8000,
    allowProposedApi: false,
    allowTransparency: false,
    allowWindowActions: false,
    disableStdin: true,
    rightClickSelectsWord: true,
  }))
  s.fit = new FitAddon()
  s.search = new SearchAddon()
  term.loadAddon(s.fit)
  term.loadAddon(s.search)
  term.open(s.mount)
  s.highlight = watchOutput(s)
  for (const osc of [0, 1, 2, 8, 52]) term.parser.registerOscHandler(osc, () => true)
  term.onData((data) => send(s, new TextEncoder().encode(data)))
  term.onBinary((data) =>
    send(
      s,
      Uint8Array.from(data, (c) => c.charCodeAt(0)),
    ),
  )
  term.onResize(({ cols, rows }) => {
    enqueue(s, 'resize', { cols, rows })
    if (current() === s) status(s)
  })
  term.attachCustomKeyEventHandler(
    (e) =>
      !(
        e.ctrlKey &&
        ((e.shiftKey && ['KeyP', 'KeyF', 'KeyC', 'KeyV'].includes(e.code)) ||
          ['Tab', 'F4', 'Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'KeyV'].includes(e.code))
      ) && !(e.shiftKey && e.code === 'Insert'),
  )
  s.observer = new ResizeObserver(() => fit(s))
  s.observer.observe(s.mount)
  el.onpointerdown = () => {
    if (current() !== s) activate(s.id, false)
  }
  el.onfocusin = () => {
    if (current() !== s) activate(s.id, false)
  }
}
export function header() {
  $('#close-all').hidden = state.sessions.length < 2
  $('#close-all span').textContent = state.sessions.length
  const tabs = state.sessions
    .map(
      (s) =>
        `<div class="tab ${state.active === s.id ? 'current' : ''}"><button data-do="tab:${s.id}" title="${esc(s.target)}">${s.ready ? led : icon(s.closed ? 'LogOut' : 'RotateCcw')}${esc(s.host.name)}</button>${ib('X', 'close:' + s.id, 'Закрыть ' + s.host.name).replace('class="icon"', 'class="close"')}</div>`,
    )
    .join('')
  $('#tabs').innerHTML =
    btn('home', icon('Server') + 'Серверы', state.active ? '' : 'current') +
    tabs +
    ib('Plus', 'find', 'Найти сервер')
  $('#tabs .current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
export function terminal() {
  const s = current()
  if (!s) return
  const b = book()
  $('#tree').innerHTML =
    btn('home', 'Серверы' + icon('ChevronRight', 'push'), 'tree-back') +
    [...b.groups, { id: '', name: 'Без группы' }]
      .map((g) => {
        const hosts = b.hosts.filter((h) => h.group === g.id)
        if (!hosts.length) return ''
        return (
          `<div class="tree-heading">${icon('Folder')}${esc(g.name)}</div>` +
          hosts
            .map((h) =>
              btn(
                'go:' + h.id,
                serverIcon(h, false, true) +
                  esc(h.name) +
                  (online(h.id)?.ready ? '<span class="dot"></span>' : ''),
                'tree-host ' + (s.host.id === h.id ? 'chosen' : ''),
              ),
            )
            .join('')
        )
      })
      .join('') +
    `<div class="bottom">${btn('lock', icon('LockKeyholeOpen') + '<span>Личное хранилище<small>Разблокировано</small></span>', 'vault')}</div>`
  $('#identity').innerHTML =
    ib('PanelLeft', 'sidebar', 'Список серверов') +
    badge(s.env) +
    `<span class="mono" title="${esc(s.target)}">${esc(s.target)}</span><div class="spacer"></div>` +
    btn(
      'verified',
      s.ready ? led + 'Подключено' : s.closed ? 'Отключено' : 'Подключение',
      s.ready ? 'online' : '',
    ) +
    `<button class="soft" id="look-button" data-do="toggle-look" title="Оформление терминала">${icon('Palette')}<span></span></button>` +
    ib('Search', 'search', 'Поиск в терминале') +
    ib('Layers', 'split', 'Разделить окно') +
    ib('FolderOpen', 'files', 'SFTP') +
    ib('Ellipsis', 'actions', 'Действия с сеансом')
  let visible = state.sessions.filter((x) => !x.el.hidden).slice(0, state.panels)
  if (!visible.includes(s)) visible = [s, ...visible].slice(0, state.panels)
  if (visible.length < state.panels)
    visible.push(
      ...state.sessions.filter((x) => !visible.includes(x)).slice(0, state.panels - visible.length),
    )
  $('#output').dataset.count = visible.length
  for (const x of state.sessions) {
    x.el.hidden = !visible.includes(x)
    x.el.classList.toggle('focused', s === x)
  }
  applyAppearance()
  status(s)
}
export function activate(id, focus = true) {
  state.active = id
  state.render()
  const s = current()
  if (s && focus && !modal.open) s.term.focus()
  if (s?.ready) monitor(s)
}
export function finish(s, reason) {
  s.ready = false
  s.closed = true
  s.term.options.disableStdin = true
  if (modal.dataset.session === s.id) dismiss()
  clearTimeout(s.timer)
  s.tunnels.clear()
  const end = s.el.querySelector('.end')
  end.hidden = false
  end.innerHTML = `<span>${esc(reason)}${s.exit != null ? ` · Код ${s.exit}` : ''}</span>${btn('reconnect:' + s.id, icon('RotateCcw') + 'Повторить')}`
  state.render()
}
export async function question(s, e) {
  const trust = e.type === 'trust'
  const fields = trust
    ? `<p>Сверь отпечаток через консоль провайдера или с администратором до входа.</p><b>${esc(e.endpoint)}</b><p>${esc(e.profile)} · ${esc(e.algorithm)}</p><code class="finger">${esc(e.fingerprint)}</code>` +
      check('trust', 'Я сверил отпечаток', false, 'required')
    : `<p>${esc(e.endpoint)}</p>` +
      e.fields.map((x, i) => input('f' + i, x.prompt, '', x.echo ? 'text' : 'password', '')).join('')
  const result = await form(
    trust ? 'Первое подключение' : e.title,
    fields,
    trust ? 'Доверять и продолжить' : 'Продолжить',
    { icon: trust ? 'ShieldQuestion' : 'KeyRound', session: s, skip: () => s.closed || !attached(s) },
  )
  if (!s.closed && attached(s))
    await stream(s, 'answer', {
      nonce: e.nonce,
      reply: result ? (trust ? ['trust'] : e.fields.map((_, i) => result['f' + i])) : null,
    })
}
export function event(s, e) {
  if (!attached(s) || s.closed) return
  switch (e.type) {
    case 'identified':
      s.login = e.user
      s.target = e.user + '@' + address(s.host)
      s.el.querySelector('.pane-title').textContent = s.target
      state.render()
      break
    case 'credentials':
      return run(() => credentials(s, e, attached))
    case 'loginNotSaved':
      return notify('Вход выполнен, но сохранить данные не удалось · ' + e.endpoint)
    case 'trust':
    case 'prompt':
      return run(() => question(s, e))
    case 'mismatch':
      return run(() =>
        form(
          'Ключ сервера изменился',
          `<p class="alert">Вход в ${esc(e.endpoint)} остановлен до аутентификации. Проверь причину смены ключа.</p>Сохранённый<code class="finger">${esc(e.old)}</code>Полученный<code class="finger">${esc(e.fingerprint)}</code>${btn('dismiss', 'Закрыть', 'primary')}`,
          '',
          { icon: 'ShieldX', css: 'blocked' },
        ),
      )
    case 'refresh':
      return run(() => refresh(control('view')))
    case 'verified':
      s.pins.push(`${e.endpoint}\n${e.fingerprint}`)
      break
    case 'ready':
      s.ready = true
      s.term.options.disableStdin = false
      state.render()
      enqueue(s, 'resize', { cols: s.term.cols, rows: s.term.rows })
      if (s === current() && !modal.open) s.term.focus()
      monitor(s)
      detect(s)
      break
    case 'data': {
      const bytes = Uint8Array.from(atob(e.bytes), (c) => c.charCodeAt(0))
      s.term.write(bytes, () => {
        if (attached(s) && !s.closed) stream(s, 'ack', { n: bytes.length }).catch(() => {})
      })
      break
    }
    case 'exit':
      s.exit = e.code
      break
    case 'closed':
      finish(s, e.reason)
      break
  }
}
export async function connect(h, fresh = false, login = '') {
  if (h.id) {
    const live = get('hosts', h.id)
    if (!live || endpoint(live) !== endpoint(h)) throw 'Адрес изменился. Открой карточку сервера'
    h = live
  }
  const existing = h.id && online(h.id)
  if (!fresh && existing) return activate(existing.id)
  if (state.sessions.filter((s) => !s.closed && !s.closing).length >= state.maxSessions)
    throw `Лимит активных сеансов — ${state.maxSessions}. Закрой один из них`
  const profile = h.id && resolve(h)
  if (profile) login = profile.user
  if (!login && !h.id) {
    const f = await form(
      'Пользователь SSH',
      `<p>${esc(address(h))}</p>` + input('user', 'Пользователь'),
      'Подключиться',
    )
    if (!f) return
    login = f.user.trim()
  }
  if ((!login && !h.id) || /\s|[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(login) || login.length > 128)
    throw 'Проверь логин'
  const id = uid(),
    s = {
      id,
      host: h,
      target: (login ? login + '@' : '') + address(h),
      login,
      env: envName(h),
      ready: false,
      closed: false,
      pins: [],
      tunnels: new Map(),
      queue: Promise.resolve(),
      pending: 0,
    }
  makeTerminal(s)
  state.sessions.push(s)
  activate(id)
  const events = new Channel()
  events.onmessage = (e) => event(s, e)
  try {
    s.starting = invoke('connect', {
      id,
      events,
      destination: {
        host: h.id || '',
        login,
        quick: h.id ? null : { addr: h.addr, port: h.port },
        cols: s.term.cols,
        rows: s.term.rows,
        revision: state.data.revision,
      },
    })
    await s.starting
    if (!attached(s)) await stream(s, 'close').catch(() => {})
  } catch (error) {
    if (attached(s)) finish(s, typeof error === 'string' ? error : 'Не удалось подключиться')
  } finally {
    s.starting = null
  }
}
export function dispose(s) {
  if (modal.dataset.session === s.id) dismiss()
  s.closed = true
  s.ready = false
  clearTimeout(s.timer)
  s.tunnels.clear()
  s.observer.disconnect()
  s.highlight?.dispose()
  s.term.dispose()
  s.el.remove()
}
export async function closeTabs(id) {
  const all = id === undefined
  const targets = state.sessions.filter((s) => !s.closing && (all || s.id === id))
  if (!targets.length) return
  const live = targets.filter((s) => !s.closed)
  const many = targets.length > 1
  if (live.length && localStorage.confirmClose !== 'off') {
    const confirmed = await confirmDisconnect(
      many ? 'Закрыть все вкладки?' : 'Закрыть SSH-сессию?',
      many
        ? `Вкладок: ${targets.length} · Активных сеансов: ${live.length}\nСеансы и их туннели будут закрыты.`
        : targets[0].target + '\nВкладка и её туннели будут закрыты.',
      many ? 'Закрыть все' : 'Отключить',
    )
    if (!confirmed) {
      if (!modal.open) current()?.term.focus()
      return
    }
  }
  if (all) state.workspaceRun++
  for (const s of targets) s.closing = true
  try {
    // Registration finishes before the SSH handshake. Avoid racing an in-flight connect IPC.
    await Promise.allSettled(live.map((s) => s.starting).filter(Boolean))
    const ids = live.filter((s) => attached(s) && !s.closed).map((s) => s.id)
    if (ids.length) await control('closeSessions', { ids })
  } catch {
    for (const s of targets) s.closing = false
    throw 'Не удалось закрыть сеансы. Повтори попытку'
  }
  if (!targets.some(attached)) return
  const index = state.sessions.indexOf(current())
  const scroll = targets.includes(current()) ? null : $('#tabs').scrollLeft
  state.sessions = state.sessions.filter((s) => !targets.includes(s))
  for (const s of targets) dispose(s)
  // Keep the catalogue open if the closed tab was in the background.
  const next = index < 0 ? null : current() || state.sessions[Math.min(index, state.sessions.length - 1)]
  activate(next?.id || '')
  if (scroll != null) $('#tabs').scrollLeft = scroll
  if (!state.sessions.length && !modal.open) {
    $('#find').focus()
    $('#find').select()
  }
}
$('#tabs').addEventListener(
  'wheel',
  (e) => {
    const tabs = e.currentTarget
    if (e.ctrlKey || e.shiftKey || e.deltaX || !e.deltaY || tabs.scrollWidth <= tabs.clientWidth) return
    e.preventDefault()
    tabs.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? tabs.clientWidth : 1)
  },
  { passive: false },
)
// Suppress the WebView's middle-button autoscroll before it consumes the click.
$('#tabs').addEventListener('mousedown', (e) => {
  const tab = e.target.closest('.tab')
  if (e.button !== 1 || !tab || modal.open) return
  e.preventDefault()
  const action = tab.querySelector('.close').dataset.do
  run(() => state.action(action))
})
export async function search() {
  const s = current()
  if (!s) return
  await form(
    'Поиск в терминале',
    input('query', 'Текст', s.query || '') +
      `<div class="line">${btn('prev', 'Назад')}${btn('next', 'Вперёд')}<small id="found"></small></div>`,
    '',
    {
      icon: 'Search',
      init: (el) => {
        const q = el.elements.query
        const go = (back) => {
          s.query = q.value
          const found = back ? s.search.findPrevious(q.value) : s.search.findNext(q.value)
          el.querySelector('#found').textContent = found ? 'Найдено' : 'Нет совпадений'
        }
        q.oninput = () => go(false)
        q.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            go(e.shiftKey)
          }
        }
        el.querySelector('[data-do=prev]').onclick = () => go(true)
        el.querySelector('[data-do=next]').onclick = () => go(false)
      },
    },
  )
  if (attached(s)) s.term.focus()
}
document.addEventListener(
  'paste',
  (e) => {
    if (!e.target.closest('.pane')) return
    e.preventDefault()
    e.stopImmediatePropagation()
    const s = current()
    if (!modal.open && s?.el.contains(e.target)) run(() => paste(s, e.clipboardData.getData('text/plain')))
  },
  true,
)
document.addEventListener(
  'keydown',
  (e) => {
    if (!state.data || modal.open) return
    const s = current(),
      c = e.code
    let job
    if (e.ctrlKey && !e.altKey && c === 'F4') {
      if (e.shiftKey && state.sessions.length) job = () => closeTabs()
      else if (s) job = () => closeTabs(s.id)
      if (e.repeat || !job) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
    } else if (e.ctrlKey && e.shiftKey && c === 'KeyP') job = () => state.action('find')
    else if (e.ctrlKey && c === 'Tab')
      job = () => {
        const list = ['', ...state.sessions.map((x) => x.id)]
        activate(list[(list.indexOf(state.active) + (e.shiftKey ? -1 : 1) + list.length) % list.length])
      }
    else if (s) {
      if (e.ctrlKey && e.shiftKey && c === 'KeyF') job = search
      else if (e.ctrlKey && e.shiftKey && c === 'KeyC')
        job = () => s.term.hasSelection() && navigator.clipboard.writeText(s.term.getSelection())
      else if ((e.ctrlKey && c === 'KeyV') || (e.shiftKey && c === 'Insert'))
        job = async () => paste(s, await navigator.clipboard.readText())
      else if (e.ctrlKey && ['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract'].includes(c))
        job = () =>
          adjust(
            c === 'Digit0' ? 'font-reset' : ['Equal', 'NumpadAdd'].includes(c) ? 'font-up' : 'font-down',
          )
    }
    if (job) {
      e.preventDefault()
      e.stopImmediatePropagation()
      run(job)
    }
  },
  true,
)
