use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock};

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use regex::Regex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

use crate::chat_report;
use crate::models::{ChatMessage, Dashboard};
use crate::state::{push_activity, AppState};
use crate::util::{display_path, is_ignored_dir, new_id, now_iso, strip_ansi, truncate_chars, write_atomic};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

// ---------------------------------------------------------------------------
// 1) Archive (ZIP / TAR.GZ + RAR via installed WinRAR/7-Zip/rar, else zip)
// ---------------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchiveResult {
    pub path: String,
    pub format: String,
    pub bytes: u64,
}

fn zip_dir(src: &Path, dst: &Path) -> Result<u64, String> {
    if let Some(parent) = dst.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let file = File::create(dst).map_err(|e| format!("Could not create archive: {e}"))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let base = src.parent().unwrap_or(src);
    let root_name = src.file_name().and_then(|n| n.to_str()).unwrap_or("archive");
    if src.is_dir() {
        for entry in WalkDir::new(src).into_iter().filter_entry(|e| {
            if e.depth() == 0 { return true; }
            !e.file_name().to_string_lossy().starts_with(".git")
        }).flatten() {
            let path = entry.path();
            let Ok(rel) = path.strip_prefix(base) else { continue };
            let name = rel.to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                let _ = zip.add_directory(format!("{name}/"), options);
            } else if path.is_file() {
                if entry.metadata().map(|m| m.len()).unwrap_or(0) > 80 * 1024 * 1024 { continue; }
                zip.start_file(name, options).map_err(|e| e.to_string())?;
                let mut f = File::open(path).map_err(|e| e.to_string())?;
                std::io::copy(&mut f, &mut zip).map_err(|e| e.to_string())?;
            }
        }
    } else {
        zip.start_file(root_name, options).map_err(|e| e.to_string())?;
        let mut f = File::open(src).map_err(|e| e.to_string())?;
        std::io::copy(&mut f, &mut zip).map_err(|e| e.to_string())?;
    }
    zip.finish().map_err(|e| format!("Could not finish archive: {e}"))?;
    Ok(fs::metadata(dst).map(|m| m.len()).unwrap_or(0))
}

fn tar_gz_dir(src: &Path, dst: &Path) -> Result<u64, String> {
    if let Some(parent) = dst.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let file = File::create(dst).map_err(|e| format!("Could not create tar.gz: {e}"))?;
    let enc = GzEncoder::new(file, Compression::default());
    let mut tar = tar::Builder::new(enc);
    if src.is_dir() {
        tar.append_dir_all(src.file_name().and_then(|n| n.to_str()).unwrap_or("archive"), src).map_err(|e| e.to_string())?;
    } else {
        tar.append_path_with_name(src, src.file_name().and_then(|n| n.to_str()).unwrap_or("file")).map_err(|e| e.to_string())?;
    }
    let enc = tar.into_inner().map_err(|e| e.to_string())?;
    enc.finish().map_err(|e| e.to_string())?;
    Ok(fs::metadata(dst).map(|m| m.len()).unwrap_or(0))
}

fn external_rar(src: &Path, dst: &Path) -> Result<u64, String> {
    if let Some(parent) = dst.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let target = src.to_string_lossy().to_string();
    let out = dst.to_string_lossy().to_string();
    let candidates: Vec<(&str, Vec<String>)> = vec![
        ("rar.exe", vec!["a".into(), "-r".into(), "-inul".into(), out.clone(), target.clone()]),
        ("WinRAR.exe", vec!["a".into(), "-r".into(), "-inul".into(), out.clone(), target.clone()]),
        (r"C:\Program Files\WinRAR\Rar.exe", vec!["a".into(), "-r".into(), "-inul".into(), out.clone(), target.clone()]),
        (r"C:\Program Files\WinRAR\WinRAR.exe", vec!["a".into(), "-r".into(), "-inul".into(), out.clone(), target.clone()]),
        ("7z.exe", vec!["a".into(), "-t7z".into(), out.clone(), target.clone()]),
        (r"C:\Program Files\7-Zip\7z.exe", vec!["a".into(), "-t7z".into(), out.clone(), target.clone()]),
    ];
    for (exe, args) in candidates {
        let mut cmd = Command::new(exe);
        cmd.args(&args);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(st) = cmd.status() {
            if st.success() && dst.is_file() {
                return Ok(fs::metadata(dst).map(|m| m.len()).unwrap_or(0));
            }
        }
    }
    Err("No RAR/7-Zip executable (rar.exe, WinRAR, 7z) found on PATH. Saved a fully compatible .zip archive instead?".into())
}

#[tauri::command]
pub fn workspace_archive_create(state: State<'_, AppState>, relative_path: String, format: Option<String>) -> Result<ArchiveResult, String> {
    let root = state
        .load_settings()
        .active_workspace
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| state.download_dir());
    let rel = relative_path.trim().replace('\\', "/").trim_matches('/').to_string();
    if rel.is_empty() || rel.contains("..") {
        return Err("Invalid path to archive.".into());
    }
    let src = root.join(&rel);
    if !src.exists() {
        return Err(format!("Path does not exist: {rel}"));
    }
    let fmt = format.unwrap_or_else(|| "zip".into()).to_lowercase();
    let base_name = src.file_name().and_then(|n| n.to_str()).unwrap_or("archive");
    let out_dir = src.parent().unwrap_or(&root);
    let (dst, used_format, bytes) = match fmt.as_str() {
        "rar" => {
            let dst = out_dir.join(format!("{base_name}.rar"));
            match external_rar(&src, &dst) {
                Ok(n) => (dst, "rar".to_string(), n),
                Err(e) => {
                    let fallback = out_dir.join(format!("{base_name}.zip"));
                    let n = zip_dir(&src, &fallback)?;
                    (fallback, format!("zip (RAR unavailable: {e})"), n)
                }
            }
        }
        "tar.gz" | "tgz" => {
            let dst = out_dir.join(format!("{base_name}.tar.gz"));
            let n = tar_gz_dir(&src, &dst)?;
            (dst, "tar.gz".to_string(), n)
        }
        _ => {
            let dst = out_dir.join(format!("{base_name}.zip"));
            let n = zip_dir(&src, &dst)?;
            (dst, "zip".to_string(), n)
        }
    };
    let shown = display_path(&dst);
    let _ = state.vault_write(|v, _| {
        push_activity(v, "export", &format!("Archived {} as {}", rel, used_format), &shown, Some(&display_path(&root)), None);
        Ok(())
    });
    Ok(ArchiveResult { path: shown, format: used_format, bytes })
}

// ---------------------------------------------------------------------------
// 2) Decode / extract archives & decode base64 / hex / gzip / data URLs
// ---------------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DecodeResult {
    pub kind: String,
    pub output: String,
    pub saved_path: Option<String>,
}

fn try_decode_base64(text: &str) -> Option<Vec<u8>> {
    let cleaned: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.len() < 8 || cleaned.len() % 4 != 0 {
        return None;
    }
    if !cleaned.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=')) {
        return None;
    }
    let data = B64.decode(cleaned.as_bytes()).ok()?;
    if data.is_empty() { return None; }
    let printable = data.iter().filter(|&&b| b == 9 || b == 10 || b == 13 || (32..=126).contains(&b)).count();
    if printable * 100 / data.len() >= 82 || data.starts_with(&[0x1f, 0x8b]) || data.starts_with(b"PK") {
        Some(data)
    } else {
        None
    }
}

fn try_decode_hex(text: &str) -> Option<Vec<u8>> {
    let cleaned: String = text.chars().filter(|c| !c.is_whitespace()).map(|c| if c == '0' { '0' } else { c }).collect();
    let cleaned = cleaned.strip_prefix("0x").unwrap_or(&cleaned).to_string();
    if cleaned.len() < 16 || cleaned.len() % 2 != 0 || !cleaned.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let data = hex::decode(&cleaned).ok()?;
    let printable = data.iter().filter(|&&b| b == 9 || b == 10 || b == 13 || (32..=126).contains(&b)).count();
    if printable * 100 / data.len().max(1) >= 78 { Some(data) } else { None }
}

fn extract_zip_bytes(bytes: &[u8], dest: &Path, root: &Path) -> Result<Vec<String>, String> {
    let cursor = Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor).map_err(|e| format!("Invalid ZIP archive: {e}"))?;
    fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    for i in 0..archive.len().min(400) {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let raw_name = entry.name().to_string();
        let safe_rel: PathBuf = Path::new(&raw_name).components().filter_map(|c| match c {
            std::path::Component::Normal(p) => Some(p),
            _ => None,
        }).collect();
        if safe_rel.as_os_str().is_empty() { continue; }
        let out = dest.join(&safe_rel);
        if entry.is_dir() {
            let _ = fs::create_dir_all(&out);
        } else {
            if let Some(parent) = out.parent() { let _ = fs::create_dir_all(parent); }
            if entry.size() > 80 * 1024 * 1024 { continue; }
            let mut buf = Vec::with_capacity(entry.size() as usize);
            let _ = entry.read_to_end(&mut buf);
            let _ = fs::write(&out, buf);
            if let Ok(rel) = out.strip_prefix(root) {
                names.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    Ok(names)
}

#[tauri::command]
pub fn workspace_decode_file(state: State<'_, AppState>, relative_path: String) -> Result<DecodeResult, String> {
    let root = state
        .load_settings()
        .active_workspace
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| state.download_dir());
    let rel = relative_path.trim().replace('\\', "/").trim_matches('/').to_string();
    if rel.is_empty() || rel.contains("..") {
        return Err("Invalid path.".into());
    }
    let file_path = root.join(&rel);
    let bytes = fs::read(&file_path).map_err(|e| format!("Could not read file: {e}"))?;
    let lower = rel.to_lowercase();

    // 1. ZIP / APK / JAR / DOCX -> extract into sibling folder "<name>-extracted/"
    if lower.ends_with(".zip") || lower.ends_with(".apk") || lower.ends_with(".jar") || bytes.starts_with(b"PK\x03\x04") {
        let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("archive");
        let dest = file_path.parent().unwrap_or(&root).join(format!("{stem}-extracted"));
        let names = extract_zip_bytes(&bytes, &dest, &root)?;
        let rel_dest = dest.strip_prefix(&root).unwrap_or(&dest).to_string_lossy().replace('\\', "/");
        let _ = state.vault_write(|v, _| {
            push_activity(v, "files", &format!("Decoded ZIP archive {}", rel), &format!("Extracted {} file(s) to {}", names.len(), rel_dest), Some(&display_path(&root)), None);
            Ok(())
        });
        return Ok(DecodeResult {
            kind: "zip-extract".into(),
            output: format!("Extracted {} entries:\n{}", names.len(), names.iter().take(120).cloned().collect::<Vec<_>>().join("\n")),
            saved_path: Some(rel_dest),
        });
    }

    // 2. GZIP
    if lower.ends_with(".gz") || bytes.starts_with(&[0x1f, 0x8b]) {
        let mut dec = GzDecoder::new(&bytes[..]);
        let mut out = Vec::new();
        if dec.read_to_end(&mut out).is_ok() {
            let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("decoded");
            let dst = file_path.parent().unwrap_or(&root).join(format!("{stem}-decoded"));
            let _ = fs::write(&dst, &out);
            let rel_dst = dst.strip_prefix(&root).unwrap_or(&dst).to_string_lossy().replace('\\', "/");
            let text = String::from_utf8_lossy(&out[..out.len().min(4000)]).to_string();
            return Ok(DecodeResult { kind: "gzip".into(), output: text, saved_path: Some(rel_dst) });
        }
    }

    // 3. Text payloads often pasted as files: base64, hex, data URL
    if bytes.len() < 2 * 1024 * 1024 {
        if let Ok(text) = std::str::from_utf8(&bytes) {
            let trimmed = text.trim();
            if let Some(rest) = trimmed.strip_prefix("data:") {
                if let Some(idx) = rest.find(";base64,") {
                    let mime = &rest[..idx];
                    let payload = &rest[idx + 8..];
                    let data = B64.decode(payload.trim().as_bytes()).map_err(|e| format!("Bad data URL base64: {e}"))?;
                    let ext = match mime {
                        "image/png" => "png", "image/jpeg" => "jpg", "image/gif" => "gif", "image/webp" => "webp", "application/pdf" => "pdf", _ => "bin",
                    };
                    let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("decoded");
                    let dst = file_path.parent().unwrap_or(&root).join(format!("{stem}.{ext}"));
                    let _ = fs::write(&dst, &data);
                    let rel_dst = dst.strip_prefix(&root).unwrap_or(&dst).to_string_lossy().replace('\\', "/");
                    return Ok(DecodeResult { kind: "data-url".into(), output: format!("Decoded {} bytes ({})", data.len(), mime), saved_path: Some(rel_dst) });
                }
            }
            if let Some(data) = try_decode_base64(trimmed) {
                let text_out = String::from_utf8_lossy(&data[..data.len().min(8000)]).to_string();
                let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("decoded");
                let dst = file_path.parent().unwrap_or(&root).join(format!("{stem}-decoded.txt"));
                let _ = fs::write(&dst, &data);
                let rel_dst = dst.strip_prefix(&root).unwrap_or(&dst).to_string_lossy().replace('\\', "/");
                return Ok(DecodeResult { kind: "base64".into(), output: text_out, saved_path: Some(rel_dst) });
            }
            if let Some(data) = try_decode_hex(trimmed) {
                let text_out = String::from_utf8_lossy(&data[..data.len().min(8000)]).to_string();
                let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("decoded");
                let dst = file_path.parent().unwrap_or(&root).join(format!("{stem}-decoded.txt"));
                let _ = fs::write(&dst, &data);
                let rel_dst = dst.strip_prefix(&root).unwrap_or(&dst).to_string_lossy().replace('\\', "/");
                return Ok(DecodeResult { kind: "hex".into(), output: text_out, saved_path: Some(rel_dst) });
            }
        }
    }

    // 4. Common binary formats -> hex + ASCII summary via Scope engine
    let analysis = crate::scope::scope_analyze_file(display_path(&file_path))?;
    let preview = analysis.hex_preview.iter().take(48).map(|h| format!("{}  {:<47}  {}", h.offset, h.hex, h.ascii)).collect::<Vec<_>>().join("\n");
    Ok(DecodeResult {
        kind: format!("binary-inspect ({})", analysis.format),
        output: format!("Format: {}\nEntropy: {:.2}\nNet: {}\n\n{}", analysis.format, analysis.entropy, analysis.crypto_constants.join(", "), preview),
        saved_path: None,
    })
}

// ---------------------------------------------------------------------------
// 3) File link info (clickable links inside chat)
// ---------------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinkInfo {
    pub relative_path: String,
    pub absolute_path: String,
    pub file_url: String,
    pub exists: bool,
}

#[tauri::command]
pub fn workspace_link_info(state: State<'_, AppState>, relative_path: String) -> Result<LinkInfo, String> {
    let root = state
        .load_settings()
        .active_workspace
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| state.download_dir());
    let p = PathBuf::from(relative_path.trim());
    let full = if p.is_absolute() { p } else { root.join(p) };
    let abs = display_path(&full);
    let file_url = if full.is_dir() {
        format!("file:///{}", abs.replace('\\', "/"))
    } else {
        format!("file:///{}", abs.replace('\\', "/"))
    };
    Ok(LinkInfo {
        relative_path: display_path(&root),
        absolute_path: abs,
        file_url,
        exists: full.exists(),
    })
}

// ---------------------------------------------------------------------------
// 4) OCR Mouse Navigator + Screen Screenshot (Windows)
// ---------------------------------------------------------------------------
fn ocr_screen_text(shot_path: &Path) -> String {
    #[cfg(windows)]
    {
        // Use bundled PowerShell + Windows.Media.Ocr WinRT if available, or fall back to Tesseract CLI.
        let path_clean = shot_path.to_string_lossy().to_string();
        let ps_safe = path_clean.replace('\'', "''");
        let script = format!(
            r#"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0]
function Await($op, $t) {{ $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait() | Out-Null; $task.Result }}
try {{
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('{ps_safe}')) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($eng -eq $null) {{ exit 2 }}
  $res = Await ($eng.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  Write-Output $res.Text
}} catch {{ exit 3 }}
"#,
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !text.is_empty() {
                    return text;
                }
            }
        }
    }
    String::new()
}

fn screen_to_base64_png() -> Result<(PathBuf, usize, usize), String> {
    let dir = std::env::temp_dir().join("ionity-fusion-shots");
    let _ = fs::create_dir_all(&dir);
    let shot = dir.join(format!("screen-{}.png", &new_id()[..8]));
    #[cfg(windows)]
    {
        // Use PowerShell System.Drawing to capture the primary screen (no extra binaries required).
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save('{}', [System.Drawing.Imaging.ImageFormat]::Png); Write-Output \"$($b.Width) $($b.Height)\"",
            shot.to_string_lossy()
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let out = cmd.output().map_err(|e| format!("Screenshot failed: {e}"))?;
        if !out.status.success() || !shot.is_file() {
            return Err(format!("Screen capture failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        let dims = String::from_utf8_lossy(&out.stdout);
        let mut it = dims.split_whitespace();
        let w = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        let h = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
        return Ok((shot, w, h));
    }
    #[cfg(not(windows))]
    {
        let _ = shot;
        Err("Screen capture is available on Windows in this build.".into())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenShot {
    pub path: String,
    pub width: usize,
    pub height: usize,
}

#[tauri::command]
pub fn screen_screenshot() -> Result<ScreenShot, String> {
    let (shot, w, h) = screen_to_base64_png()?;
    Ok(ScreenShot { path: display_path(&shot), width: w, height: h })
}

#[tauri::command]
pub fn screen_navigate(x: i32, y: i32, click: bool) -> Result<String, String> {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("powershell.exe");
        let script = if click {
            format!("Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class F {{ [DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\"user32.dll\")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e); }}'; [F]::SetCursorPos({x}, {y}) | Out-Null; Start-Sleep -Milliseconds 80; [F]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 50; [F]::mouse_event(4,0,0,0,[UIntPtr]::Zero); Write-Output 'clicked {x},{y}'")
        } else {
            format!("Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class F {{ [DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y); }}'; [F]::SetCursorPos({x}, {y}) | Out-Null; Write-Output 'moved {x},{y}'")
        };
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let out = cmd.output().map_err(|e| format!("Mouse navigate failed: {e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if !out.status.success() {
            return Err(format!("Mouse navigate error: {stderr}"));
        }
        // Also report any OCR text near the target so the UI can confirm what it clicked.
        let ocr_hint = screen_to_base64_png().ok().and_then(|(p, _, _)| {
            let t = ocr_screen_text(&p);
            let _ = fs::remove_file(p);
            (!t.is_empty()).then(|| truncate_chars(&t, 400))
        });
        return Ok(match ocr_hint {
            Some(t) => format!("{stdout} · screen OCR: {t}"),
            None => stdout,
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (x, y, click);
        Err("Mouse navigation is available on Windows in this build.".into())
    }
}

#[tauri::command]
pub fn screen_ocr_current() -> Result<String, String> {
    let (shot, _, _) = screen_to_base64_png()?;
    let text = ocr_screen_text(&shot);
    let _ = fs::remove_file(&shot);
    Ok(text)
}

// ---------------------------------------------------------------------------
// 5) Auto .ionity.ai + AEDi/ index folder creation wherever the AI touches
// ---------------------------------------------------------------------------
pub fn ensure_ionity_index_in_folder(root: &Path, rel_dir: &Path) -> Result<bool, String> {
    let target = if rel_dir.as_os_str().is_empty() { root.to_path_buf() } else { root.join(rel_dir) };
    if !target.is_dir() {
        return Ok(false);
    }
    let note = target.join(".ionity.ai");
    let aedi = target.join("AEDi");
    let mut created = false;
    if !aedi.is_dir() {
        let _ = fs::create_dir_all(&aedi);
        let _ = fs::write(
            aedi.join("INDEX.json"),
            serde_json::to_string_pretty(&serde_json::json!({
                "schema": "ionity.aedi.folder.v1",
                "folder": rel_dir.to_string_lossy().replace('\\', "/"),
                "created_at": now_iso(),
                "features": ["vector-metadata", "rag", "speed-index", "policy POL 986 AED"],
                "relations": [],
                "chunks": 0
            })).unwrap_or_default(),
        );
        created = true;
    }
    if !note.exists() {
        let _ = fs::write(
            &note,
            format!("<!doctype html><html><head><meta charset='utf-8'><title>.ionity.ai · {}</title></head><body><h1>.ionity.ai folder index</h1><p>Auto-created by Ionity Fusion at {}. Enables vector metadata, RAG speed index and folder relations. Policy: <b>POL 986 AED</b>.</p></body></html>", rel_dir.to_string_lossy(), now_iso()),
        );
        created = true;
    }
    Ok(created)
}

pub fn sync_touched_dirs_internal(state: &AppState, touched: &[String]) -> usize {
    let Some(root) = state.load_settings().active_workspace.map(PathBuf::from).filter(|p| p.is_dir()) else { return 0; };
    let mut dirs = BTreeSet::new();
    for rel in touched {
        if let Some(parent) = Path::new(rel).parent() {
            dirs.insert(parent.to_string_lossy().replace('\\', "/").trim_matches('/').to_string());
        }
    }
    let mut count = 0usize;
    for d in dirs {
        if ensure_ionity_index_in_folder(&root, Path::new(&d)).unwrap_or(false) {
            count += 1;
        }
    }
    count
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexFolderNode {
    pub path: String,
    pub name: String,
    pub file_count: usize,
    pub chunk_count: usize,
    pub has_ionity_ai: bool,
    pub has_aedi_folder: bool,
    pub last_updated: Option<String>,
    pub indexed_files: usize,
}

#[tauri::command]
pub fn index_folders_list(state: State<'_, AppState>) -> Result<Vec<IndexFolderNode>, String> {
    let Some(root) = state.load_settings().active_workspace.map(PathBuf::from).filter(|p| p.is_dir()) else { return Ok(vec![]); };
    let (file_counts, chunk_counts, indexed_counts): (std::collections::HashMap<String, usize>, std::collections::HashMap<String, usize>, std::collections::HashMap<String, usize>) = state.vault_read(|v| {
        let mut ch = std::collections::HashMap::new();
        let mut cc = std::collections::HashMap::new();
        let mut ix = std::collections::HashMap::new();
        for f in &v.files {
            if let Some((dir, _)) = f.rel_path.rsplit_once('/') {
                *ch.entry(dir.to_string()).or_insert(0) += 1;
                *ix.entry(dir.to_string()).or_insert(0) += 1;
            } else {
                *ch.entry(String::new()).or_insert(0) += 1;
                *ix.entry(String::new()).or_insert(0) += 1;
            }
        }
        for chk in &v.chunks {
            if let Some((dir, _)) = chk.rel_path.rsplit_once('/') {
                *cc.entry(dir.to_string()).or_insert(0) += 1;
            } else {
                *cc.entry(String::new()).or_insert(0) += 1;
            }
        }
        Ok((ch, cc, ix))
    })?;

    let mut out = Vec::new();
    for entry in WalkDir::new(&root).max_depth(4).into_iter().filter_entry(|e| {
        if e.depth() == 0 { return true; }
        if e.file_type().is_dir() { return !is_ignored_dir(&e.file_name().to_string_lossy()); }
        true
    }).flatten() {
        if !entry.file_type().is_dir() || entry.depth() == 0 { continue; }
        let rel = entry.path().strip_prefix(&root).unwrap_or(entry.path()).to_string_lossy().replace('\\', "/");
        let note = entry.path().join(".ionity.ai");
        let aedi = entry.path().join("AEDi");
        let last_updated = fs::metadata(&note).ok().and_then(|m| m.modified().ok()).map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339());
        out.push(IndexFolderNode {
            name: entry.file_name().to_string_lossy().to_string(),
            file_count: file_counts.get(&rel).copied().unwrap_or(0),
            chunk_count: chunk_counts.get(&rel).copied().unwrap_or(0),
            indexed_files: indexed_counts.get(&rel).copied().unwrap_or(0),
            has_ionity_ai: note.is_file(),
            has_aedi_folder: aedi.is_dir(),
            last_updated,
            path: rel,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn index_ensure_folder_note(state: State<'_, AppState>, relative_path: String, label: Option<String>) -> Result<String, String> {
    let root = state.load_settings().active_workspace.map(PathBuf::from).filter(|p| p.is_dir()).ok_or("Open a workspace first.")?;
    let rel = relative_path.trim().replace('\\', "/");
    let rel = rel.trim_matches('/');
    let target = if rel.is_empty() { root.clone() } else { root.join(rel) };
    fs::create_dir_all(&target).map_err(|e| format!("Could not create folder: {e}"))?;
    ensure_ionity_index_in_folder(&root, Path::new(rel))?;
    if let Some(lbl) = label.filter(|s| !s.trim().is_empty()) {
        let note = target.join(".ionity.ai");
        let stamp = now_iso();
        let entry = format!("<div class='entry' data-kind='index' data-ts='{stamp}'><b>Folder created / indexed: {}</b> — {lbl} · Policy POL 986 AED</div>\n", rel);
        if let Ok(mut f) = fs::OpenOptions::new().append(true).open(&note) {
            use std::io::Write;
            let _ = f.write_all(entry.as_bytes());
        }
    }
    Ok(display_path(&target))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_folder_index_and_decodes_hex_base64() {
        let dir = std::env::temp_dir().join(format!("ionity-idx-test-{}", &new_id()[..8]));
        fs::create_dir_all(dir.join("sub")).unwrap();
        assert!(ensure_ionity_index_in_folder(&dir, Path::new("sub")).unwrap());
        assert!(dir.join("sub/.ionity.ai").is_file());
        assert!(dir.join("sub/AEDi/INDEX.json").is_file());
        let _ = fs::remove_dir_all(dir);
        assert_eq!(try_decode_hex("48656c6c6f20576f726c6421").unwrap(), b"Hello World!");
        assert_eq!(try_decode_base64("SGVsbG8gV29ybGQ=").unwrap(), b"Hello World");
    }
}
