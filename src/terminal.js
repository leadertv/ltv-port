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
  if (!s.ready || s.closed) return
  if (s.pending + n > 1048576) {
    notify('Очередь ввода заполнена. Ввод отклонён')
    return
  }
  s.pending += n
  s.queue = s.queue
    .then(async () => {
      if (s.ready && attached(s)) await stream(s, op, args)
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
}
export function repaint() {
  for (const s of state.sessions) {
    const p = s.appearance || defaults
    if (s.palette !== p.palette) {
      s.palette = p.palette
      s.el.dataset.scheme = p.palette
      const style = getComputedStyle(s.el),
        c = (name) => style.getPropertyValue('--term-' + name).trim()
      const light = ['paper', 'github', 'sand', 'rose'].includes(s.palette)
      s.term.options.theme = {
        background: c('bg'),
        foreground: c('fg'),
        cursor: c('fg'),
        cursorAccent: c('bg'),
        selectionBackground: c('blue') + '70',
        black: light ? '#16181e' : '#222433',
        brightBlack: c('sub'),
        white: light ? '#c3cad4' : c('fg'),
        brightWhite: light ? '#e7e8ee' : '#ffffff',
        red: c('red'),
        brightRed: c('red'),
        blue: c('blue'),
        brightBlue: c('blue'),
        green: c('green'),
        brightGreen: c('green'),
        magenta: c('purple'),
        brightMagenta: c('purple'),
        yellow: c('gold'),
        brightYellow: c('gold'),
        cyan: light ? '#007780' : '#63d6da',
        brightCyan: light ? '#01758f' : '#88eeee',
      }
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
  for (const osc of [0, 1, 2, 8, 52]) term.parser.registerOscHandler(osc, () => true)
  term.onData((data) => send(s, new TextEncoder().encode(data)))
  term.onBinary((data) =>
    send(
      s,
      Uint8Array.from(data, (c) => c.charCodeAt(0)),
    ),
  )
  term.onResize(({ cols, rows }) => enqueue(s, 'resize', { cols, rows }))
  term.attachCustomKeyEventHandler(
    (e) =>
      !(
        e.ctrlKey &&
        ((e.shiftKey && ['KeyP', 'KeyF', 'KeyC', 'KeyV'].includes(e.code)) ||
          ['Tab', 'Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'KeyV'].includes(e.code))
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
                icon('Server') + esc(h.name) + (online(h.id)?.ready ? '<span class="dot"></span>' : ''),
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
  const existing = h.id && online(h.id)
  if (!fresh && existing) return activate(existing.id)
  const profile = h.id && resolve(h)
  if (profile) login = profile.user
  if (!login) {
    const f = await form(
      'Вход по паролю',
      `<p>${esc(address(h))}</p>` + input('user', 'Пользователь'),
      'Подключиться',
    )
    if (!f) return
    login = f.user.trim()
  }
  if (!login || /\s|[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(login) || login.length > 128)
    throw 'Проверь логин'
  const id = uid(),
    s = {
      id,
      host: h,
      target: login + '@' + address(h),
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
    await invoke('connect', {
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
    if (!attached(s)) await stream(s, 'close').catch(() => {})
  } catch (error) {
    if (attached(s)) finish(s, typeof error === 'string' ? error : 'Не удалось подключиться')
  }
}
export function dispose(s) {
  s.closed = true
  s.ready = false
  clearTimeout(s.timer)
  s.observer.disconnect()
  s.term.dispose()
  s.el.remove()
}
export async function closeTab(id) {
  const s = state.sessions.find((x) => x.id === id)
  if (!s) return
  if (
    !s.closed &&
    !(await confirmAction(
      'Закрыть SSH-сессию?',
      s.target + '\nВкладка и её туннели будут закрыты.',
      'Отключить',
    ))
  )
    return
  if (!s.closed) await stream(s, 'close').catch(() => {})
  if (!attached(s)) return
  state.sessions.splice(state.sessions.indexOf(s), 1)
  dispose(s)
  activate(current()?.id || state.sessions.at(-1)?.id || '')
}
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
    if (e.ctrlKey && e.shiftKey && c === 'KeyP') job = () => state.action('find')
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
