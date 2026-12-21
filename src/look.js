import { $, btn, icon, ib, modal, state } from './ui.js'
const palettes = {
  carbon: 'LTV Dark',
  tokyo: 'Tokyo Night',
  dracula: 'Dracula',
  nord: 'Nord',
  monokai: 'Monokai',
  gruvbox: 'Gruvbox',
  solar: 'Solarized Dark',
  matrix: 'Матрица',
  paper: 'LTV Light',
  github: 'GitHub Light',
  sand: 'Solarized Light',
  rose: 'LTV Cute',
}
const standard = { palette: 'carbon', size: 18 }
const storageName = 'ltv-port.terminal.v1'
const minSize = 10,
  maxSize = 32
function storedAppearance() {
  try {
    const p = JSON.parse(localStorage.getItem(storageName))
    if (
      p &&
      typeof p.palette === 'string' &&
      Object.hasOwn(palettes, p.palette) &&
      Number.isInteger(p.size) &&
      p.size >= minSize &&
      p.size <= maxSize
    )
      return { palette: p.palette, size: p.size }
  } catch {
    /* В приватном окне могут быть недоступны настройки браузера. */
  }
  return { ...standard }
}
let defaults = storedAppearance(),
  canSave = true
const currentSession = () => state.sessions.find((s) => s.id === state.active)
const look = () => currentSession()?.appearance || defaults
function paletteCards() {
  return Object.entries(palettes)
    .map(
      ([
        key,
        name,
      ]) => `<button data-do="palette:${key}" data-scheme="${key}" class="scheme" aria-label="${name}">
    <span>${name}${icon('Check')}</span>
    <span class="swatches" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
  </button>`,
    )
    .join('')
}
function appearanceMarkup(inSession) {
  const close = inSession ? 'toggle-look' : 'dismiss'
  return `<div class="look-top"><h2 id="${inSession ? 'drawer' : 'modal'}-heading">Оформление терминала</h2>${ib('X', close, 'Закрыть')}</div>
    ${
      inSession
        ? `<button role="switch" data-do="scope" class="scope">Только эта вкладка<span aria-hidden="true"></span></button>`
        : '<div class="sample"><b class="green">dev</b>:<b class="blue">~</b> $ <span class="purple">ls</span> <span class="gold">-la</span><i class="cursor"></i></div>'
    }
    <div class="font-box">
      <div class="look-label"><label for="point-size">Размер шрифта</label><output for="point-size" id="point-label"></output></div>
      <div class="scale">${ib('Minus', 'font-down', 'Уменьшить шрифт')}<input type="range" id="point-size" min="${minSize}" max="${maxSize}" step="1">${ib('Plus', 'font-up', 'Увеличить шрифт')}</div>
    </div>
    <div class="look-label">Палитра<span class="palette-name"></span></div>
    <div class="schemes" role="group" aria-label="Палитра терминала">${paletteCards()}</div>
    <div class="look-footer">${btn('reset-look', icon('RotateCcw') + 'Сбросить', 'reset-look')}${btn(close, 'Готово', 'primary')}</div>
    <small class="scope-note"></small>`
}
function paint(el, p) {
  el.dataset.scheme = p.palette
  el.style.setProperty('--term-size', p.size + 'px')
}
function applyAppearance() {
  const p = look()
  state.repaint?.()
  const button = $('#look-button')
  if (button) button.querySelector('span').textContent = palettes[p.palette] + ' · ' + p.size + ' px'
  const controls = $('#appearance:not([hidden])') || $('#dialog[open].look-modal')
  if (!controls) return
  const q = (s) => controls.querySelector(s),
    local = !!currentSession()?.appearance
  q('.scope')?.setAttribute('aria-checked', local)
  q('.scope-note').textContent = local
    ? 'Действует до закрытия этой вкладки.'
    : canSave
      ? 'Для всех вкладок без своих настроек.'
      : 'Изменения действуют до перезагрузки.'
  if (q('.sample')) paint(q('.sample'), p)
  q('#point-size').value = p.size
  q('#point-size').setAttribute('aria-valuetext', p.size + ' пикселей')
  q('#point-label').value = p.size + ' px'
  q('[data-do="font-down"]').disabled = p.size === minSize
  q('[data-do="font-up"]').disabled = p.size === maxSize
  q('.palette-name').textContent = palettes[p.palette]
  for (const card of controls.querySelectorAll('.scheme'))
    card.setAttribute('aria-pressed', card.dataset.scheme === p.palette)
}
function changeAppearance(change) {
  const p = look()
  if (Object.hasOwn(palettes, change.palette)) p.palette = change.palette
  if (Number.isInteger(change.size)) p.size = Math.min(maxSize, Math.max(minSize, change.size))
  if (p === defaults) {
    try {
      localStorage.setItem(storageName, JSON.stringify(defaults))
      canSave = true
    } catch {
      canSave = false
    }
  }
  applyAppearance()
}

export function openLook() {
  const active = state.active,
    drawer = $('#appearance')
  if (active) {
    drawer.hidden = !drawer.hidden
    $('#terminal').classList.toggle('editing', !drawer.hidden)
    drawer.innerHTML = drawer.hidden ? '' : appearanceMarkup(true)
    if (!drawer.hidden) drawer.scrollTop = 0
  } else {
    modal.className = 'look-modal'
    modal.innerHTML = appearanceMarkup(false)
    modal.showModal()
  }
  applyAppearance()
}
export function adjust(action, arg) {
  const s = currentSession()
  if (action === 'scope' && s) {
    s.appearance = s.appearance ? null : { ...defaults }
    applyAppearance()
    return
  }
  changeAppearance(
    action === 'reset-look'
      ? standard
      : action === 'palette'
        ? { palette: arg }
        : { size: action === 'font-reset' ? 18 : look().size + (action === 'font-up' ? 1 : -1) },
  )
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'point-size') changeAppearance({ size: e.target.valueAsNumber })
})
export { defaults, applyAppearance, palettes }
