//! Directory listing and file reads for the local workspace storage, each in
//! a single IPC round trip. Through tauri-plugin-fs a listing carries no
//! modification time and a read needs a second `stat` for its version, so
//! indexing or refreshing a workspace of thousands of notes cost thousands of
//! extra round trips.

use serde::Serialize;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::Response;

/// Milliseconds since the epoch, exactly as tauri-plugin-fs reports `mtime`:
/// the version string of a document must not change with the API that read it.
fn to_msec(time: std::io::Result<SystemTime>) -> Option<u64> {
    time.ok().map(|t| match t.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_millis() as u64,
        Err(err) => err.duration().as_millis() as u64,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryInfo {
    name: String,
    is_dir: bool,
    size: u64,
    mtime: Option<u64>,
}

fn list(dir: &Path) -> std::io::Result<Vec<DirEntryInfo>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        // Like the plugin's readDir: a symlink to a folder is not a folder.
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        // Like the plugin's stat: size and time are those of the target, so the
        // version here matches the one a read reports.
        let meta = std::fs::metadata(entry.path()).ok();
        out.push(DirEntryInfo {
            name,
            is_dir,
            size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
            mtime: meta.and_then(|m| to_msec(m.modified())),
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn local_list_dir(dir: String) -> Result<Vec<DirEntryInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || list(Path::new(&dir)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Sentinel for "no modification time" in the read header.
const NO_MTIME: u64 = u64::MAX;

/// The file's bytes behind an 8-byte little-endian modification time. The time
/// is taken before reading: a write racing the read then leaves an older
/// version, and the next refresh reads the file again rather than missing it.
fn read(path: &Path) -> std::io::Result<Vec<u8>> {
    let mtime = to_msec(std::fs::metadata(path)?.modified()).unwrap_or(NO_MTIME);
    let data = std::fs::read(path)?;
    let mut out = Vec::with_capacity(8 + data.len());
    out.extend_from_slice(&mtime.to_le_bytes());
    out.extend_from_slice(&data);
    Ok(out)
}

#[tauri::command]
pub async fn local_read_file(path: String) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || read(Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
        .map(Response::new)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_prefixes_the_modification_time() {
        let dir = std::env::temp_dir().join(format!("md-local-fs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.md");
        std::fs::write(&file, "# 标题").unwrap();
        let out = read(&file).unwrap();
        let mtime = u64::from_le_bytes(out[..8].try_into().unwrap());
        assert_eq!(Some(mtime), to_msec(std::fs::metadata(&file).unwrap().modified()));
        assert_eq!(&out[8..], "# 标题".as_bytes());

        std::fs::create_dir(dir.join("sub")).unwrap();
        let mut entries = list(&dir).unwrap();
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(entries.len(), 2);
        assert!(!entries[0].is_dir && entries[0].size == "# 标题".len() as u64 && entries[0].mtime == Some(mtime));
        assert!(entries[1].is_dir);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
