import {
  siLinux,
  siUbuntu,
  siDebian,
  siArchlinux,
  siFedora,
  siAlpinelinux,
  siCentos,
  siRockylinux,
  siAlmalinux,
  siRedhat,
  siOpensuse,
  siKalilinux,
  siLinuxmint,
  siRaspberrypi,
  siFreebsd,
  siApple,
  siDocker,
  siProxmox,
  siSynology,
  siMikrotik,
} from 'simple-icons'
import { book, esc, icon, led, stream, state, get, save, modal, endpoint } from './ui.js'
const systems = new Map([
  ['server', null],
  ['linux', siLinux],
  ['ubuntu', siUbuntu],
  ['debian', siDebian],
  ['arch', siArchlinux],
  ['fedora', siFedora],
  ['alpine', siAlpinelinux],
  ['centos', siCentos],
  ['rocky', siRockylinux],
  ['alma', siAlmalinux],
  ['rhel', siRedhat],
  ['suse', siOpensuse],
  ['kali', siKalilinux],
  ['mint', siLinuxmint],
  ['pi', siRaspberrypi],
  ['freebsd', siFreebsd],
  ['mac', siApple],
  [
    'windows',
    { title: 'Windows', hex: '119CE5', path: 'M1 1h10v10H1zM13 1h10v10H13zM1 13h10v10H1zM13 13h10v10H13z' },
  ],
  ['docker', siDocker],
  ['proxmox', siProxmox],
  ['synology', siSynology],
  ['mikrotik', siMikrotik],
])
const colors = [
  '#ef384b',
  '#fa7046',
  '#e9a623',
  '#79b839',
  '#18b587',
  '#16abc2',
  '#368af5',
  '#6a67ef',
  '#ad58ea',
  '#ed5ca4',
  '#909aa8',
  '#505966',
]
const valid = (c) => /^#[\da-f]{6}$/i.test(c || '')
const symbol = (os) =>
  os
    ? `<svg viewBox="0 0 24 24" class="os-icon" aria-hidden="true"><path fill="currentColor" d="${os.path}"/></svg>`
    : icon('Server')
function serverIcon(h, online = false, small = false) {
  const os = systems.get(h.icon || h.detected)
  const ink = valid(h.color) ? h.color : os ? '#' + os.hex : 'var(--accent)'
  const title = os?.title || 'Сервер'
  return `<span class="${small ? 'mini-os' : 'glyph server-os'} ${valid(h.color) ? 'custom-ink' : ''}" title="${esc(title)}" style="--os:${ink}">${symbol(os)}${online ? led : ''}</span>`
}
function systemFields(h) {
  return `<details class="choose-os"><summary><span class="os-sample">${serverIcon(h)}</span><b>Значок и цвет</b><span id="icon-choice"></span>${icon('ChevronDown')}</summary>
 <input type="hidden" name="icon" value="${esc(h.icon)}"><input type="hidden" name="color" value="${esc(h.color)}">
 <div class="icon-grid">${[['', { title: 'Авто' }], ...systems].map(([key, os]) => `<button type="button" class="os-option" data-os="${key}" title="${esc(os?.title || 'Сервер')}" aria-label="${esc(os?.title || 'Сервер')}">${key ? symbol(os) : 'Авто'}</button>`).join('')}</div>
 <div class="color-grid"><button type="button" data-color="" class="soft">Фирменный</button>${colors.map((c) => `<button type="button" style="--chip:${c}" data-color="${c}" title="${c}" aria-label="${c}"></button>`).join('')}</div>
 <div class="rgb-panel"><input type="color" aria-label="Выбрать цвет" class="swatch">
 <label>HEX<input type="text" class="hex" maxlength="7" spellcheck="false" aria-label="HEX"></label>
 ${['R', 'G', 'B'].map((v) => `<label>${v}<input type="number" min="0" max="255" class="rgb" aria-label="${v}"></label>`).join('')}</div>
 <small>Авто определяет систему после входа по SSH. Ручной цвет сохраняется независимо от значка.</small></details>`
}
function bindSystemFields(el, h) {
  const q = (s) => el.querySelector(s),
    f = el.elements,
    channels = [...el.querySelectorAll('.rgb')]
  const repaint = (sender) => {
    const key = f.icon.value,
      ink = f.color.value
    const os = systems.get(key || h.detected)
    const value = valid(ink) ? ink : os ? '#' + os.hex : colors[0]
    q('.os-sample').innerHTML = serverIcon({ ...h, icon: key, color: ink })
    q('#icon-choice').textContent = key ? os?.title || 'Сервер' : 'Авто' + (os ? ' · ' + os.title : '')
    el.querySelectorAll('[data-os]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.os === key))
    el.querySelectorAll('[data-color]').forEach((x) =>
      x.setAttribute('aria-pressed', x.dataset.color === ink),
    )
    q('.swatch').value = value
    if (sender !== q('.hex')) q('.hex').value = value.toUpperCase()
    channels.forEach((v, i) => {
      if (v !== sender) v.value = parseInt(value.slice(1 + i * 2, 3 + i * 2), 16)
    })
  }
  const set = (hex, sender) => {
    if (hex && !valid(hex)) return
    f.color.value = hex.toLowerCase()
    repaint(sender)
  }
  q('.icon-grid').onclick = (e) => {
    const b = e.target.closest('[data-os]')
    if (b) {
      f.icon.value = b.dataset.os
      repaint()
    }
  }
  q('.color-grid').onclick = (e) => {
    const b = e.target.closest('[data-color]')
    if (b) set(b.dataset.color)
  }
  q('.swatch').oninput = (e) => set(e.target.value)
  q('.hex').oninput = (e) => set('#' + e.target.value.replace(/^#/, ''), e.target)
  q('.hex').onblur = () => repaint()
  channels.forEach((v) => {
    v.oninput = () => {
      if (channels.every((c) => c.value && c.validity.valid))
        set('#' + channels.map((c) => Number(c.value).toString(16).padStart(2, '0')).join(''), v)
    }
    v.onblur = () => repaint()
  })
  repaint()
}
let updates = Promise.resolve()
async function detect(s) {
  if (!s.host.id || s.host.icon) return
  let id
  try {
    id = await stream(s, 'system')
  } catch {
    return
  }
  if (!systems.has(id)) return
  updates = updates
    .then(async () => {
      if (!s.ready || !state.data || modal.open) return
      const b = structuredClone(book()),
        h = get('hosts', s.host.id, b)
      if (!h || h.icon || endpoint(h) !== endpoint(s.host) || h.detected === id) return
      h.detected = id
      await save(b)
    })
    .catch(() => {})
  return updates
}
export { detect, serverIcon, systemFields, bindSystemFields }
