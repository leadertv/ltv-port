import {
  $,
  btn,
  icon,
  ib,
  modal,
  state,
  esc,
  form,
  dismiss,
  confirmAction,
  notify,
  input,
  uid,
} from './ui.js'
const palettes = {
  default: 'Default',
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
const names = [
  'background',
  'foreground',
  'cursor',
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
]
const labels = [
  'Фон',
  'Текст',
  'Курсор',
  'Чёрный',
  'Красный',
  'Зелёный',
  'Жёлтый',
  'Синий',
  'Пурпурный',
  'Голубой',
  'Белый',
]
const storeName = 'ltv-port.presets.v1'
const custom = new Map()
const validColor = (v) => typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v)
try {
  const records = JSON.parse(localStorage.getItem(storeName) || '[]')
  for (const x of records.slice(0, 64)) {
    if (
      /^user-[a-f0-9-]{36}$/.test(x.id) &&
      typeof x.name === 'string' &&
      x.name.trim() &&
      x.name.length <= 40 &&
      names.every((k) => validColor(x.colors?.[k]))
    ) {
      custom.set(x.id, x)
      palettes[x.id] = x.name
    }
  }
} catch {}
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
      ]) => `<button data-do="palette:${key}" data-scheme="${key}" style="${variables(key)}" class="scheme" aria-label="${esc(name)}">
    <span>${esc(name)}${icon('Check')}</span>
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
    <div class="palette-tools">${btn('create-palette', icon('Plus') + 'Своя палитра')}${ib('Pencil', 'edit-palette', 'Изменить свой пресет')}</div>
    <div class="schemes" role="group" aria-label="Палитра терминала">${paletteCards()}</div>
    <div class="look-footer">${btn('reset-look', icon('RotateCcw') + 'Сбросить', 'reset-look')}${btn(close, 'Готово', 'primary')}</div>
    <small class="scope-note"></small>`
}
function paint(el, p) {
  el.dataset.scheme = p.palette
  el.style.cssText = variables(p.palette)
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
  q('[data-do=edit-palette]').hidden = !custom.has(p.palette)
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
function variables(id) {
  const colors = custom.get(id)?.colors
  if (!colors) return ''
  return Object.entries({
    bg: 'background',
    fg: 'foreground',
    red: 'red',
    green: 'green',
    gold: 'yellow',
    blue: 'blue',
    purple: 'magenta',
    sub: 'brightBlack',
  })
    .map(([v, k]) => `--term-${v}:${colors[k]}`)
    .join(';')
}
function ansi(id) {
  if (custom.has(id)) return { ...custom.get(id).colors }
  if (id === 'default')
    return {
      background: '#000000',
      foreground: '#e5e5e5',
      cursor: '#ffffff',
      black: '#000000',
      red: '#cd0000',
      green: '#00cd00',
      yellow: '#cdcd00',
      blue: '#0000ee',
      magenta: '#cd00cd',
      cyan: '#00cdcd',
      white: '#e5e5e5',
      brightBlack: '#7f7f7f',
      brightRed: '#ff0000',
      brightGreen: '#00ff00',
      brightYellow: '#ffff00',
      brightBlue: '#5c5cff',
      brightMagenta: '#ff00ff',
      brightCyan: '#00ffff',
      brightWhite: '#ffffff',
    }
  const sample = document.createElement('span')
  sample.dataset.scheme = id
  document.body.append(sample)
  const style = getComputedStyle(sample),
    c = (key) => style.getPropertyValue('--term-' + key).trim()
  const light = ['paper', 'github', 'sand', 'rose'].includes(id)
  const colors = {
    background: c('bg'),
    foreground: c('fg'),
    cursor: c('fg'),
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
  sample.remove()
  return colors
}
function terminalTheme(id) {
  const colors = ansi(id)
  return { ...colors, cursorAccent: colors.background, selectionBackground: colors.blue + '70' }
}
function persist(next) {
  try {
    localStorage.setItem(storeName, JSON.stringify([...next.values()]))
  } catch {
    throw 'Не удалось сохранить палитры'
  }
  for (const id of custom.keys()) delete palettes[id]
  custom.clear()
  for (const [id, p] of next) {
    custom.set(id, p)
    palettes[id] = p.name
  }
  for (const s of state.sessions) s.palette = null
}
async function editor(edit) {
  const original = look().palette,
    old = edit && custom.get(original),
    base = ansi(original)
  if (!old && custom.size >= 64) throw 'Достигнут лимит в 64 палитры'
  const reopen = modal.classList.contains('look-modal')
  if (reopen) dismiss()
  const id = old ? original : 'user-' + uid()
  const label = (i) => labels[i] || labels[i - 8] + ' +'
  const colorInput = (k, i) =>
    `<label class="picker" title="${label(i)}"><input type="color" name="${k}" value="${base[k]}" aria-label="${label(i)}"><span>${label(i)}</span></label>`
  const preview = `<div class="live-palette"><div><b data-hue="green">demo</b> <b data-hue="blue">~/app</b> $ tail -f app.log <i></i></div><div><b data-hue="red">ERROR</b> Connection refused</div><div><b data-hue="yellow">WARN</b> Retrying · <b data-hue="brightGreen">OK</b></div></div>`
  const body =
    input(
      'name',
      'Название',
      old?.name || ('Моя ' + palettes[original]).slice(0, 40),
      'text',
      'maxlength="40" required',
    ) +
    preview +
    `<div class="pickers main-colors">${names.slice(0, 3).map(colorInput).join('')}</div>
 <div class="look-label">ANSI · обычные и яркие</div><div class="pickers">${names
   .slice(3)
   .map((k, i) => colorInput(k, i + 3))
   .join('')}</div>` +
    `<div class="line editor-bottom"><button type="reset" class="soft">Вернуть исходные</button>${old ? '<button value="delete" formnovalidate class="remove warn">Удалить</button>' : ''}</div>`
  const result = await form(old ? 'Изменить палитру' : 'Своя палитра', body, 'Сохранить и применить', {
    css: 'palette-editor',
    icon: 'Palette',
    init: (el) => {
      const sample = el.querySelector('.live-palette')
      const refresh = () => {
        sample.style.backgroundColor = el.elements.background.value
        sample.style.color = el.elements.foreground.value
        sample.querySelector('i').style.backgroundColor = el.elements.cursor.value
        for (const b of sample.querySelectorAll('b')) b.style.color = el.elements[b.dataset.hue].value
      }
      el.oninput = refresh
      el.onreset = () => queueMicrotask(refresh)
      refresh()
    },
  })
  if (result) {
    const next = new Map(custom)
    if (result.action === 'delete') {
      if (await confirmAction('Удалить палитру?', old.name, 'Удалить')) {
        next.delete(id)
        persist(next)
        for (const s of state.sessions)
          if (s.appearance?.palette === id) s.appearance.palette = standard.palette
        if (defaults.palette === id) {
          defaults.palette = standard.palette
          localStorage.setItem(storageName, JSON.stringify(defaults))
        }
        applyAppearance()
      }
    } else {
      const name = result.name.trim()
      if (
        !name ||
        Object.entries(palettes).some(([k, n]) => k !== id && n.toLowerCase() === name.toLowerCase())
      )
        notify('Выбери другое название палитры')
      else {
        const colors = Object.fromEntries(names.map((k) => [k, result[k]]))
        if (!names.every((k) => validColor(colors[k]))) throw 'Проверь цвета'
        next.set(id, { id, name, colors })
        persist(next)
        changeAppearance({ palette: id })
      }
    }
  }
  if (!state.data) return
  if (reopen) openLook()
  else if (!$('#appearance').hidden) {
    $('#appearance .schemes').innerHTML = paletteCards()
    applyAppearance()
    $('#appearance .scheme[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }
}
export { terminalTheme, editor }
