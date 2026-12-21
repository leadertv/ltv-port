use super::*;
use russh::keys::{HashAlg, PublicKey};
use tokio::time::{Duration, timeout};
use vault::{Data, Pin, Profile, Secret};

fn temporary(data: Data) -> Arc<Core> {
    Arc::new(Core {
        vault: Mutex::new(Some(Vault {
            data,
            pass: uid().into(),
            path: PathBuf::new(),
        })),
        ..Default::default()
    })
}
fn pinned(key: &PublicKey) -> Pin {
    Pin {
        public: key.to_openssh().unwrap(),
        fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
    }
}
fn mailbox() -> (
    Arc<Session>,
    tokio::sync::mpsc::Receiver<Input>,
    tokio::sync::mpsc::UnboundedReceiver<Value>,
) {
    let (tx, events) = tokio::sync::mpsc::unbounded_channel();
    let (s, rx) = Session::new(Arc::new(move |event| tx.send(event).is_ok()));
    (s, rx, events)
}

#[test]
fn session_limit_and_scoped_close() {
    let core = temporary(Data::default());
    let mut ids = Vec::new();
    let mut tokens = Vec::new();
    let epoch = core.epoch.load(Ordering::SeqCst);
    for _ in 0..40 {
        let id = uid();
        let (s, _, _) = mailbox();
        core.register(&id, &s, epoch).unwrap();
        tokens.push(s.cancel.child_token());
        ids.push(id);
    }
    let (fresh, _, _) = mailbox();
    let next = uid();
    assert!(core.register(&next, &fresh, epoch).is_err());
    core.close_sessions(&ids[..1]);
    assert!(tokens[0].is_cancelled());
    assert!(core.get(&ids[0]).is_err());
    assert!(tokens[1..].iter().all(|t| !t.is_cancelled()));
    core.register(&next, &fresh, epoch).unwrap();
    core.close_sessions(&ids);
    assert!(tokens.iter().all(|t| t.is_cancelled()));
    assert!(core.get(&next).is_ok());
    assert!(core.with(|_| Ok(())).is_ok());
    core.lock();
    assert!(core.register(&uid(), &fresh, epoch).is_err());
}

// Explicit opt-in. No file writes, saved trust changes, shell commands or output logging.
#[tokio::test]
#[ignore]
async fn pinned_live_pty() {
    let env = |name| std::env::var(name).expect("Missing live fixture");
    let h = Host {
        id: uid(),
        addr: env("LTV_TEST_HOST"),
        port: 22,
        profile: uid(),
        ..Default::default()
    };
    let p = Profile {
        id: h.profile.clone(),
        user: env("LTV_TEST_USER"),
        key: uid(),
        method: "key".into(),
        ..Default::default()
    };
    let key = PublicKey::from_openssh(&env("LTV_TEST_PIN")).expect("Missing public pin");
    let mut d = Data::default();
    d.pins.insert(h.endpoint(), pinned(&key));
    let mut secret = Secret::default();
    secret.value = std::fs::read_to_string(env("LTV_TEST_IDENTITY")).expect("Identity unavailable");
    d.material.insert(p.key.clone(), secret);
    d.book.profiles.push(p);
    d.book.hosts.push(h.clone());
    let core = temporary(d);
    let (s, rx, mut events) = mailbox();
    let route = core
        .with(|v| session::route(&v.data, &h.id, None, String::new()))
        .unwrap();
    let mut task = tokio::spawn(session::start(core, s.clone(), rx, route, 100, 30));
    let run = async {
        let mut verified = false;
        loop {
            tokio::select! {
            result=&mut task=>panic!("PTY unavailable: {:?}",result.unwrap()),
            value=events.recv()=>{let e=value.unwrap();match e["type"].as_str(){
            Some("verified")=>verified=true,
            Some("ready")=>break,
            Some("data")=>s.ack(B64.decode(e["bytes"].as_str().unwrap()).unwrap().len()),
            _=>panic!("Unexpected authentication event")
            }}}
        }
        assert!(verified);
        s.tx.send(Input::Size(120, 36)).await.unwrap();
        let stats = services::run(s.clone(), "monitor".into(), json!({}))
            .await
            .unwrap();
        assert!(stats[2].as_f64().unwrap() > 0.);
        assert_eq!(stats.as_array().unwrap().len(), 10);
        let listing = services::run(s.clone(), "list".into(), json!({"path":"/tmp"}))
            .await
            .unwrap();
        assert!(listing["files"].is_array());
    };
    timeout(Duration::from_secs(40), run)
        .await
        .expect("Live check timeout");
    task.abort();
    s.cancel.cancel();
    s.conn.lock().unwrap().take();
}
use russh::{
    Channel, ChannelId, Pty,
    keys::{Algorithm, PrivateKey},
    server::{self, Msg, Session as ServerSession},
};
use tokio::net::TcpListener;

#[derive(Default)]
struct Echo {
    auth: Arc<AtomicU64>,
    size: Arc<AtomicU64>,
    expected: Option<String>,
    allow_key: bool,
}
impl server::Handler for Echo {
    type Error = russh::Error;
    async fn channel_open_direct_tcpip(
        &mut self,
        channel: Channel<Msg>,
        host: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: server::ChannelOpenHandle,
        _: &mut ServerSession,
    ) -> Result<(), Self::Error> {
        assert_eq!(host, "example.org");
        assert_eq!(port, 443);
        reply.accept().await;
        tokio::spawn(async move {
            let (mut r, mut w) = tokio::io::split(channel.into_stream());
            let _ = tokio::io::copy(&mut r, &mut w).await;
        });
        Ok(())
    }
    async fn auth_password(
        &mut self,
        _: &str,
        supplied: &str,
    ) -> Result<server::Auth, Self::Error> {
        self.auth.fetch_add(1, Ordering::SeqCst);
        if self.allow_key || self.expected.as_ref().is_some_and(|s| s != supplied) {
            // Like OpenSSH, offer another password attempt after a failed password.
            return Ok(server::Auth::Reject {
                proceed_with_methods: Some(russh::MethodSet::server_supported()),
                partial_success: false,
            });
        }
        Ok(server::Auth::Accept)
    }
    async fn auth_publickey(
        &mut self,
        _: &str,
        _: server::VerifiedPublicKey<'_>,
    ) -> Result<server::Auth, Self::Error> {
        if !self.allow_key {
            return Ok(server::Auth::reject());
        }
        self.auth.fetch_add(1, Ordering::SeqCst);
        Ok(server::Auth::Accept)
    }
    async fn channel_open_session(
        &mut self,
        _: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut ServerSession,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        Ok(())
    }
    async fn pty_request(
        &mut self,
        id: ChannelId,
        _: &str,
        _: u32,
        _: u32,
        _: u32,
        _: u32,
        _: &[(Pty, u32)],
        s: &mut ServerSession,
    ) -> Result<(), Self::Error> {
        s.channel_success(id)
    }
    async fn shell_request(
        &mut self,
        id: ChannelId,
        s: &mut ServerSession,
    ) -> Result<(), Self::Error> {
        s.channel_success(id)
    }
    async fn window_change_request(
        &mut self,
        _: ChannelId,
        x: u32,
        y: u32,
        _: u32,
        _: u32,
        _: &mut ServerSession,
    ) -> Result<(), Self::Error> {
        self.size
            .store(x as u64 * 1000 + y as u64, Ordering::SeqCst);
        Ok(())
    }
    async fn data(
        &mut self,
        id: ChannelId,
        data: &[u8],
        s: &mut ServerSession,
    ) -> Result<(), Self::Error> {
        s.data(id, data.to_vec())
    }
}
fn ephemeral() -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap()
}
async fn fixture(mode: &str) {
    let socket = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let h = Host {
        id: uid(),
        name: "Lab".into(),
        addr: "127.0.0.1".into(),
        port: socket.local_addr().unwrap().port(),
        profile: uid(),
        ..Default::default()
    };
    let p = Profile {
        id: h.profile.clone(),
        name: "Lab user".into(),
        user: "ci".into(),
        method: "password".into(),
        ..Default::default()
    };
    let key = ephemeral();
    let mut d = Data::default();
    let dir = tempfile::tempdir().unwrap();
    if mode == "changed" {
        d.pins
            .insert(h.endpoint(), pinned(ephemeral().public_key()));
    }
    d.passwords.insert(
        p.id.clone(),
        Secret {
            value: uid(),
            phrase: String::new(),
        },
    );
    d.book.profiles.push(p);
    d.book.hosts.push(h.clone());
    let core = temporary(d);
    let (s, rx, mut events) = mailbox();
    core.links.lock().unwrap().insert(uid(), s.clone());
    let route = core
        .with(|v| {
            v.path = dir.path().join("test.age");
            session::route(&v.data, &h.id, None, String::new())
        })
        .unwrap();
    let echo = Echo::default();
    let auth = echo.auth.clone();
    let size = echo.size.clone();
    tokio::spawn(async move {
        let (tcp, _) = socket.accept().await.unwrap();
        let config = server::Config {
            keys: vec![key],
            ..Default::default()
        };
        if let Ok(server) = server::run_stream(Arc::new(config), tcp, echo).await {
            let _ = server.await;
        }
    });
    let driver = tokio::spawn(session::start(core.clone(), s.clone(), rx, route, 90, 25));
    let first = events.recv().await.unwrap();
    assert_eq!(auth.load(Ordering::SeqCst), 0);
    if mode == "changed" {
        assert_eq!(first["type"], "mismatch");
    } else {
        assert_eq!(first["type"], "trust");
        let answer = (mode == "accept").then(|| vec!["trust".into()]);
        assert!(s.answer(&uid(), answer.clone()).is_err());
        s.answer(first["nonce"].as_str().unwrap(), answer).unwrap();
        assert!(s.answer(first["nonce"].as_str().unwrap(), None).is_err());
    }
    if mode != "accept" {
        assert!(driver.await.unwrap().is_err());
        assert_eq!(auth.load(Ordering::SeqCst), 0);
        return;
    }
    for kind in ["refresh", "verified", "ready"] {
        assert_eq!(events.recv().await.unwrap()["type"], kind);
    }
    assert_eq!(auth.load(Ordering::SeqCst), 1);
    s.tx.send(Input::Size(120, 44)).await.unwrap();
    let payload = "Кириллица 🎧\u{3}".repeat(25000).into_bytes();
    let mut got = Vec::new();
    for part in payload.chunks(16384) {
        s.tx.send(Input::Bytes(part.to_vec())).await.unwrap();
    }
    while got.len() < payload.len() {
        let e = events.recv().await.unwrap();
        let part = B64.decode(e["bytes"].as_str().unwrap()).unwrap();
        s.ack(part.len());
        got.extend(part);
    }
    assert!(got == payload);
    assert_eq!(size.load(Ordering::SeqCst), 120044);
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let port = TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    services::run(
        s.clone(),
        "tunnel".into(),
        json!({"local":port,"host":"example.org","port":443}),
    )
    .await
    .unwrap();
    let mut client = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    client.write_all(b"echo").await.unwrap();
    let mut buf = [0; 4];
    client.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf, b"echo");
    services::run(s.clone(), "stopTunnel".into(), json!({"local":port}))
        .await
        .unwrap();
    assert!(s.tunnels.lock().unwrap().is_empty());
    core.lock();
    assert!(s.cancel.is_cancelled());
    assert!(core.idle().is_ok());
    assert!(core.with(|_| Ok(())).is_err());
    driver.abort();
}
#[tokio::test]
async fn mismatch_never_authenticates() {
    timeout(Duration::from_secs(8), fixture("changed"))
        .await
        .unwrap()
}
#[tokio::test]
async fn refusal_never_authenticates() {
    timeout(Duration::from_secs(8), fixture("decline"))
        .await
        .unwrap()
}
#[tokio::test]
async fn pty_resize_pressure_and_lock() {
    timeout(Duration::from_secs(18), fixture("accept"))
        .await
        .unwrap()
}

// These tests use an in-process server with an ephemeral host key. All secrets are random.
async fn login_round(
    core: &Arc<Core>,
    host: &Host,
    listener: &TcpListener,
    key: &PrivateKey,
    accepted: Option<&str>,
    answers: Vec<(&str, &str, &str, &str)>,
) -> (bool, u64) {
    let route = core
        .with(|v| session::route(&v.data, &host.id, None, "demo".into()))
        .unwrap();
    let (s, _input, mut events) = mailbox();
    let echo = Echo {
        expected: accepted.map(str::to_owned),
        allow_key: accepted.is_none(),
        ..Default::default()
    };
    let count = echo.auth.clone();
    let config = server::Config {
        keys: vec![key.clone()],
        auth_rejection_time: Duration::from_millis(5),
        ..Default::default()
    };
    let driver = tokio::spawn({
        let core = core.clone();
        let s = s.clone();
        async move { session::connect(&core, &s, route).await.is_ok() }
    });
    let (tcp, _) = listener.accept().await.unwrap();
    let server = tokio::spawn(async move {
        if let Ok(task) = server::run_stream(Arc::new(config), tcp, echo).await {
            let _ = task.await;
        }
    });
    assert_eq!(events.recv().await.unwrap()["type"], "verified");
    for (reason, method, value, save) in answers {
        let e = timeout(Duration::from_secs(5), events.recv())
            .await
            .expect("Missing login prompt")
            .unwrap();
        assert_eq!(e["type"], "credentials");
        assert_eq!(e["endpoint"], host.endpoint());
        assert_eq!(e["rejected"].as_str().unwrap_or_default(), reason);
        let reply = (!method.is_empty())
            .then(|| vec![method.to_string(), value.to_string(), save.to_string()]);
        s.answer(e["nonce"].as_str().unwrap(), reply).unwrap();
    }
    let result = timeout(Duration::from_secs(8), driver)
        .await
        .expect("Unexpected credential prompt")
        .unwrap();
    server.abort();
    (result, count.load(Ordering::SeqCst))
}
#[tokio::test]
async fn host_login_retry_reopen_and_key() {
    let dir = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let key = ephemeral();
    let profile = Profile {
        id: uid(),
        name: "Imported".into(),
        method: "ask".into(),
        user: "demo".into(),
        ..Default::default()
    };
    let h = Host {
        id: uid(),
        name: "Lab".into(),
        addr: "127.0.0.1".into(),
        port: listener.local_addr().unwrap().port(),
        profile: profile.id.clone(),
        ..Default::default()
    };
    let other = Host {
        id: uid(),
        name: "Other".into(),
        ..h.clone()
    };
    let mut d = Data::default();
    d.add_key("Lab key".into(), None, String::new(), false)
        .unwrap();
    let key_id = d.keys[0].id.clone();
    d.pins.insert(h.endpoint(), pinned(key.public_key()));
    d.book.hosts = vec![h.clone(), other.clone()];
    d.book.profiles.push(profile.clone());
    let core = temporary(d);
    let path = dir.path().join("vault.age");
    let master = core
        .with(|v| {
            v.path = path.clone();
            Ok(v.pass.clone())
        })
        .unwrap();
    let one = uid();
    let two = uid();
    let bad = uid();
    assert_eq!(
        login_round(
            &core,
            &h,
            &listener,
            &key,
            Some(&one),
            vec![("", "password", &one, "remember")]
        )
        .await,
        (true, 1)
    );
    core.lock();
    assert!(Vault::open(path.clone(), uid().into(), false).is_err());
    let v = Vault::open(path.clone(), master.clone(), false).unwrap();
    assert!(v.data.passwords[&h.id].value == one);
    assert!(!v.data.view().to_string().contains(&one));
    assert!(v.data.profile(&other).unwrap().unwrap() == &profile);
    assert!(!v.data.passwords.contains_key(&other.id));
    *core.vault.lock().unwrap() = Some(v);
    assert_eq!(
        login_round(&core, &h, &listener, &key, Some(&one), vec![]).await,
        (true, 1)
    );
    assert_eq!(
        login_round(
            &core,
            &h,
            &listener,
            &key,
            Some(&two),
            vec![
                ("password", "password", &bad, "remember"),
                ("password", "", "", "")
            ]
        )
        .await,
        (false, 2)
    );
    assert_eq!(
        login_round(
            &core,
            &h,
            &listener,
            &key,
            Some(&two),
            vec![("password", "password", &two, "once")]
        )
        .await,
        (true, 2)
    );
    assert!(
        core.with(|v| Ok(v.data.passwords[&h.id].value == one))
            .unwrap()
    );
    assert_eq!(
        login_round(
            &core,
            &h,
            &listener,
            &key,
            Some(&two),
            vec![("password", "password", &two, "remember")]
        )
        .await,
        (true, 2)
    );
    assert_eq!(
        login_round(&core, &h, &listener, &key, Some(&two), vec![]).await,
        (true, 1)
    );
    assert_eq!(
        login_round(
            &core,
            &other,
            &listener,
            &key,
            None,
            vec![("", "key", &key_id, "remember")]
        )
        .await,
        (true, 1)
    );
    assert_eq!(
        login_round(&core, &other, &listener, &key, None, vec![]).await,
        (true, 1)
    );
    let mut v = Vault::open(path, master, false).unwrap();
    assert!(v.data.passwords[&h.id].value == two && !v.data.passwords.contains_key(&other.id));
    assert_eq!(
        v.data.host(&other.id).unwrap().login.as_ref().unwrap().key,
        key_id
    );
    assert_eq!(v.data.book.profiles.len(), 1);
    let mut edited = v.data.book.clone();
    edited.hosts[0].addr = "example.org".into();
    assert!(v.data.update(edited, None).is_err());
    let mut edited = v.data.book.clone();
    edited.hosts[0].login.as_mut().unwrap().user = "other".into();
    assert!(v.data.update(edited, None).is_err());
    let mut edited = v.data.book.clone();
    edited.hosts.remove(0);
    v.data.update(edited, None).unwrap();
    assert!(v.data.passwords.is_empty());
}
#[tokio::test]
async fn no_password_saved_before_required_factor() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let key = ephemeral();
    let id = uid();
    let h = Host {
        id: id.clone(),
        name: "MFA".into(),
        addr: "127.0.0.1".into(),
        port: listener.local_addr().unwrap().port(),
        login: Some(Profile {
            id,
            user: "demo".into(),
            method: "ask".into(),
            mfa: true,
            ..Default::default()
        }),
        ..Default::default()
    };
    let mut d = Data::default();
    d.pins.insert(h.endpoint(), pinned(key.public_key()));
    d.book.hosts.push(h.clone());
    let core = temporary(d);
    let pass = uid();
    assert_eq!(
        login_round(
            &core,
            &h,
            &listener,
            &key,
            Some(&pass),
            vec![("", "password", &pass, "remember")]
        )
        .await,
        (false, 1)
    );
    assert!(core.with(|v| Ok(v.data.passwords.is_empty())).unwrap());
}

#[test]
fn profile_inheritance_and_key_material() {
    let mut d = Data::default();
    let phrase = uid();
    d.add_key("demo".into(), None, phrase.clone(), false)
        .unwrap();
    let k = &d.keys[0];
    let sec = &d.material[&k.id];
    assert!(sec.phrase.is_empty());
    assert!(russh::keys::decode_secret_key(&sec.value, None).is_err());
    assert!(russh::keys::decode_secret_key(&sec.value, Some(&phrase)).is_ok());
    assert!(!d.view().to_string().contains(&phrase));
    let p = Profile {
        id: uid(),
        name: "test".into(),
        user: "demo".into(),
        method: "key".into(),
        key: k.id.clone(),
        mfa: false,
    };
    let g = vault::Group {
        id: uid(),
        name: "lab".into(),
        profile: p.id.clone(),
        ..Default::default()
    };
    let sub = vault::Group {
        id: uid(),
        name: "test".into(),
        parent: g.id.clone(),
        ..Default::default()
    };
    let mut h = Host {
        id: uid(),
        name: "demo".into(),
        group: sub.id.clone(),
        addr: "example.org".into(),
        port: 22,
        ..Default::default()
    };
    d.book.profiles.push(p);
    d.book.groups = vec![g, sub];
    d.book.hosts.push(h.clone());
    d.validate().unwrap();
    assert_eq!(d.profile(&h).unwrap().unwrap().user, "demo");
    h.profile = "ask".into();
    assert!(d.profile(&h).unwrap().is_none());
    d.book.hosts[0].jump = h.id;
    assert!(d.validate().is_err());
}

#[cfg(windows)]
#[tauri::command]
async fn test_idle(state: State<'_>) -> Res<()> {
    timeout(Duration::from_secs(3), async {
        while state.idle().is_err() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .map_err(|_| "Сеансы не завершились")?;
    state.with(|_| Ok(()))
}
#[cfg(windows)]
#[tauri::command]
fn test_done(stage: u32, app: tauri::AppHandle) {
    app.exit(stage as i32);
}
#[cfg(windows)]
#[test]
#[ignore]
fn native_window() {
    let tmp = tempfile::tempdir().unwrap();
    let core = Arc::new(Core {
        path: tmp.path().join("test.age"),
        ..Default::default()
    });
    let mut ctx = tauri::generate_context!();
    let cfg = ctx.config_mut();
    cfg.identifier = "org.example.ltv-port-test".into();
    cfg.app.windows[0].visible = false;
    cfg.app.windows[0].incognito = true;
    cfg.app.windows[0].data_directory = Some(tmp.path().join("web"));
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    listener.set_nonblocking(true).unwrap();
    let echo = Echo::default();
    let auth = echo.auth.clone();
    let c = core.clone();
    let app = tauri::Builder::default()
        .plugin(navigation())
        .any_thread()
        .manage(core.clone())
        .invoke_handler(tauri::generate_handler![
            control, connect, stream, test_done, test_idle
        ])
        .setup(move |app| {
            let win = app.get_webview_window("main").unwrap();
            windows::watch(&win, c.clone())?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(40)).await;
                handle.exit(99);
            });
            tauri::async_runtime::spawn(async move {
                let tcp = TcpListener::from_std(listener).unwrap();
                let config = Arc::new(server::Config {
                    keys: vec![ephemeral()],
                    ..Default::default()
                });
                for _ in 0..2 + MAX_SESSIONS {
                    let (tcp, _) = tcp.accept().await.unwrap();
                    let handler = Echo {
                        auth: echo.auth.clone(),
                        ..Default::default()
                    };
                    let cfg = config.clone();
                    tokio::spawn(async move {
                        if let Ok(server) = server::run_stream(cfg, tcp, handler).await {
                            let _ = server.await;
                        }
                    });
                }
            });
            Ok(())
        })
        .on_page_load(move |w, p| {
            if matches!(p.event(), tauri::webview::PageLoadEvent::Finished) {
                w.eval(
                    include_str!("../../tests/native.js").replace("TEST_PORT", &port.to_string()),
                )
                .unwrap();
            }
        })
        .build(ctx)
        .unwrap();
    let code = app.run_return(|_, _| {});
    assert_eq!(code, 0, "WebView2 test failed at numbered step");
    assert_eq!(auth.load(Ordering::SeqCst), (2 + MAX_SESSIONS) as u64);
    assert!(core.path.exists());
    assert!(core.idle().is_ok());
    assert!(core.vault.lock().unwrap().is_none());
}
