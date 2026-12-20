//! Device-bound vault key wrapping.
//!
//! When passphrase login is OFF (the default), the vault is still AES-256-GCM encrypted with a
//! random secret. That secret is wrapped with the operating-system user protection before being
//! stored next to the vault:
//!   - Windows: DPAPI (`CryptProtectData`, current-user scope)
//!   - Linux/macOS: a 0600 permission-restricted key file (documented fallback; can be upgraded to
//!     the desktop Secret Service without changing the vault format)
//!
//! Removing `device.key` (or moving the vault to another PC) forces the recovery passphrase.

use crate::util::write_atomic;
use anyhow::{anyhow, Context, Result};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use std::path::{Path, PathBuf};

fn key_path(app_dir: &Path) -> PathBuf {
    app_dir.join("device.key")
}

#[cfg(windows)]
fn protect(data: &[u8]) -> Result<Vec<u8>> {
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};
    use windows_sys::Win32::Foundation::LocalFree;
    let mut input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe {
        CryptProtectData(
            &mut input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            0,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(anyhow!("Windows DPAPI could not protect the device key."));
    }
    let result = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe { LocalFree(output.pbData as *mut _) };
    Ok(result)
}

#[cfg(windows)]
fn unprotect(data: &[u8]) -> Result<Vec<u8>> {
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    use windows_sys::Win32::Foundation::LocalFree;
    let mut input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe {
        CryptUnprotectData(
            &mut input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            0,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(anyhow!("Windows DPAPI could not unlock the device key."));
    }
    let result = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe { LocalFree(output.pbData as *mut _) };
    Ok(result)
}

#[cfg(not(windows))]
fn protect(data: &[u8]) -> Result<Vec<u8>> {
    Ok(data.to_vec())
}

#[cfg(not(windows))]
fn unprotect(data: &[u8]) -> Result<Vec<u8>> {
    Ok(data.to_vec())
}

/// Wrap `secret` with the OS user protection and store it in `<app_dir>/device.key`.
pub fn save(app_dir: &Path, secret: &str) -> Result<()> {
    let wrapped = protect(secret.as_bytes()).context("protect device key")?;
    let encoded = B64.encode(wrapped);
    let path = key_path(app_dir);
    write_atomic(&path, encoded.as_bytes()).context("write device.key")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(&path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o600);
            let _ = std::fs::set_permissions(&path, perms);
        }
    }
    Ok(())
}

/// Load and unwrap the device secret. Returns `None` when no device key exists or it cannot be
/// unwrapped (for example after moving the vault to another Windows user or PC).
pub fn load(app_dir: &Path) -> Option<String> {
    let encoded = std::fs::read_to_string(key_path(app_dir)).ok()?;
    let wrapped = B64.decode(encoded.trim()).ok()?;
    let plain = unprotect(&wrapped).ok()?;
    String::from_utf8(plain).ok().filter(|s| !s.is_empty())
}

pub fn clear(app_dir: &Path) {
    let _ = std::fs::remove_file(key_path(app_dir));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_secret_roundtrip_and_clear() {
        let dir = std::env::temp_dir().join(format!("ionity-device-key-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(load(&dir).is_none());
        save(&dir, "secret-value-123").unwrap();
        assert_eq!(load(&dir).as_deref(), Some("secret-value-123"));
        clear(&dir);
        assert!(load(&dir).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
