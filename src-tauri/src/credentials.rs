//! WebDAV passwords, kept in `credentials.json` in the app data directory
//! with owner-only permissions. The OS keychain was tried first, but on macOS
//! an app without a notarized Developer ID signature is asked for the login
//! password on every launch, and signing without notarization gets the app
//! blocked outright — a file the app owns avoids both.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::Manager;

const FILE_NAME: &str = "credentials.json";

#[derive(Default)]
pub struct CredentialStore {
    /// Loaded on first use; None until then.
    entries: Mutex<Option<BTreeMap<String, String>>>,
}

fn file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(FILE_NAME))
}

fn read_file(path: &PathBuf) -> BTreeMap<String, String> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Written to a temporary file first and renamed over the old one, so a crash
/// mid-write never leaves a truncated file behind.
fn write_file(path: &PathBuf, entries: &BTreeMap<String, String>) -> Result<(), String> {
    let dir = path.parent().ok_or("credentials path has no parent")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn with_entries<T>(
    app: &tauri::AppHandle,
    state: &CredentialStore,
    f: impl FnOnce(&mut BTreeMap<String, String>, &PathBuf) -> Result<T, String>,
) -> Result<T, String> {
    let path = file_path(app)?;
    let mut guard = state.entries.lock().map_err(|e| e.to_string())?;
    let entries = guard.get_or_insert_with(|| read_file(&path));
    f(entries, &path)
}

#[tauri::command]
pub fn credential_get(
    account: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, CredentialStore>,
) -> Result<Option<String>, String> {
    with_entries(&app, &state, |entries, _| Ok(entries.get(&account).cloned()))
}

#[tauri::command]
pub fn credential_set(
    account: String,
    password: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, CredentialStore>,
) -> Result<(), String> {
    with_entries(&app, &state, |entries, path| {
        if entries.get(&account) == Some(&password) {
            return Ok(());
        }
        let mut next = entries.clone();
        next.insert(account, password);
        write_file(path, &next)?;
        *entries = next;
        Ok(())
    })
}

#[tauri::command]
pub fn credential_delete(
    account: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, CredentialStore>,
) -> Result<(), String> {
    with_entries(&app, &state, |entries, path| {
        if !entries.contains_key(&account) {
            return Ok(());
        }
        let mut next = entries.clone();
        next.remove(&account);
        write_file(path, &next)?;
        *entries = next;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::{read_file, write_file};
    use std::collections::BTreeMap;

    #[test]
    fn round_trips_and_restricts_permissions() {
        let dir = std::env::temp_dir().join(format!("milkdown-credentials-{}", std::process::id()));
        let path = dir.join("credentials.json");
        let mut entries = BTreeMap::new();
        entries.insert("me@https://dav.example.com".to_string(), "pw".to_string());
        write_file(&path, &entries).expect("write");
        assert_eq!(read_file(&path), entries);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).expect("stat").permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
