import './access.css'
import { state, esc, form, input, select, check, stream, endpoint, resolve } from './ui.js'
const keyOptions = () => [['', 'Выбери ключ'], ...state.data.keys.map((k) => [k.id, k.name])]
const missingKey = '<small class="no-local-key">Сначала импортируй закрытый ключ в разделе «Ключи».</small>'

function localLogin(id, user, method, key = '', mfa = false) {
  return { id, name: 'Этот сервер', user, method, key, mfa }
}
function hostAccess(h, existing, options) {
  const login = h.login,
    p = resolve(h)
  const source = login || h.profile === 'ask' || !existing ? 'local' : h.profile || ''
  const user = login?.user || h.initialUser || p?.user || ''
  return (
    select(
      'profile',
      'Вход',
      [['local', 'Для этого сервера'], ['', 'Из группы'], ['ask', 'Спрашивать при входе'], ...options],
      source,
    ) +
    `<div class="local-access">
    ${input('localUser', 'Пользователь', user, 'text', 'maxlength="128" placeholder="Спросить при входе"')}
    ${select(
      'localMethod',
      'Способ входа',
      [
        ['password', 'Пароль'],
        ['key', 'Ключ SSH'],
      ],
      login?.method === 'key' ? 'key' : 'password',
    )}
    <div class="local-secret">
    ${input('localPassword', 'Пароль', '', 'password', 'placeholder="Запросить при первом входе"')}
    ${login?.method === 'password' ? check('forgetLocal', 'Забыть сохранённый пароль') : ''}
    ${select('localKey', 'Ключ SSH', keyOptions(), login?.key)}
    ${missingKey}
    </div>
    ${check('localMfa', 'Требовать второй фактор', login?.mfa ?? p?.mfa)}
    </div>`
  )
}
function keepPassword(h, f) {
  return (
    h.login?.method === 'password' &&
    !f.forgetLocal &&
    h.login.user === f.localUser.trim() &&
    endpoint(h) === endpoint({ addr: f.addr.trim(), port: +f.port })
  )
}
function bindAccess(el, h) {
  const f = el.elements
  const toggle = () => {
    const active = f.profile.value === 'local',
      key = f.localMethod.value === 'key'
    const keep =
      h.login?.method === 'password' &&
      keepPassword(h, {
        localUser: f.localUser.value,
        addr: f.addr.value,
        port: f.port.value,
        forgetLocal: false,
      })
    el.querySelector('.local-access').hidden = !active
    f.localUser.disabled = f.localMethod.disabled = f.localMfa.disabled = !active
    f.localUser.required = active && (key || !!f.localPassword.value || f.localMfa.checked)
    f.localPassword.parentElement.hidden = f.localPassword.disabled = !active || key
    f.localKey.parentElement.hidden = f.localKey.disabled = !active || !key
    f.localKey.required = active && key
    el.querySelector('.no-local-key').hidden = !key || state.data.keys.length > 0
    if (f.forgetLocal) {
      f.forgetLocal.parentElement.hidden = f.forgetLocal.disabled =
        !keep || key || !!f.localPassword.value || !active
      if (f.forgetLocal.disabled) f.forgetLocal.checked = false
    }
    f.localPassword.placeholder =
      keep && !f.forgetLocal?.checked
        ? 'Сохранён · оставь пустым, чтобы не менять'
        : 'Запросить при первом входе'
  }
  el.addEventListener('input', toggle)
  el.addEventListener('change', toggle)
  toggle()
}
function readAccess(h, f, next, extra) {
  if (f.profile !== 'local') return
  const user = f.localUser.trim()
  if (!user) {
    if (f.localMfa) throw 'Укажи пользователя для второго фактора'
    next.profile = 'ask'
    return
  }
  const key = f.localMethod === 'key'
  next.profile = ''
  next.login = localLogin(
    h.id,
    user,
    key ? 'key' : f.localPassword || keepPassword(h, f) ? 'password' : 'ask',
    key ? f.localKey : '',
    !!f.localMfa,
  )
  if (!key && f.localPassword) Object.assign(extra, { profile: h.id, password: f.localPassword })
}

async function credentials(s, e, attached) {
  const methods = []
  if (e.passwordAllowed) methods.push(['password', 'Пароль'])
  if (e.keyAllowed && state.data.keys.length) methods.push(['key', 'Ключ SSH'])
  const first = e.rejected === 'key' && methods.some(([k]) => k === 'key') ? 'key' : methods[0]?.[0]
  const warning = e.rejected
    ? `<p class="alert">${e.rejected === 'password' ? 'Сервер отклонил пароль.' : 'Сервер отклонил ключ.'} Проверь данные для этого адреса.</p>`
    : ''
  const f = await form(
    e.rejected ? 'Повторить вход' : 'Вход по SSH',
    `<div class="login-target"><strong>${esc(e.hostName)}</strong><code>${e.user ? esc(e.user) + '@' : ''}${esc(e.endpoint)}</code></div>${warning}` +
      (methods.length
        ? (!e.user
            ? input('account', 'Пользователь', '', 'text', 'required maxlength="128" pattern="\\S+"')
            : '') +
          (methods.length > 1 ? select('method', 'Способ входа', methods, first) : '') +
          input('secret', 'Пароль', '', 'password', 'required') +
          select('selectedKey', 'Ключ SSH', keyOptions()) +
          check('remember', 'Запомнить для этого сервера', e.remember !== false) +
          '<small>Сохранится в зашифрованном хранилище после успешного входа.</small>'
        : `<p>${e.keyAllowed ? 'Сервер принимает ключ SSH. Добавь его в разделе «Ключи».' : 'Сервер не принимает этот способ входа.'}</p>`),
    methods.length ? 'Подключиться' : 'Закрыть',
    {
      icon: 'KeyRound',
      css: 'host-auth',
      session: s,
      skip: () => s.closed || !attached(s),
      init: (el) => {
        if (!methods.length) return
        const { method, secret, selectedKey } = el.elements
        const update = () => {
          const key = (method?.value || first) === 'key'
          secret.parentElement.hidden = secret.disabled = key
          selectedKey.parentElement.hidden = selectedKey.disabled = !key
          selectedKey.required = key
          if (key) secret.value = ''
        }
        if (method) method.onchange = update
        update()
      },
    },
  )
  if (!attached(s) || s.closed) return
  const method = f?.method || first
  await stream(s, 'answer', {
    nonce: e.nonce,
    reply:
      f && methods.length
        ? [
            method,
            method === 'key' ? f.selectedKey : f.secret,
            f.remember ? 'remember' : 'once',
            ...(!e.user ? [f.account.trim()] : []),
          ]
        : null,
  })
}
export { localLogin, hostAccess, bindAccess, readAccess, credentials }
