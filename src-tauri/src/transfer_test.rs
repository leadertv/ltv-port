use super::{OpenFlags, SftpSession, download, suggestion, upload};
use russh_sftp::{
    protocol::{Data, FileAttributes, Handle, SftpHandle, SftpString, Status, StatusCode},
    server,
};
struct Scratch(Option<Vec<u8>>);
fn ok(id: u32) -> Status {
    Status {
        id,
        status_code: StatusCode::Ok,
        error_message: String::new(),
        language_tag: String::new(),
    }
}
impl server::Handler for Scratch {
    type Error = StatusCode;
    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }
    async fn open(
        &mut self,
        id: u32,
        name: SftpString,
        flags: OpenFlags,
        _: FileAttributes,
    ) -> Result<Handle, Self::Error> {
        if name.as_bytes() != b"/scratch/file.txt" {
            return Err(StatusCode::NoSuchFile);
        }
        if flags.contains(OpenFlags::WRITE) {
            if !flags.contains(OpenFlags::EXCLUDE | OpenFlags::CREATE) || self.0.is_some() {
                return Err(StatusCode::Failure);
            }
            self.0 = Some(vec![]);
        }
        Ok(Handle {
            id,
            handle: name.into(),
        })
    }
    async fn close(&mut self, id: u32, _: SftpHandle) -> Result<Status, Self::Error> {
        Ok(ok(id))
    }
    async fn write(
        &mut self,
        id: u32,
        _: SftpHandle,
        off: u64,
        data: Vec<u8>,
    ) -> Result<Status, Self::Error> {
        let file = self.0.as_mut().unwrap();
        if file.len() != off as usize {
            return Err(StatusCode::Failure);
        }
        file.extend(data);
        Ok(ok(id))
    }
    async fn read(
        &mut self,
        id: u32,
        _: SftpHandle,
        off: u64,
        len: u32,
    ) -> Result<Data, Self::Error> {
        let file = self.0.as_ref().unwrap();
        let start = off as usize;
        if start >= file.len() {
            return Err(StatusCode::Eof);
        }
        Ok(Data {
            id,
            data: file[start..file.len().min(start + len as usize)].to_vec(),
        })
    }
}
#[tokio::test]
async fn roundtrip_no_overwrites() {
    let tmp = tempfile::tempdir().unwrap();
    let input = tmp.path().join("input");
    let out = tmp.path().join("output");
    let content = "тест — test\n".repeat(24000);
    std::fs::write(&input, &content).unwrap();
    let (client, server) = tokio::io::duplex(128 * 1024);
    tokio::spawn(server::run(server, Scratch(None)));
    let fs = SftpSession::new(client).await.unwrap();
    let result = upload(&fs, "/scratch".into(), &input, "file.txt")
        .await
        .unwrap();
    assert_eq!(content.len(), result as usize);
    assert!(
        upload(&fs, "/scratch".into(), &input, "file.txt")
            .await
            .is_err()
    );
    let result = download(&fs, "/scratch/file.txt".into(), &out)
        .await
        .unwrap();
    assert_eq!(result as usize, content.len());
    assert!(std::fs::read_to_string(&out).unwrap() == content);
    assert!(
        download(&fs, "/scratch/file.txt".into(), &out)
            .await
            .is_err()
    );
    assert_eq!(suggestion("a\\b.txt"), "download.bin");
    assert_eq!(suggestion("log.txt.exe"), "download.bin");
}
