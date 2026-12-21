use crate::{Res, uid};
use age::secrecy::SecretString;
use russh::keys::{Algorithm, HashAlg, PrivateKey, decode_secret_key};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use zeroize::{Zeroize, Zeroizing};
const MAX: u64 = 32 * 1024 * 1024;

#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default, deny_unknown_fields)]
pub struct Host {
    pub id: String,
    pub name: String,
    pub addr: String,
    pub port: u16,
    pub group: String,
    pub profile: String,
    // Per-host login metadata only. Passwords never enter the catalog or IPC view.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login: Option<Profile>,
    pub tags: String,
    pub jump: String,
    pub star: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub icon: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detected: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
}
impl Host {
    pub fn endpoint(&self) -> String {
        format!("[{}]:{}", self.addr.to_ascii_lowercase(), self.port)
    }
    pub fn check(&self) -> Res<()> {
        if [&self.icon, &self.detected].iter().any(|id| {
            id.len() > 32
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        }) || (!self.color.is_empty()
            && (self.color.len() != 7
                || !self.color.starts_with('#')
                || !self.color[1..].bytes().all(|c| c.is_ascii_hexdigit())))
        {
            return Err("Некорректный значок или цвет".into());
        }
        if self.addr.is_empty()
            || self.addr.len() > 253
            || self.addr.starts_with('-')
            || !self
                .addr
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b".-_:".contains(&c))
            || self.port == 0
        {
            return Err("Проверь адрес и порт".into());
        }
        if self.addr.contains(':') && self.addr.parse::<std::net::Ipv6Addr>().is_err() {
            return Err("Некорректный IPv6".into());
        }
        Ok(())
    }
}
#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default, deny_unknown_fields)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub parent: String,
    pub profile: String,
}
#[derive(Default, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub user: String,
    pub method: String,
    pub key: String,
    pub mfa: bool,
}
impl Profile {
    pub fn check_user(&self) -> Res<()> {
        if self.user.is_empty()
            || self.user.len() > 128
            || self.user.chars().any(|c| {
                c.is_control()
                    || c.is_whitespace()
                    || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            })
        {
            return Err("Проверь имя пользователя".into());
        }
        Ok(())
    }
}
#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default, deny_unknown_fields)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub text: String,
    pub hosts: Vec<String>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct KeyInfo {
    pub id: String,
    pub name: String,
    pub public: String,
    pub fingerprint: String,
    pub saved: bool,
}
#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default, deny_unknown_fields)]
pub struct Book {
    pub hosts: Vec<Host>,
    pub groups: Vec<Group>,
    pub profiles: Vec<Profile>,
    pub snippets: Vec<Item>,
    pub spaces: Vec<Item>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Pin {
    pub public: String,
    pub fingerprint: String,
}
#[derive(Default, Serialize, Deserialize, Clone)]
pub struct Secret {
    pub value: String,
    pub phrase: String,
}
impl Drop for Secret {
    fn drop(&mut self) {
        self.value.zeroize();
        self.phrase.zeroize()
    }
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Data {
    pub version: u8,
    pub revision: u64,
    pub book: Book,
    pub keys: Vec<KeyInfo>,
    pub pins: BTreeMap<String, Pin>,
    pub passwords: BTreeMap<String, Secret>,
    pub material: BTreeMap<String, Secret>,
}
impl Default for Data {
    fn default() -> Self {
        Self {
            version: 3,
            revision: 0,
            book: Book::default(),
            keys: vec![],
            pins: BTreeMap::new(),
            passwords: BTreeMap::new(),
            material: BTreeMap::new(),
        }
    }
}
impl Data {
    pub fn view(&self) -> serde_json::Value {
        serde_json::json!({"revision":self.revision,"book":self.book,"keys":self.keys,"pins":self.pins})
    }
    pub fn host(&self, id: &str) -> Res<&Host> {
        self.book
            .hosts
            .iter()
            .find(|h| h.id == id)
            .ok_or("Сервер не найден".into())
    }
    pub fn profile<'a>(&'a self, h: &'a Host) -> Res<Option<&'a Profile>> {
        if let Some(login) = &h.login {
            return Ok(Some(login));
        }
        let mut id = h.profile.as_str();
        let mut group = h.group.as_str();
        while id.is_empty() && !group.is_empty() {
            let g = self
                .book
                .groups
                .iter()
                .find(|g| g.id == group)
                .ok_or("Не найдена группа")?;
            id = &g.profile;
            group = &g.parent;
        }
        if id.is_empty() || id == "ask" {
            return Ok(None);
        }
        self.book
            .profiles
            .iter()
            .find(|p| p.id == id)
            .map(Some)
            .ok_or("Профиль не найден".into())
    }
    pub fn validate(&self) -> Res<()> {
        if !matches!(self.version, 1..=3) {
            return Err("Неизвестный формат хранилища".into());
        }
        let b = &self.book;
        let mut ids = HashSet::new();
        for (id, name) in b
            .hosts
            .iter()
            .map(|x| (&x.id, &x.name))
            .chain(b.profiles.iter().map(|x| (&x.id, &x.name)))
            .chain(b.groups.iter().map(|x| (&x.id, &x.name)))
            .chain(b.snippets.iter().chain(&b.spaces).map(|x| (&x.id, &x.name)))
            .chain(self.keys.iter().map(|x| (&x.id, &x.name)))
        {
            if uuid::Uuid::parse_str(id).is_err()
                || !ids.insert(id)
                || name.trim().is_empty()
                || name.len() > 160
                || name.chars().any(|c| {
                    c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
            {
                return Err("Некорректное имя или повтор идентификатора".into());
            }
        }
        for g in &b.groups {
            let mut cursor = &g.id;
            let mut seen = HashSet::new();
            while !cursor.is_empty() {
                if !seen.insert(cursor) || seen.len() > 12 {
                    return Err("Цикл или слишком много уровней групп".into());
                }
                cursor = &b
                    .groups
                    .iter()
                    .find(|e| &e.id == cursor)
                    .ok_or("Группа используется подгруппами")?
                    .parent;
            }
            if !g.profile.is_empty() && !b.profiles.iter().any(|p| p.id == g.profile) {
                return Err("Профиль используется группой".into());
            }
        }
        for h in &b.hosts {
            h.check()?;
            if let Some(p) = &h.login
                && (self.version < 3
                    || !h.profile.is_empty()
                    || p.id != h.id
                    || !matches!(p.method.as_str(), "ask" | "password" | "key")
                    || (p.method != "key" && !p.key.is_empty()))
            {
                return Err("Некорректная привязка входа к серверу".into());
            }
            self.profile(h)?;
            if !h.group.is_empty() && !b.groups.iter().any(|g| g.id == h.group) {
                return Err("Сначала перенеси серверы из группы".into());
            }
            let mut cur = h;
            let mut seen = HashSet::new();
            while !cur.jump.is_empty() {
                if !seen.insert(&cur.id) || seen.len() > 4 {
                    return Err("Цикл или более четырёх переходов".into());
                }
                cur = self.host(&cur.jump)?;
            }
        }
        for p in b
            .profiles
            .iter()
            .chain(b.hosts.iter().filter_map(|h| h.login.as_ref()))
        {
            p.check_user()?;
            match p.method.as_str() {
                "password" if self.passwords.contains_key(&p.id) => (),
                "key"
                    if self.material.contains_key(&p.key)
                        && self.keys.iter().any(|k| k.id == p.key) => {}
                "agent" if p.key.starts_with("SHA256:") => (),
                "ask" | "interactive" => (),
                _ => return Err("Проверь пароль, ключ или способ входа".into()),
            }
        }
        for i in &b.spaces {
            if i.hosts.is_empty()
                || i.hosts.len() > 16
                || i.hosts.iter().any(|id| self.host(id).is_err())
            {
                return Err("Исправь состав рабочего пространства".into());
            }
        }
        for k in &self.keys {
            if !self.material.contains_key(&k.id) {
                return Err("Нет данных ключа".into());
            }
        }
        Ok(())
    }
    pub fn update(&mut self, book: Book, password: Option<(String, String)>) -> Res<()> {
        // Never reuse a host password on a changed endpoint, username or profile.
        // A new explicit password is required for a new binding.
        let changed = password.as_ref().map(|(id, _)| id);
        for h in &book.hosts {
            if let Some(p) = &h.login
                && p.method == "password"
                && changed != Some(&h.id)
            {
                let old = self.host(&h.id)?;
                if h.endpoint() != old.endpoint()
                    || old
                        .login
                        .as_ref()
                        .is_none_or(|x| x.method != "password" || x.user != p.user)
                {
                    return Err("Для нового адреса или пользователя введи пароль заново".into());
                }
            }
        }
        for p in &book.profiles {
            if p.method == "password"
                && changed != Some(&p.id)
                && !self
                    .book
                    .profiles
                    .iter()
                    .any(|old| old.id == p.id && old.method == "password")
            {
                return Err("Введи пароль профиля".into());
            }
        }
        if let Some((id, value)) = password {
            if value.is_empty() {
                return Err("Пустой пароль".into());
            }
            self.passwords.insert(
                id,
                Secret {
                    value,
                    phrase: String::new(),
                },
            );
        }
        let ids: HashSet<_> = book
            .profiles
            .iter()
            .chain(book.hosts.iter().filter_map(|h| h.login.as_ref()))
            .filter(|p| p.method == "password")
            .map(|p| &p.id)
            .collect();
        self.passwords.retain(|id, _| ids.contains(id));
        self.book = book;
        self.validate()
    }
    pub fn add_key(
        &mut self,
        name: String,
        source: Option<String>,
        pass: String,
        remember: bool,
    ) -> Res<()> {
        let phrase = Zeroizing::new(pass);
        let mut rng = rand::rng();
        let mut secret = Secret::default();
        let key = if let Some(source) = source {
            secret.value = source;
            decode_secret_key(&secret.value, (!phrase.is_empty()).then_some(&**phrase))
                .map_err(|_| "Проверь формат OpenSSH / PEM и парольную фразу")?
        } else {
            let k = PrivateKey::random(&mut rng, Algorithm::Ed25519)
                .map_err(|_| "Генерация ключа не удалась")?;
            let encoded = if phrase.is_empty() {
                k.clone()
            } else {
                k.encrypt(&mut rng, phrase.as_bytes())
                    .map_err(|_| "Ошибка защиты ключа")?
            };
            secret.value = encoded
                .to_openssh(Default::default())
                .map_err(|_| "Ошибка формата")?
                .to_string();
            k
        };
        let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
        if self.keys.iter().any(|k| k.fingerprint == fingerprint) {
            return Err("Этот ключ уже есть".into());
        }
        let id = uid();
        if remember {
            secret.phrase = phrase.to_string()
        }
        self.keys.push(KeyInfo {
            id: id.clone(),
            name,
            public: key
                .public_key()
                .to_openssh()
                .map_err(|_| "Неизвестный формат")?,
            fingerprint,
            saved: !secret.phrase.is_empty(),
        });
        self.material.insert(id, secret);
        Ok(())
    }
}

pub struct Vault {
    pub path: PathBuf,
    pub data: Data,
    pub pass: SecretString,
}
pub fn password(s: String) -> Res<SecretString> {
    let pass = Zeroizing::new(s);
    if pass.trim().chars().count() < 12 {
        return Err("Используй не менее 12 символов для защиты хранилища".into());
    }
    Ok(pass.to_string().into())
}
pub fn seal(data: &Data, pass: SecretString) -> Res<Vec<u8>> {
    data.validate()?;
    let buf = Zeroizing::new(serde_json::to_vec(data).map_err(|_| "Ошибка сериализации")?);
    if buf.len() > MAX as usize - 65536 {
        return Err("Слишком большой каталог".into());
    }
    let mut recipient = age::scrypt::Recipient::new(pass);
    recipient.set_work_factor(17);
    age::encrypt(&recipient, &buf).map_err(|_| "Ошибка шифрования".into())
}
pub fn unseal(raw: &[u8], pass: SecretString) -> Res<Data> {
    let mut identity = age::scrypt::Identity::new(pass);
    identity.set_max_work_factor(18);
    let buf = Zeroizing::new(
        age::decrypt(&identity, raw).map_err(|_| "Неверный пароль или повреждённая копия")?,
    );
    let data: Data = serde_json::from_slice(&buf).map_err(|_| "Некорректный формат LTV Port")?;
    data.validate()?;
    Ok(data)
}
pub fn read(path: &Path, max: u64) -> Res<Vec<u8>> {
    let mut b = Vec::new();
    fs::File::open(path)
        .map_err(|_| "Файл недоступен")?
        .take(max + 1)
        .read_to_end(&mut b)
        .map_err(|_| "Не удалось прочитать файл")?;
    if b.len() as u64 > max {
        return Err("Слишком большой файл".into());
    }
    Ok(b)
}
pub fn atomic(path: &Path, bytes: &[u8], new: bool) -> Res<()> {
    let mut t = tempfile::NamedTempFile::new_in(path.parent().ok_or("Неверный путь")?)
        .map_err(|_| "Нельзя создать временный файл")?;
    t.write_all(bytes)
        .and_then(|_| t.as_file().sync_all())
        .map_err(|_| "Ошибка записи. Проверь место на диске")?;
    if new {
        t.persist_noclobber(path)
    } else {
        t.persist(path)
    }
    .map_err(|_| "Запись невозможна. Проверь имя и права на файл")?;
    Ok(())
}
impl Vault {
    pub fn open(path: PathBuf, pass: SecretString, create: bool) -> Res<Self> {
        let data = if create {
            let d = Data::default();
            atomic(&path, &seal(&d, pass.clone())?, true)?;
            d
        } else {
            unseal(&read(&path, MAX)?, pass.clone())?
        };
        Ok(Self { path, pass, data })
    }
    pub fn change<F: FnOnce(&mut Data) -> Res<()>>(&mut self, f: F) -> Res<()> {
        let mut next = self.data.clone();
        next.version = 3;
        f(&mut next)?;
        if self.data.version < 3 {
            let old = read(&self.path, MAX)?;
            let original = unseal(&old, self.pass.clone())?;
            if original.version != self.data.version || original.revision != self.data.revision {
                return Err("Хранилище изменилось".into());
            }
            let copy = self.path.with_file_name(format!("before-v3-{}.age", uid()));
            atomic(&copy, &old, true)?;
            let copied = read(&copy, MAX)?;
            if copied != old {
                return Err("Не удалось проверить резервную копию".into());
            }
            unseal(&copied, self.pass.clone())?;
        }
        next.version = 3;
        next.revision += 1;
        atomic(&self.path, &seal(&next, self.pass.clone())?, false)?;
        self.data = next;
        Ok(())
    }
    pub fn restore(&mut self, mut data: Data) -> Res<()> {
        let copy = self.path.with_file_name(format!("before-{}.age", uid()));
        let old = read(&self.path, MAX)?;
        unseal(&old, self.pass.clone())?;
        atomic(&copy, &old, true)?;
        data.revision = self.data.revision;
        self.change(|d| {
            *d = data;
            Ok(())
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_copy_before_first_edit() {
        for version in [1, 2] {
            check_migration(version)
        }
    }
    fn check_migration(version: u8) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault.age");
        let pass: SecretString = uid().into();
        let mut data = Data {
            version,
            ..Default::default()
        };
        data.book.hosts.push(Host {
            id: uid(),
            name: "demo".into(),
            addr: "example.org".into(),
            port: 22,
            ..Default::default()
        });
        let original = seal(&data, pass.clone()).unwrap();
        atomic(&path, &original, true).unwrap();
        let mut v = Vault::open(path.clone(), pass.clone(), false).unwrap();
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
        v.change(|d| {
            d.book.hosts[0].color = "#1256af".into();
            Ok(())
        })
        .unwrap();
        let copy = dir
            .path()
            .read_dir()
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .find(|p| p != &path)
            .unwrap();
        assert!(read(&copy, MAX).unwrap() == original);
        assert_eq!(
            Vault::open(path, pass.clone(), false).unwrap().data.version,
            3
        );
        let old = Vault::open(copy, pass, false).unwrap();
        assert_eq!(old.data.version, version);
        assert!(old.data.book.hosts[0].color.is_empty());
        v.restore(old.data).unwrap();
        assert!(v.data.book.hosts[0].color.is_empty());
    }
    #[test]
    fn encrypted_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.age");
        let p: SecretString = uid().into();
        let marker = uid();
        let mut v = Vault::open(path.clone(), p.clone(), true).unwrap();
        v.change(|d| {
            d.book.groups.push(Group {
                id: uid(),
                name: marker.clone(),
                ..Default::default()
            });
            Ok(())
        })
        .unwrap();
        let mut bytes = read(&path, MAX).unwrap();
        assert!(!bytes.windows(marker.len()).any(|x| x == marker.as_bytes()));
        assert!(unseal(&bytes, uid().into()).is_err());
        let backup = unseal(&bytes, p.clone()).unwrap();
        bytes.pop();
        assert!(unseal(&bytes, p.clone()).is_err());
        v.change(|d| {
            d.book.groups.clear();
            Ok(())
        })
        .unwrap();
        v.restore(backup).unwrap();
        assert_eq!(
            Vault::open(path, p, false).unwrap().data.book.groups[0].name,
            marker
        );
    }
    #[test]
    fn no_secret_view() {
        let mut d = Data::default();
        let v = uid();
        d.passwords.insert(
            uid(),
            Secret {
                value: v.clone(),
                phrase: v.clone(),
            },
        );
        assert!(!d.view().to_string().contains(&v))
    }
}
