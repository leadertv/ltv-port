use crate::{
    Core, Res, uid,
    vault::{Host, Pin, Profile, Secret},
};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use russh::{
    ChannelMsg,
    client::{self, AuthResult, KeyboardInteractiveAuthResponse as Kbd},
    keys::{
        HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, agent::client::AgentClient,
        decode_secret_key,
    },
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
    time::Duration,
};
use tokio::{
    sync::{Semaphore, mpsc, oneshot},
    time::timeout,
};
use tokio_util::sync::CancellationToken;

type Connection = client::Handle<Verify>;
type Sink = Arc<dyn Fn(Value) -> bool + Send + Sync>;
type Answer = Option<Vec<String>>;
pub enum Input {
    Bytes(Vec<u8>),
    Size(u32, u32),
}
pub struct Session {
    pub cancel: CancellationToken,
    pub tx: mpsc::Sender<Input>,
    sink: Sink,
    requests: Mutex<HashMap<String, oneshot::Sender<Answer>>>,
    pub conn: Mutex<Option<Arc<Connection>>>,
    pub tunnels: Mutex<HashMap<u16, CancellationToken>>,
    window: Semaphore,
}
const WINDOW: usize = 256 * 1024;
impl Session {
    pub fn new(sink: Sink) -> (Arc<Self>, mpsc::Receiver<Input>) {
        let (tx, rx) = mpsc::channel(128);
        (
            Arc::new(Self {
                cancel: CancellationToken::new(),
                tx,
                sink,
                requests: Mutex::default(),
                conn: Mutex::default(),
                tunnels: Mutex::default(),
                window: Semaphore::new(WINDOW),
            }),
            rx,
        )
    }
    pub fn ack(&self, n: usize) {
        if n > 0 && n <= WINDOW.saturating_sub(self.window.available_permits()) {
            self.window.add_permits(n)
        }
    }
    pub fn answer(&self, nonce: &str, reply: Answer) -> Res<()> {
        self.requests
            .lock()
            .unwrap()
            .remove(nonce)
            .ok_or("Запрос уже закрыт")?
            .send(reply)
            .map_err(|_| "Время ожидания истекло".into())
    }
    pub fn inform(&self, e: Value) {
        if !self.cancel.is_cancelled() && !(self.sink)(e) {
            self.cancel.cancel()
        }
    }
    async fn ask(&self, mut payload: Value) -> Res<Vec<String>> {
        let nonce = uid();
        let (tx, rx) = oneshot::channel();
        payload["nonce"] = json!(nonce);
        self.requests.lock().unwrap().insert(nonce.clone(), tx);
        self.inform(payload);
        let reply = tokio::select! {_=self.cancel.cancelled()=>None,result=timeout(Duration::from_secs(120),rx)=>result.ok().and_then(Result::ok).flatten()};
        self.requests.lock().unwrap().remove(&nonce);
        reply.ok_or("Вход отменён или время истекло".into())
    }
    async fn password(&self, endpoint: &str, title: &str) -> Res<String> {
        self.ask(json!({"type":"prompt","endpoint":endpoint,"title":title,"fields":[{"prompt":title,"echo":false}]})).await?.into_iter().next().ok_or("Отмена".into())
    }
    pub fn connection(&self) -> Res<Arc<Connection>> {
        self.conn
            .lock()
            .unwrap()
            .clone()
            .ok_or("Соединение закрыто".into())
    }
}
pub struct Verify {
    core: Weak<Core>,
    session: Weak<Session>,
    endpoint: String,
    profile: String,
    accepted: Option<String>,
}
impl client::Handler for Verify {
    type Error = russh::Error;
    async fn check_server_key(
        &mut self,
        server: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let (Some(core), Some(s)) = (self.core.upgrade(), self.session.upgrade()) else {
            return Ok(false);
        };
        if s.cancel.is_cancelled() {
            return Ok(false);
        }
        let PublicKeyOrCertificate::PublicKey { key, .. } = server else {
            return Ok(false);
        };
        let Ok(public) = key.to_openssh() else {
            return Ok(false);
        };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let endpoint = self.endpoint.clone();
        let stored = core
            .with(|v| Ok(v.data.pins.get(&endpoint).cloned()))
            .ok()
            .flatten();
        if let Some(old) = stored {
            if old.public != public || self.accepted.as_ref().is_some_and(|p| p != &public) {
                s.inform(json!({"type":"mismatch","endpoint":endpoint,"old":old.fingerprint,"fingerprint":fingerprint}));
                return Ok(false);
            }
        } else {
            if self.accepted.is_some() {
                return Ok(false);
            }
            let prompt = json!({"type":"trust","endpoint":endpoint,"algorithm":key.algorithm().to_string(),"fingerprint":fingerprint,"profile":self.profile});
            if !matches!(s.ask(prompt).await,Ok(a) if a.first().map(String::as_str)==Some("trust"))
            {
                return Ok(false);
            }
            let pin = Pin {
                public: public.clone(),
                fingerprint: fingerprint.clone(),
            };
            let waiter = s.clone();
            let ep = endpoint.clone();
            let stored = tokio::task::spawn_blocking(move || {
                core.with(|v| {
                    if waiter.cancel.is_cancelled() {
                        return Err("Отмена".into());
                    }
                    if let Some(old) = v.data.pins.get(&ep) {
                        return if old.public == pin.public {
                            Ok(())
                        } else {
                            Err("Ключ изменился".into())
                        };
                    }
                    v.change(|d| {
                        d.pins.insert(ep, pin);
                        Ok(())
                    })
                })
            })
            .await;
            if !matches!(stored, Ok(Ok(()))) {
                return Ok(false);
            }
            s.inform(json!({"type":"refresh"}));
        }
        self.accepted = Some(public);
        s.inform(json!({"type":"verified","endpoint":endpoint,"fingerprint":fingerprint}));
        Ok(!s.cancel.is_cancelled())
    }
}
#[cfg(windows)]
async fn agent() -> Res<AgentClient<tokio::net::windows::named_pipe::NamedPipeClient>> {
    AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent")
        .await
        .map_err(|_| "Служба OpenSSH Agent недоступна".into())
}
#[cfg(unix)]
async fn agent() -> Res<AgentClient<tokio::net::UnixStream>> {
    AgentClient::connect_uds(std::env::var("SSH_AUTH_SOCK").map_err(|_| "SSH_AUTH_SOCK")?)
        .await
        .map_err(|_| "SSH Agent недоступен".into())
}
pub async fn identities() -> Res<Value> {
    let mut client = agent().await?;
    let keys = client
        .request_identities()
        .await
        .map_err(|_| "Не удалось получить открытые ключи агента")?;
    Ok(json!(
        keys.iter()
            .map(|k| k.public_key().fingerprint(HashAlg::Sha256).to_string())
            .collect::<Vec<_>>()
    ))
}

async fn interactive(conn: &mut Connection, user: &str, s: &Session, ep: &str) -> Res<()> {
    let mut result = conn
        .authenticate_keyboard_interactive_start(user, None)
        .await
        .map_err(|_| "Интерактивный вход недоступен")?;
    for _ in 0..8 {
        match result {
            Kbd::Success => return Ok(()),
            Kbd::Failure { .. } => break,
            Kbd::InfoRequest { prompts, .. } => {
                if prompts.len() > 8 {
                    return Err("Слишком много запросов".into());
                }
                let fields=prompts.iter().map(|p|json!({"prompt":p.prompt.chars().take(240).collect::<String>(),"echo":p.echo})).collect::<Vec<_>>();
                let values = if fields.is_empty() {
                    vec![]
                } else {
                    s.ask(json!({"type":"prompt","endpoint":ep,"title":"Запрос от сервера","fields":fields})).await?
                };
                if values.len() != prompts.len() {
                    break;
                }
                result = conn
                    .authenticate_keyboard_interactive_respond(values)
                    .await
                    .map_err(|_| "Ошибка второго фактора")?;
            }
        }
    }
    Err("Интерактивный вход отклонён".into())
}
// The only prompt allowed to persist a credential is generated here, after host verification.
// Interactive challenges and key passphrases have a separate, non-persistent path.
fn binding(data: &crate::vault::Data, h: &Host, p: &Profile) -> Res<()> {
    if h.id.is_empty() {
        return Ok(());
    }
    let current = data.host(&h.id)?;
    let same = match data.profile(current)? {
        Some(now) => now == p,
        None => p.id.is_empty() && p.method == "ask",
    };
    if current.endpoint() != h.endpoint() || current.jump != h.jump || !same {
        return Err("Настройки изменились. Подключись заново".into());
    }
    Ok(())
}

struct Choice {
    login: Profile,
    password: Secret,
    remember: bool,
}
async fn choose(
    s: &Session,
    h: &Host,
    p: &Profile,
    failed: Option<&str>,
    password_ok: bool,
    key_ok: bool,
    remember: bool,
) -> Res<Choice> {
    let mut reply = s
        .ask(json!({
            "type":"credentials","endpoint":h.endpoint(),"hostName":h.name,"user":p.user,
            "rejected":failed,"passwordAllowed":password_ok,"keyAllowed":key_ok, "remember":remember
        }))
        .await?;
    let user = if p.user.is_empty() {
        reply.pop().ok_or("Укажи пользователя")?
    } else {
        p.user.clone()
    };
    let [method, value, save]: [String; 3] = reply.try_into().map_err(|_| "Некорректный ответ")?;
    let mut choice = Choice {
        login: Profile {
            id: h.id.clone(),
            name: "Этот сервер".into(),
            user,
            method,
            key: String::new(),
            mfa: p.mfa,
        },
        password: Secret::default(),
        remember: save == "remember",
    };
    choice.login.check_user()?;
    match choice.login.method.as_str() {
        "password" if password_ok && !value.is_empty() => choice.password.value = value,
        "key" if key_ok && !value.is_empty() => choice.login.key = value,
        _ => return Err("Проверь пароль или выбранный ключ".into()),
    }
    Ok(choice)
}

async fn remember_login(
    core: &Arc<Core>,
    s: &Arc<Session>,
    h: &Host,
    p: &Profile,
    choice: Choice,
    old: Secret,
) {
    let endpoint = h.endpoint();
    let (core, waiter, h, p) = (core.clone(), s.clone(), h.clone(), p.clone());
    let saved = tokio::task::spawn_blocking(move || {
        core.with(|v| {
            if waiter.cancel.is_cancelled() || h.id.is_empty() {
                return Err("Отмена".into());
            }
            binding(&v.data, &h, &p)?;
            if p.method == "password"
                && v.data
                    .passwords
                    .get(&p.id)
                    .is_none_or(|x| x.value != old.value)
            {
                return Err("Сохранённый пароль уже изменён".into());
            }
            v.change(|d| {
                let host = d
                    .book
                    .hosts
                    .iter_mut()
                    .find(|x| x.id == h.id)
                    .ok_or("Сервер удалён")?;
                // A group or imported profile may be shared. Only this record gets an override.
                host.profile.clear();
                if choice.login.method == "password" {
                    d.passwords.insert(h.id.clone(), choice.password);
                } else {
                    d.passwords.remove(&h.id);
                }
                host.login = Some(choice.login);
                Ok(())
            })
        })
    })
    .await;
    if matches!(saved, Ok(Ok(()))) {
        s.inform(json!({"type":"refresh"}));
    } else {
        s.inform(json!({"type":"loginNotSaved","endpoint":endpoint}));
    }
}

async fn authenticate(
    core: &Arc<Core>,
    s: &Arc<Session>,
    conn: &mut Connection,
    h: &Host,
    p: &Profile,
) -> Res<()> {
    let ep = h.endpoint();
    let original = core.with(|v| {
        binding(&v.data, h, p)?;
        if p.method == "password" {
            v.data
                .passwords
                .get(&p.id)
                .cloned()
                .ok_or("Пароль недоступен".into())
        } else {
            Ok(Secret::default())
        }
    })?;
    if p.method == "interactive" {
        return interactive(conn, &p.user, s, &ep).await;
    }
    let saved = !h.id.is_empty();
    let mut selected = p.clone();
    let mut remember = true;
    let mut failed = None;
    let (mut password_ok, mut key_ok) = (true, true);
    for attempt in 0..3 {
        let choice = if saved && (p.method == "ask" || failed.is_some()) {
            let choice = choose(s, h, &selected, failed, password_ok, key_ok, remember).await?;
            remember = choice.remember;
            if selected.user.is_empty() {
                selected.user = choice.login.user.clone();
                s.inform(json!({"type":"identified","user":selected.user}));
            }
            choice
        } else {
            let mut password = Secret::default();
            if p.method == "ask" {
                password.value = s.password(&ep, &format!("Пароль для {}", p.user)).await?;
            } else if p.method == "password" {
                password.value = original.value.clone();
            }
            Choice {
                login: p.clone(),
                password,
                remember: false,
            }
        };
        core.with(|v| binding(&v.data, h, p))?;
        if s.cancel.is_cancelled() {
            return Err("Отмена".into());
        }
        let result = match choice.login.method.as_str() {
            "password" | "ask" => conn
                .authenticate_password(&choice.login.user, choice.password.value.clone())
                .await
                .map_err(|_| "Ошибка входа по паролю")?,
            _ => authenticate_key(core, s, conn, &choice.login, &ep).await?,
        };
        match result {
            AuthResult::Success if p.mfa => {
                return Err("Сервер не запросил обязательный второй фактор".into());
            }
            AuthResult::Success => {}
            AuthResult::Failure {
                partial_success: true,
                ..
            } => interactive(conn, &choice.login.user, s, &ep).await?,
            AuthResult::Failure {
                remaining_methods, ..
            } => {
                if !saved || attempt == 2 || p.method == "agent" {
                    break;
                }
                password_ok = remaining_methods.contains(&russh::MethodKind::Password);
                key_ok = remaining_methods.contains(&russh::MethodKind::PublicKey);
                if !password_ok && !key_ok {
                    break;
                }
                failed = Some(if choice.login.method == "password" {
                    "password"
                } else {
                    "key"
                });
                continue;
            }
        }
        if choice.remember && saved {
            remember_login(core, s, h, p, choice, original).await;
        }
        return Ok(());
    }
    Err("Сервер отказал во входе".into())
}

async fn authenticate_key(
    core: &Core,
    s: &Session,
    conn: &mut Connection,
    p: &Profile,
    ep: &str,
) -> Res<AuthResult> {
    let user = p.user.as_str();
    let result = match p.method.as_str() {
        "key" => {
            let mut material: Secret = core.with(|v| {
                v.data
                    .material
                    .get(&p.key)
                    .cloned()
                    .ok_or("Ключ недоступен".into())
            })?;
            let mut k = decode_secret_key(
                &material.value,
                (!material.phrase.is_empty()).then_some(&material.phrase),
            );
            if k.is_err() && material.phrase.is_empty() {
                material.phrase = s.password(ep, "Парольная фраза ключа").await?;
                k = decode_secret_key(&material.value, Some(&material.phrase));
            }
            let k = k.map_err(|_| "Не удалось расшифровать ключ")?;
            drop(material);
            let hash = if k.algorithm().is_rsa() {
                Some(
                    conn.best_supported_rsa_hash()
                        .await
                        .map_err(|_| "Ошибка RSA")?
                        .flatten()
                        .ok_or("Сервер не объявил RSA SHA-2")?,
                )
            } else {
                None
            };
            conn.authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(k), hash))
                .await
                .map_err(|_| "Ошибка входа по ключу")?
        }
        "agent" => {
            let mut a = agent().await?;
            let k = a
                .request_identities()
                .await
                .map_err(|_| "Ошибка агента")?
                .into_iter()
                .map(|x| x.public_key().into_owned())
                .find(|k| k.fingerprint(HashAlg::Sha256).to_string() == p.key)
                .ok_or("В агенте нет выбранного ключа")?;
            let hash = if k.algorithm().is_rsa() {
                Some(
                    conn.best_supported_rsa_hash()
                        .await
                        .map_err(|_| "Ошибка RSA")?
                        .flatten()
                        .ok_or("Нет RSA SHA-2")?,
                )
            } else {
                None
            };
            conn.authenticate_publickey_with(user, k, hash, &mut a)
                .await
                .map_err(|_| "Агент не подтвердил операцию")?
        }
        _ => return Err("Неизвестный метод".into()),
    };
    Ok(result)
}
pub type Route = Vec<(Host, Profile)>;
pub fn route(
    data: &crate::vault::Data,
    id: &str,
    quick: Option<Host>,
    login: String,
) -> Res<Route> {
    let mut h = match quick {
        Some(q) => Host {
            addr: q.addr,
            port: q.port,
            ..Default::default()
        },
        None => data.host(id)?.clone(),
    };
    let mut way = Vec::new();
    loop {
        h.check()?;
        let p = match data.profile(&h)? {
            Some(p) => p.clone(),
            None if way.is_empty() && (!h.id.is_empty() || !login.trim().is_empty()) => Profile {
                user: login.clone(),
                method: "ask".into(),
                ..Default::default()
            },
            None => return Err("Укажи логин или профиль для каждого узла".into()),
        };
        if !p.user.is_empty() || !p.id.is_empty() || h.id.is_empty() {
            p.check_user()?;
        }
        way.push((h.clone(), p));
        if h.jump.is_empty() {
            break;
        }
        h = data.host(&h.jump)?.clone();
    }
    way.reverse();
    Ok(way)
}
pub async fn connect(
    core: &Arc<Core>,
    s: &Arc<Session>,
    route: Route,
) -> Res<Vec<Arc<Connection>>> {
    let mut hops: Vec<Arc<Connection>> = vec![];
    for (h, p) in route {
        let endpoint = h.endpoint();
        let config = Arc::new(client::Config {
            keepalive_interval: Some(Duration::from_secs(20)),
            keepalive_max: 3,
            ..Default::default()
        });
        let handler = Verify {
            core: Arc::downgrade(core),
            session: Arc::downgrade(s),
            endpoint: endpoint.clone(),
            profile: if p.name.is_empty() {
                h.name.clone()
            } else {
                format!("{} · {}", p.user, p.name)
            },
            accepted: None,
        };
        let mut conn = if let Some(prev) = hops.last() {
            let jump = prev
                .channel_open_direct_tcpip(&h.addr, h.port as u32, "127.0.0.1", 0)
                .await
                .map_err(|_| "Переход через SSH запрещён")?;
            client::connect_stream(config, jump.into_stream(), handler).await
        } else {
            let stream = timeout(
                Duration::from_secs(15),
                tokio::net::TcpStream::connect((h.addr.as_str(), h.port)),
            )
            .await
            .map_err(|_| "Истекло время подключения")?
            .map_err(|_| "Проверь адрес, порт и доступность сети")?;
            let _ = stream.set_nodelay(true);
            client::connect_stream(config, stream, handler).await
        }
        .map_err(
            |_| "SSH-соединение не установлено. Проверь ключ сервера и поддержку алгоритмов",
        )?;
        if s.cancel.is_cancelled() {
            return Err("Отмена".into());
        }
        authenticate(core, s, &mut conn, &h, &p).await?;
        hops.push(Arc::new(conn));
    }
    Ok(hops)
}
pub async fn start(
    core: Arc<Core>,
    s: Arc<Session>,
    mut input: mpsc::Receiver<Input>,
    route: Route,
    cols: u32,
    rows: u32,
) -> Res<()> {
    let connections = timeout(Duration::from_secs(300), connect(&core, &s, route))
        .await
        .map_err(|_| "Время входа истекло")??;
    let conn = connections.last().ok_or("Нет соединения")?;
    let mut channel = conn
        .channel_open_session()
        .await
        .map_err(|_| "Не удалось открыть сессию")?;
    channel
        .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
        .await
        .map_err(|_| "Ошибка PTY")?;
    channel
        .request_shell(true)
        .await
        .map_err(|_| "Ошибка запуска оболочки")?;
    let mut successes = 0;
    let handshake = async {
        while let Some(m) = channel.wait().await {
            match m {
                ChannelMsg::Success => {
                    successes += 1;
                    if successes == 2 {
                        return Ok(());
                    }
                }
                ChannelMsg::Failure | ChannelMsg::Close | ChannelMsg::Eof => break,
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    deliver(&s, &data).await?
                }
                _ => (),
            }
        }
        Err::<(), String>("Сервер отказал в PTY или shell".into())
    };
    timeout(Duration::from_secs(20), handshake)
        .await
        .map_err(|_| "Сервер не ответил на запрос оболочки")??;
    *s.conn.lock().unwrap() = Some(conn.clone());
    s.inform(json!({"type":"ready"}));
    let (mut reader, writer) = channel.split();
    let read = async {
        while let Some(m) = reader.wait().await {
            match m {
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    deliver(&s, &data).await?
                }
                ChannelMsg::ExitStatus { exit_status } => {
                    s.inform(json!({"type":"exit","code":exit_status}))
                }
                ChannelMsg::Close | ChannelMsg::Eof => break,
                _ => (),
            }
        }
        Ok::<_, String>(())
    };
    let write = async {
        while let Some(msg) = input.recv().await {
            match msg {
                Input::Bytes(data) => writer.data_bytes(data).await,
                Input::Size(x, y) => writer.window_change(x, y, 0, 0).await,
            }
            .map_err(|_| "Связь с сервером потеряна")?;
        }
        Ok(())
    };
    tokio::select! {result=read=>result,result=write=>result}
}
async fn deliver(s: &Session, data: &[u8]) -> Res<()> {
    for chunk in data.chunks(32768) {
        s.window
            .acquire_many(chunk.len() as u32)
            .await
            .map_err(|_| "Сессия закрыта")?
            .forget();
        s.inform(json!({"type":"data","bytes":B64.encode(chunk)}));
    }
    Ok(())
}
