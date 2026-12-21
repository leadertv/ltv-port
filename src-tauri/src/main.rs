#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod files;
mod moba;
mod services;
mod session;
mod update;
mod vault;
#[cfg(windows)]
mod windows;
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use serde_json::{Value, json};
use session::{Input, Session};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{Emitter, Manager, ipc::Channel};
use vault::{Book, Host, Vault};
type Res<T> = Result<T, String>;
const MAX_SESSIONS: usize = 40;
fn uid() -> String {
    uuid::Uuid::new_v4().to_string()
}
#[derive(Default)]
pub struct Core {
    path: PathBuf,
    vault: Mutex<Option<Vault>>,
    links: Mutex<HashMap<String, Arc<Session>>>,
    epoch: AtomicU64,
    deadline: AtomicU64,
}
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
impl Core {
    fn active(&self, minutes: Option<u64>) {
        let interval = minutes
            .filter(|m| matches!(m, 5 | 15 | 30 | 60))
            .unwrap_or(15);
        self.deadline.store(now() + 60 * interval, Ordering::SeqCst);
    }
    pub fn with<T>(&self, f: impl FnOnce(&mut Vault) -> Res<T>) -> Res<T> {
        let mut guard = self.vault.lock().map_err(|_| "Хранилище недоступно")?;
        f(guard.as_mut().ok_or("Хранилище закрыто")?)
    }
    fn lock(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        let mut guard = self.vault.lock().unwrap();
        self.deadline.store(0, Ordering::SeqCst);
        for (_, s) in self.links.lock().unwrap().drain() {
            s.cancel.cancel();
        }
        guard.take();
    }
    fn get(&self, id: &str) -> Res<Arc<Session>> {
        self.links
            .lock()
            .unwrap()
            .get(id)
            .filter(|s| !s.cancel.is_cancelled())
            .cloned()
            .ok_or("Сеанс уже закрыт".into())
    }
    fn register(&self, id: &str, session: &Arc<Session>, epoch: u64) -> Res<()> {
        let mut links = self.links.lock().unwrap();
        if links.contains_key(id) || epoch != self.epoch.load(Ordering::SeqCst) {
            return Err("Вход отменён".into());
        }
        if links.values().filter(|s| !s.cancel.is_cancelled()).count() >= MAX_SESSIONS {
            return Err(format!(
                "Лимит активных сеансов — {MAX_SESSIONS}. Закрой один из них"
            ));
        }
        links.insert(id.to_owned(), session.clone());
        Ok(())
    }
    fn close_sessions(&self, ids: &[String]) {
        // Cancel only the tabs the user selected. The session tasks own final cleanup.
        let links = self.links.lock().unwrap();
        for id in ids {
            if let Some(s) = links.get(id) {
                s.cancel.cancel();
            }
        }
    }
    fn idle(&self) -> Res<()> {
        if !self.links.lock().unwrap().is_empty() {
            return Err("Сначала закрой SSH-вкладки".into());
        }
        Ok(())
    }
}
type State<'a> = tauri::State<'a, Arc<Core>>;
fn text(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").into()
}
fn take(v: &mut Value, k: &str) -> String {
    match v[k].take() {
        Value::String(s) => s,
        _ => String::new(),
    }
}
#[tauri::command]
async fn control(
    op: String,
    mut args: Value,
    state: State<'_>,
    window: tauri::WebviewWindow,
) -> Res<Value> {
    let core = state.inner().clone();
    if op == "closeSessions" {
        let ids: Vec<String> =
            serde_json::from_value(args["ids"].take()).map_err(|_| "Проверь список вкладок")?;
        core.close_sessions(&ids);
        return Ok(Value::Null);
    }
    if op == "checkUpdate" && cfg!(test) {
        return Ok(json!({"current":env!("CARGO_PKG_VERSION"),"next":null}));
    }
    if op == "quit" {
        core.lock();
        window.destroy().map_err(|_| "Не удалось закрыть окно")?;
        return Ok(Value::Null);
    }
    if op == "agent" {
        core.with(|_| Ok(()))?;
        return tokio::time::timeout(std::time::Duration::from_secs(8), session::identities())
            .await
            .map_err(|_| "Агент не ответил")?;
    }
    let epoch = core.epoch.load(Ordering::SeqCst);
    tokio::task::spawn_blocking(move || {
        match op.as_str() {
            "status" => return Ok(json!({"exists":core.path.exists(),"maxSessions":MAX_SESSIONS})),
            "lock" => {
                core.lock();
                return Ok(Value::Null);
            }
            "activity" => {
                return core.with(|_| {
                    core.active(args["minutes"].as_u64());
                    Ok(Value::Null)
                });
            }
            "unlock" | "create" => {
                let mut guard = core.vault.lock().unwrap();
                if guard.is_some() {
                    return Err("Хранилище уже открыто".into());
                }
                let v = Vault::open(
                    core.path.clone(),
                    vault::password(take(&mut args, "password"))?,
                    op == "create",
                )?;
                if epoch != core.epoch.load(Ordering::SeqCst) {
                    return Err("Отмена входа".into());
                }
                let view = v.data.view();
                *guard = Some(v);
                core.active(args["minutes"].as_u64());
                return Ok(view);
            }
            "boosty" | "site" | "releases" => {
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    std::process::Command::new("explorer.exe")
                        .arg(match op.as_str() {
                            "site" => "https://leadertv.ru/",
                            "releases" => "https://github.com/leadertv/ltv-port/releases",
                            _ => "https://boosty.to/leadertv",
                        })
                        .creation_flags(0x08000000)
                        .spawn()
                        .map_err(|_| "Не удалось открыть сайт")?;
                }
                return Ok(Value::Null);
            }
            _ => (),
        }
        core.with(|_| Ok(()))?;
        let check = || {
            if core.epoch.load(Ordering::SeqCst) == epoch {
                Ok(())
            } else {
                Err("Операция отменена".to_string())
            }
        };
        match op.as_str() {
            "checkUpdate" => return update::check(args["betas"] == true),
            "installUpdate" => {
                update::install(&core, epoch, &text(&args, "version"), args["betas"] == true)?;
                window.app_handle().exit(0);
                return Ok(Value::Null);
            }
            "backup" | "restore" | "push" | "pull" | "import" => {
                return files::handle(&core, op, args, epoch);
            }
            "key" => {
                let source = if args["generate"] == true {
                    None
                } else {
                    let path = rfd::FileDialog::new()
                        .set_title("Импорт приватного ключа")
                        .pick_file()
                        .ok_or("Отменено")?;
                    Some(
                        String::from_utf8(vault::read(&path, 1024 * 1024)?)
                            .map_err(|_| "Ожидается текстовый ключ OpenSSH или PEM")?,
                    )
                };
                core.with(|v| {
                    check()?;
                    v.change(|d| {
                        d.add_key(
                            text(&args, "name"),
                            source,
                            take(&mut args, "pass"),
                            args["remember"] == true,
                        )
                    })
                })?;
            }
            "save" => {
                let book: Book = serde_json::from_value(args["book"].take())
                    .map_err(|_| "Некорректный каталог")?;
                let pw = args["password"]
                    .is_string()
                    .then(|| (text(&args, "profile"), take(&mut args, "password")));
                core.with(|v| {
                    check()?;
                    if args["revision"].as_u64() != Some(v.data.revision) {
                        return Err("Каталог изменился. Открой карточку заново".into());
                    }
                    v.change(|d| d.update(book, pw))
                })?;
            }
            "deleteKey" => core.with(|v| {
                v.change(|d| {
                    check()?;
                    let id = text(&args, "id");
                    d.keys.retain(|k| k.id != id);
                    d.material.remove(&id);
                    Ok(())
                })
            })?,
            "forget" => {
                core.idle()?;
                core.with(|v| {
                    check()?;
                    core.idle()?;
                    let pin = text(&args, "endpoint");
                    let pass = vault::password(take(&mut args, "password"))?;
                    vault::unseal(&vault::read(&v.path, 32 * 1024 * 1024)?, pass)?;
                    v.change(|d| {
                        d.pins.remove(&pin);
                        Ok(())
                    })
                })?;
            }
            "view" => (),
            _ => return Err("Неизвестная операция".into()),
        }
        check()?;
        core.with(|v| Ok(v.data.view()))
    })
    .await
    .map_err(|_| "Операция прервана")?
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Destination {
    host: String,
    quick: Option<Host>,
    login: String,
    cols: u32,
    rows: u32,
    revision: u64,
}
#[tauri::command]
async fn connect(
    id: String,
    destination: Destination,
    events: Channel<Value>,
    state: State<'_>,
) -> Res<()> {
    let Destination {
        host,
        quick,
        login,
        cols,
        rows,
        revision,
    } = destination;
    if uuid::Uuid::parse_str(&id).is_err() {
        return Err("Неверный ID".into());
    }
    let core = state.inner().clone();
    let epoch = core.epoch.load(Ordering::SeqCst);
    let (s, rx) = Session::new(Arc::new(move |event| events.send(event).is_ok()));
    let route = core.with(|v| {
        if revision != v.data.revision {
            return Err("Каталог изменился. Повтори вход".into());
        }
        let route = session::route(&v.data, &host, quick, login)?;
        core.register(&id, &s, epoch)?;
        Ok(route)
    })?;
    tokio::spawn(async move {
        let run = session::start(
            core.clone(),
            s.clone(),
            rx,
            route,
            cols.clamp(2, 1000),
            rows.clamp(1, 500),
        );
        let result = tokio::select! {biased;_=s.cancel.cancelled()=>Ok(()),r=run=>r};
        s.inform(json!({"type":"closed","reason":result.err().unwrap_or_else(||"Сеанс завершён".into())}));
        s.cancel.cancel();
        s.conn.lock().unwrap().take();
        let mut links = core.links.lock().unwrap();
        if links.get(&id).is_some_and(|c| Arc::ptr_eq(&s, c)) {
            links.remove(&id);
        }
    });
    Ok(())
}
#[tauri::command]
async fn stream(id: String, op: String, mut args: Value, state: State<'_>) -> Res<Value> {
    let s = state.get(&id)?;
    let msg = match op.as_str() {
        "close" => {
            s.cancel.cancel();
            return Ok(Value::Null);
        }
        "answer" => {
            s.answer(
                &text(&args, "nonce"),
                serde_json::from_value(args["reply"].take()).map_err(|_| "Ошибка ответа")?,
            )?;
            return Ok(Value::Null);
        }
        "ack" => {
            s.ack(args["n"].as_u64().unwrap_or_default() as usize);
            return Ok(Value::Null);
        }
        "resize" => Input::Size(
            args["cols"].as_u64().unwrap_or(80).clamp(2, 1000) as u32,
            args["rows"].as_u64().unwrap_or(24).clamp(1, 500) as u32,
        ),
        "data" => {
            let data = args["data"].as_str().ok_or("Нет ввода")?;
            if data.len() > 131072 {
                return Err("Слишком большой ввод".into());
            }
            Input::Bytes(B64.decode(data).map_err(|_| "Ошибка ввода")?)
        }
        _ => {
            return tokio::select! {biased;_=s.cancel.cancelled()=>Err("Сессия закрыта".into()),result=services::run(s.clone(),op,args)=>result};
        }
    };
    s.tx.send(msg).await.map_err(|_| "Сеанс уже закрыт")?;
    Ok(Value::Null)
}
fn navigation() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("local-pages")
        .on_navigation(|_, url| {
            matches!(
                (url.scheme(), url.host_str()),
                ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
            ) && url.port().is_none()
        })
        .build()
}
fn main() {
    let Some(dir) = dirs::data_local_dir().map(|p| p.join("LTV Port")) else {
        return;
    };
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let _guard = match std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("app.lock"))
    {
        Ok(f)
            if f.try_lock().is_ok()
                || (std::env::args_os()
                    .nth(1)
                    .is_some_and(|s| s == "--updated-wait")
                    && (0..100).any(|_| {
                        std::thread::sleep(std::time::Duration::from_millis(100));
                        f.try_lock().is_ok()
                    })) =>
        {
            f
        }
        _ => {
            rfd::MessageDialog::new()
                .set_title("LTV Port")
                .set_description("Другой экземпляр уже работает или папка недоступна.")
                .show();
            return;
        }
    };
    let core = Arc::new(Core {
        path: dir.join("vault.age"),
        ..Default::default()
    });
    tauri::Builder::default()
        .plugin(navigation())
        .manage(core.clone())
        .setup(move |app| {
            let window = app.get_webview_window("main").unwrap();
            #[cfg(windows)]
            windows::watch(&window, core.clone())?;
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    let until = core.deadline.load(Ordering::SeqCst);
                    if until != 0 && now() >= until {
                        core.lock();
                        let _ = window.emit("locked", ());
                    }
                }
            });
            Ok(())
        })
        .on_page_load(|w, p| {
            if matches!(p.event(), tauri::webview::PageLoadEvent::Started) {
                w.state::<Arc<Core>>().lock()
            }
        })
        .on_window_event(|w, e| {
            let core = w.state::<Arc<Core>>();
            match e {
                tauri::WindowEvent::CloseRequested { api, .. } if core.idle().is_err() => {
                    if w.emit("closing", ()).is_ok() {
                        api.prevent_close()
                    }
                }
                tauri::WindowEvent::Destroyed => core.lock(),
                _ => (),
            }
        })
        .invoke_handler(tauri::generate_handler![control, connect, stream])
        .run(tauri::generate_context!())
        .expect("LTV Port");
}
#[cfg(test)]
mod checks;
