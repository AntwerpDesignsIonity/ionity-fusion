# Ionity Fusion — Vault & Folder-Memory Crypto Specification

**Version:** 1.0 · **Policy:** 986 AED · **Licence:** MIT core / License AED 900 · **Owner:** Ionity Global (Pty) Ltd
**Applies to:** Ionity Fusion 1.0.0 (`ionity-vault/1`, note schema `ionity.ai/1.0`) · **Updated:** 2026-12-26
**Implementation:** `src-tauri/src/crypto.rs`, `src-tauri/src/device_key.rs`, `src-tauri/src/notes.rs`

This document describes exactly how Ionity Fusion encrypts the local vault (`fusion.vault` / `.ionityvault` exports) and how append-only folder memory (`.ionity.ai`) is hash-chained. Parameters below match the shipping Rust code.

## 1. Vault file format (`ionity-vault/1`)

The vault is a JSON envelope encrypted as a single authenticated blob; plaintext only exists in process memory while unlocked.

```json
{
  "format": "ionity-vault/1",
  "kdf": "argon2id",
  "kdf_params": "m=19456,t=2,p=1",
  "salt": "<base64, 16 bytes>",
  "nonce": "<base64, 12 bytes>",
  "ciphertext": "<base64, AES-256-GCM ciphertext || 16-byte tag>"
}
```

| Property | Value |
| --- | --- |
| Cipher | AES-256-GCM (256-bit key, 128-bit authentication tag appended by `aes-gcm`) |
| Associated data (AAD) | ASCII bytes `ionity-vault/1` — authenticated, never encrypted |
| Nonce | 96-bit (12 bytes), generated from the OS CSPRNG (`OsRng`) on **every save/seal** |
| Salt | 128-bit (16 bytes), generated from `OsRng` when a vault is created |
| KDF | Argon2id, version `0x13`, output 32 bytes |
| KDF parameters | `m = 19456` KiB (19 MiB), `t = 2` iterations, `p = 1` lane (OWASP minimum profile) |
| Plaintext | Compact JSON of the vault data, held in `Zeroizing` buffers and zeroized on drop/lock |
| AAD/format mismatch | Rejected before decryption; GCM tag failure aborts the unlock with a tamper/wrong-secret error |

### 1.1 Nonce discipline

- A fresh random 96-bit nonce is drawn for **every** encryption operation (`seal`, including every vault save and every `.ionityvault` export). Nonces are stored alongside the ciphertext in the envelope.
- Nonces are never derived from counters, timestamps, file paths or content, and are never reused with the same key.
- The AES-GCM key is unique per vault (fresh salt + secret) and per export (fresh passphrase + fresh salt); a 96-bit random nonce with a per-vault key keeps collision probability negligible for desktop save volumes.
- Decryption checks the nonce is exactly 12 bytes and the format is `ionity-vault/1`; anything else is rejected.
- A re-seal with the same session key produces different ciphertext (covered by the unit test `crypto::tests::roundtrip_and_wrong_password`, which asserts `sealed_a != sealed_b`).

### 1.2 Key derivation and modes

**Passphrase mode (optional; OFF by default)**
1. The user chooses a launch passphrase; it is never stored.
2. A 16-byte random salt is stored in the envelope.
3. `key = Argon2id(passphrase_utf8, salt, m=19456 KiB, t=2, p=1, out_len=32)`.
4. The derived key encrypts/decrypts the vault. A wrong passphrase fails the GCM tag check.

**Device-key mode (default on a trusted PC)**
1. On vault creation Fusion generates a random high-entropy secret from the OS CSPRNG (the same code path used for automatic creation; 32 random bytes, base64-encoded).
2. That secret is wrapped with the operating-system user protection and written to `device.key` beside the vault:
   - **Windows:** DPAPI `CryptProtectData` with current-user scope (no machine scope, no extra entropy).
   - **Linux/macOS:** 0600 permission-restricted key file fallback (documented fallback; upgradeable to Secret Service without changing the vault format).
3. On launch the wrapped secret is unwrapped for the current OS user and passed through the same Argon2id derivation (fresh vault salt) to obtain the 32-byte AES key. The vault opens without a prompt on that PC/user only.
4. Enabling passphrase mode re-encrypts the vault with a key derived from the user passphrase and removes `device.key`. Lock screen is independent: it shows the unlock screen on launch (still using the device key unless passphrase mode is on).

### 1.3 Portable exports (`.ionityvault`)

- Exports are sealed with `create_vault` / `seal_portable`: **fresh 16-byte salt**, **fresh 12-byte nonce**, key derived from the export passphrase via the same Argon2id parameters and format `ionity-vault/1`.
- Export bundles include memories, chunks/embeddings, chats, projects, tasks, skills and settings needed to restore context.
- **Secrets are excluded:** API keys, connector OAuth tokens/headers, CLI provider tokens and database DSNs are not exported.
- Import decrypts and validates the GCM tag before merging; a modified or truncated file is rejected.
- Cloud backup (optional) uploads only this already-encrypted ciphertext to Firebase; Google/Firebase never receives the passphrase or plaintext.

## 2. `.ionity.ai` folder-memory hash chain

`.ionity.ai` is a readable HTML5 document in each workspace/folder containing:

1. a human-readable "What is alive in this folder" summary,
2. a newest-first log for people,
3. a machine-readable `<script type="application/json" id="ionity-ai-state">` block with `schema: "ionity.ai/1.0"`, workspace/folder metadata and `entries[]`.

Each entry contains: `seq`, `timestamp`, `kind`, `title`, `summary`, `details`, `files[]`, `tags[]`, `actor` (client/device/hostname/username/locale/timezone and, only with explicit consent, coarse geolocation), `workspace`, `folder`, `prev_hash`, `hash`.

**Hash rule (exact):**

```text
canonical = JSON.stringify({
  seq, timestamp, kind, title, summary, details, files, tags, actor, workspace, folder
})                      // serde_json::Value map with BTreeMap ordering => stable key order
hash = SHA-256_hex(prev_hash + "\n" + canonical)
```

- The first entry links to `prev_hash = "GENESIS"`; each later entry's `prev_hash` equals the previous entry's `hash`. `seq` starts at 1 and increments by one.
- Entries are append-only. A new entry is refused if the existing chain fails verification.
- `verify_chain` recomputes the chain from genesis and reports the first entry whose sequence, previous link or recomputed hash does not match. The Integrity report exposes this verification to the user.
- Foreign or pre-existing `.ionity.ai` files are adopted by backing up the original as `.ionity.ai.bak-<timestamp>` and starting a verifiable chain; foreign content is not destroyed.
- Secrets (API keys, tokens, DSNs) are not written into `.ionity.ai`; chat/attachment logging records names and paths, not secret values.
- The vault (encrypted) and `.ionity.ai` (plain, hash-chained for auditability) are separate stores: `.ionity.ai` protects **integrity and recall**, the vault protects **confidentiality at rest**.

## 3. De-identification before ML/dataset writes

Before any de-identified ML dataset or telemetry outbox write, text is scrubbed with regular expressions for emails (`[EMAIL_REDACTED]`), API tokens/keys (`[TOKEN_REDACTED]`) and phone numbers (`[PHONE_REDACTED]`). Raw AI logs are stored separately and are never mixed into training datasets. Sharing de-identified ML examples is opt-in (default OFF) and disabled automatically whenever **no-network mode** is ON.

## 4. No-network mode

When ON, the backend refuses non-local model routes for chat, agent runs, sub-agents and background missions; disables ML sharing, MCP auto-connect, geolocation lookups and Autopilot; and rejects conflicting preference changes. Local runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan) keep working. For a hard guarantee, block outbound traffic for Ionity Fusion at the OS firewall; see `https://ai.ionity.co.za/trust`.

## 5. Threat model and limits

- **Protects:** vault confidentiality and integrity at rest, tamper-evidence of `.ionity.ai` chains, accidental secret export, remote code routes when no-network mode is ON.
- **Does not protect against:** a compromised OS account/malware running as the unlocked user while the vault is open; a cloud provider the user explicitly configures (that provider receives the prompt/context sent); loss of the passphrase (no backdoor/recovery key exists).
- **No telemetry by default.** The desktop app has no Ionity telemetry endpoint; public-site analytics are aggregate Cloudflare Web Analytics only.

## 6. Verification

- `cargo test --manifest-path src-tauri/Cargo.toml crypto` exercises AES-256-GCM roundtrip, wrong-passphrase rejection, no plaintext leakage in the envelope and fresh-nonce re-sealing.
- `cargo test --manifest-path src-tauri/Cargo.toml notes` exercises chain hashing and tamper detection.
- Constants are visible in `src-tauri/src/crypto.rs` (`VAULT_FORMAT`, `AAD`, `SALT_LEN`, `NONCE_LEN`, `derive_key`) and `src-tauri/src/notes.rs` (`hash_payload`, `verify_chain`).

_© 2018–2026 Ionity Global (Pty) Ltd · Centurion, Gauteng, South Africa · ai@ionity.today · Proudly South African._
