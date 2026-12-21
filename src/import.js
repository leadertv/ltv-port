import {
  control,
  check,
  select,
  form,
  book,
  save,
  uid,
  state,
  get,
  address,
  resolve,
  esc,
  notify,
} from './ui.js'
async function importServers(reset) {
  const gen = state.generation
  const options = await form(
    'Импорт серверов',
    `<p>Выбери MobaXterm (.mxtsessions), CSV с заголовком name,host,port или OpenSSH config. Перед сохранением можно выбрать записи.</p>
 ${select('encoding', 'Кодировка MobaXterm', [
   ['auto', 'Авто · UTF-8, UTF-16, Windows-1251'],
   ['1251', 'Windows-1251 · Кириллица'],
   ['1252', 'Windows-1252 · Западная Европа'],
 ])}
 <small>Будут прочитаны только параметры SSH. Пароли, ключи, макросы и настройки прокси не переносятся.</small>`,
    'Выбрать файл',
    { icon: 'FolderOpen' },
  )
  if (!options) return
  const data = await control('import', { encoding: options.encoding })
  if (!state.data || gen !== state.generation) return
  const { rows, skipped, format, encoding } = data
  const rev = state.data.revision,
    b = structuredClone(book())
  const signature = (h, user) => JSON.stringify([h.addr.toLowerCase(), h.port, user])
  const seen = new Set(b.hosts.map((h) => signature(h, resolve(h)?.user || '')))
  let duplicates = 0
  const items = rows
    .map(({ host, user, folders }, index) => {
      const key = signature(host, user),
        duplicate = seen.has(key)
      if (duplicate) duplicates++
      seen.add(key)
      return `<label class="import-entry"><input type="checkbox" name="h${index}" ${duplicate ? '' : 'checked'}><span>${esc(host.name)}<small>${esc(folders.join(' / ') || 'Без группы')}</small></span><code>${esc((user ? user + '@' : '') + address(host))}</code>${duplicate ? '<small>Повтор</small>' : ''}</label>`
    })
    .join('')
  const result = await form(
    'Импорт · ' + format,
    `<p>${esc(encoding)} · SSH ${rows.length} · пропущено ${skipped} · повторов ${duplicates}</p>
 <div class="line"><button type="button" class="soft" data-all>Выбрать все</button><button type="button" class="soft" data-none>Снять выбор</button><output></output></div>
 <div class="import-list">${items}</div>
 ${format === 'MobaXterm' ? check('folders', 'Сохранить вложенность групп', true) + check('users', 'Создать профили с логином и запросом пароля', true) : ''}
 <small>Сохранённые пароли и ключи существующих профилей не подставляются. Проверь адреса и доступ через промежуточный узел до подключения.</small>`,
    'Добавить',
    {
      icon: 'FolderOpen',
      css: 'import-modal',
      init: (el) => {
        const inputs = [...el.querySelectorAll('.import-entry input')]
        const update = () => {
          const n = inputs.filter((c) => c.checked).length
          el.querySelector('output').textContent = 'Выбрано · ' + n
          el.querySelector('.primary').disabled = !n
        }
        for (const name of ['all', 'none'])
          el.querySelector('[data-' + name + ']').onclick = () => {
            inputs.forEach((c) => (c.checked = name === 'all'))
            update()
          }
        el.onchange = update
        update()
      },
    },
  )
  if (!result) return
  const logins = new Map()
  let count = 0
  rows.forEach(({ host, user, folders }, i) => {
    if (!result['h' + i]) return
    if (result.folders)
      for (const name of folders) {
        let g = b.groups.find((x) => x.parent === host.group && x.name === name)
        if (!g) {
          g = { id: uid(), name, parent: host.group, profile: '' }
          b.groups.push(g)
        }
        host.group = g.id
      }
    host.profile = 'ask'
    if (user && result.users) {
      if (!logins.has(user)) {
        const p = { id: uid(), name: 'Moba · ' + user, user, method: 'ask', mfa: false, key: '' }
        b.profiles.push(p)
        logins.set(user, p.id)
      }
      host.profile = logins.get(user)
    }
    b.hosts.push(host)
    count++
  })
  reset()
  await save(b, {}, rev)
  notify(`Добавлено серверов · ${count}`)
}
export { importServers }
