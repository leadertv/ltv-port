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
export const size = (n) => {
  const i = Math.max(0, Math.min(4, Math.floor(Math.log2(n || 1) / 10)))
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'][i]
}
export const percent = (n, d) => (d > 0 ? Math.round(Math.max(0, Math.min(100, (n * 100) / d))) + '%' : '—')
export function status(s) {
  if (s !== current()) return
  const m = s.metrics
  $('#status').innerHTML =
    btn(
      'metrics',
      icon('Monitor') +
        (!state.monitor
          ? 'Мониторинг выключен'
          : m
            ? `CPU ${m.cpu} · RAM ${m.ram} · Диск ${m.disk}`
            : s.metricError || 'Мониторинг Linux'),
      'metrics',
    ) +
    (m ? `<span>↓ ${m.rx} · ↑ ${m.tx}</span>` : '') +
    `<div class="spacer"></div><span>${s.term.cols} × ${s.term.rows}</span>` +
    btn('tunnels', icon('Network') + `Туннели · ${s.tunnels.size}`, '')
}
export async function monitor(s) {
  clearTimeout(s.timer)
  if (!s.ready || s.busy || !state.monitor || s.el.hidden || !state.active) return
  s.busy = true
  try {
    const v = await stream(s, 'monitor'),
      p = s.previous,
      t = performance.now(),
      dt = (t - (s.last || t)) / 1000
    if (!s.ready || !state.monitor) return
    const rate = (i) => (p && dt > 0 ? size(Math.max(0, v[i] - p[i]) / dt) + '/с' : '—')
    s.metrics = {
      cpu: p ? percent(v[0] - p[0] - (v[1] - p[1]), v[0] - p[0]) : '…',
      ram: percent(v[2] - v[3], v[2]),
      disk: percent(v[7], v[6]),
      rx: rate(8),
      tx: rate(9),
    }
    s.previous = v
    s.last = t
    s.metricError = ''
  } catch {
    s.metrics = null
    s.metricError = 'Метрики недоступны'
  } finally {
    s.busy = false
    status(s)
    if (s.ready && state.monitor) s.timer = setTimeout(() => monitor(s), s.metricError ? 30000 : 4000)
  }
}
export function monitoring(on) {
  state.monitor = on
  localStorage.monitor = on ? 'on' : 'off'
  for (const x of state.sessions) {
    x.metrics = null
    x.previous = null
    monitor(x)
  }
  if (current()) status(current())
}
export async function metrics(s) {
  const m = s.metrics,
    v = s.previous
  const detail = m
    ? [
        ['CPU', m.cpu],
        ['Средняя нагрузка за минуту', v[5]],
        ['ОЗУ', `${size((v[2] - v[3]) * 1024)} / ${size(v[2] * 1024)}`],
        ['Раздел /', `${size(v[7] * 1024)} / ${size(v[6] * 1024)}`],
        ['Сеть', `↓ ${m.rx} · ↑ ${m.tx}`],
        [
          'Время работы',
          `${Math.floor(v[4] / 86400)} д ${Math.floor(v[4] / 3600) % 24} ч ${Math.floor(v[4] / 60) % 60} мин`,
        ],
      ]
        .map(([label, value]) => `<div class="pair"><span>${label}</span><b>${value}</b></div>`)
        .join('')
    : ''
  const a = await form(
    'Мониторинг Linux',
    `<p>${esc(s.target)}</p>${detail}<p>Активная сессия опрашивает /proc и df по отдельному SSH-каналу каждые 4 секунды. Агент на сервере не нужен.</p>` +
      check('on', 'Включить мониторинг', state.monitor),
    'Применить',
    { icon: 'Monitor' },
  )
  if (a) monitoring(!!a.on)
}
export async function tunnels(s) {
  const f = await form(
    'Локальные туннели',
    `<p>Через ${esc(s.target)}. На этом компьютере к порту могут обращаться локальные приложения.</p>` +
      [...s.tunnels].map(([port, dest]) => choice(String(port), 'X', 'Остановить ' + port, dest)).join('') +
      choice('new', 'Plus', 'Пробросить порт'),
    '',
  )
  if (!f) return
  if (f.action === 'new') {
    const fields = await form(
      'Проброс порта',
      input('local', 'Порт на 127.0.0.1', 8080, 'number', 'min="1" max="65535" required') +
        input('host', 'Адрес со стороны сервера', '127.0.0.1') +
        input('port', 'Удалённый порт', 80, 'number', 'min="1" max="65535" required'),
      'Открыть',
    )
    if (!fields) return
    const local = await stream(s, 'tunnel', { local: +fields.local, host: fields.host, port: +fields.port })
    s.tunnels.set(local, `${fields.host}:${fields.port}`)
    notify('Локальный порт открыт')
  } else {
    await stream(s, 'stopTunnel', { local: +f.action })
    s.tunnels.delete(+f.action)
  }
  status(s)
}
export async function files(s) {
  let path = s.path || '.'
  while (s.ready && state.data) {
    const dir = await stream(s, 'list', { path })
    if (!s.ready) return
    const items = dir.files.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    const join = (name) => dir.path.replace(/\/$/, '') + '/' + name
    s.path = dir.path
    const a = await form(
      'SFTP · ' + s.target,
      `<div class="line">${input('path', 'Путь', dir.path)}<button type="submit" class="soft" value="open">Перейти</button></div><div class="line"><button class="soft" value="up">На уровень выше</button><button class="primary" value="upload">${icon('Plus')}Загрузить файл</button></div><p>Выбери папку или файл для скачивания. Существующие файлы не перезаписываются.</p><div class="file-list">${items.map((x, i) => `<button value="${i}">${icon(x.dir ? 'Folder' : 'ArrowUpRight')}<bdi>${esc(x.name)}</bdi><small>${x.dir ? 'Папка' : esc(size(x.size))}</small></button>`).join('') || '<p>Каталог пуст</p>'}</div>`,
      '',
      { icon: 'FolderOpen', css: 'files', session: s, skip: () => !s.ready },
    )
    if (!a) return
    if (a.action === 'open') {
      path = a.path
      continue
    }
    if (a.action === 'up') {
      path = join('..')
      continue
    }
    const upload = a.action === 'upload'
    path = dir.path
    try {
      const result = await stream(s, upload ? 'upload' : 'download', {
        path: upload ? dir.path : join(items[+a.action].name),
      })
      notify('Передано · ' + size(result.size))
    } catch (err) {
      if (err !== 'Отменено') throw err
    }
  }
}
export async function tools(action, s) {
  if (!s) return
  if (action === 'metrics') return metrics(s)
  if (action === 'verified')
    return form(
      'Проверка сервера',
      `<p>${esc(s.target)}</p><p class="wrap mono">${esc(s.pins.join('\n\n') || 'Проверка не завершена')}</p>` +
        btn('dismiss', 'Закрыть', 'primary'),
      '',
      { icon: 'Shield' },
    )
  if (action === 'split') {
    const a = await form(
      'Разделение окна',
      choice('1', 'SquareTerminal', 'Одна вкладка') +
        choice('2', 'Layers', 'Две панели') +
        choice('4', 'Layers', 'Четыре панели') +
        choice('dup', 'Plus', 'Открыть рядом вторую сессию'),
      '',
    )
    if (!a) return
    state.panels = a.action === 'dup' ? 2 : +a.action
    state.render()
    if (a.action === 'dup')
      return state.connect(s.host.id ? get('hosts', s.host.id) : s.host, true, s.login)
    if (state.sessions.length < state.panels) notify('Открой другие вкладки, чтобы заполнить панели')
    return
  }
  if (action === 'actions') {
    const a = await form(
      'Сеанс',
      choice('search', 'Search', 'Поиск по выводу', 'Ctrl+Shift+F') +
        choice('files', 'FolderOpen', 'SFTP') +
        choice('metrics', 'Monitor', 'Мониторинг') +
        choice('tunnels', 'Network', 'Туннели') +
        choice('broadcast', 'Terminal', 'Выполнить команду') +
        choice('snippets', 'CodeXml', 'Сниппеты') +
        choice('spaces', 'Layers', 'Пространства') +
        choice('close:' + s.id, 'LogOut', 'Закрыть вкладку', 'Ctrl+F4') +
        (state.sessions.length > 1
          ? choice('close-all', 'Layers', 'Закрыть все вкладки', 'Ctrl+Shift+F4')
          : ''),
      '',
    )
    if (a) return state.action(a.action)
    return
  }
  if (!s.ready) throw 'Подключись к серверу'
  if (action === 'files') return files(s)
  if (action === 'tunnels') return tunnels(s)
}
