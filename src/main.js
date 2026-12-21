import { initFrame, preferences } from './settings.js'
import { showUpdates, startUpdates } from './updates.js'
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
  confirmDisconnect,
  refresh,
  save,
} from './ui.js'
import { listen } from '@tauri-apps/api/event'
import { catalog, catalogAction, resetCatalog } from './catalog.js'
import {
  activate,
  connect,
  dispose,
  closeTabs,
  header,
  terminal,
  repaint,
  search,
  broadcast,
} from './terminal.js'
import { openLook, adjust, editor } from './look.js'
import { tools, monitoring } from './tools.js'
import '../docs/design/ltv.css'
import '../docs/design/port.css'
import '@xterm/xterm/css/xterm.css'
import './app.css'
const card = import.meta.env.VITE_DONATION_CARD || '0000000000000000'
let idle = Number(localStorage.idle) || 15,
  last = Date.now()
if (![5, 15, 30, 60].includes(idle)) idle = 15
const themeButtons = () =>
  `<div class="options">${[
    ['dark', 'Moon', 'Тёмная'],
    ['light', 'Sun', 'Светлая'],
    ['cute', 'Heart', 'Няшная'],
  ]
    .map(
      ([t, i, title]) =>
        `<button type="button" class="soft" data-theme-choice="${t}" aria-pressed="${t === localStorage.theme}">${icon(i)}${title}</button>`,
    )
    .join('')}</div>`
async function donate() {
  const a = await form(
    'Пожертвовать',
    `<p>Спасибо за поддержку LTV Port!</p>` +
      choice('boosty', 'Heart', 'Поддержать на Boosty', 'boosty.to/leadertv') +
      (card
        ? choice('copy', 'ClipboardList', 'Скопировать номер карты', card.replace(/(.{4})(?=.)/g, '$1 '))
        : ''),
    '',
    { icon: 'Heart' },
  )
  if (a?.action === 'copy') {
    await navigator.clipboard.writeText(card)
    notify('Номер карты скопирован')
  }
  if (a?.action === 'boosty') await control('boosty')
}
async function security() {
  const pins = Object.entries(state.data.pins)
  const f = await form(
    'Безопасность',
    choice('pins', 'ShieldCheck', 'Ключи серверов', `Сохранено — ${pins.length}`) +
      choice('backup', 'HardDrive', 'Создать зашифрованную копию') +
      choice('restore', 'Undo2', 'Восстановить из файла') +
      choice('push', 'ArrowUpRight', 'Копия на WebDAV', 'Ручная отправка через HTTPS') +
      choice('pull', 'Globe', 'Восстановить с WebDAV') +
      choice('lock', 'LockKeyhole', 'Заблокировать', 'Закрыть все соединения'),
    '',
    { icon: 'Shield' },
  )
  if (!f) return
  const op = f.action
  if (op === 'lock') return lock()
  if (op === 'pins') {
    const a = await form(
      'Доверенные серверы',
      pins.map(([ep, p], i) => choice(String(i), 'ShieldCheck', ep, p.fingerprint)).join('') ||
        '<p>Сохранённых ключей пока нет.</p>',
      '',
    )
    if (!a) return
    const [endpoint, pin] = pins[Number(a.action)]
    const code = await form(
      'Забыть привязку?',
      `<p>${esc(endpoint)}</p><code class="finger">${esc(pin.fingerprint)}</code><div class="alert">Закрой соединения. Сверь причину смены ключа у владельца сервера. При следующем входе потребуется новая проверка.</div>` +
        input('password', 'Мастер-пароль', '', 'password'),
      'Забыть',
      { icon: 'ShieldAlert' },
    )
    if (code) await refresh(control('forget', { endpoint, password: code.password }))
    return
  }
  const web = ['push', 'pull'].includes(op),
    out = ['push', 'backup'].includes(op)
  const a = await form(
    out ? 'Резервная копия' : 'Восстановление',
    `<p>${out ? 'Задай отдельный пароль для копии. В неё войдут серверы, ключи, пароли и доверенные отпечатки.' : 'Закрой сеансы. Текущий каталог будет заменён. Предыдущая зашифрованная версия сохранится рядом с хранилищем. Мастер-пароль этого компьютера останется прежним.'}</p>` +
      (web
        ? input('url', 'Полный HTTPS-адрес файла .age', '', 'url') +
          input('user', 'Пользователь WebDAV') +
          input('token', 'Пароль приложения WebDAV', '', 'password')
        : '') +
      input('password', 'Пароль копии · от 12 символов', '', 'password') +
      (out ? input('again', 'Повтори пароль копии', '', 'password') : '') +
      (op === 'push'
        ? check('overwrite', 'Разрешаю заменить файл по указанному адресу', false, 'required')
        : ''),
    out ? 'Создать копию' : 'Восстановить',
  )
  if (!a) return
  if (out && a.password !== a.again) throw 'Пароли не совпадают'
  delete a.again
  if (out) {
    await control(op, a)
    notify('Копия создана')
  } else {
    resetCatalog()
    await refresh(control(op, a))
    notify('Каталог восстановлен')
  }
}
function render() {
  if (!state.data) return
  $('#locked').hidden = true
  $('header').classList.remove('protected')
  $('#catalog').hidden = !!current()
  $('#terminal').hidden = !current()
  header()
  if (current()) terminal()
  else {
    if (!$('#appearance').hidden) {
      $('#appearance').hidden = true
      $('#appearance').replaceChildren()
      $('#terminal').classList.remove('editing')
    }
    catalog()
  }
}
async function action(key) {
  const [op, id] = key.split(':'),
    s = current()
  switch (op) {
    case 'dismiss':
      return dismiss()
    case 'home':
      return activate('')
    case 'tab':
      return activate(id)
    case 'close':
      return closeTabs(id)
    case 'close-all':
      return closeTabs()
    case 'reconnect': {
      const old = state.sessions.find((x) => x.id === id)
      if (!old?.closed) return
      const h = old.host.id ? get('hosts', old.host.id) : old.host
      if (!h) throw 'Сервер уже удалён'
      if (h.addr !== old.host.addr || h.port !== old.host.port)
        throw 'Адрес изменился. Открой карточку сервера'
      return connect(h, true, h.id ? '' : old.login)
    }
    case 'sidebar':
      return $('#terminal').classList.toggle('wide')
    case 'toggle-look':
      return openLook()
    case 'create-palette':
      return editor(false)
    case 'edit-palette':
      return editor(true)
    case 'scope':
    case 'reset-look':
    case 'palette':
    case 'font-up':
    case 'font-down':
      return adjust(op, id)
    case 'search':
      return search()
    case 'broadcast':
      return broadcast()
    case 'metrics':
    case 'verified':
    case 'files':
    case 'split':
    case 'actions':
    case 'tunnels':
      return tools(op, s)
    case 'updates':
      return showUpdates()
    case 'preferences': {
      const result = await preferences(themeButtons(), idle)
      if (!result) return
      localStorage.idle = idle = Number(result.idle)
      monitoring(!!result.monitor)
      await control('activity', { minutes: idle })
      if (!state.data) return
      if (result.action === 'look') return openLook()
      if (result.action) return action(result.action)
      return
    }
    case 'security':
      return security()
    case 'lock':
      return lock()
    case 'donate':
      return donate()
    default:
      return catalogAction(op, id)
  }
}
Object.assign(state, { render, repaint, connect, broadcast, action })
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-theme-choice]')
  if (t) return theme(t.dataset.themeChoice)
  const node = e.target.closest('[data-do]')
  if (node?.dataset.do === 'site') return run(() => control('site'))
  if (node && state.data) run(() => action(node.dataset.do))
})
for (const event of ['dragover', 'drop', 'contextmenu'])
  document.addEventListener(event, (e) => e.preventDefault())
async function login() {
  const { exists, maxSessions } = await control('status')
  state.maxSessions = maxSessions
  const el = $('#locked')
  el.hidden = false
  el.innerHTML = `<form class="panel" autocomplete="off"><img src="/mark.svg" width="60" alt=""><h2><button type="button" class="login-brand" data-do="site" title="Открыть leadertv.ru">LTV Port</button></h2><p>${exists ? 'Хранилище заблокировано' : 'Создай личное хранилище. Без мастер-пароля или резервной копии восстановить данные не получится.'}</p>
 ${input('password', exists ? 'Мастер-пароль' : 'Мастер-пароль · от 12 символов', '', 'password', 'required minlength="12"')}${exists ? '' : input('again', 'Повтори мастер-пароль', '', 'password')}
 <small class="error" role="alert"></small><button type="submit" class="primary">${icon(exists ? 'LockKeyholeOpen' : 'ShieldCheck')}${exists ? 'Разблокировать' : 'Создать хранилище'}</button>${themeButtons()}</form>`
  const f = el.querySelector('form'),
    err = f.querySelector('.error')
  f.elements.password.focus()
  f.onsubmit = async (e) => {
    e.preventDefault()
    const submit = f.querySelector('[type=submit]')
    if (submit.disabled) return
    const password = f.elements.password.value
    if (!exists && password !== f.elements.again.value) {
      err.textContent = 'Пароли не совпадают'
      return
    }
    const gen = state.generation
    submit.disabled = true
    err.textContent = ''
    f.reset()
    try {
      const view = await control(exists ? 'unlock' : 'create', { password, minutes: idle })
      if (state.generation !== gen) return
      state.data = view
      last = Date.now()
      el.replaceChildren()
      resetCatalog()
      render()
    } catch (e) {
      submit.disabled = false
      err.textContent = String(e)
      f.elements.password.focus()
    }
  }
}
async function lock(native = false) {
  state.generation++
  state.workspaceRun++
  state.data = null
  state.active = ''
  state.panels = 1
  $('header').classList.add('protected')
  $('#close-all').hidden = true
  $('#catalog').hidden = $('#terminal').hidden = $('#toast').hidden = true
  dismiss()
  for (const s of state.sessions) dispose(s)
  state.sessions = []
  resetCatalog()
  for (const id of [
    'locked',
    'tabs',
    'rows',
    'tree',
    'details',
    'appearance',
    'identity',
    'toast',
    'heading',
    'library-links',
    'groups',
    'status',
  ])
    $('#' + id).replaceChildren()
  $('#appearance').hidden = true
  $('#terminal').classList.remove('editing')
  if (!native) await control('lock')
  await login()
}
function checkIdle() {
  if (state.data && Date.now() - last >= idle * 60000) {
    run(() => lock())
    return true
  }
  return false
}
let reported = 0
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel'])
  window.addEventListener(
    type,
    (e) => {
      if (!e.isTrusted || checkIdle()) return
      last = Date.now()
      if (state.data && last - reported >= 3000) {
        reported = last
        control('activity', { minutes: idle }).catch(() => {})
      }
    },
    true,
  )
setInterval(checkIdle, 1000)
theme(localStorage.theme)
initFrame()
startUpdates()
let quitting = false
async function requestQuit() {
  if (quitting) return
  quitting = true
  try {
    if (
      state.data &&
      localStorage.confirmQuit !== 'off' &&
      !(await confirmDisconnect('Выйти из LTV Port?', 'Все подключения и туннели закроются.', 'Выйти'))
    ) {
      if (!modal.open) current()?.term.focus()
      return
    }
    await control('quit')
  } finally {
    quitting = false
  }
}
Promise.all([listen('locked', () => run(() => lock(true))), listen('closing', () => run(requestQuit))])
  .then(login)
  .catch(() => {
    $('#locked').textContent = 'Не удалось инициализировать защиту окна. Перезапусти LTV Port.'
  })
import './beta.css'
