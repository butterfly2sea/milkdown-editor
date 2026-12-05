//! Passwords live in the OS credential store (Keychain, Credential Manager,
//! Secret Service) instead of the webview's localStorage, where any script and
//! any backup of the profile could read them in plain text.

const SERVICE: &str = "com.milkdown.editor";

fn entry(account: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    // The platform stores may block on IPC (Secret Service talks D-Bus), so
    // keep them off the async runtime's worker threads.
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn secret_get(account: String) -> Result<Option<String>, String> {
    blocking(move || match entry(&account)?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    })
    .await
}

#[tauri::command]
pub async fn secret_set(account: String, password: String) -> Result<(), String> {
    blocking(move || entry(&account)?.set_password(&password).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn secret_delete(account: String) -> Result<(), String> {
    blocking(move || match entry(&account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    })
    .await
}
