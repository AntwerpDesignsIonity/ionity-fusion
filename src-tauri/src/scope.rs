use std::collections::{BTreeSet, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::util;

const MAX_SCAN_BYTES: usize = 24 * 1024 * 1024; // 24 MiB deep-scan window; SHA-256 hashes the entire file.

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeSection {
    pub name: String,
    pub virtual_address: String,
    pub virtual_size: u64,
    pub raw_offset: String,
    pub raw_size: u64,
    pub entropy: f64,
    pub flags: String,
    pub rwx: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeMitigation {
    pub name: String,
    pub enabled: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeFinding {
    pub category: String,
    pub severity: String, // "high" | "medium" | "low" | "info"
    pub title: String,
    pub detail: String,
    pub matches: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeIoc {
    pub kind: String, // "url" | "ip" | "email" | "registry" | "path" | "secret"
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeHexLine {
    pub offset: String,
    pub hex: String,
    pub ascii: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeAnalysis {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub scanned_bytes: usize,
    pub sha256: String,
    pub format: String,
    pub arch: Option<String>,
    pub subsystem: Option<String>,
    pub entropy: f64,
    pub entropy_profile: Vec<f64>,
    pub risk_score: u32,
    pub risk_level: String,
    pub sections: Vec<ScopeSection>,
    pub mitigations: Vec<ScopeMitigation>,
    pub crypto_constants: Vec<String>,
    pub findings: Vec<ScopeFinding>,
    pub iocs: Vec<ScopeIoc>,
    pub strings_total: usize,
    pub strings_sample: Vec<String>,
    pub imports: Vec<String>,
    pub hex_preview: Vec<ScopeHexLine>,
    pub report_markdown: String,
    pub analyzed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScopeDiff {
    pub path_a: String,
    pub path_b: String,
    pub name_a: String,
    pub name_b: String,
    pub identical: bool,
    pub size_a: u64,
    pub size_b: u64,
    pub size_delta: i64,
    pub sha256_a: String,
    pub sha256_b: String,
    pub format_a: String,
    pub format_b: String,
    pub entropy_a: f64,
    pub entropy_b: f64,
    pub entropy_delta: f64,
    pub first_diff_offset: Option<u64>,
    pub changed_percent: f64,
    pub added_iocs: Vec<String>,
    pub removed_iocs: Vec<String>,
    pub added_strings: Vec<String>,
    pub removed_strings: Vec<String>,
}

fn shannon_entropy(bytes: &[u8]) -> f64 {
    if bytes.is_empty() {
        return 0.0;
    }
    let mut counts = [0u64; 256];
    for &b in bytes {
        counts[b as usize] += 1;
    }
    let len = bytes.len() as f64;
    let mut ent = 0.0;
    for &c in &counts {
        if c > 0 {
            let p = c as f64 / len;
            ent -= p * p.log2();
        }
    }
    (ent * 1000.0).round() / 1000.0
}

fn entropy_profile(bytes: &[u8], bins: usize) -> Vec<f64> {
    if bytes.is_empty() || bins == 0 {
        return vec![];
    }
    let n = bins.min(bytes.len());
    let step = (bytes.len() + n - 1) / n;
    bytes.chunks(step.max(1)).map(shannon_entropy).collect()
}

fn detect_format(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "Empty file".into();
    }
    if bytes.starts_with(b"MZ") {
        if bytes.len() >= 0x40 {
            let pe_off = u32::from_le_bytes([bytes[0x3c], bytes[0x3d], bytes[0x3e], bytes[0x3f]]) as usize;
            if pe_off + 4 <= bytes.len() && &bytes[pe_off..pe_off + 4] == b"PE\0\0" {
                return "PE / Windows executable".into();
            }
        }
        return "MZ (DOS) executable".into();
    }
    if bytes.starts_with(b"\x7fELF") {
        return "ELF binary".into();
    }
    if bytes.starts_with(&[0xfe, 0xed, 0xfa, 0xce])
        || bytes.starts_with(&[0xfe, 0xed, 0xfa, 0xcf])
        || bytes.starts_with(&[0xce, 0xfa, 0xed, 0xfe])
        || bytes.starts_with(&[0xcf, 0xfa, 0xed, 0xfe])
    {
        return "Mach-O".into();
    }
    if bytes.starts_with(&[0xca, 0xfe, 0xba, 0xbe]) {
        return "Java class / Mach-O Universal".into();
    }
    if bytes.starts_with(b"dex\n") {
        return "Dalvik DEX".into();
    }
    if bytes.starts_with(b"\0asm") {
        return "WebAssembly".into();
    }
    if bytes.starts_with(b"SQLite format 3\0") {
        return "SQLite 3".into();
    }
    if bytes.starts_with(b"%PDF-") {
        return "PDF document".into();
    }
    if bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06") {
        return "ZIP container (ZIP/APK/JAR/DOCX)".into();
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return "PNG image".into();
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return "JPEG image".into();
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return "GIF image".into();
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "WebP image".into();
    }
    if bytes.starts_with(&[0x1f, 0x8b]) {
        return "gzip stream".into();
    }
    if bytes.starts_with(&[0xfd, b'7', b'z', b'X', b'Z', 0x00]) {
        return "XZ stream".into();
    }
    if bytes.starts_with(b"BZh") {
        return "bzip2 stream".into();
    }
    if bytes.starts_with(&[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) {
        return "7-Zip archive".into();
    }
    if bytes.starts_with(b"Rar!") {
        return "RAR archive".into();
    }
    if bytes.starts_with(&[0x28, 0xb5, 0x2f, 0xfd]) {
        return "Zstandard stream".into();
    }
    if bytes.starts_with(b"MSCF") {
        return "Microsoft CAB".into();
    }
    if bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) {
        return "OLE2 Compound File".into();
    }
    if bytes.len() > 265 && &bytes[257..262] == b"ustar" {
        return "POSIX tar".into();
    }
    let sample = &bytes[..bytes.len().min(2048)];
    let printable = sample.iter().filter(|&&b| b == 9 || b == 10 || b == 13 || (32..=126).contains(&b)).count();
    if printable * 100 / sample.len().max(1) >= 88 {
        let trimmed = std::str::from_utf8(sample).unwrap_or("").trim_start();
        if trimmed.starts_with('{') || trimmed.starts_with('[') {
            return "JSON document".into();
        }
        if trimmed.starts_with("<!DOCTYPE html") || trimmed.starts_with("<html") {
            return "HTML document".into();
        }
        if trimmed.starts_with("<?xml") || trimmed.starts_with('<') {
            return "XML document".into();
        }
        return "Plain text".into();
    }
    "Unrecognised binary".into()
}

fn u16_le(b: &[u8], off: usize) -> Option<u16> {
    b.get(off..off + 2).map(|s| u16::from_le_bytes([s[0], s[1]]))
}
fn u32_le(b: &[u8], off: usize) -> Option<u32> {
    b.get(off..off + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn parse_pe(bytes: &[u8]) -> (Option<String>, Option<String>, Vec<ScopeSection>, Vec<ScopeMitigation>) {
    let mut sections = Vec::new();
    let mut mitigations = Vec::new();
    let Some(pe_off_u32) = u32_le(bytes, 0x3c) else {
        return (None, None, sections, mitigations);
    };
    let pe_off = pe_off_u32 as usize;
    if bytes.get(pe_off..pe_off + 4) != Some(b"PE\0\0") {
        return (None, None, sections, mitigations);
    }
    let coff = pe_off + 4;
    let machine = u16_le(bytes, coff).unwrap_or(0);
    let num_sections = u16_le(bytes, coff + 2).unwrap_or(0) as usize;
    let opt_size = u16_le(bytes, coff + 16).unwrap_or(0) as usize;
    let arch = match machine {
        0x8664 => Some("x86_64 (AMD64)".into()),
        0x014c => Some("x86 (i386)".into()),
        0xaa64 => Some("ARM64".into()),
        0x01c4 => Some("ARMv7 Thumb-2".into()),
        _ => Some(format!("Machine 0x{machine:04x}")),
    };
    let opt = coff + 20;
    let mut subsystem = None;
    if opt_size >= 72 && opt + 72 <= bytes.len() {
        let sub = u16_le(bytes, opt + 68).unwrap_or(0);
        subsystem = Some(match sub {
            1 => "Native".into(),
            2 => "Windows GUI".into(),
            3 => "Windows CUI (Console)".into(),
            10 => "EFI Application".into(),
            _ => format!("Subsystem {sub}"),
        });
        let dll_chars = u16_le(bytes, opt + 70).unwrap_or(0);
        let aslr = (dll_chars & 0x0040) != 0;
        let heva = (dll_chars & 0x0020) != 0;
        let dep = (dll_chars & 0x0100) != 0;
        let cfg = (dll_chars & 0x4000) != 0;
        mitigations.push(ScopeMitigation {
            name: "ASLR (DYNAMIC_BASE)".into(),
            enabled: aslr,
            detail: if aslr { "DYNAMIC_BASE (0x40) is set.".into() } else { "DYNAMIC_BASE (0x40) is not set.".into() },
        });
        mitigations.push(ScopeMitigation {
            name: "High-entropy VA".into(),
            enabled: heva,
            detail: if heva { "HIGH_ENTROPY_VA (0x20) is set.".into() } else { "HIGH_ENTROPY_VA (0x20) is not set.".into() },
        });
        mitigations.push(ScopeMitigation {
            name: "DEP / NX_COMPAT".into(),
            enabled: dep,
            detail: if dep { "NX_COMPAT (0x100) is set.".into() } else { "NX_COMPAT (0x100) is not set.".into() },
        });
        mitigations.push(ScopeMitigation {
            name: "Control Flow Guard (CFG)".into(),
            enabled: cfg,
            detail: if cfg { "GUARD_CF (0x4000) is set.".into() } else { "GUARD_CF (0x4000) is not set.".into() },
        });
    }
    let sec_start = opt + opt_size;
    for i in 0..num_sections.min(64) {
        let base = sec_start + i * 40;
        if base + 40 > bytes.len() {
            break;
        }
        let raw_name = &bytes[base..base + 8];
        let name = String::from_utf8_lossy(raw_name).trim_end_matches('\0').to_string();
        let vsize = u32_le(bytes, base + 8).unwrap_or(0) as u64;
        let va = u32_le(bytes, base + 12).unwrap_or(0);
        let rsize = u32_le(bytes, base + 16).unwrap_or(0) as u64;
        let roff = u32_le(bytes, base + 20).unwrap_or(0);
        let chars = u32_le(bytes, base + 36).unwrap_or(0);
        let r = (chars & 0x4000_0000) != 0;
        let w = (chars & 0x8000_0000) != 0;
        let x = (chars & 0x2000_0000) != 0;
        let mut flags = String::new();
        if r { flags.push('R'); }
        if w { flags.push('W'); }
        if x { flags.push('X'); }
        let slice_end = (roff as usize).saturating_add(rsize as usize).min(bytes.len());
        let sec_ent = if (roff as usize) < slice_end {
            shannon_entropy(&bytes[roff as usize..slice_end])
        } else {
            0.0
        };
        sections.push(ScopeSection {
            name: if name.is_empty() { format!(".sec{i}") } else { name },
            virtual_address: format!("0x{va:08x}"),
            virtual_size: vsize,
            raw_offset: format!("0x{roff:08x}"),
            raw_size: rsize,
            entropy: sec_ent,
            flags,
            rwx: w && x,
        });
    }
    (arch, subsystem, sections, mitigations)
}

fn parse_elf(bytes: &[u8]) -> (Option<String>, Option<String>, Vec<ScopeMitigation>) {
    let mut mitigations = Vec::new();
    if bytes.len() < 20 || !bytes.starts_with(b"\x7fELF") {
        return (None, None, mitigations);
    }
    let is_64 = bytes[4] == 2;
    let etype = u16_le(bytes, 16).unwrap_or(0);
    let machine = u16_le(bytes, 18).unwrap_or(0);
    let arch = Some(format!(
        "{} ({})",
        match machine {
            0x3e => "x86_64",
            0x03 => "x86",
            0xb7 => "ARM64",
            0x28 => "ARM",
            0xf3 => "RISC-V",
            _ => "ELF",
        },
        if is_64 { "64-bit" } else { "32-bit" }
    ));
    let sub = Some(match etype {
        2 => "ELF Executable".into(),
        3 => "ELF Shared Object / PIE".into(),
        1 => "ELF Relocatable".into(),
        _ => format!("ELF Type {etype}"),
    });
    let pie = etype == 3;
    mitigations.push(ScopeMitigation {
        name: "PIE (Position Independent)".into(),
        enabled: pie,
        detail: if pie { "ET_DYN header indicates PIE / shared library.".into() } else { "ET_EXEC fixed-base binary.".into() },
    });
    (arch, sub, mitigations)
}

fn scan_crypto_constants(bytes: &[u8]) -> Vec<String> {
    let patterns: &[(&str, &[u8])] = &[
        ("AES S-box", &[0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5]),
        ("AES inverse S-box", &[0x52, 0x09, 0x6a, 0xd5, 0x30, 0x36, 0xa5, 0x38]),
        ("SHA-256 round constants", &[0x98, 0x2f, 0x8a, 0x42, 0x91, 0x44, 0x37, 0x71]),
        ("SHA-256 round constants (BE)", &[0x42, 0x8a, 0x2f, 0x98, 0x71, 0x37, 0x44, 0x91]),
        ("MD5 round constants", &[0x78, 0xa4, 0x6a, 0xd7, 0x56, 0xb7, 0xc7, 0xe8]),
        ("ChaCha20/Salsa20 sigma", b"expand 32-byte k"),
        ("RSA OID (rsaEncryption)", &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]),
        ("TEA/XTEA delta constant", &[0xb9, 0x79, 0x37, 0x9e]),
    ];
    let mut found = Vec::new();
    for &(label, needle) in patterns {
        if bytes.windows(needle.len()).any(|w| w == needle) {
            found.push(label.to_string());
        }
    }
    found
}

fn extract_strings(bytes: &[u8], min_len: usize, max_count: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut cur = Vec::new();
    for &b in bytes {
        if (0x20..=0x7e).contains(&b) {
            cur.push(b);
        } else {
            if cur.len() >= min_len {
                if let Ok(s) = std::str::from_utf8(&cur) {
                    let trimmed = s.trim();
                    if trimmed.len() >= min_len && seen.insert(trimmed.to_string()) {
                        out.push(trimmed.to_string());
                        if out.len() >= max_count {
                            return out;
                        }
                    }
                }
            }
            cur.clear();
        }
    }
    if cur.len() >= min_len && out.len() < max_count {
        if let Ok(s) = std::str::from_utf8(&cur) {
            let trimmed = s.trim();
            if trimmed.len() >= min_len && seen.insert(trimmed.to_string()) {
                out.push(trimmed.to_string());
            }
        }
    }
    // Also grab UTF-16LE strings (common in Windows binaries)
    let mut wcur = Vec::new();
    let mut i = 0;
    while i + 1 < bytes.len() && out.len() < max_count {
        let lo = bytes[i];
        let hi = bytes[i + 1];
        if hi == 0 && (0x20..=0x7e).contains(&lo) {
            wcur.push(lo);
            i += 2;
        } else {
            if wcur.len() >= min_len + 1 {
                if let Ok(s) = std::str::from_utf8(&wcur) {
                    let trimmed = s.trim();
                    if trimmed.len() >= min_len + 1 && seen.insert(trimmed.to_string()) {
                        out.push(trimmed.to_string());
                    }
                }
            }
            wcur.clear();
            i += 2;
        }
    }
    out
}

fn extract_iocs_and_imports(strings: &[String]) -> (Vec<ScopeIoc>, Vec<String>) {
    let url_re = Regex::new(r"https?://[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]{4,180}").unwrap();
    let ip_re = Regex::new(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b").unwrap();
    let email_re = Regex::new(r"\b[A-Za-z0-9._%+-]{2,48}@[A-Za-z0-9.-]{2,64}\.[A-Za-z]{2,12}\b").unwrap();
    let reg_re = Regex::new(r"(?i)\b(?:HKEY_[A-Z_]+|HKLM|HKCU|SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run)[\\A-Za-z0-9_ .:-]{3,140}").unwrap();
    let secret_re = Regex::new(r"(?i)(?:sk-[A-Za-z0-9_-]{18,}|AIza[0-9A-Za-z_-]{25,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)").unwrap();
    let dll_re = Regex::new(r"(?i)^[A-Za-z0-9_.-]{2,48}\.(?:dll|so|dylib)$").unwrap();

    let mut seen = BTreeSet::new();
    let mut iocs = Vec::new();
    let mut imports = BTreeSet::new();

    for s in strings {
        if dll_re.is_match(s) && imports.len() < 120 {
            imports.insert(s.clone());
        }
        for m in url_re.find_iter(s) {
            let v = m.as_str().to_string();
            if seen.insert(("url", v.clone())) && iocs.len() < 160 {
                iocs.push(ScopeIoc { kind: "url".into(), value: v });
            }
        }
        for m in ip_re.find_iter(s) {
            let v = m.as_str().to_string();
            if v != "0.0.0.0" && v != "127.0.0.1" && v != "255.255.255.255" && seen.insert(("ip", v.clone())) && iocs.len() < 160 {
                iocs.push(ScopeIoc { kind: "ip".into(), value: v });
            }
        }
        for m in email_re.find_iter(s) {
            let v = m.as_str().to_string();
            if seen.insert(("email", v.clone())) && iocs.len() < 160 {
                iocs.push(ScopeIoc { kind: "email".into(), value: v });
            }
        }
        for m in reg_re.find_iter(s) {
            let v = m.as_str().to_string();
            if seen.insert(("registry", v.clone())) && iocs.len() < 160 {
                iocs.push(ScopeIoc { kind: "registry".into(), value: v });
            }
        }
        for m in secret_re.find_iter(s) {
            let v = m.as_str().to_string();
            let redacted = if v.len() > 12 { format!("{}…{}", &v[..6], &v[v.len() - 4..]) } else { v };
            if seen.insert(("secret", redacted.clone())) && iocs.len() < 160 {
                iocs.push(ScopeIoc { kind: "secret".into(), value: redacted });
            }
        }
    }
    (iocs, imports.into_iter().collect())
}

fn evaluate_findings(
    entropy: f64,
    sections: &[ScopeSection],
    mitigations: &[ScopeMitigation],
    crypto: &[String],
    strings: &[String],
    iocs: &[ScopeIoc],
) -> (Vec<ScopeFinding>, u32, String) {
    let mut findings = Vec::new();
    let mut score: u32 = 0;

    let match_any = |needles: &[&str]| -> Vec<String> {
        let mut hits = Vec::new();
        for s in strings {
            let low = s.to_ascii_lowercase();
            for &n in needles {
                if low.contains(n) && !hits.iter().any(|h: &String| h.eq_ignore_ascii_case(s)) {
                    hits.push(s.chars().take(80).collect());
                    if hits.len() >= 6 {
                        return hits;
                    }
                }
            }
        }
        hits
    };

    if entropy >= 7.2 {
        score += 22;
        findings.push(ScopeFinding {
            category: "Entropy / packing".into(),
            severity: "high".into(),
            title: format!("High file entropy ({entropy:.2} / 8.0)"),
            detail: "Compressed, encrypted or packed payload likely present.".into(),
            matches: vec![format!("Shannon entropy {entropy:.3}")],
        });
    } else if entropy >= 6.5 {
        score += 8;
        findings.push(ScopeFinding {
            category: "Entropy / packing".into(),
            severity: "low".into(),
            title: format!("Elevated entropy ({entropy:.2} / 8.0)"),
            detail: "Contains compressed sections, embedded media or dense code.".into(),
            matches: vec![],
        });
    }

    let rwx_secs: Vec<String> = sections.iter().filter(|s| s.rwx).map(|s| s.name.clone()).collect();
    if !rwx_secs.is_empty() {
        score += 25;
        findings.push(ScopeFinding {
            category: "RWX memory".into(),
            severity: "high".into(),
            title: "Writable and executable sections".into(),
            detail: "Sections marked both W and X are common in self-modifying code or packers.".into(),
            matches: rwx_secs,
        });
    }

    let exec_hits = match_any(&["createprocess", "shellexecute", "winexec", "cmd.exe", "powershell", "/bin/sh", "system(", "popen"]);
    if !exec_hits.is_empty() {
        score += 14;
        findings.push(ScopeFinding {
            category: "Execution".into(),
            severity: "medium".into(),
            title: "Command / process execution APIs".into(),
            detail: "References process spawning or shell invocation primitives.".into(),
            matches: exec_hits,
        });
    }

    let inj_hits = match_any(&["virtualalloc", "writeprocessmemory", "createremotethread", "ntunmapviewofsection", "loadlibrary", "getprocaddress", "dlopen"]);
    if !inj_hits.is_empty() {
        score += 16;
        findings.push(ScopeFinding {
            category: "Injection / code loading".into(),
            severity: "medium".into(),
            title: "Dynamic code loading / memory manipulation".into(),
            detail: "Contains dynamic loader or remote-memory API references.".into(),
            matches: inj_hits,
        });
    }

    let net_hits = match_any(&["wsastartup", "internetopen", "winhttp", "urldownloadtofile", "socket", "connect", "curl", "http://", "https://"]);
    if !net_hits.is_empty() {
        score += 10;
        findings.push(ScopeFinding {
            category: "Network capability".into(),
            severity: "low".into(),
            title: "Network capability surface".into(),
            detail: "References networking APIs or remote endpoints.".into(),
            matches: net_hits,
        });
    }

    let persist_hits = match_any(&["currentversion\\run", "schtasks", "createservice", "regsetvalue", "crontab", "systemd"]);
    if !persist_hits.is_empty() {
        score += 15;
        findings.push(ScopeFinding {
            category: "Persistence".into(),
            severity: "medium".into(),
            title: "Persistence-related APIs or paths".into(),
            detail: "References startup registry keys, scheduled tasks or services.".into(),
            matches: persist_hits,
        });
    }

    let anti_hits = match_any(&["isdebuggerpresent", "checkremotedebuggerpresent", "ntqueryinformationprocess", "outputdebugstring", "ptrace"]);
    if !anti_hits.is_empty() {
        score += 14;
        findings.push(ScopeFinding {
            category: "Anti-analysis".into(),
            severity: "medium".into(),
            title: "Anti-analysis / debugger checks".into(),
            detail: "References debugger-detection or evasion checks.".into(),
            matches: anti_hits,
        });
    }

    let packer_hits = match_any(&["upx0", "upx1", "aspack", "themida", "vmprotect", "pyinstaller", "enigma"]);
    if !packer_hits.is_empty() {
        score += 18;
        findings.push(ScopeFinding {
            category: "Packer hints".into(),
            severity: "high".into(),
            title: "Packer / runtime markers".into(),
            detail: "Detected known packer or bundler signatures in strings.".into(),
            matches: packer_hits,
        });
    }

    let secrets: Vec<String> = iocs.iter().filter(|i| i.kind == "secret").map(|i| i.value.clone()).collect();
    if !secrets.is_empty() {
        score += 24;
        findings.push(ScopeFinding {
            category: "Secret strings".into(),
            severity: "high".into(),
            title: "Potential embedded secrets or keys".into(),
            detail: "Matched token or private-key patterns (values redacted).".into(),
            matches: secrets,
        });
    }

    if !crypto.is_empty() {
        score += 4;
        findings.push(ScopeFinding {
            category: "Crypto / encoding".into(),
            severity: "info".into(),
            title: format!("{} cryptographic constant table(s) detected", crypto.len()),
            detail: "Binary contains standard cipher or hash constants.".into(),
            matches: crypto.to_vec(),
        });
    }

    let missing_mits: Vec<String> = mitigations.iter().filter(|m| !m.enabled).map(|m| m.name.clone()).collect();
    if !missing_mits.is_empty() {
        score += 6;
        findings.push(ScopeFinding {
            category: "Hardening".into(),
            severity: "low".into(),
            title: "Missing compiler / OS mitigations".into(),
            detail: "One or more modern exploit mitigations are disabled.".into(),
            matches: missing_mits,
        });
    }

    let capped = score.min(100);
    let level = if capped >= 60 {
        "High"
    } else if capped >= 28 {
        "Medium"
    } else {
        "Low"
    };
    (findings, capped, level.into())
}

pub fn format_hex_lines(bytes: &[u8], base_offset: u64) -> Vec<ScopeHexLine> {
    bytes
        .chunks(16)
        .enumerate()
        .map(|(idx, chunk)| {
            let off = base_offset + (idx as u64) * 16;
            let hex = chunk.iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(" ");
            let ascii: String = chunk
                .iter()
                .map(|&b| if (0x20..=0x7e).contains(&b) { b as char } else { '.' })
                .collect();
            ScopeHexLine {
                offset: format!("0x{off:08x}"),
                hex,
                ascii,
            }
        })
        .collect()
}

fn build_report_markdown(a: &ScopeAnalysis) -> String {
    let mut md = String::new();
    md.push_str(&format!("# Scope Forensic Report — {}\n\n", a.name));
    md.push_str(&format!("- **Path:** `{}`\n", a.path));
    md.push_str(&format!("- **Format:** {}\n", a.format));
    if let Some(arch) = &a.arch {
        md.push_str(&format!("- **Architecture:** {arch}\n"));
    }
    if let Some(sub) = &a.subsystem {
        md.push_str(&format!("- **Subsystem:** {sub}\n"));
    }
    md.push_str(&format!("- **Size:** {} bytes\n", a.size));
    md.push_str(&format!("- **SHA-256:** `{}`\n", a.sha256));
    md.push_str(&format!("- **Entropy:** {:.3} / 8.0\n", a.entropy));
    md.push_str(&format!("- **Risk:** {} ({}/100)\n\n", a.risk_level, a.risk_score));

    if !a.findings.is_empty() {
        md.push_str("## Findings\n\n");
        for f in &a.findings {
            md.push_str(&format!("- **[{} · {}]** {} — {}\n", f.severity.to_uppercase(), f.category, f.title, f.detail));
        }
        md.push('\n');
    }
    if !a.sections.is_empty() {
        md.push_str("## Sections\n\n| Section | VA | VSize | Raw | RawSize | Entropy | Flags |\n| --- | --- | ---: | --- | ---: | ---: | --- |\n");
        for s in &a.sections {
            md.push_str(&format!("| `{}` | {} | {} | {} | {} | {:.2} | {} |\n", s.name, s.virtual_address, s.virtual_size, s.raw_offset, s.raw_size, s.entropy, s.flags));
        }
        md.push('\n');
    }
    if !a.iocs.is_empty() {
        md.push_str(&format!("## Indicators ({})\n\n", a.iocs.len()));
        for ioc in a.iocs.iter().take(40) {
            md.push_str(&format!("- `{}`: `{}`\n", ioc.kind, ioc.value));
        }
        md.push('\n');
    }
    md
}

fn read_hash_and_window(path: &Path) -> Result<(u64, String, Vec<u8>), String> {
    let mut file = File::open(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?;
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut hasher = Sha256::new();
    let mut window = Vec::with_capacity((size as usize).min(MAX_SCAN_BYTES));
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("Read failed: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        if window.len() < MAX_SCAN_BYTES {
            let take = (MAX_SCAN_BYTES - window.len()).min(n);
            window.extend_from_slice(&buf[..take]);
        }
    }
    let sha256 = hex::encode(hasher.finalize());
    Ok((size, sha256, window))
}

#[tauri::command]
pub fn scope_analyze_file(path: String) -> Result<ScopeAnalysis, String> {
    let p = Path::new(path.trim());
    if !p.is_file() {
        return Err("Select an existing file to analyze.".into());
    }
    let (size, sha256, bytes) = read_hash_and_window(p)?;
    let format = detect_format(&bytes);
    let entropy = shannon_entropy(&bytes);
    let profile = entropy_profile(&bytes, 32);

    let (arch, subsystem, sections, mitigations) = if format.starts_with("PE") {
        parse_pe(&bytes)
    } else if format.starts_with("ELF") {
        let (a, s, m) = parse_elf(&bytes);
        (a, s, Vec::new(), m)
    } else {
        (None, None, Vec::new(), Vec::new())
    };

    let crypto = scan_crypto_constants(&bytes);
    let strings = extract_strings(&bytes, 5, 1800);
    let (iocs, imports) = extract_iocs_and_imports(&strings);
    let (findings, risk_score, risk_level) = evaluate_findings(entropy, &sections, &mitigations, &crypto, &strings, &iocs);
    let hex_preview = format_hex_lines(&bytes[..bytes.len().min(2048)], 0);

    let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("artifact").to_string();
    let mut analysis = ScopeAnalysis {
        path: util::display_path(p),
        name,
        size,
        scanned_bytes: bytes.len(),
        sha256,
        format,
        arch,
        subsystem,
        entropy,
        entropy_profile: profile,
        risk_score,
        risk_level,
        sections,
        mitigations,
        crypto_constants: crypto,
        findings,
        iocs,
        strings_total: strings.len(),
        strings_sample: strings.into_iter().take(260).collect(),
        imports,
        hex_preview,
        report_markdown: String::new(),
        analyzed_at: util::now_iso(),
    };
    analysis.report_markdown = build_report_markdown(&analysis);
    Ok(analysis)
}

#[tauri::command]
pub fn scope_hex_slice(path: String, offset: u64, length: Option<usize>) -> Result<Vec<ScopeHexLine>, String> {
    let p = Path::new(path.trim());
    let mut file = File::open(p).map_err(|e| format!("Could not open file: {e}"))?;
    let len = length.unwrap_or(2048).clamp(64, 8192);
    file.seek(SeekFrom::Start(offset)).map_err(|e| format!("Seek failed: {e}"))?;
    let mut buf = vec![0u8; len];
    let n = file.read(&mut buf).map_err(|e| format!("Read failed: {e}"))?;
    buf.truncate(n);
    Ok(format_hex_lines(&buf, offset))
}

#[tauri::command]
pub fn scope_diff_files(path_a: String, path_b: String) -> Result<ScopeDiff, String> {
    let pa = Path::new(path_a.trim());
    let pb = Path::new(path_b.trim());
    if !pa.is_file() || !pb.is_file() {
        return Err("Both files must exist to run a binary diff.".into());
    }
    let (size_a, sha256_a, bytes_a) = read_hash_and_window(pa)?;
    let (size_b, sha256_b, bytes_b) = read_hash_and_window(pb)?;
    let format_a = detect_format(&bytes_a);
    let format_b = detect_format(&bytes_b);
    let entropy_a = shannon_entropy(&bytes_a);
    let entropy_b = shannon_entropy(&bytes_b);

    let min_len = bytes_a.len().min(bytes_b.len());
    let max_len = bytes_a.len().max(bytes_b.len());
    let mut first_diff = None;
    let mut diff_count: usize = max_len - min_len;
    for i in 0..min_len {
        if bytes_a[i] != bytes_b[i] {
            if first_diff.is_none() {
                first_diff = Some(i as u64);
            }
            diff_count += 1;
        }
    }
    if first_diff.is_none() && size_a != size_b {
        first_diff = Some(min_len as u64);
    }
    let changed_percent = if max_len == 0 {
        0.0
    } else {
        ((diff_count as f64 / max_len as f64) * 10000.0).round() / 100.0
    };

    let str_a: BTreeSet<String> = extract_strings(&bytes_a, 6, 1200).into_iter().collect();
    let str_b: BTreeSet<String> = extract_strings(&bytes_b, 6, 1200).into_iter().collect();
    let (iocs_a, _) = extract_iocs_and_imports(&str_a.iter().cloned().collect::<Vec<_>>());
    let (iocs_b, _) = extract_iocs_and_imports(&str_b.iter().cloned().collect::<Vec<_>>());
    let set_iocs_a: BTreeSet<String> = iocs_a.into_iter().map(|i| format!("{}: {}", i.kind, i.value)).collect();
    let set_iocs_b: BTreeSet<String> = iocs_b.into_iter().map(|i| format!("{}: {}", i.kind, i.value)).collect();

    Ok(ScopeDiff {
        path_a: util::display_path(pa),
        path_b: util::display_path(pb),
        name_a: pa.file_name().and_then(|s| s.to_str()).unwrap_or("A").into(),
        name_b: pb.file_name().and_then(|s| s.to_str()).unwrap_or("B").into(),
        identical: sha256_a == sha256_b && size_a == size_b,
        size_a,
        size_b,
        size_delta: size_b as i64 - size_a as i64,
        sha256_a,
        sha256_b,
        format_a,
        format_b,
        entropy_a,
        entropy_b,
        entropy_delta: ((entropy_b - entropy_a) * 1000.0).round() / 1000.0,
        first_diff_offset: first_diff,
        changed_percent,
        added_iocs: set_iocs_b.difference(&set_iocs_a).take(60).cloned().collect(),
        removed_iocs: set_iocs_a.difference(&set_iocs_b).take(60).cloned().collect(),
        added_strings: str_b.difference(&str_a).take(80).cloned().collect(),
        removed_strings: str_a.difference(&str_b).take(80).cloned().collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_format_entropy_crypto_and_iocs() {
        assert_eq!(detect_format(b"\x7fELF\x02\x01\x01\x00"), "ELF binary");
        assert_eq!(detect_format(b"%PDF-1.7\n"), "PDF document");
        assert!(shannon_entropy(b"aaaaaaaaaa") < 0.01);
        let aes = [0x00, 0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x00];
        assert!(scan_crypto_constants(&aes).iter().any(|c| c.contains("AES S-box")));
        let strings = vec!["https://scope.ionity.co.za/mcp".to_string(), "kernel32.dll".to_string()];
        let (iocs, imports) = extract_iocs_and_imports(&strings);
        assert!(iocs.iter().any(|i| i.kind == "url"));
        assert!(imports.contains(&"kernel32.dll".to_string()));
    }
}
