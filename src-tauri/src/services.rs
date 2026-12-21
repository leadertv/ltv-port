use super::*;
use russh::ChannelMsg;
use russh_sftp::{client::SftpSession, protocol::OpenFlags};
use tokio::{
    io::AsyncWriteExt,
    net::TcpListener,
    time::{Duration, timeout},
};
const METRICS: &str = r#"LC_ALL=C; export LC_ALL; awk '/^cpu /{printf "%.0f %.0f ",$2+$3+$4+$5+$6+$7+$8+$9,$5+$6;exit}' /proc/stat; awk '/MemTotal:/{t=$2}/MemAvailable:/{a=$2}END{printf "%.0f %.0f ",t,a}' /proc/meminfo; awk '{printf "%.0f ",$1}' /proc/uptime; awk '{printf "%s ",$1}' /proc/loadavg; df -Pk / | awk 'END{printf "%.0f %.0f ",$2,$3}'; awk 'NR>2 {sub(/:/," ");if($1!="lo"){r+=$2;s+=$10}}END{printf "%.0f %.0f\n",r,s}' /proc/net/dev"#;
const SYSTEM: &str = r#"if test -r /etc/os-release; then awk -F= '/^ID=/{print $2;exit}' /etc/os-release; else uname -s; fi"#;
async fn probe(s: &Session, command: &'static str) -> Res<Vec<u8>> {
    let mut ch = s
        .connection()?
        .channel_open_session()
        .await
        .map_err(|_| "Нет канала мониторинга")?;
    ch.exec(true, command)
        .await
        .map_err(|_| "Отказ при запросе метрик")?;
    let mut data = vec![];
    while let Some(m) = ch.wait().await {
        match m {
            ChannelMsg::Data { data: b } if data.len() + b.len() <= 1024 => {
                data.extend_from_slice(&b)
            }
            ChannelMsg::Close | ChannelMsg::Eof => break,
            ChannelMsg::Failure | ChannelMsg::Data { .. } => return Err("Нет метрик".into()),
            _ => (),
        }
    }
    Ok(data)
}
fn os_name(bytes: &[u8]) -> Option<&'static str> {
    let value = std::str::from_utf8(bytes)
        .ok()?
        .trim()
        .trim_matches(['"', '\''])
        .to_ascii_lowercase();
    Some(match value.as_str() {
        "debian" => "debian",
        "ubuntu" => "ubuntu",
        "almalinux" => "alma",
        "alpine" => "alpine",
        "arch" | "archlinux" => "arch",
        "fedora" => "fedora",
        "freebsd" => "freebsd",
        "centos" => "centos",
        "rocky" => "rocky",
        "linuxmint" => "mint",
        "rhel" => "rhel",
        "opensuse" | "opensuse-leap" | "opensuse-tumbleweed" | "sles" => "suse",
        "darwin" => "mac",
        "raspbian" => "pi",
        "kali" => "kali",
        "linux" => "linux",
        _ => return None,
    })
}
async fn system(s: &Session) -> Res<Value> {
    let bytes = probe(s, SYSTEM).await?;
    Ok(json!(os_name(&bytes)))
}
#[test]
fn os_id_allowlist() {
    assert_eq!(os_name(b"\"ubuntu\"\n"), Some("ubuntu"));
    assert_eq!(os_name(b"FreeBSD"), Some("freebsd"));
    assert!(os_name(b"<img>").is_none());
}
pub async fn metrics(s: &Session) -> Res<Value> {
    let data = probe(s, METRICS).await?;
    let nums = String::from_utf8_lossy(&data)
        .split_whitespace()
        .map(|x| x.parse::<f64>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "Требуется Linux с /proc и awk")?;
    if nums.len() != 10 || nums.iter().any(|n| !n.is_finite() || *n < 0.) || nums[2] == 0. {
        return Err("Метрики Linux недоступны".into());
    }
    Ok(json!(nums))
}
async fn tunnel(s: Arc<Session>, args: Value) -> Res<Value> {
    let local = args["local"].as_u64().unwrap_or_default();
    let port = args["port"].as_u64().unwrap_or_default();
    let dest = text(&args, "host");
    if !(1..=65535).contains(&local) || !(1..=65535).contains(&port) {
        return Err("Проверь порты".into());
    }
    Host {
        addr: dest.clone(),
        port: port as u16,
        ..Default::default()
    }
    .check()?;
    let addr = local as u16;
    let listener = TcpListener::bind(("127.0.0.1", addr))
        .await
        .map_err(|_| "Локальный порт недоступен")?;
    let conn = s.connection()?;
    let cancel = s.cancel.child_token();
    s.tunnels.lock().unwrap().insert(addr, cancel.clone());
    tokio::spawn(async move {
        let mut tasks = tokio::task::JoinSet::new();
        loop {
            tokio::select! {
            _=cancel.cancelled()=>break,
            Some(_)=tasks.join_next(),if !tasks.is_empty()=>(),
            accepted=listener.accept(),if tasks.len()<32=>{
            let Ok((mut tcp,origin))=accepted else{break};
            let conn=conn.clone();let host=dest.clone();
            tasks.spawn(async move{
            if let Ok(channel)=conn.channel_open_direct_tcpip(host,port as u32,"127.0.0.1",origin.port()as u32).await{
            let _=tokio::io::copy_bidirectional(&mut tcp,&mut channel.into_stream()).await;
            }});}}
        }
        tasks.abort_all();
    });
    Ok(json!(addr))
}
async fn subsystem(s: &Session) -> Res<SftpSession> {
    let ch = s
        .connection()?
        .channel_open_session()
        .await
        .map_err(|_| "Нет канала SFTP")?;
    ch.request_subsystem(true, "sftp")
        .await
        .map_err(|_| "SFTP отклонён")?;
    let fs = SftpSession::new(ch.into_stream())
        .await
        .map_err(|_| "Сервер не поддерживает SFTP")?;
    fs.set_timeout(30);
    Ok(fs)
}
async fn files(s: Arc<Session>, op: &str, args: Value) -> Res<Value> {
    let fs = timeout(Duration::from_secs(16), subsystem(&s))
        .await
        .map_err(|_| "SFTP не отвечает")??;
    let path = text(&args, "path");
    if path.is_empty() || path.len() > 4096 || path.chars().any(|c| c.is_control()) {
        return Err("Проверь путь".into());
    }
    match op {
        "list" => {
            let abs = fs
                .canonicalize(path)
                .await
                .map_err(|_| "Каталог недоступен")?;
            let dir = fs
                .read_dir(abs.clone())
                .await
                .map_err(|_| "Нельзя прочитать каталог")?;
            let mut list = vec![];
            for item in dir.take(10001) {
                let name = item.file_name();
                if name == "."
                    || name == ".."
                    || name.contains('/')
                    || name.chars().any(|c| c.is_control())
                {
                    continue;
                }
                let st = item.metadata();
                list.push(json!({"name":name,"dir":st.is_dir(),"size":st.len()}));
            }
            if list.len() > 10000 {
                return Err("Более 10 000 файлов. Открой подкаталог".into());
            }
            Ok(json!({"path":abs,"files":list}))
        }
        "download" => {
            let label = path.rsplit('/').next().unwrap_or("file").to_owned();
            let dest = rfd::AsyncFileDialog::new()
                .set_title("Скачать в новый файл")
                .set_file_name(suggestion(&label))
                .save_file()
                .await
                .ok_or("Отменено")?;
            let n = download(&fs, path, dest.path()).await?;
            Ok(json!({"name":label,"size":n}))
        }
        "upload" => {
            let source = rfd::AsyncFileDialog::new()
                .set_title("Загрузить новый файл на сервер")
                .pick_file()
                .await
                .ok_or("Отменено")?;
            let name = source.file_name();
            let n = upload(&fs, path, source.path(), &name).await?;
            Ok(json!({"name":name,"size":n}))
        }
        _ => Err("Неизвестный запрос".into()),
    }
}
pub async fn run(s: Arc<Session>, op: String, args: Value) -> Res<Value> {
    match op.as_str() {
        "system" => timeout(Duration::from_secs(6), system(&s))
            .await
            .map_err(|_| "Тайм-аут определения ОС")?,
        "monitor" => timeout(Duration::from_secs(9), metrics(&s))
            .await
            .map_err(|_| "Тайм-аут метрик".to_owned())?,
        "tunnel" => tunnel(s, args).await,
        "stopTunnel" => {
            if let Some(t) = s
                .tunnels
                .lock()
                .unwrap()
                .remove(&(args["local"].as_u64().unwrap_or(0) as u16))
            {
                t.cancel()
            }
            Ok(Value::Null)
        }
        "list" | "download" | "upload" => files(s, &op, args).await,
        _ => Err("Неизвестная операция".into()),
    }
}
fn suggestion(label: &str) -> String {
    let ext = label.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if label.len() < 180
        && label
            .chars()
            .all(|c| c.is_alphanumeric() || ".-_ ".contains(c))
        && matches!(
            ext.as_str(),
            "txt" | "csv" | "log" | "json" | "png" | "jpg" | "zip" | "tar" | "gz" | "md"
        )
    {
        format!("download-{label}")
    } else {
        "download.bin".into()
    }
}
async fn download(fs: &SftpSession, path: String, dest: &std::path::Path) -> Res<u64> {
    let mut remote = fs.open(path).await.map_err(|_| "Файл недоступен")?;
    let tmp = tempfile::NamedTempFile::new_in(dest.parent().ok_or("Нет папки")?)
        .map_err(|_| "Нет прав на запись")?;
    let mut f = tokio::fs::File::from_std(tmp.reopen().map_err(|_| "Не удалось открыть файл")?);
    let n = tokio::io::copy(&mut remote, &mut f)
        .await
        .map_err(|_| "Не удалось скачать файл")?;
    f.flush().await.map_err(|_| "Ошибка диска")?;
    drop(f);
    tmp.persist_noclobber(dest)
        .map_err(|_| "Выбери новое имя файла")?;

    Ok(n)
}
async fn upload(fs: &SftpSession, path: String, source: &std::path::Path, name: &str) -> Res<u64> {
    let mut f = tokio::fs::File::open(source)
        .await
        .map_err(|_| "Нет доступа к файлу")?;
    let target = format!("{}/{}", path.trim_end_matches('/'), name);
    let mut remote = fs
        .open_with_flags(
            target,
            OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE,
        )
        .await
        .map_err(|_| "Файл уже есть или запись запрещена")?;
    let n = tokio::io::copy(&mut f, &mut remote)
        .await
        .map_err(|_| "Передача прервана, на сервере возможен неполный файл")?;
    remote
        .shutdown()
        .await
        .map_err(|_| "Сервер не подтвердил запись")?;
    Ok(n)
}
#[cfg(test)]
#[path = "transfer_test.rs"]
mod transfer_test;
