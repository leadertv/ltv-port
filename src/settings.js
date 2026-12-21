import { getCurrentWindow } from '@tauri-apps/api/window'
import { $, state, notify, run, form, check, choice, select, icon } from './ui.js'
import { highlights, refreshHighlights } from './highlights.js'
import { updateLabel } from './updates.js'
let win = null
const radius = () => Math.min(24, Math.max(0, Number(localStorage.portRadius ?? 10) || 0))
function applyRadius(n) {
  document.documentElement.style.setProperty('--port-radius', n + 'px')
}
function applyMotion(enabled) {
  document.documentElement.classList.toggle('still', !enabled)
}
async function syncCaption() {
  if (!win) return
  const max = await win.isMaximized()
  const b = $('[data-window=toggleMaximize]')
  b.title = max ? 'Восстановить' : 'Развернуть'
  b.setAttribute('aria-label', b.title)
  b.innerHTML = `<svg class="lucide" viewBox="0 0 24 24">${max ? '<path d="M8 7V3h13v13h-4"/><rect x="3" y="7" width="14" height="14" rx="2"/>' : '<rect x="4" y="4" width="16" height="16" rx="2"/>'}</svg>`
}
async function setFrame(value) {
  if (win) {
    await win.setDecorations(value)
    if ((await win.isDecorated()) !== value) throw 'Не удалось переключить рамку Windows'
  }
  localStorage.systemFrame = value ? 'on' : 'off'
  $('header').classList.toggle('custom', !value)
  $('.window-buttons').hidden = value
  if (!value) await syncCaption()
}
function initFrame() {
  applyRadius(radius())
  applyMotion(localStorage.motion !== 'off')
  if (window.__TAURI_INTERNALS__?.metadata?.currentWindow) win = getCurrentWindow()
  if (localStorage.systemFrame === 'on') run(() => setFrame(true))
  else run(syncCaption)
  let timer
  window.addEventListener('resize', () => {
    clearTimeout(timer)
    timer = setTimeout(() => run(syncCaption), 80)
  })
  $('.window-buttons').addEventListener('click', (e) => {
    const method = e.target.closest('button')?.dataset.window
    if (!win || !['close', 'minimize', 'toggleMaximize'].includes(method)) return
    run(async () => {
      await win[method]()
      if (method === 'toggleMaximize') await syncCaption()
    })
  })
}
async function preferences(themes, idle) {
  const value = radius(),
    h = highlights()
  const f = await form(
    'Настройки',
    `<div class="settings-grid"><section>
 <div class="section-caption">Окно приложения</div>${themes}
 ${check('system', 'Стандартная рамка Windows', localStorage.systemFrame === 'on')}
 ${check('motion', 'Анимации интерфейса', localStorage.motion !== 'off')}
 <div class="section-caption">Терминал</div>
 ${choice('look', 'Palette', 'Палитры и шрифт', 'Выбор и создание пресетов')}
 <div class="corners">${check('round', 'Скруглить углы', value > 0)}<output id="round-size"></output></div>
 <input type="range" min="1" max="24" name="radius" aria-label="Радиус скругления" value="${value || 10}">
 ${check('line', 'Подсвечивать строку с курсором', h.line)}
 ${check('words', 'Подсвечивать теги и важные слова', h.words)}
 <div class="tag-sample"><span>ERROR</span><span>WARN</span><span>INFO</span><span>OK</span><span>DEBUG</span></div>
 <small>Подсветка скрывается в полноэкранных программах с отдельным экранным буфером.</small></section>
 <section><div class="section-caption">Сеансы</div>
 ${select(
   'idle',
   'Блокировать после бездействия',
   [5, 15, 30, 60].map((n) => [String(n), `${n} мин`]),
   String(idle),
 )}
 <small>Блокировка завершает SSH-сеансы и туннели. Для длительных задач используй tmux.</small>
 ${check('monitor', 'Мониторинг Linux', state.monitor)}
 ${check('confirmClose', 'Подтверждать закрытие вкладок', localStorage.confirmClose !== 'off')}
 ${check('confirmQuit', 'Подтверждать выход из LTV Port', localStorage.confirmQuit !== 'off')}
 <div class="section-caption">Приложение</div>
 ${choice('security', 'Shield', 'Безопасность и копии')}
 ${choice('updates', 'RotateCcw', 'Обновления', updateLabel())}
 ${choice('donate', 'Heart', 'Пожертвовать', 'Поддержать LTV Port')}
 </section></div>`,
    'Применить',
    {
      css: 'settings-modal',
      icon: 'Settings',
      init: (el) => {
        const { round, radius: r, words } = el.elements
        // A window-close event can arrive before the asynchronous dialog close event.
        el.addEventListener('submit', () => {
          for (const key of ['confirmClose', 'confirmQuit'])
            localStorage[key] = el.elements[key].checked ? 'on' : 'off'
        })
        const change = () => {
          r.disabled = !round.checked
          const n = round.checked ? +r.value : 0
          el.querySelector('#round-size').textContent = n + ' px'
          el.querySelector('.tag-sample').classList.toggle('plain', !words.checked)
          applyRadius(n)
        }
        el.oninput = change
        change()
      },
    },
  )
  if (!f) {
    applyRadius(value)
    return
  }
  // Save these preferences also when opening a nested settings page.
  const newRadius = f.round ? +f.radius : 0
  localStorage.portRadius = newRadius
  localStorage.motion = f.motion ? 'on' : 'off'
  localStorage.lineHighlight = f.line ? 'on' : 'off'
  localStorage.logHighlight = f.words ? 'on' : 'off'
  applyMotion(!!f.motion)
  applyRadius(newRadius)
  refreshHighlights()
  if (!!f.system !== (localStorage.systemFrame === 'on')) await setFrame(!!f.system)
  return f
}
export { initFrame, preferences }
