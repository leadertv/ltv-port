import { $, state, control, run, form, notify, esc, choice, check, confirmAction } from './ui.js'
import { version } from '../package.json'
let pending = null,
  checking = null,
  installing = false,
  checked = 0
const enabled = () => localStorage.portAutoUpdate !== 'off'
const betas = () => (localStorage.portBetas ? localStorage.portBetas === 'on' : version.includes('-beta.'))
function updateLabel() {
  return pending ? `Доступна ${pending.next}` : `LTV Port ${version}`
}
function refresh() {
  $('.update-indicator').hidden = !pending
}
async function checkUpdates() {
  if (checking) return checking
  const channel = betas()
  checking = control('checkUpdate', { betas: channel })
    .then((result) => {
      if (channel !== betas()) return
      checked = Date.now()
      pending = result?.next ? result : null
      refresh()
    })
    .finally(() => (checking = null))
  return checking
}
function startUpdates() {
  const auto = () => {
    if (!state.data || !enabled() || installing || Date.now() - checked < 6 * 3600000) return
    checked = Date.now()
    checkUpdates().catch(() => {
      checked = Date.now() - 5 * 3600000
    })
  }
  window.setTimeout(auto, 5000)
  window.setInterval(auto, 60000)
}
async function showUpdates() {
  if (installing) return notify('Обновление уже загружается')
  const last = checked ? new Date(checked).toLocaleString('ru-RU') : 'ещё не выполнялась'
  const f = await form(
    'Обновления',
    `<div class="update-bar"><span>LTV Port</span><strong>${esc(version)}</strong></div>` +
      check('auto', 'Автоматически проверять обновления', enabled()) +
      check('betas', 'Получать бета-версии', betas()) +
      `<p>Проверка на GitHub каждые 6 часов после входа. Установка по подтверждению, когда сеансы закрыты.</p>` +
      (pending
        ? choice(
            'install',
            'ArrowUpRight',
            `Обновить до ${pending.next}`,
            pending.portable ? 'Замена файлов в папке программы' : 'Обновление через установщик Windows',
          )
        : '') +
      choice('check', 'RotateCcw', 'Проверить сейчас', 'Последняя проверка · ' + last) +
      choice('git', 'Globe', 'Выпуски на GitHub', 'leadertv/ltv-port'),
    'Сохранить',
    { css: 'updates', icon: 'RotateCcw' },
  )
  if (!f) return
  const changed = !!f.betas !== betas()
  localStorage.portAutoUpdate = f.auto ? 'on' : 'off'
  localStorage.portBetas = f.betas ? 'on' : 'off'
  if (changed) {
    pending = null
    checked = 0
    refresh()
  }
  if (f.action === 'git') return control('releases')
  if (f.action === 'check' || (changed && f.action === 'install')) {
    notify('Проверяю выпуски на GitHub…')
    await checkUpdates()
    if (!state.data) return
    if (pending) return showUpdates()
    return notify('Для выбранного канала установлена актуальная версия')
  }
  if (f.action !== 'install' || !pending) return
  if (state.sessions.some((s) => !s.closed))
    throw 'Сначала закрой SSH-сеансы. Обновление доступно в настройках.'
  const next = pending.next
  if (
    !(await confirmAction(
      `Установить ${next}?`,
      'Клиент скачает обновление с GitHub, проверит подпись и перезапустится. Хранилище закроется.',
      'Обновить',
    ))
  )
    return
  installing = true
  try {
    notify('Загрузка и проверка подписи обновления…')
    await control('installUpdate', { version: next, betas: betas() })
  } finally {
    installing = false
  }
}
export { showUpdates, startUpdates, updateLabel }
