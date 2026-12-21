'use strict';
// Локальные демонстрационные данные. Только адреса из сетей TEST-NET.
const $=s=>document.querySelector(s);
const groups=['PROD','STAGE','HOME'];
const themes={dark:['Тёмная','Moon'],light:['Светлая','Sun'],cute:['Няшная','Heart']};
const profiles=[
  ['Деплой','deploy','deploy-ed25519'],
  ['Разработка','dev','stage-ed25519'],
  ['Домашний','admin','home-ed25519'],
  ['Спрашивать','admin','При входе']
];
const hosts=[
  ['web-01','203.0.113.11',0,0,'Server','red'],
  ['db-01','203.0.113.12',0,0,'Database','purple'],
  ['edge-01','203.0.113.13',0,0,'Network','blue'],
  ['stage-api','198.51.100.21',1,1,'CodeXml','blue'],
  ['stage-db','198.51.100.22',1,1,'Database','purple'],
  ['nas-home','192.0.2.10',2,2,'HardDrive','gold'],
  ['pve-01','192.0.2.11',2,2,'Layers','purple'],
  ['router','192.0.2.1',2,3,'Network','blue']
].map(([name,ip,g,p,icon,tone],id)=>({name,ip,g,p,icon,tone,id}));
const stars=new Set([0,5]);
let sessions=[{id:1,host:0},{id:2,host:5}],serial=2;
let selected=0,active=0,filter=-1,starred=false,folded=false,locked=false;
const modal=$('#dialog');
const icon=(name,css='')=>`<svg class="lucide ${css}" aria-hidden="true"><use href="#i${name}"/></svg>`;
for(const node of document.querySelectorAll('i[data-icon]'))
  node.outerHTML=icon(node.dataset.icon,node.dataset.icon==='Star'?'star-icon':'');
const btn=(action,text,css='soft')=>`<button class="${css}" data-do="${action}">${text}</button>`;
const ib=(name,action,label)=>`<button class="icon" data-do="${action}" aria-label="${label}" title="${label}">${icon(name)}</button>`;
const online=id=>sessions.find(t=>t.host===id);
const badge=g=>`<span class="badge ${groups[g]}">${groups[g]}</span>`;
const led='<i class="dot"></i>';
const glyph=(i,c='',on=false)=>`<span class="glyph ${c}">${icon(i)}${on?led:''}</span>`;
const block=(i,title,note,c='')=>`<div class="modal-block">${glyph(i,c)}<div><b>${title}</b><small>${note}</small></div></div>`;
const themeButton=t=>`<button class="soft" data-theme-choice="${t}">${icon(themes[t][1])}${themes[t][0]}</button>`;
function theme(t){
  if(!Object.hasOwn(themes,t))return;
  document.documentElement.dataset.theme=t;
  for(const b of document.querySelectorAll('[data-theme-choice]'))b.setAttribute('aria-pressed',b.dataset.themeChoice===t);
}
function header(){
  const tabs=sessions.map(({host,id})=>{
    const alias=hosts[host].name;
    return `<div class="tab ${active===id?'current':''}"><button data-do="tab:${id}">${led}${alias}</button>${ib('X','close:'+id,'Закрыть '+alias).replace('class="icon"','class="close"')}</div>`;
  }).join('');
  $('#tabs').innerHTML=btn('home',icon('Server')+'Серверы',active?'':'current')+tabs+ib('Plus','find','Найти сервер');
  $('#tabs .current')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
function catalog(){
  const link=(action,i,title,count='',on=false)=>btn(action,icon(i)+title+`<span>${count}</span>`,'side-link '+(on?'chosen':''));
  $('#library-links').innerHTML=link('filter:-1','Server','Серверы',hosts.length,filter===-1)+link('profiles','UserRound','Профили входа')+link('keys','KeyRound','Ключи');
  const group=g=>btn('filter:'+g,`<i class="dot env ${groups[g]}"></i>${groups[g]}<span>${hosts.filter(h=>h.g===g).length}</span>`,'side-link branch '+(filter===g?'chosen':''));
  $('#groups').innerHTML=btn('fold',icon(folded?'ChevronRight':'ChevronDown')+icon('Folder')+'Серверная<span>5</span>','side-link')+
    (!folded?`<div>${group(0)+group(1)}</div>`:'')+btn('filter:2',icon('ChevronRight')+icon('Folder')+'HOME<span>3</span>','side-link '+(filter===2?'chosen':''));
  const term=$('#find').value.trim().toLowerCase();
  const result=hosts.filter(h=>(filter===-1||h.g===filter)&&(!starred||stars.has(h.id))&&
    [h.name,h.ip,groups[h.g],profiles[h.p][0]].some(v=>v.toLowerCase().includes(term)));
  if(result.length&&!result.some(h=>h.id===selected))selected=result[0].id;
  $('#heading').innerHTML=(filter===-1?(starred?'Избранное':'Серверы'):groups[filter])+`<small>${result.length}</small>`;
  $('#only-starred').setAttribute('aria-pressed',starred);
  $('#rows').innerHTML=result.map(h=>`<div class="row entry ${h.id===selected?'selected':''}" data-do="select:${h.id}">
    <button class="host-name" data-do="select:${h.id}" title="Двойной щелчок открывает вкладку">
      ${glyph(h.icon,h.tone,!!online(h.id))}<span>${h.name}<small>${h.ip}</small></span></button>
    <span class="profile-column">${profiles[h.p][0]}</span>${badge(h.g)}
    <button class="star" data-do="star:${h.id}" aria-label="Избранное · ${h.name}" aria-pressed="${stars.has(h.id)}">${icon('Star','star-icon')}</button>
  </div>`).join('')||'<div class="empty">Серверов с такими параметрами нет</div>';
  if(result.length)details();else $('#details').innerHTML='<div class="empty">Измени условия поиска</div>';
}
function details(){
  const h=hosts[selected], [p,user,key]=profiles[h.p], live=!!online(h.id);
  const pair=(k,v,c='')=>`<div class="pair"><span>${k}</span><b class="${c}">${v}</b></div>`;
  $('#details').innerHTML=`<div class="details-title">${glyph(h.icon,h.tone)}
    <div><b>${h.name}</b>${live?`<div class="online">${led}Подключено</div>`:'<div><small>Нет активных сессий</small></div>'}</div>
    ${ib('Pencil','edit','Параметры сервера')}</div>
    <div class="action-set">
      ${btn('connect',icon('Terminal')+(live?'Перейти во вкладку':'Подключиться'),'primary')}
      ${btn('new',icon('Plus')+'Новая сессия')}</div>
    <section class="detail-section"><h2>Подключение</h2>
      ${pair('Адрес',h.ip,'mono')}${pair('Порт','22','mono')}${pair('Группа',(h.g<2?'Серверная / ':'')+groups[h.g])}</section>
    <section class="detail-section"><h2>Профиль входа</h2>
      ${btn('profiles',`${glyph('UserRound')}<div>${p}<small>${h.p===3?'Для этого сервера':'Из группы '+groups[h.g]}</small></div>${icon('ChevronRight')}`,'profile')}
      ${pair('Пользователь',user,'mono')}${pair('Ключ SSH',icon('KeyRound')+key)}
    </section>
    ${btn('trust',icon('ShieldCheck')+`<div>${live?'Ключ сервера проверен':'Ключ сервера сохранён'}<small>Показать отпечаток</small></div>`+icon('ChevronRight'),'verified')}`;
}

/* Только два параметра внешнего вида. У вкладки может быть своя временная копия. */
const palettes={
  carbon:'LTV Dark', tokyo:'Tokyo Night', dracula:'Dracula', nord:'Nord',
  monokai:'Monokai', gruvbox:'Gruvbox', solar:'Solarized Dark', matrix:'Матрица',
  paper:'LTV Light', github:'GitHub Light', sand:'Solarized Light', rose:'LTV Cute'
};
const standard={palette:'carbon',size:18};
const storageName='ltv-port.mock.terminal.v1';
const minSize=10,maxSize=32;
function storedAppearance(){
  try{
    const p=JSON.parse(localStorage.getItem(storageName));
    if(p&&typeof p.palette==='string'&&Object.hasOwn(palettes,p.palette)&&
      Number.isInteger(p.size)&&p.size>=minSize&&p.size<=maxSize)return {palette:p.palette,size:p.size};
  }catch{ /* В приватном окне могут быть недоступны настройки браузера. */ }
  return {...standard};
}
let defaults=storedAppearance(),canSave=true;
const currentSession=()=>sessions.find(s=>s.id===active);
const look=()=>currentSession()?.appearance||defaults;
function paletteCards(){
  return Object.entries(palettes).map(([key,name])=>`<button data-do="palette:${key}" data-scheme="${key}" class="scheme" aria-label="${name}">
    <span>${name}${icon('Check')}</span>
    <span class="swatches" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
  </button>`).join('');
}
function appearanceMarkup(inSession){
  const close=inSession?'toggle-look':'dismiss';
  return `<div class="look-top"><h2 id="${inSession?'drawer':'modal'}-heading">Оформление терминала</h2>${ib('X',close,'Закрыть')}</div>
    ${inSession?`<button role="switch" data-do="scope" class="scope">Только эта вкладка<span aria-hidden="true"></span></button>`:
      '<div class="sample"><b class="green">dev</b>:<b class="blue">~</b> $ <span class="purple">ls</span> <span class="gold">-la</span><i class="cursor"></i></div>'}
    <div class="font-box">
      <div class="look-label"><label for="point-size">Размер шрифта</label><output for="point-size" id="point-label"></output></div>
      <div class="scale">${ib('Minus','font-down','Уменьшить шрифт')}<input type="range" id="point-size" min="${minSize}" max="${maxSize}" step="1">${ib('Plus','font-up','Увеличить шрифт')}</div>
    </div>
    <div class="look-label">Палитра<span class="palette-name"></span></div>
    <div class="schemes" role="group" aria-label="Палитра терминала">${paletteCards()}</div>
    <div class="look-footer">${btn('reset-look',icon('RotateCcw')+'Сбросить','reset-look')}${btn(close,'Готово','primary')}</div>
    <small class="scope-note"></small>`;
}
function paint(el,p){
  el.dataset.scheme=p.palette;
  el.style.setProperty('--term-size',p.size+'px');
}
function applyAppearance(){
  const p=look(),output=$('#output'),atEnd=output.scrollHeight-output.scrollTop-output.clientHeight<3;
  const before=output.querySelector('pre');
  const line=before?output.scrollTop/parseFloat(getComputedStyle(before).lineHeight):0;
  paint(output,p);
  if(active&&!locked){
    if(before)output.scrollTop=atEnd?output.scrollHeight:line*parseFloat(getComputedStyle(before).lineHeight);
    const button=$('#look-button');
    button.setAttribute('aria-expanded',!$('#appearance').hidden);
    button.querySelector('span').textContent=palettes[p.palette]+' · '+p.size+' px';
    measure();
  }
  const controls=$('#appearance:not([hidden])')||$('#dialog[open].look-modal');
  if(!controls)return;
  const q=s=>controls.querySelector(s),local=!!currentSession()?.appearance;
  q('.scope')?.setAttribute('aria-checked',local);
  q('.scope-note').textContent=local?'Действует до закрытия этой вкладки.':
    (canSave?'Для всех вкладок без своих настроек.':'Изменения действуют до перезагрузки.');
  if(q('.sample'))paint(q('.sample'),p);
  q('#point-size').value=p.size;
  q('#point-size').setAttribute('aria-valuetext',p.size+' пикселей');
  q('#point-label').value=p.size+' px';
  q('[data-do="font-down"]').disabled=p.size===minSize;
  q('[data-do="font-up"]').disabled=p.size===maxSize;
  q('.palette-name').textContent=palettes[p.palette];
  for(const card of controls.querySelectorAll('.scheme'))card.setAttribute('aria-pressed',card.dataset.scheme===p.palette);
}
function changeAppearance(change){
  const p=look();
  if(Object.hasOwn(palettes,change.palette))p.palette=change.palette;
  if(Number.isInteger(change.size))p.size=Math.min(maxSize,Math.max(minSize,change.size));
  if(p===defaults){
    try{localStorage.setItem(storageName,JSON.stringify(defaults));canSave=true}catch{canSave=false}
  }
  applyAppearance();
}
function setDrawer(open){
  const drawer=$('#appearance');
  drawer.hidden=!open;
  $('#terminal').classList.toggle('editing',open);
  if(open){
    drawer.innerHTML=appearanceMarkup(true);
    drawer.scrollTop=0;
  }else drawer.replaceChildren();
}
function toggleLook(){
  if(modal.open)modal.close();
  if(active){
    setDrawer($('#appearance').hidden);
    applyAppearance();
    if($('#appearance').hidden)$('#look-button').focus({preventScroll:true});
    else $('#appearance .scope').focus({preventScroll:true});
  }else{
    modal.classList.add('look-modal');
    modal.innerHTML=appearanceMarkup(false);
    modal.showModal();
    applyAppearance();
    modal.scrollTop=0;
  }
}
modal.addEventListener('close',()=>{
  if(!modal.open&&modal.classList.contains('look-modal')){
    modal.classList.remove('look-modal');
    modal.replaceChildren();
  }
});
document.addEventListener('input',e=>{
  if(e.target.id==='point-size')changeAppearance({size:e.target.valueAsNumber});
});

function terminal(){
  const h=hosts[selected],login=profiles[h.p][1];
  $('#tree').innerHTML=btn('home','Серверы'+icon('ChevronRight','push'),'tree-back')+
    groups.map((g,n)=>`<div class="tree-heading">${icon('ChevronDown')}<i class="dot env ${g}"></i>${g}</div>`+
    hosts.filter(x=>x.g===n).map(x=>btn('go:'+x.id,icon(x.icon)+x.name+(online(x.id)?'<span class="dot"></span>':''),'tree-host '+(selected===x.id?'chosen':''))).join('')).join('')+
    `<div class="bottom">${btn('lock',icon('LockKeyholeOpen')+'<span>Личное хранилище<small>Разблокировано</small></span>','vault')}</div>`;
  $('#identity').innerHTML=ib('PanelLeft','sidebar','Свернуть или раскрыть список')+badge(h.g)+
    `<span class="mono">${login}@${h.ip}<span class="sub">:22</span></span><div class="spacer"></div>`+
    btn('trust',led+'Подключено','online')+
    `<button class="soft" id="look-button" data-do="toggle-look" aria-controls="appearance" aria-label="Оформление терминала" title="Оформление терминала">${icon('Palette')}<span></span></button>`+
    ib('Search','find','Найти сервер')+ib('Ellipsis','actions','Действия с сеансом');
  const prompt=(command,path='~')=>`<b class="green">${login}@${h.name}</b>:<b class="blue">${path}</b> $ ${command}`;
  const folder=h.id===0?'/srv/site':'~';
  const lines=[prompt('uptime'),' 18:42:05 up 42 days,  3:10,  1 user,  load average: <span class="green">0.08, 0.11, 0.09</span>',''];
  if(h.id===0){
    lines.push(prompt('cd /srv/site'),prompt('docker compose ps',folder),
      '<span class="sub">NAME           IMAGE             SERVICE  STATUS                PORTS</span>',
      'site-api-1     site-api:1.8.2    api      <span class="green">Up 3 hours (healthy)</span>  8000/tcp',
      'site-proxy-1   nginx:1.27        proxy    <span class="green">Up 3 hours</span>            0.0.0.0:443-&gt;443/tcp',
      'site-redis-1   redis:7-alpine    redis    <span class="green">Up 12 days (healthy)</span>  6379/tcp',
      '',prompt('docker compose logs --tail 4 api',folder));
    for(const [time,path,ms] of [['18:41:52','/health',2],['18:41:56','/api/v1/projects',12],['18:42:02','/health',1],['18:42:07','/api/v1/events',24]])
      lines.push(`<span class="purple">api-1  |  </span><span class="sub">${time}</span>   <span class="blue">INFO</span>   GET   ${path.padEnd(21)}<span class="green">200 OK</span>   <span class="sub">${('  '+ms).slice(-3)} ms</span>`);
    lines.push('');
  }else{
    lines.push(prompt('hostname'),h.name,'',prompt('ls -1 /srv'),'<span class="blue">backups</span>','<span class="blue">data</span>','<span class="blue">share</span>','');
  }
  lines.push(prompt('df -h /',folder),'<span class="sub">Filesystem      Size  Used Avail Use% Mounted on</span>','/dev/vda1        79G   28G   48G  <span class="gold">37%</span> /','');
  if(h.id===0)lines.push(prompt('git status -sb',folder),'## <span class="green">main</span>...<span class="red">origin/main</span>','');
  lines.push(prompt('<span class="cursor"></span>',folder));
  $('#output').innerHTML='<pre>'+lines.join('\n')+'</pre>';
  $('#status').innerHTML=btn('trust',icon('ShieldCheck')+'Ключ сервера проверен','')+
    '<span class="push">SSH</span><span>UTF-8</span><span class="mono" id="size"></span>';
  applyAppearance();
  $('#output').scrollTop=$('#output').scrollHeight;
}
function measure(){
  if(!active||locked)return;
  const el=$('#output'),pre=$('#output pre'),s=getComputedStyle(el),f=getComputedStyle(pre);
  const x=el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight);
  const y=el.clientHeight-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom);
  $('#size').textContent=Math.floor(x/(parseFloat(f.fontSize)*.55))+' × '+Math.floor(y/parseFloat(f.lineHeight));
}
function render(){
  $('#locked').hidden=!locked;
  $('header').hidden=locked;
  $('#catalog').hidden=!!active||locked;
  $('#terminal').hidden=!active||locked;
  if(!active||locked)setDrawer(false);
  if(locked)return;
  header();
  if(active)terminal();else catalog();
}
function enter(id,fresh=false){
  let t=online(id);
  if(!t||fresh){
    t={id:++serial,host:id};sessions.push(t);
  }
  selected=id;active=t.id;render();
}
function closeSession(id){
  sessions=sessions.filter(t=>t.id!==id);
  if(active===id)active=0;
  render();
}

function show(kind,id=selected){
  modal.classList.remove('look-modal');
  // Примеры отпечатков вымышлены, не вычисляются и не сохраняются.
  const h=hosts[id],p=profiles[h.p],dest=h.name+' · '+h.ip+':22';
  const example=n=>'SHA256:'+['V2nF8TW73y6bKMmz75u6KfnjM','tRwV2n74WgZy4vb9F5c6FSBz9'][n]+'3YxSMLu'+id+'apD7Q6eWmLo';
  const fp=(title,n)=>`<small>${title} · ED25519</small><code class="finger">${example(n)}</code>`;
  const back=btn('dismiss','Закрыть'),mismatch=btn('mismatch','Показать смену ключа'),trust=btn('trust','Показать отпечаток');
  const help='<p class="hint">Макет с вымышленными данными. Сетевых подключений нет.</p>';
  const items={
    profiles:['Профили входа','UserRound','Профиль можно назначить группе или отдельному серверу.',
      profiles.slice(0,3).map(([name,user,key],n)=>block('UserRound',name,`${user} · ${key} · ${hosts.filter(x=>x.p===n).length} серв.`)).join(''),btn('keys','Ключи')+back],
    keys:['Ключи','KeyRound','В карточках отображаются только названия и типы ключей.',
      profiles.slice(0,3).map(([name,user,key])=>block('FileKey',key,'ED25519 · '+name)).join(''),back],
    preferences:['Настройки','Settings','Тема интерфейса',
      '<div class="options">'+Object.keys(themes).map(themeButton).join('')+'</div>'+
      btn('toggle-look',glyph('Palette')+`<span>Оформление терминала<small>${palettes[look().palette]} · ${look().size} px</small></span>`+icon('ChevronRight','push'),'modal-block')+
      block('LockKeyhole','При блокировке','Закрыть соединения и хранилище'),btn('security','Безопасность')+back],
    security:['Безопасность SSH','Shield','Посмотри, как клиент проверит сервер до отправки учётных данных.',
      block('ShieldCheck','Первое подключение','Сверка отпечатка через доверенный канал')+
      block('ShieldAlert','Изменённый ключ','Остановка до аутентификации','red')+
      block('LockKeyhole','Блокировка','Завершение всех активных сессий'),btn('first','Первый вход')+mismatch],
    first:['Новый сервер','ShieldQuestion','Сверь отпечаток с тем, что показывает консоль провайдера. Пока ключ не подтверждён, данные для входа не отправляются.',
      block('Server','cache-01','192.0.2.84:22')+'<br>'+fp('Предъявленный ключ',1),
      btn('dismiss','Отмена')+btn('accepted','Отпечаток совпадает','primary'),'gold'],
    accepted:['Отпечаток подтверждён','ShieldCheck','Так завершится проверка при первом входе. В макете доверие и данные не сохраняются.',
      block('Server','cache-01','192.0.2.84:22'),back,'ok'],
    trust:['Ключ сервера','ShieldCheck',dest,fp('Сохранённый ключ',0)+
      '<p>При следующем входе клиент сравнит ключ сервера с сохранённым до аутентификации.</p>',mismatch+back,'ok'],
    mismatch:['Ключ сервера изменился','ShieldAlert',dest,
      '<div class="alert">Подключение остановлено до входа. Пароль и подпись не отправлены.</div>'+
      '<div class="blocked">'+fp('Сохранённый ключ',0)+fp('Полученный ключ',1)+'</div>'+
      '<p>Возможна подмена сервера или его переустановка. Сверь новый отпечаток через консоль провайдера или с администратором по независимому каналу.</p>',
      btn('dismiss','Закрыть','primary'),'red'],
    edit:['Параметры сервера','Pencil','Предпросмотр карточки. Изменения отключены.',
      block(h.icon,h.name,h.ip+':22 · '+groups[h.g],h.tone)+block('UserRound',p[0],p[1]+' · '+p[2]),trust+back],
    add:['Добавить сервер','Server','Так будет выглядеть первое подключение к новой машине.',
      block('Server','cache-01','192.0.2.84:22 · STAGE','purple')+block('UserRound','Разработка','Профиль из группы STAGE'),
      btn('dismiss','Отмена')+btn('first','Проверить ключ','primary')],
    actions:['Сеанс SSH','Terminal',dest,block('UserRound',p[1],p[0]),trust+btn('end','Закрыть сессию','primary')]
  };
  const [title,i,desc,body,buttons,c]=items[kind];
  modal.innerHTML=`<div class="top ${c||''}">${icon(i)}<h2 id="modal-heading">${title}</h2>${ib('X','dismiss','Закрыть')}</div><p>${desc}</p>${body}${help}<div class="modal-actions">${buttons}</div>`;
  theme(document.documentElement.dataset.theme);
  if(!modal.open)modal.showModal();
  modal.querySelector('button').focus({preventScroll:true});
  modal.scrollTop=0;
}
function find(){
  if(locked)return;
  active=0;filter=-1;starred=false;render();
  $('#find').focus();$('#find').select();
}
function reset(){
  $('#find').value='';filter=-1;starred=false;
}
function act(action){
  const [op,n]=action.split(':'),id=Number(n);
  if(locked&&op!=='unlock')return;
  switch(op){
    case 'dismiss':modal.close();break;
    case 'home':active=0;reset();render();break;
    case 'find':find();break;
    case 'filter':reset();filter=id;catalog();break;
    case 'fold':folded=!folded;catalog();break;
    case 'favs':starred=!starred;catalog();break;
    case 'star':stars.has(id)?stars.delete(id):stars.add(id);catalog();break;
    case 'select':
      selected=id;
      for(const row of document.querySelectorAll('.entry'))row.classList.toggle('selected',row.dataset.do===action);
      details();break;
    case 'tab':active=id;selected=sessions.find(t=>t.id===id).host;render();break;
    case 'connect':case 'new':enter(selected,op==='new');break;
    case 'go':enter(id);break;
    case 'close':closeSession(id);break;
    case 'end':modal.close();closeSession(active);break;
    case 'sidebar':
      if(!$('#appearance').hidden&&$('#tree').offsetWidth===0){
        setDrawer(false);$('#terminal').classList.remove('wide');
      }else $('#terminal').classList.toggle('wide');
      measure();break;
    case 'toggle-look':
      if(modal.open&&active&&!$('#appearance').hidden){modal.close();break}
      toggleLook();break;
    case 'scope':{
      const tab=currentSession();
      if(tab.appearance)delete tab.appearance;else tab.appearance={...defaults};
      applyAppearance();break;
    }
    case 'font-up':case 'font-down':changeAppearance({size:look().size+(op==='font-up'?1:-1)});break;
    case 'reset-look':changeAppearance(currentSession()?.appearance?defaults:standard);break;
    case 'palette':changeAppearance({palette:n});break;
    case 'lock':
      sessions=[];active=0;locked=true;reset();
      $('#output').replaceChildren();render();$('#locked button').focus();break;
    case 'unlock':locked=false;render();break;
    default:show(op);
  }
}
document.addEventListener('click',e=>{
  if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close();return}
  const choice=e.target.closest('[data-theme-choice]');
  if(choice){theme(choice.dataset.themeChoice);return}
  const el=e.target.closest('[data-do]');
  if(el)act(el.dataset.do);
});
document.addEventListener('dblclick',e=>{
  if(!active&&!modal.open&&!locked&&e.target.closest('[data-do^="select:"]'))enter(selected);
});
$('#find').addEventListener('input',catalog);
document.addEventListener('keydown',e=>{
  if(!locked&&(modal.open?modal.classList.contains('look-modal'):active)){
    if(e.ctrlKey&&!e.altKey&&!e.metaKey){
      const keys={Equal:1,NumpadAdd:1,Minus:-1,NumpadSubtract:-1,Digit0:0,Numpad0:0};
      if(Object.hasOwn(keys,e.code)){
        e.preventDefault();
        changeAppearance({size:keys[e.code]===0?standard.size:look().size+keys[e.code]});return;
      }
    }
    if(!modal.open&&e.key==='Escape'&&!$('#appearance').hidden){e.preventDefault();toggleLook();return}
  }
  if(modal.open||locked)return;
  if(e.ctrlKey&&e.shiftKey&&e.code==='KeyP'){e.preventDefault();find();return}
  if(e.key==='Escape'&&!active){reset();catalog();return}
  if(e.key==='Enter'&&!active&&e.target===$('#find')&&$('.entry')){e.preventDefault();enter(selected,e.shiftKey)}
});
window.addEventListener('resize',measure);
const query=new URLSearchParams(location.search);
theme(query.get('theme')||'dark');
if(query.get('view')==='session')active=1;
render();
if(query.get('view')==='mismatch')show('mismatch');
