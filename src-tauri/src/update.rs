//! GitHub is a download source. Only packages signed for this exact filename can be installed.
use super::{B64, Core, Engine, Ordering, Res};
use ring::{digest, signature};
use semver::Version;
use serde::Deserialize;
use std::{
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

const API: &str = "https://api.github.com/repos/leadertv/ltv-port/releases?per_page=30";
const BASE: &str = "https://github.com/leadertv/ltv-port/releases/download";
const CURRENT: &str = env!("CARGO_PKG_VERSION");
const INVALID: &str = "Не удалось подтвердить подпись или состав обновления. Установка отменена";
const NETWORK: &str = "GitHub не ответил. Проверь сеть или повтори позже";
const DISK: &str = "Не удалось обновить приложение. Проверь права на папку и место на диске";
const LIMIT: u64 = 128 * 1024 * 1024;
const FILES: [&str; 4] = [
    "ltv-port.exe",
    "WebView2Loader.dll",
    "WINDOWS.txt",
    "THIRD-PARTY.txt",
];

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    prerelease: bool,
    draft: bool,
    assets: Vec<Asset>,
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
}
#[derive(Debug)]
struct Package {
    version: Version,
    name: String,
    size: u64,
    portable: bool,
}

fn portable() -> bool {
    std::env::current_exe().ok().is_some_and(|p| {
        p.file_name().is_some_and(|n| n == "ltv-port.exe")
            && p.with_file_name("WINDOWS.txt").is_file()
            && !p.with_file_name("uninstall.exe").exists()
    })
}
fn filename(version: &Version, portable: bool) -> String {
    format!(
        "LTV-Port-{version}-windows-x64{}",
        if portable { ".zip" } else { "-setup.exe" }
    )
}
fn select(list: Vec<Release>, current: &Version, portable: bool, betas: bool) -> Option<Package> {
    list.into_iter()
        .filter_map(|r| {
            let version = Version::parse(r.tag_name.strip_prefix('v')?).ok()?;
            if r.draft
                || (!betas && (r.prerelease || !version.pre.is_empty()))
                || !version.build.is_empty()
                || &version <= current
                || r.tag_name != format!("v{version}")
            {
                return None;
            }
            let name = filename(&version, portable);
            let data = r
                .assets
                .iter()
                .find(|a| a.name == name && a.size > 0 && a.size <= LIMIT)?;
            if !r
                .assets
                .iter()
                .any(|a| a.name == format!("{name}.sig") && a.size <= 256)
            {
                return None;
            }
            Some(Package {
                version,
                name,
                size: data.size,
                portable,
            })
        })
        .max_by(|a, b| a.version.cmp(&b.version))
}
fn get(url: &str, limit: u64) -> Res<Vec<u8>> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .user_agent(concat!("LTV-Port/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .max_redirects(5)
        .timeout_connect(Some(Duration::from_secs(8)))
        .timeout_global(Some(Duration::from_secs(if limit > 4 * 1024 * 1024 {
            180
        } else {
            20
        })))
        .build()
        .into();
    let mut response = agent.get(url).call().map_err(|e| match e {
        ureq::Error::StatusCode(403 | 429) => "GitHub ограничил число запросов. Повтори позже",
        ureq::Error::StatusCode(404) => "Выпуск пока недоступен на GitHub",
        _ => NETWORK,
    })?;
    if !response.status().is_success() {
        return Err(NETWORK.into());
    }
    response
        .body_mut()
        .with_config()
        .limit(limit)
        .read_to_vec()
        .map_err(|_| NETWORK.into())
}
fn latest(betas: bool) -> Res<Option<Package>> {
    let list = serde_json::from_slice(&get(API, 4 * 1024 * 1024)?)
        .map_err(|_| "Неизвестный ответ GitHub")?;
    Ok(select(
        list,
        &Version::parse(CURRENT).map_err(|_| INVALID)?,
        portable(),
        betas,
    ))
}
pub fn check(betas: bool) -> Res<serde_json::Value> {
    let next = latest(betas)?;
    Ok(
        serde_json::json!({"next":next.map(|p|p.version.to_string()),"portable":portable(),"current":CURRENT}),
    )
}
fn verify(name: &str, bytes: &[u8], sig: &[u8]) -> Res<()> {
    let public = B64
        .decode(include_str!("../update-public.txt").trim())
        .map_err(|_| INVALID)?;
    let sig = B64
        .decode(std::str::from_utf8(sig).map_err(|_| INVALID)?.trim())
        .map_err(|_| INVALID)?;
    let hash = digest::digest(&digest::SHA256, bytes);
    let hex = hash
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let message = format!("LTV Port update v1\n{name}\n{hex}\n");
    signature::UnparsedPublicKey::new(&signature::ED25519, public)
        .verify(message.as_bytes(), &sig)
        .map_err(|_| INVALID.into())
}
fn fetch(pkg: &Package) -> Res<Vec<u8>> {
    let url = format!("{BASE}/v{}/{}", pkg.version, pkg.name);
    let sig = get(&format!("{url}.sig"), 256)?;
    let bytes = get(&url, pkg.size)?;
    if bytes.len() as u64 != pkg.size {
        return Err(INVALID.into());
    }
    verify(&pkg.name, &bytes, &sig)?;
    Ok(bytes)
}
fn unpack(bytes: &[u8], stage: &Path) -> Res<()> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| INVALID)?;
    if zip.len() != FILES.len() {
        return Err(INVALID.into());
    }
    let mut left = LIMIT;
    for name in FILES {
        let mut entry = zip.by_name(name).map_err(|_| INVALID)?;
        let size = entry.size();
        if !entry.is_file() || entry.is_symlink() || size == 0 || size > left {
            return Err(INVALID.into());
        }
        left -= size;
        let mut out = fs::File::create_new(stage.join(name)).map_err(|_| DISK)?;
        if std::io::copy(&mut entry.by_ref().take(size + 1), &mut out).map_err(|_| INVALID)? != size
        {
            return Err(INVALID.into());
        }
        out.sync_all().map_err(|_| DISK)?;
    }
    Ok(())
}
fn swap(
    root: &Path,
    stage: &Path,
    old: &Path,
    launch: impl FnOnce() -> std::io::Result<()>,
) -> Res<()> {
    let mut moved: Vec<(PathBuf, Option<PathBuf>)> = vec![];
    let result = (|| -> std::io::Result<()> {
        for file in FILES {
            let target = root.join(file);
            let replacement = stage.join(file);
            let previous = if target.try_exists()? {
                let meta = target.symlink_metadata()?;
                if !meta.is_file() || meta.len() > LIMIT {
                    return Err(std::io::Error::other("unexpected destination"));
                }
                if meta.len() == replacement.metadata()?.len()
                    && fs::read(&target)? == fs::read(&replacement)?
                {
                    continue;
                }
                let backup = old.join(file);
                fs::rename(&target, &backup)?;
                Some(backup)
            } else {
                None
            };
            moved.push((target.clone(), previous));
            fs::rename(replacement, target)?;
        }
        launch()
    })();
    if result.is_err() {
        let mut failed = false;
        for (target, backup) in moved.into_iter().rev() {
            if target.exists() && fs::remove_file(&target).is_err() {
                failed = true;
                continue;
            }
            if let Some(b) = backup
                && fs::rename(b, target).is_err()
            {
                failed = true;
            }
        }
        return Err(if failed {
            "Ошибка возврата версии. Копия осталась в папке .ltv-update рядом с программой"
        } else {
            DISK
        }
        .into());
    }
    Ok(())
}
fn install_portable(bytes: &[u8]) -> Res<()> {
    let exe = std::env::current_exe().map_err(|_| DISK)?;
    let root = exe.parent().ok_or(DISK)?;
    let temp = tempfile::Builder::new()
        .prefix(".ltv-update-")
        .tempdir_in(root)
        .map_err(|_| DISK)?;
    let old = temp.path().join("previous");
    fs::create_dir(&old).map_err(|_| DISK)?;
    unpack(bytes, temp.path())?;
    let result = swap(root, temp.path(), &old, || {
        Command::new(&exe).arg("--updated-wait").spawn().map(|_| ())
    });
    if result.is_err() && old.read_dir().is_ok_and(|mut d| d.next().is_some()) {
        let _ = temp.keep();
    }
    result
}
fn install_nsis(core: &Core, bytes: &[u8]) -> Res<()> {
    let root = core.path.parent().ok_or(DISK)?.join("updates");
    fs::create_dir_all(&root).map_err(|_| DISK)?;
    let path = root.join(format!("setup-{}.exe", super::uid()));
    super::vault::atomic(&path, bytes, true)?;
    Command::new(&path)
        .current_dir(root)
        .args(["/P", "/UPDATE", "/R"])
        .spawn()
        .map_err(|_| DISK)?;
    Ok(())
}
pub fn install(core: &Core, epoch: u64, expected: &str, betas: bool) -> Res<()> {
    core.idle()?;
    let pkg = latest(betas)?
        .filter(|p| p.version.to_string() == expected)
        .ok_or("Список выпусков изменился. Проверь обновления ещё раз")?;
    let bytes = fetch(&pkg)?;
    let mut guard = core.vault.lock().map_err(|_| DISK)?;
    if guard.is_none() || core.epoch.load(Ordering::SeqCst) != epoch {
        return Err("Обновление отменено при блокировке".into());
    }
    core.idle()?;
    if pkg.portable {
        install_portable(&bytes)?
    } else {
        install_nsis(core, &bytes)?
    }
    core.epoch.fetch_add(1, Ordering::SeqCst);
    guard.take();
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn channels_and_order() {
        let current = Version::parse("0.1.0").unwrap();
        for betas in [false, true] {
            let mut releases = vec![];
            for tag in [
                "v0.2.0-beta.2",
                "v0.2.0-beta.10",
                "v0.1.1",
                "v0.1.0",
                "v0.0.5",
                "v9.0.0",
                "v0.2.0/../bad",
            ] {
                let name = format!("LTV-Port-{}-windows-x64.zip", &tag[1..]);
                releases.push(Release {
                    tag_name: tag.into(),
                    prerelease: tag.contains("beta"),
                    draft: tag == "v9.0.0",
                    assets: vec![
                        Asset {
                            name: format!("{name}.sig"),
                            size: 89,
                        },
                        Asset { name, size: 100 },
                    ],
                });
            }
            let pkg = select(releases, &current, true, betas).unwrap();
            assert_eq!(
                pkg.version.to_string(),
                if betas { "0.2.0-beta.10" } else { "0.1.1" }
            );
        }
    }
    #[test]
    fn rollback_on_restart_error() {
        let dir = tempfile::tempdir().unwrap();
        let temp = tempfile::tempdir().unwrap();
        let old = tempfile::tempdir().unwrap();
        for name in FILES {
            fs::write(dir.path().join(name), "original").unwrap();
            fs::write(temp.path().join(name), "update").unwrap()
        }
        assert!(
            swap(dir.path(), temp.path(), old.path(), || Err(
                std::io::Error::other("test")
            ))
            .is_err()
        );
        for name in FILES {
            assert_eq!(fs::read(dir.path().join(name)).unwrap(), b"original")
        }
    }
    #[test]
    #[ignore = "run after signing the local release"]
    fn signed_packages() {
        for portable in [true, false] {
            let file = filename(&Version::parse(CURRENT).unwrap(), portable);
            let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../release");
            let mut bytes = fs::read(root.join(&file)).unwrap();
            let sig = fs::read(root.join(format!("{file}.sig"))).unwrap();
            verify(&file, &bytes, &sig).unwrap();
            assert!(verify("wrong", &bytes, &sig).is_err());
            if portable {
                let tmp = tempfile::tempdir().unwrap();
                unpack(&bytes, tmp.path()).unwrap();
            }
            bytes[0] ^= 1;
            assert!(verify(&file, &bytes, &sig).is_err());
        }
    }
    #[test]
    #[ignore = "read-only check of published GitHub assets"]
    fn published_packages() {
        let list: Vec<Release> =
            serde_json::from_slice(&get(API, 4 * 1024 * 1024).unwrap()).unwrap();
        let current = Version::parse(CURRENT).unwrap();
        for portable in [true, false] {
            let pkg = select(
                list.iter()
                    .filter(|x| x.tag_name == format!("v{CURRENT}"))
                    .map(|x| Release {
                        tag_name: x.tag_name.clone(),
                        draft: x.draft,
                        prerelease: x.prerelease,
                        assets: x
                            .assets
                            .iter()
                            .map(|a| Asset {
                                name: a.name.clone(),
                                size: a.size,
                            })
                            .collect(),
                    })
                    .collect(),
                &Version::new(0, 0, 0),
                portable,
                true,
            )
            .unwrap();
            assert_eq!(pkg.version, current);
            let _bytes = fetch(&pkg).unwrap();
        }
    }
}
