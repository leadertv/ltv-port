//! Parse only the SSH address fields. Never expose raw records or credential sections to WebView.
use crate::{Host, Res, uid, vault::Profile};
use encoding_rs::{Encoding, UTF_16BE, UTF_16LE, WINDOWS_1251, WINDOWS_1252};
use serde_json::{Value, json};
use zeroize::Zeroizing;

fn decode(bytes: &[u8], choice: &str) -> Res<(Zeroizing<String>, &'static str)> {
    let (codec, offset) = match Encoding::for_bom(bytes) {
        Some(found) => found,
        None if bytes.starts_with(b"[\0") => (UTF_16LE, 0),
        None if bytes.starts_with(b"\0[") => (UTF_16BE, 0),
        None if choice == "1252" => (WINDOWS_1252, 0),
        None if choice == "1251" => (WINDOWS_1251, 0),
        None if std::str::from_utf8(bytes).is_ok() => (encoding_rs::UTF_8, 0),
        _ => (WINDOWS_1251, 0),
    };
    let (text, errors) = codec.decode_without_bom_handling(&bytes[offset..]);
    if errors {
        return Err("Не удалось прочитать файл. Выбери другую кодировку".into());
    }
    Ok((Zeroizing::new(text.into_owned()), codec.name()))
}
fn label(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 160
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}
fn entry(name: &str, value: &str, folder: &str) -> Option<Value> {
    let mut sections = value.trim().strip_prefix('#')?.split('#');
    sections.next()?.parse::<u32>().ok()?;
    let mut parts = sections.next()?.split('%');
    if parts.next()? != "0" {
        return None;
    }
    let addr = parts.next()?.trim();
    let addr = addr
        .strip_prefix('[')
        .and_then(|v| v.strip_suffix(']'))
        .unwrap_or(addr);
    let port = match parts.next().unwrap_or("").trim() {
        "" | "0" | "-1" => 22,
        p => p.parse::<u16>().ok()?,
    };
    let user = parts.next().unwrap_or("").trim();
    let user = if user.starts_with('<')
        || user.starts_with('[')
        || user.len() > 96
        || user.contains(['\\', ':', '/'])
        || (Profile {
            user: user.into(),
            ..Default::default()
        })
        .check_user()
        .is_err()
    {
        ""
    } else {
        user
    };
    let groups = folder
        .split(['\\', '/'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>();
    if !label(name) || groups.len() > 12 || groups.iter().any(|s| !label(s)) {
        return None;
    }
    let host = Host {
        id: uid(),
        addr: addr.into(),
        port,
        name: name.into(),
        profile: "ask".into(),
        ..Default::default()
    };
    host.check().ok()?;
    Some(json!({"host":host,"folders":groups,"user":user}))
}
pub fn parse(bytes: &[u8], encoding: &str) -> Res<Value> {
    let (text, charset) = decode(bytes, encoding)?;
    let mut in_bookmarks = false;
    let mut folder = "";
    let mut rows = vec![];
    let mut skipped = 0;
    for raw in text.lines() {
        let line = raw.trim();
        if line.starts_with('[') && line.ends_with(']') && !line.contains('=') {
            let section = line[1..line.len() - 1].to_ascii_lowercase();
            in_bookmarks = section == "bookmarks"
                || section
                    .strip_prefix("bookmarks_")
                    .is_some_and(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()));
            folder = "";
            continue;
        }
        if !in_bookmarks || line.is_empty() || line.starts_with(';') {
            continue;
        }
        let Some((name, data)) = line.split_once('=') else {
            continue;
        };
        if name.trim().eq_ignore_ascii_case("subrep") {
            folder = data.trim();
            continue;
        }
        if name.trim().eq_ignore_ascii_case("imgnum") {
            continue;
        }
        match entry(name.trim(), data, folder) {
            Some(row) => rows.push(row),
            None => skipped += 1,
        }
        if rows.len() > 2000 {
            return Err("Слишком много серверов. Раздели экспорт на части до 2000 записей".into());
        }
    }
    if rows.is_empty() {
        return Err(
            "Нет подходящих SSH-сеансов MobaXterm. Нужен экспорт .mxtsessions с разделом Bookmarks"
                .into(),
        );
    }
    Ok(json!({"rows":rows,"skipped":skipped,"encoding":charset,"format":"MobaXterm"}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allowlist_ssh_fields() {
        let text = "[Bookmarks]\r\nSubRep=\r\nImgNum=42\r\nApp= #109#0%example.org%22%<default>%%secret-macro#font#0\n[Bookmarks_1]\nSubRep=Работа\\Сеть\nLab=#72#0%[2001:db8::1]%2222%dev%%secret-key#font\nTelnet=#109#1%example.org%23%other\nBroken=#109#0%invalid host%22%demo\n[Passwords]\nignored=#109#0%example.org%22%secret-user";
        for codec in [encoding_rs::UTF_8, WINDOWS_1251] {
            let (bytes, _, _) = codec.encode(text);
            let v = parse(&bytes, "auto").unwrap();
            assert_eq!(v["rows"].as_array().unwrap().len(), 2);
            assert_eq!(v["skipped"], 2);
            assert_eq!(v["rows"][0]["user"], "");
            assert_eq!(v["rows"][1]["user"], "dev");
            assert_eq!(v["rows"][1]["host"]["port"], 2222);
            assert_eq!(v["rows"][1]["folders"][1], "Сеть");
            assert!(!v.to_string().contains("secret"));
        }
        let bytes: Vec<_> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(
            parse(&bytes, "auto").unwrap()["rows"][1]["folders"][0],
            "Работа"
        );
        assert!(parse(b"[Passwords]\nDemo=#109#0%example.org%22%dev", "auto").is_err());
    }
}
