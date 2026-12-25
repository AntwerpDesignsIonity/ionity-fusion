use std::fs;
use std::path::PathBuf;
use std::process::Command;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::state::AppState;
use crate::util::{display_path, new_id, now_iso};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrowserAction {
    pub kind: String, // "click" | "fill" | "press" | "wait" | "eval"
    pub selector: Option<String>,
    pub value: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrowserAgentResult {
    pub id: String,
    pub url: String,
    pub final_url: String,
    pub title: String,
    pub text_preview: String,
    pub console_errors: Vec<String>,
    pub network_errors: Vec<String>,
    pub steps_log: Vec<String>,
    pub screenshot_path: Option<String>,
    pub screenshot_data_url: Option<String>,
    pub ok: bool,
    pub ran_at: String,
}

fn find_chromium() -> Option<PathBuf> {
    #[cfg(windows)]
    let candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ];
    #[cfg(not(windows))]
    let candidates = [
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome",
        "/usr/bin/microsoft-edge",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

#[tauri::command]
pub async fn browser_agent_run(
    state: State<'_, AppState>,
    url: String,
    actions: Option<Vec<BrowserAction>>,
) -> Result<BrowserAgentResult, String> {
    let target = url.trim().to_string();
    if !(target.starts_with("http://") || target.starts_with("https://")) {
        return Err("Provide an http:// or https:// URL for the Browser Subagent.".into());
    }
    let proofs_dir = state.download_dir().join("browser-proofs");
    let _ = fs::create_dir_all(&proofs_dir);
    let run_id = new_id();
    let shot_path = proofs_dir.join(format!("proof-{}.png", &run_id[..8]));
    let actions_vec = actions.unwrap_or_default();
    let chrome = find_chromium().ok_or_else(|| "Edge or Chrome was not found on this PC.".to_string())?;

    // Prefer Playwright-core via Node when available for full DOM click/fill/console/network telemetry;
    // fall back to native headless Edge/Chrome --screenshot + --dump-dom when Node/Playwright is absent.
    let actions_json = serde_json::to_string(&actions_vec).unwrap_or_else(|_| "[]".into());
    let script = r#"
const fs = require("fs");
(async () => {
  const [url, chromePath, shotPath, actionsRaw] = process.argv.slice(1);
  const actions = JSON.parse(actionsRaw || "[]");
  let pw;
  try { pw = require("playwright-core"); } catch { process.exit(42); }
  const browser = await pw.chromium.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } });
  const consoleErrors = [];
  const networkErrors = [];
  const steps = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 240)); });
  page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 240)));
  page.on("requestfailed", (r) => networkErrors.push(`${r.method()} ${r.url()} — ${r.failure()?.errorText || "failed"}`));
  page.on("response", (r) => { if (r.status() >= 400) networkErrors.push(`HTTP ${r.status()} ${r.url()}`); });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
  await page.waitForTimeout(900);
  steps.push(`Loaded ${page.url()}`);
  for (const act of actions) {
    const k = String(act.kind || "").toLowerCase();
    if (k === "click" && act.selector) {
      await page.locator(act.selector).first().click({ timeout: 8000 });
      steps.push(`Clicked ${act.selector}`);
    } else if (k === "fill" && act.selector) {
      await page.locator(act.selector).first().fill(String(act.value || ""), { timeout: 8000 });
      steps.push(`Filled ${act.selector}`);
    } else if (k === "press" && act.value) {
      await page.keyboard.press(String(act.value));
      steps.push(`Pressed ${act.value}`);
    } else if (k === "wait") {
      const ms = Math.min(8000, Math.max(200, Number(act.value) || 1000));
      await page.waitForTimeout(ms);
      steps.push(`Waited ${ms}ms`);
    } else if (k === "eval" && act.value) {
      const out = await page.evaluate(String(act.value));
      steps.push(`Eval -> ${JSON.stringify(out).slice(0, 180)}`);
    }
  }
  await page.screenshot({ path: shotPath, fullPage: false });
  const title = await page.title();
  const finalUrl = page.url();
  const textPreview = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 1800);
  await browser.close();
  process.stdout.write(JSON.stringify({ title, finalUrl, textPreview, consoleErrors, networkErrors, steps }));
})().catch((err) => { process.stderr.write(String(err)); process.exit(1); });
"#;

    let script_file = proofs_dir.join(format!("runner-{}.cjs", &run_id[..8]));
    let _ = fs::write(&script_file, script);

    let ws_cwd = state.load_settings().active_workspace.map(PathBuf::from).filter(|p| p.is_dir());
    let mut node_cmd = Command::new("node");
    node_cmd
        .arg(&script_file)
        .arg(&target)
        .arg(&chrome)
        .arg(&shot_path)
        .arg(&actions_json);
    if let Some(ref cwd) = ws_cwd {
        node_cmd.current_dir(cwd);
    }
    #[cfg(windows)]
    node_cmd.creation_flags(CREATE_NO_WINDOW);

    let node_out = node_cmd.output();
    let _ = fs::remove_file(&script_file);

    if let Ok(out) = node_out {
        if out.status.success() {
            if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&out.stdout) {
                let data_url = fs::read(&shot_path).ok().map(|b| format!("data:image/png;base64,{}", B64.encode(b)));
                let console_errors: Vec<String> = v["consoleErrors"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                let network_errors: Vec<String> = v["networkErrors"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                let steps_log: Vec<String> = v["steps"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                return Ok(BrowserAgentResult {
                    id: run_id,
                    url: target.clone(),
                    final_url: v["finalUrl"].as_str().unwrap_or(&target).to_string(),
                    title: v["title"].as_str().unwrap_or("").to_string(),
                    text_preview: v["textPreview"].as_str().unwrap_or("").to_string(),
                    ok: console_errors.is_empty() && network_errors.is_empty(),
                    console_errors,
                    network_errors,
                    steps_log,
                    screenshot_path: shot_path.is_file().then(|| display_path(&shot_path)),
                    screenshot_data_url: data_url,
                    ran_at: now_iso(),
                });
            }
        }
    }

    // Native zero-dependency fallback: Chromium/Edge --headless=new --screenshot + --dump-dom
    let mut shot_cmd = Command::new(&chrome);
    shot_cmd.args([
        "--headless=new",
        "--disable-gpu",
        "--window-size=1366,840",
        &format!("--screenshot={}", shot_path.to_string_lossy()),
        &target,
    ]);
    #[cfg(windows)]
    shot_cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = shot_cmd.output();

    let mut dom_cmd = Command::new(&chrome);
    dom_cmd.args(["--headless=new", "--disable-gpu", "--dump-dom", &target]);
    #[cfg(windows)]
    dom_cmd.creation_flags(CREATE_NO_WINDOW);
    let dom = dom_cmd.output().ok().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    let title = dom
        .split("<title>")
        .nth(1)
        .and_then(|s| s.split("</title>").next())
        .unwrap_or("")
        .trim()
        .to_string();
    let data_url = fs::read(&shot_path).ok().map(|b| format!("data:image/png;base64,{}", B64.encode(b)));

    Ok(BrowserAgentResult {
        id: run_id,
        url: target.clone(),
        final_url: target,
        title,
        text_preview: format!("Captured headless Chromium screenshot ({} bytes of DOM).", dom.len()),
        console_errors: vec![],
        network_errors: vec![],
        steps_log: vec!["Captured headless screenshot via Edge/Chrome".into()],
        screenshot_path: shot_path.is_file().then(|| display_path(&shot_path)),
        screenshot_data_url: data_url,
        ok: shot_path.is_file(),
        ran_at: now_iso(),
    })
}
