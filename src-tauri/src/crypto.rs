use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{anyhow, Context, Result};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

pub const VAULT_FORMAT: &str = "ionity-vault/1";
const AAD: &[u8] = b"ionity-vault/1";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;

/// Envelope written to disk. Every field needed to derive the key is stored here;
/// the passphrase is never persisted.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Envelope {
    pub format: String,
    pub kdf: String,
    pub kdf_params: String,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
}

/// Holds the derived key for an unlocked vault. Zeroized on drop.
pub struct VaultCipher {
    salt: [u8; SALT_LEN],
    key: Zeroizing<[u8; 32]>,
}

impl std::fmt::Debug for VaultCipher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("VaultCipher(redacted)")
    }
}

fn derive_key(password: &str, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
    if password.is_empty() {
        return Err(anyhow!("A vault passphrase is required."));
    }
    // Argon2id, 19 MiB, 2 iterations, 1 lane, 32-byte key (OWASP minimum profile).
    let params = Params::new(19 * 1024, 2, 1, Some(32)).map_err(|e| anyhow!("KDF parameters: {e}"))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password.as_bytes(), salt, key.as_mut())
        .map_err(|e| anyhow!("Key derivation failed: {e}"))?;
    Ok(key)
}

fn seal_with_key(key: &[u8; 32], salt: &[u8; SALT_LEN], plaintext: &[u8]) -> Result<Envelope> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("Invalid key length"))?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, Payload { msg: plaintext, aad: AAD })
        .map_err(|_| anyhow!("Encryption failed"))?;
    Ok(Envelope {
        format: VAULT_FORMAT.into(),
        kdf: "argon2id".into(),
        kdf_params: "m=19456,t=2,p=1".into(),
        salt: B64.encode(salt),
        nonce: B64.encode(nonce_bytes),
        ciphertext: B64.encode(ciphertext),
    })
}

fn open_with_key(key: &[u8; 32], envelope: &Envelope) -> Result<Vec<u8>> {
    if envelope.format != VAULT_FORMAT {
        return Err(anyhow!("Unsupported vault format '{}'.", envelope.format));
    }
    let nonce_bytes = B64.decode(&envelope.nonce).context("Invalid vault nonce")?;
    if nonce_bytes.len() != NONCE_LEN {
        return Err(anyhow!("Invalid vault nonce length."));
    }
    let ciphertext = B64.decode(&envelope.ciphertext).context("Invalid vault ciphertext")?;
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("Invalid key length"))?;
    cipher
        .decrypt(Nonce::from_slice(&nonce_bytes), Payload { msg: &ciphertext, aad: AAD })
        .map_err(|_| anyhow!("Incorrect passphrase, or the vault file has been altered."))
}

impl VaultCipher {
    pub fn seal<T: Serialize>(&self, value: &T) -> Result<Vec<u8>> {
        let plaintext = Zeroizing::new(serde_json::to_vec(value)?);
        let envelope = seal_with_key(&self.key, &self.salt, &plaintext)?;
        Ok(serde_json::to_vec_pretty(&envelope)?)
    }

    pub fn open<T: DeserializeOwned>(&self, bytes: &[u8]) -> Result<T> {
        let envelope: Envelope = serde_json::from_slice(bytes).context("Vault file is not a valid Ionity vault")?;
        let plaintext = Zeroizing::new(open_with_key(&self.key, &envelope)?);
        serde_json::from_slice(&plaintext).context("Vault contents could not be read")
    }

    pub fn from_password_and_bytes<T: DeserializeOwned>(bytes: &[u8], password: &str) -> Result<(Self, T)> {
        let envelope: Envelope = serde_json::from_slice(bytes).context("Not a valid Ionity vault file")?;
        if envelope.format != VAULT_FORMAT {
            return Err(anyhow!("Unsupported vault format '{}'.", envelope.format));
        }
        let salt_vec = B64.decode(&envelope.salt).context("Invalid vault salt")?;
        if salt_vec.len() != SALT_LEN {
            return Err(anyhow!("Invalid vault salt length."));
        }
        let mut salt = [0u8; SALT_LEN];
        salt.copy_from_slice(&salt_vec);
        let key = derive_key(password, &salt)?;
        let plaintext = Zeroizing::new(open_with_key(&key, &envelope)?);
        let value: T = serde_json::from_slice(&plaintext).context("Vault contents could not be read")?;
        Ok((Self { salt, key }, value))
    }
}

/// Create a brand-new encrypted vault for `value` with a fresh salt.
pub fn create_vault<T: Serialize>(value: &T, password: &str) -> Result<(VaultCipher, Vec<u8>)> {
    let mut salt = [0u8; SALT_LEN];
    OsRng.fill_bytes(&mut salt);
    let key = derive_key(password, &salt)?;
    let cipher = VaultCipher { salt, key };
    let bytes = cipher.seal(value)?;
    Ok((cipher, bytes))
}

/// Unlock an existing encrypted vault.
pub fn open_vault<T: DeserializeOwned>(bytes: &[u8], password: &str) -> Result<(VaultCipher, T)> {
    VaultCipher::from_password_and_bytes(bytes, password)
}

/// Encrypt a portable export with a fresh salt derived from the export passphrase.
pub fn seal_portable<T: Serialize>(value: &T, passphrase: &str) -> Result<Vec<u8>> {
    let (_, bytes) = create_vault(value, passphrase)?;
    Ok(bytes)
}

/// Decrypt a portable export; the embedded salt makes it independent of the local vault.
pub fn open_portable<T: DeserializeOwned>(bytes: &[u8], passphrase: &str) -> Result<T> {
    let (_, value) = open_vault(bytes, passphrase)?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Serialize, Deserialize, PartialEq, Debug)]
    struct Sample {
        name: String,
        count: u32,
    }

    #[test]
    fn roundtrip_and_wrong_password() {
        let sample = Sample { name: "Ionity Fusion".into(), count: 900 };
        let (cipher, bytes) = create_vault(&sample, "correct horse battery staple").unwrap();
        // No plaintext leakage in the envelope.
        assert!(!String::from_utf8_lossy(&bytes).contains("Ionity Fusion"));
        let (_cipher2, opened): (VaultCipher, Sample) = open_vault(&bytes, "correct horse battery staple").unwrap();
        assert_eq!(opened, sample);
        let failed: Result<(VaultCipher, Sample)> = open_vault(&bytes, "wrong password");
        assert!(failed.is_err());
        // Re-sealing with the same session cipher uses a fresh nonce.
        let sealed_a = cipher.seal(&sample).unwrap();
        let sealed_b = cipher.seal(&sample).unwrap();
        assert_ne!(sealed_a, sealed_b);
    }

    #[test]
    fn portable_export_roundtrip() {
        let sample = Sample { name: "Export".into(), count: 7 };
        let bytes = seal_portable(&sample, "export-secret").unwrap();
        let opened: Sample = open_portable(&bytes, "export-secret").unwrap();
        assert_eq!(opened, sample);
    }
}
