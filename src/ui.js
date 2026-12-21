import { invoke } from '@tauri-apps/api/core'
export const $ = (s) => document.querySelector(s),
  modal = $('#dialog')
export const state = {
  data: null,
  active: '',
  sessions: [],
  maxSessions: 0,
  workspaceRun: 0,
  generation: 0,
  panels: 1,
  monitor: localStorage.monitor !== 'off',
}
export const esc = (value) =>
  String(value ?? '')
    .replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    )
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '�')
export const uid = () => crypto.randomUUID()
export const icon = (name, css = '') =>
  `<svg class="lucide ${css}" aria-hidden="true"><use href="#i${name}"/></svg>`
for (const node of document.querySelectorAll('i[data-icon]'))
  node.outerHTML = icon(node.dataset.icon, node.dataset.icon === 'Star' ? 'star-icon' : '')
export const btn = (action, body, css = 'soft') =>
  `<button type="button" class="${css}" data-do="${esc(action)}">${body}</button>`
export const ib = (name, action, label) =>
  `<button type="button" class="icon" data-do="${esc(action)}" aria-label="${esc(label)}" title="${esc(label)}">${icon(name)}</button>`
export const led = '<i class="dot"></i>'
export const glyph = (i, c = '', on = false) => `<span class="glyph ${c}">${icon(i)}${on ? led : ''}</span>`
export const control = (op, args = {}) => invoke('control', { op, args })
export const stream = (s, op, args = {}) => invoke('stream', { op, args, id: s.id })
export const current = () => state.sessions.find((s) => s.id === state.active)
export const online = (id) => state.sessions.find((s) => s.host.id === id && !s.closed)
export const book = () => state.data.book
export const get = (kind, id, b = book()) => b[kind].find((x) => x.id === id)
export function resolve(h, b = book()) {
  if (h.login) return h.login
  let id = h.profile,
    gid = h.group
  for (let i = 0; gid && !id && i < 12; i++) {
    const g = get('groups', gid, b)
    if (!g) break
    id = g.profile
    gid = g.parent
  }
  return get('profiles', id, b)
}
export const endpoint = (h) => `[${h.addr.toLowerCase()}]:${h.port}`
export const address = (h) => `${h.addr.includes(':') ? `[${h.addr}]` : h.addr}:${h.port}`
export const badge = (name) =>
  name
    ? `<span class="badge ${['PROD', 'HOME', 'STAGE'].includes(name) ? name : 'other'}">${esc(name)}</span>`
    : ''
export const envName = (h) => get('groups', h.group)?.name || h.tags?.split(',')[0]
export function theme(t) {
  if (!['dark', 'light', 'cute'].includes(t)) t = 'dark'
  document.documentElement.dataset.theme = t
  localStorage.theme = t
  for (const el of document.querySelectorAll('[data-theme-choice]'))
    el.setAttribute('aria-pressed', el.dataset.themeChoice === t)
}
let toastTimer
export function notify(msg) {
  if (msg === 'Отменено' || !state.data) return
  const el = $('#toast')
  el.hidden = false
  el.textContent = String(msg)
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    el.hidden = true
    el.textContent = ''
  }, 4400)
}
export function run(job) {
  Promise.resolve()
    .then(job)
    .catch((e) => notify(typeof e === 'string' ? e : 'Операция не выполнена'))
}
export const input = (key, label, value = '', type = 'text', extra = 'required') =>
  `<label class="form-field">${esc(label)}<input name="${key}" type="${type}" value="${esc(value)}" ${extra} spellcheck="false" autocomplete="${type === 'password' ? 'new-password' : 'off'}"></label>`
export const check = (key, label, value = false, extra = '') =>
  `<label class="check"><input type="checkbox" name="${esc(key)}" ${value ? 'checked' : ''} ${extra}>${esc(label)}</label>`
export const select = (key, label, list, id = '') =>
  `<label class="form-field">${esc(label)}<select name="${key}">${list.map(([i, title]) => `<option value="${esc(i)}" ${i === id ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select></label>`
export const choice = (value, i, title, note = '') =>
  `<button type="submit" class="modal-block" value="${esc(value)}">${glyph(i)}<div><b>${esc(title)}</b>${note ? `<small>${esc(note)}</small>` : ''}</div>${icon('ChevronRight', 'push')}</button>`
export function dismiss() {
  if (modal.open) modal.close()
  modal.replaceChildren()
  modal.className = ''
}
let queue = Promise.resolve()
export function form(title, fields = '', submit = 'Сохранить', opts = {}) {
  const gen = state.generation
  const task = async () => {
    if (modal.open) await new Promise((r) => modal.addEventListener('close', r, { once: true }))
    if (gen !== state.generation || !state.data || opts.skip?.()) return null
    modal.className = opts.css || ''
    modal.innerHTML = `<form autocomplete="off"><div class="top">${icon(opts.icon || 'SlidersHorizontal')}<h2 id="modal-heading">${esc(title)}</h2>${ib('X', 'dismiss', 'Закрыть')}</div>
 ${fields}${submit ? `<div class="modal-actions">${btn('dismiss', 'Отмена')}<button class="primary" type="submit">${esc(submit)}</button></div>` : ''}</form>`
    const el = modal.firstElementChild
    const remove = el.querySelector('.remove')
    if (remove) el.querySelector('.modal-actions').append(remove)
    opts.init?.(el)
    modal.showModal()
    modal.scrollTop = 0
    const first = el.querySelector('[autofocus],input:not([type=checkbox],[disabled]),textarea')
    first?.focus()
    if (opts.session) modal.dataset.session = opts.session.id
    let data = null
    el.onsubmit = (e) => {
      e.preventDefault()
      data = Object.fromEntries(new FormData(el))
      data.action = e.submitter?.value || ''
      dismiss()
    }
    await new Promise((r) => modal.addEventListener('close', r, { once: true }))
    delete modal.dataset.session
    modal.replaceChildren()
    modal.className = ''
    return gen === state.generation ? data : null
  }
  const result = queue.then(task)
  queue = result.catch(() => {})
  return result
}
modal.addEventListener('cancel', (e) => {
  e.preventDefault()
  dismiss()
})
export const confirmAction = async (title, note, submit = 'Подтвердить') =>
  !!(await form(title, `<p class="wrap">${esc(note)}</p>`, submit, { icon: 'ShieldQuestion' }))
// Only disconnect prompts opt into Enter by default. Keep trust, paste and deletion dialogs separate.
export function confirmDisconnect(title, note, submit) {
  return form(title, `<p class="wrap">${esc(note)}</p>`, submit, {
    icon: 'ShieldQuestion',
    css: 'disconnect',
    init(el) {
      const primary = el.querySelector('.modal-actions .primary')
      primary.autofocus = true
      primary.insertAdjacentHTML('beforeend', '<kbd aria-hidden="true">Enter</kbd>')
      el.querySelector('.modal-actions .soft').insertAdjacentHTML(
        'beforeend',
        '<kbd aria-hidden="true">Esc</kbd>',
      )
      el.insertAdjacentHTML(
        'beforeend',
        '<small class="disconnect-tip">(Это окно можно отключить в разделе «Настройки → Сеансы»)</small>',
      )
    },
  })
}
// Holding Enter to confirm must not send repeated newlines to the next shell.
let confirmingEnter = false
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Enter') return
    const prompt = modal.open && modal.classList.contains('disconnect')
    if (e.repeat && (prompt || confirmingEnter)) {
      e.preventDefault()
      e.stopImmediatePropagation()
    } else confirmingEnter = prompt
  },
  true,
)
document.addEventListener(
  'keyup',
  (e) => {
    if (e.key === 'Enter') confirmingEnter = false
  },
  true,
)
export async function refresh(promise) {
  const gen = state.generation,
    result = await promise
  if (state.data && gen === state.generation && result.revision >= state.data.revision) {
    state.data = result
    state.render()
  }
}
export const save = (b, extras = {}, revision = state.data.revision) =>
  refresh(control('save', { book: b, revision, ...extras }))
