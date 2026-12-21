import { hostAccess, bindAccess, readAccess } from './access.js'
import { importServers } from './import.js'
import { serverIcon, systemFields, bindSystemFields } from './systems.js'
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
let selected = '',
  filter = '',
  starred = false
export const methods = {
  ask: 'Спрашивать пароль',
  password: 'Сохранённый пароль',
  key: 'Ключ SSH',
  agent: 'Агент OpenSSH',
  interactive: 'Интерактивный вход',
}
export function groupPath(id) {
  const names = []
  while (id && names.length < 12) {
    const g = get('groups', id)
    if (!g) break
    names.unshift(g.name)
    id = g.parent
  }
  return names.join(' / ')
}
export function find() {
  filter = ''
  starred = false
  state.active = ''
  state.render()
  $('#find').focus()
  $('#find').select()
}
export function resetCatalog() {
  filter = selected = ''
  starred = false
  $('#find').value = ''
}
export function catalog() {
  const b = book()
  if (filter && !get('groups', filter)) filter = ''
  const link = (action, i, title, count = '', on = false) =>
    btn(action, icon(i) + esc(title) + `<span>${count}</span>`, 'side-link ' + (on ? 'chosen' : ''))
  $('#library-links').innerHTML =
    link('filter', 'Server', 'Серверы', b.hosts.length, !filter) +
    link('profiles', 'UserRound', 'Профили входа', b.profiles.length) +
    link('keys', 'KeyRound', 'Ключи', state.data.keys.length) +
    link('spaces', 'Layers', 'Пространства') +
    link('snippets', 'CodeXml', 'Сниппеты') +
    link('import', 'FolderOpen', 'Импорт')
  const groups = (id) =>
    b.groups
      .filter((g) => g.parent === id)
      .map(
        (g) =>
          `<div class="group-line">${link('filter:' + g.id, 'Folder', g.name, '', filter === g.id)}${ib('Pencil', 'group:' + g.id, 'Изменить группу')}</div><div class="nested">${groups(g.id)}</div>`,
      )
      .join('')
  $('#groups').innerHTML = groups('') || btn('group', icon('Plus') + 'Новая группа', 'side-link')
  const query = $('#find').value.toLowerCase().trim()
  const contains = (h) => {
    let g = h.group
    while (g) {
      if (g === filter) return true
      g = get('groups', g)?.parent
    }
    return !filter
  }
  const rows = b.hosts.filter(
    (h) =>
      contains(h) &&
      (!starred || h.star) &&
      [h.name, h.addr, h.tags, groupPath(h.group), resolve(h)?.name, resolve(h)?.user]
        .join(' ')
        .toLowerCase()
        .includes(query),
  )
  if (!rows.some((h) => h.id === selected)) selected = rows[0]?.id || ''
  $('#heading').innerHTML =
    esc(get('groups', filter)?.name || (starred ? 'Избранное' : 'Серверы')) +
    `<small>${rows.length}</small>`
  $('#only-starred').setAttribute('aria-pressed', starred)
  $('#rows').innerHTML =
    rows
      .map(
        (
          h,
        ) => `<div class="row entry ${h.id === selected ? 'selected' : ''}" data-row="${h.id}" data-do="select:${h.id}">
 <button class="host-name" data-do="select:${h.id}" title="Двойной щелчок открывает вкладку">
 ${serverIcon(h, online(h.id)?.ready)}<span>${esc(h.name)}<small>${esc(address(h))}</small></span></button>
 <span class="profile-column">${esc(h.login ? methods[h.login.method] : resolve(h)?.name || 'Спросить')}</span>${badge(envName(h)) || '<span>—</span>'}
 <button class="star" data-do="star:${h.id}" aria-label="Избранное" aria-pressed="${h.star}">${icon('Star', 'star-icon')}</button></div>`,
      )
      .join('') ||
    `<div class="empty">${b.hosts.length ? 'Ничего не найдено' : `${glyph('Server')}<h3>Добавь первый сервер</h3><p>Можно начать с адреса или импортировать список.</p>${btn('import', icon('FolderOpen') + 'MobaXterm, CSV, OpenSSH')}`}</div>`
  details()
}
export function details() {
  const h = get('hosts', selected)
  if (!h) {
    $('#details').innerHTML =
      `<div class="empty">${glyph('ShieldCheck')}<h3>Личное хранилище</h3><p>Для нескольких серверов можно использовать один профиль входа.</p>${btn('profiles', icon('UserRound') + 'Профили входа')}</div>`
    return
  }
  const p = resolve(h),
    live = online(h.id)?.ready,
    pin = state.data.pins[endpoint(h)]
  const pair = (k, v, c = '') => `<div class="pair"><span>${k}</span><b class="${c}">${esc(v)}</b></div>`
  $('#details').innerHTML = `<div class="details-title">${serverIcon(h)}
 <div><b>${esc(h.name)}</b>${live ? `<div class="online">${led}Подключено</div>` : '<small>Нет активных сессий</small>'}</div>
 ${ib('Pencil', 'edit', 'Параметры сервера')}</div>
 <div class="action-set">${btn('connect', icon('Terminal') + (live ? 'Перейти во вкладку' : 'Подключиться'), 'primary')}${btn('new', icon('Plus') + 'Новая сессия')}</div>
 <section class="detail-section"><h2>Подключение</h2>${pair('Адрес', h.addr, 'mono')}${pair('Порт', h.port, 'mono')}${pair('Группа', groupPath(h.group) || '—')}${h.tags ? pair('Теги', h.tags) : ''}${h.jump ? pair('Через', get('hosts', h.jump).name) : ''}</section>
 <section class="detail-section"><h2>Вход</h2>${btn(h.login || !p ? 'edit' : 'profiles', `${glyph('UserRound')}<div>${esc(h.login ? 'Для этого сервера' : p?.name || 'Спросить при входе')}<small>${h.login || !p ? 'Настроить вход' : h.profile ? 'Профиль входа' : 'Из группы'}</small></div>${icon('ChevronRight')}`, 'profile')}
 ${p ? pair('Пользователь', p.user, 'mono') + pair('Способ', methods[p.method]) : ''}</section>
 ${btn('security', icon(pin ? 'ShieldCheck' : 'ShieldQuestion') + `<div>${pin ? 'Ключ сервера сохранён' : 'Ключ ещё не проверен'}<small>Доверенные ключи</small></div>` + icon('ChevronRight'), 'verified')}`
}
export const options = (kind, id) =>
  book()
    [kind].filter((i) => i.id !== id)
    .map((i) => [i.id, kind === 'groups' ? groupPath(i.id) : i.name])
export const names = {
  hosts: 'Сервер',
  groups: 'Группа',
  profiles: 'Профиль входа',
  spaces: 'Пространство',
  snippets: 'Сниппет',
}
export async function edit(kind, id, initial = {}) {
  const b = structuredClone(book()),
    rev = state.data.revision,
    old = get(kind, id, b),
    item = old || { id: uid(), ...initial }
  const affected = b.hosts.filter((h) => resolve(h, b)?.id === item.id)
  let fields = input('name', 'Название', item.name, 'text', 'required maxlength="100"'),
    init
  if (kind === 'hosts') {
    fields +=
      `<div class="line">${input('addr', 'Адрес или IP', item.addr)}${input('port', 'Порт', item.port || 22, 'number', 'required min="1" max="65535"')}</div>` +
      select('group', 'Группа', [['', 'Без группы'], ...options('groups')], item.group ?? filter) +
      hostAccess(item, !!old, options('profiles')) +
      input('tags', 'Теги', item.tags, 'text', 'maxlength="200"') +
      select('jump', 'Подключаться через', [['', 'Напрямую'], ...options('hosts', id)], item.jump) +
      systemFields(item) +
      check('star', 'В избранное', item.star)
    init = (el) => {
      bindSystemFields(el, item)
      bindAccess(el, item)
    }
  } else if (kind === 'groups') {
    fields +=
      select('parent', 'Вложить в', [['', 'Без родителя'], ...options('groups', id)], item.parent) +
      select('profile', 'Профиль входа', [['', 'Наследовать'], ...options('profiles')], item.profile)
  } else if (kind === 'profiles') {
    fields +=
      input('user', 'Пользователь', item.user) +
      select('method', 'Способ входа', Object.entries(methods), item.method) +
      input(
        'password',
        item.method === 'password' ? 'Новый пароль · пусто для сохранения старого' : 'Пароль',
        '',
        'password',
        '',
      ) +
      select(
        'key',
        'Ключ SSH',
        state.data.keys.map((k) => [k.id, k.name]),
        item.key,
      ) +
      `<small id="key-hint">Сначала добавь ключ в разделе «Ключи».</small>` +
      select('agent', 'Отпечаток из агента', []) +
      check('mfa', 'Требовать второй фактор после первого', item.mfa) +
      `<p>Используется на ${affected.length} серверах</p><div class="wrap">${affected.map((h) => esc(address(h))).join(', ')}</div>`
    init = (el) => {
      const f = el.elements
      const toggle = () => {
        const m = f.method.value
        for (const name of ['password', 'key', 'agent', 'mfa']) {
          const show = name === 'mfa' ? m !== 'interactive' : m === name
          f[name].parentElement.hidden = !show
          f[name].disabled = !show
        }
        f.password.required = m === 'password' && item.method !== 'password'
        f.key.required = m === 'key'
        f.agent.required = m === 'agent'
        el.querySelector('#key-hint').hidden = m !== 'key' || !!f.key.options.length
        if (m === 'agent')
          control('agent')
            .then((keys) => {
              f.agent.replaceChildren(...keys.map((k) => new Option(k, k, false, item.key === k)))
              if (!keys.length) f.agent.add(new Option('Агент пуст', ''))
            })
            .catch(() => f.agent.replaceChildren(new Option('Агент недоступен', '')))
      }
      f.method.onchange = toggle
      toggle()
    }
  } else if (kind === 'snippets') {
    fields += `<label class="form-field">Команда<textarea name="text" rows="5" spellcheck="false" maxlength="16000" required>${esc(item.text)}</textarea></label><small>Не сохраняй пароли в сниппетах.</small>`
  } else {
    fields +=
      b.hosts
        .map((h) =>
          check(h.id, h.name + ' · ' + address(h), item.hosts ? item.hosts.includes(h.id) : !!online(h.id)),
        )
        .join('') || '<p>Сначала добавь сервер.</p>'
  }
  if (old)
    fields += '<button type="submit" class="warn remove" formnovalidate value="remove">Удалить</button>'
  const f = await form(names[kind], fields, 'Сохранить', {
    init,
    css: kind === 'hosts' ? 'host-editor' : '',
  })
  if (!f) return
  if (f.action === 'remove') {
    if (await confirmAction('Удалить запись?', item.name, 'Удалить')) {
      b[kind] = b[kind].filter((x) => x.id !== id)
      await save(b, {}, rev)
    }
    return
  }
  const next = { id: item.id, name: f.name.trim() },
    extra = {}
  if (kind === 'hosts')
    Object.assign(next, {
      addr: f.addr.trim(),
      port: +f.port,
      profile: f.profile,
      group: f.group,
      jump: f.jump,
      icon: f.icon || '',
      color: f.color || '',
      detected: item.addr === f.addr.trim() && item.port === +f.port ? item.detected || '' : '',
      tags: f.tags,
      star: !!f.star,
    })
  if (kind === 'hosts') readAccess(item, f, next, extra)
  if (kind === 'groups') Object.assign(next, { parent: f.parent, profile: f.profile })
  if (kind === 'profiles') {
    Object.assign(next, {
      user: f.user.trim(),
      method: f.method,
      key: f.key || f.agent || '',
      mfa: !!f.mfa,
    })
    if (f.password) Object.assign(extra, { profile: item.id, password: f.password })
  }
  if (kind === 'snippets') next.text = f.text
  if (kind === 'spaces') next.hosts = b.hosts.filter((h) => f[h.id]).map((h) => h.id)
  if (old) b[kind][b[kind].indexOf(old)] = next
  else b[kind].push(next)
  const changes = []
  for (const h of b.hosts) {
    const prior = get('hosts', h.id),
      prev = prior && resolve(prior),
      p = resolve(h, b)
    if (!p) continue
    const targetChanged = prior?.addr !== h.addr || prior?.port !== h.port || prior?.jump !== h.jump
    const keyChanged = p.method === 'key' && (prev?.key !== p.key || prev?.user !== p.user)
    const confirm = h.login
      ? prior && (targetChanged || keyChanged)
      : targetChanged || prev?.id !== p.id || p.id === item.id
    if (confirm) changes.push(`${address(h)} → ${p.name} (${p.user}, ${methods[p.method]})`)
  }
  if (changes.length && !(await confirmAction('Проверить данные входа', changes.join('\n'), 'Применить')))
    return
  await save(b, extra, rev)
  if (kind === 'hosts') {
    resetCatalog()
    selected = item.id
    catalog()
  }
}
export async function keys() {
  const list = state.data.keys.map((k) => choice(k.id, 'KeyRound', k.name, k.fingerprint)).join('')
  const result = await form(
    'Ключи SSH',
    list +
      choice('load', 'FolderOpen', 'Импорт файла', 'OpenSSH или PEM') +
      choice('create', 'Plus', 'Создать Ed25519'),
    '',
  )
  if (!result) return
  const k = state.data.keys.find((x) => x.id === result.action)
  if (k) {
    const a = await form(
      k.name,
      `<p class="wrap">${esc(k.fingerprint)}</p><textarea readonly rows="4">${esc(k.public)}</textarea>` +
        choice('copy', 'ClipboardList', 'Копировать открытый ключ') +
        choice('delete', 'X', 'Удалить ключ'),
      '',
    )
    if (a?.action === 'copy') {
      await navigator.clipboard.writeText(k.public)
      notify('Открытый ключ скопирован')
    }
    if (a?.action === 'delete' && (await confirmAction('Удалить приватный ключ?', k.name, 'Удалить')))
      await refresh(control('deleteKey', { id: k.id }))
    return
  }
  const generate = result.action === 'create'
  const f = await form(
    generate ? 'Создать Ed25519' : 'Импорт ключа',
    input('name', 'Название') +
      input('pass', 'Парольная фраза ключа, если есть', '', 'password', '') +
      check('remember', 'Сохранить фразу в хранилище'),
    generate ? 'Создать' : 'Выбрать файл',
  )
  if (f)
    await refresh(control('key', { name: f.name.trim(), generate, pass: f.pass, remember: !!f.remember }))
}
export async function manage(kind) {
  const list = book()
    [kind].map((x) =>
      choice(
        x.id,
        kind === 'profiles' ? 'UserRound' : kind === 'spaces' ? 'Layers' : 'Terminal',
        x.name,
        kind === 'profiles'
          ? `${x.user} · ${methods[x.method]}`
          : kind === 'spaces'
            ? `Серверов в наборе — ${x.hosts.length}`
            : 'Открыть команду',
      ),
    )
    .join('')
  const a = await form(
    { profiles: 'Профили входа', spaces: 'Пространства', snippets: 'Сниппеты' }[kind],
    list + choice('add', 'Plus', 'Добавить'),
    '',
  )
  if (!a) return
  if (a.action === 'add' || kind === 'profiles') return edit(kind, a.action)
  const x = get(kind, a.action),
    workspace = kind === 'spaces'
  const targets = workspace ? x.hosts.map((id) => get('hosts', id)) : []
  const result = await form(
    x.name,
    `<p class="wrap">${esc(workspace ? targets.map((h) => address(h)).join('\n') : x.text)}</p>` +
      choice('run', 'Terminal', workspace ? 'Открыть вкладки' : 'Выбрать получателей') +
      choice('edit', 'Pencil', 'Изменить'),
    '',
  )
  if (result?.action === 'edit') return edit(kind, x.id)
  if (result?.action === 'run') {
    if (workspace) {
      const runId = ++state.workspaceRun
      for (const h of targets) {
        if (!state.data || state.workspaceRun !== runId) break
        await state.connect(h, true)
      }
    } else await state.broadcast(x.text)
  }
}
export async function catalogAction(action, id) {
  switch (action) {
    case 'find':
      return find()
    case 'filter':
      filter = id || ''
      break
    case 'favs':
      starred = !starred
      break
    case 'select':
      selected = id
      document
        .querySelectorAll('[data-row]')
        .forEach((n) => n.classList.toggle('selected', n.dataset.row === id))
      return details()
    case 'star': {
      const b = structuredClone(book()),
        h = get('hosts', id, b)
      h.star = !h.star
      return save(b)
    }
    case 'edit':
    case 'add':
      return edit('hosts', action === 'edit' ? selected : '')
    case 'group':
      return edit('groups', id)
    case 'connect':
    case 'new':
    case 'go': {
      const h = get('hosts', id || selected)
      if (h) return state.connect(h, action === 'new')
      return
    }
    case 'quick': {
      const f = await form(
        'Быстрый вход',
        input('target', 'user@host:port', '', 'text', 'required placeholder="user@example.org:22"') +
          check('save', 'Сохранить сервер перед входом'),
        'Продолжить',
        { icon: 'Terminal' },
      )
      if (!f) return
      const m = /^([^\s@]+)@(\[[\da-fA-F:]+\]|[\w.-]+)(?::(\d+))?$/.exec(f.target.trim())
      if (!m) throw 'Проверь формат user@host:port'
      const addr = m[2].replace(/^\[|\]$/g, ''),
        h = { addr, name: addr, port: Number(m[3] || 22) }
      if (f.save) {
        await edit('hosts', '', { ...h, profile: 'ask', initialUser: m[1] })
        return
      }
      return state.connect(h, true, m[1])
    }
    case 'profiles':
    case 'spaces':
    case 'snippets':
      return manage(action)
    case 'keys':
      return keys()
    case 'import':
      return importServers(resetCatalog)
    default:
      return
  }
  catalog()
}
$('#find').oninput = catalog
$('#find').onkeydown = (e) => {
  if (e.key === 'Enter') run(() => catalogAction(e.shiftKey ? 'new' : 'connect'))
}
$('#rows').ondblclick = (e) => {
  const row = e.target.closest('[data-row]')
  if (row && !e.target.closest('.star')) run(() => catalogAction('connect', row.dataset.row))
}
