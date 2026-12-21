use super::*;
use std::time::Duration;
use vault::{atomic, password, read, seal, unseal};
use zeroize::Zeroizing;
const MAX: u64 = 32 * 1024 * 1024;
fn parse_hosts(src: &str) -> Res<Vec<Host>> {
    let mut result = vec![];
    let src = src.trim_start_matches('\u{feff}');
    if src.lines().next().unwrap_or("").contains(',') {
        let mut r = csv::ReaderBuilder::new()
            .trim(csv::Trim::All)
            .from_reader(src.as_bytes());
        let heads = r
            .headers()
            .map_err(|_| "Нет заголовка CSV")?
            .iter()
            .map(str::to_lowercase)
            .collect::<Vec<_>>();
        for row in r.records() {
            let row = row.map_err(|_| "Проверь столбцы CSV")?;
            let get = |fields: &[&str]| {
                heads
                    .iter()
                    .position(|k| fields.contains(&k.as_str()))
                    .and_then(|i| row.get(i))
                    .unwrap_or("")
            };
            let addr = get(&["hostname", "host", "address", "ip", "адрес"]);
            let label = get(&["name", "label", "alias", "имя"]);
            let port = get(&["port", "порт"]);
            result.push(Host {
                id: uid(),
                addr: addr.into(),
                port: if port.is_empty() {
                    22
                } else {
                    port.parse().map_err(|_| "Проверь порт")?
                },
                name: if label.is_empty() { addr } else { label }.into(),
                profile: "ask".into(),
                ..Default::default()
            });
        }
    } else {
        let mut block: Option<Host> = None;
        for line in src.lines().chain(["Host *"]) {
            let line = line.split('#').next().unwrap().trim().replace('=', " ");
            let mut it = line.split_whitespace();
            let key = it.next().unwrap_or("").to_ascii_lowercase();
            let val = it.next().unwrap_or("").trim_matches('"');
            match key.as_str() {
                "host" | "match" => {
                    if let Some(h) = block.take() {
                        result.push(h)
                    }
                    if key == "host"
                        && !val.is_empty()
                        && !val.contains(['*', '?', '!'])
                        && it.next().is_none()
                    {
                        block = Some(Host {
                            id: uid(),
                            name: val.into(),
                            addr: val.into(),
                            port: 22,
                            profile: "ask".into(),
                            ..Default::default()
                        })
                    }
                }
                "hostname" => {
                    if let Some(h) = &mut block {
                        h.addr = val.into()
                    }
                }
                "port" => {
                    if let Some(h) = &mut block {
                        h.port = val.parse().map_err(|_| "Проверь порт")?
                    }
                }
                _ => (),
            }
        }
    }
    if result.is_empty() || result.len() > 2000 {
        return Err(
            "Ожидается от 1 до 2000 записей Host или CSV с заголовком name,host,port".into(),
        );
    }
    for h in &result {
        h.check()?
    }
    Ok(result)
}
fn webdav(args: &Value, body: Option<Vec<u8>>) -> Res<Vec<u8>> {
    let url = url::Url::parse(&text(args, "url")).map_err(|_| "Некорректный адрес WebDAV")?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || !url.path().ends_with(".age")
    {
        return Err("Укажи HTTPS-адрес файла .age без логина и параметров".into());
    }
    let credentials = Zeroizing::new(format!("{}:{}", text(args, "user"), text(args, "token")));
    let auth = Zeroizing::new(format!("Basic {}", B64.encode(credentials.as_bytes())));
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into();
    let mut response = match body {
        Some(data) => agent
            .put(url.as_str())
            .header("Authorization", auth.as_str())
            .header("Content-Type", "application/octet-stream")
            .send(data.as_slice()),
        None => agent
            .get(url.as_str())
            .header("Authorization", auth.as_str())
            .call(),
    }
    .map_err(|_| "Ошибка WebDAV. Проверь HTTPS, путь и пароль приложения")?;
    if !response.status().is_success() {
        return Err("Сервер отклонил запрос или требует перехода".into());
    }
    response
        .body_mut()
        .with_config()
        .limit(MAX)
        .read_to_vec()
        .map_err(|_| "Ошибка получения копии".into())
}
pub fn handle(core: &Core, op: String, mut args: Value, epoch: u64) -> Res<Value> {
    let check = || {
        if core.epoch.load(Ordering::SeqCst) == epoch {
            Ok(())
        } else {
            Err("Отменено".to_owned())
        }
    };
    if op == "import" {
        let path = rfd::FileDialog::new()
            .set_title("MobaXterm, CSV или OpenSSH config")
            .add_filter("Все файлы", &["*"])
            .add_filter("MobaXterm", &["mxtsessions"])
            .add_filter("CSV", &["csv"])
            .pick_file()
            .ok_or("Отменено")?;
        let bytes = Zeroizing::new(read(&path, 8 * 1024 * 1024)?);
        check()?;
        if path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("mxtsessions"))
        {
            return crate::moba::parse(&bytes, &text(&args, "encoding"));
        }
        let hosts = parse_hosts(std::str::from_utf8(&bytes).map_err(|_| "Нужна кодировка UTF-8")?)?;
        let rows = hosts
            .into_iter()
            .map(|host| json!({"host":host,"folders":[],"user":""}))
            .collect::<Vec<_>>();
        return Ok(json!({"rows":rows,"skipped":0,"format":"CSV / OpenSSH","encoding":"UTF-8"}));
    }
    let pass = password(take(&mut args, "password"))?;
    if matches!(op.as_str(), "backup" | "push") {
        let bytes = core.with(|v| seal(&v.data, pass.clone()))?;
        unseal(&bytes, pass.clone())?;
        check()?;
        if op == "push" {
            webdav(&args, Some(bytes))?;
        } else {
            let path = rfd::FileDialog::new()
                .set_title("Сохранить новую копию")
                .set_file_name("LTV-Port.age")
                .save_file()
                .ok_or("Отменено")?;
            check()?;
            atomic(&path, &bytes, true)?;
            unseal(&read(&path, MAX)?, pass)?;
        }
        Ok(Value::Null)
    } else {
        core.idle()?;
        let bytes = if op == "pull" {
            webdav(&args, None)?
        } else {
            let path = rfd::FileDialog::new()
                .set_title("Открыть копию LTV Port")
                .pick_file()
                .ok_or("Отменено")?;
            read(&path, MAX)?
        };
        let data = unseal(&bytes, pass)?;
        check()?;
        core.with(|v| {
            core.idle()?;
            check()?;
            v.restore(data)?;
            Ok(v.data.view())
        })
    }
}
#[test]
fn safe_import() {
    let list = parse_hosts(
        "Host demo\n HostName 192.0.2.1\n Port 2222\n ProxyCommand unsupported\nHost *\n",
    )
    .unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].port, 2222);
    assert_eq!(
        parse_hosts("name,host,port\nexample,example.org,22").unwrap()[0].profile,
        "ask"
    );
    assert!(parse_hosts("name,host,port\nexample,bad;address,22").is_err());
}
