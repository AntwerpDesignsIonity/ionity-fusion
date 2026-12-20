// Ionity Fusion Capture — side panel logic (MV3, no remote code, OCR runs locally via bundled Tesseract.js)
const HOST = "com.ionity.fusion.bridge";

const $ = (id) => document.getElementById(id);
const els = {
  bridgeStatus: $("bridgeStatus"),
  captureBtn: $("captureBtn"),
  shotBtn: $("shotBtn"),
  title: $("title"),
  url: $("url"),
  text: $("text"),
  charCount: $("charCount"),
  shotWrap: $("shotWrap"),
  shot: $("shot"),
  ocrLang: $("ocrLang"),
  ocrBtn: $("ocrBtn"),
  ocrNote: $("ocrNote"),
  includeShot: $("includeShot"),
  sendBtn: $("sendBtn"),
  saveBtn: $("saveBtn"),
  status: $("status"),
};

const state = {
  screenshot: "",
  busy: false,
  ocrUsed: false,
  bridgeOk: false,
};

function setStatus(message, kind = "") {
  els.status.textContent = message;
  els.status.className = `status ${kind}`.trim();
}

function refresh() {
  const hasContent = !!(els.text.value.trim() || state.screenshot);
  els.charCount.textContent = `${els.text.value.length} chars`;
  els.ocrBtn.disabled = state.busy || !state.screenshot;
  els.sendBtn.disabled = state.busy || !hasContent;
  els.saveBtn.disabled = state.busy || !hasContent;
  els.captureBtn.disabled = state.busy;
  els.shotBtn.disabled = state.busy;
  els.includeShot.disabled = !state.screenshot;
}

function sendNative(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(HOST, payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (!response) {
        reject(new Error("No response from the Ionity Fusion native bridge."));
      } else if (!response.ok) {
        reject(new Error(response.error || "Ionity Fusion bridge error."));
      } else {
        resolve(response);
      }
    });
  });
}

async function pingBridge() {
  els.bridgeStatus.textContent = "Checking…";
  els.bridgeStatus.className = "pill pill-muted";
  try {
    const result = await sendNative({ action: "ping" });
    state.bridgeOk = true;
    els.bridgeStatus.textContent = "Fusion connected";
    els.bridgeStatus.className = "pill pill-ok";
    els.bridgeStatus.title = `Native bridge ready (${result.app || "Ionity Fusion"} ${result.version || ""})`.trim();
  } catch (err) {
    state.bridgeOk = false;
    els.bridgeStatus.textContent = "Fusion offline";
    els.bridgeStatus.className = "pill pill-warn";
    els.bridgeStatus.title = `${err.message || err} — install/register the native host or use “Save as files”.`;
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab found.");
  const url = tab.url || "";
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("This page cannot be captured (browser pages and chrome:// URLs are restricted).");
  }
  return tab;
}

async function extractPage(tabId) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const root = document.querySelector("article, main, [role='main']") || document.body;
      const text = (root?.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
      return {
        title: document.title || "Web capture",
        url: location.href,
        selection: window.getSelection()?.toString() || "",
        text,
      };
    },
  });
  if (!injection?.result) throw new Error("Could not read this page.");
  return injection.result;
}

async function captureScreenshot(tab) {
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (err) {
    throw new Error(`Screenshot failed: ${err?.message || err}. Click the extension icon on the page and try again.`);
  }
}

function applyCapture({ title, url, text, screenshot, ocrUsed = false }) {
  if (title !== undefined) els.title.value = title;
  if (url !== undefined) els.url.value = url;
  if (text !== undefined) els.text.value = text;
  if (screenshot !== undefined) {
    state.screenshot = screenshot || "";
    if (state.screenshot) {
      els.shot.src = state.screenshot;
      els.shotWrap.classList.remove("hidden");
    } else {
      els.shot.removeAttribute("src");
      els.shotWrap.classList.add("hidden");
    }
  }
  state.ocrUsed = ocrUsed;
  refresh();
}

async function capturePage() {
  if (state.busy) return;
  state.busy = true;
  refresh();
  setStatus("Capturing page and screenshot…", "busy");
  try {
    const tab = await activeTab();
    const page = await extractPage(tab.id);
    const shot = await captureScreenshot(tab);
    const selected = page.selection.trim();
    const text = (selected ? `${selected}\n\n---\n\n${page.text}` : page.text).slice(0, 40000);
    applyCapture({ title: page.title, url: page.url, text, screenshot: shot, ocrUsed: false });
    setStatus(`Captured “${page.title}” · ${text.length} chars${shot ? " · screenshot ready" : ""}.`, "ok");
  } catch (err) {
    setStatus(err?.message || String(err), "err");
  } finally {
    state.busy = false;
    refresh();
  }
}

async function captureShotOnly() {
  if (state.busy) return;
  state.busy = true;
  refresh();
  setStatus("Capturing screenshot…", "busy");
  try {
    const tab = await activeTab();
    const shot = await captureScreenshot(tab);
    applyCapture({ screenshot: shot, ocrUsed: false });
    if (!els.title.value) els.title.value = `Screenshot — ${tab.title || "tab"}`;
    if (!els.url.value) els.url.value = tab.url || "";
    setStatus("Screenshot captured. Run OCR on it or send it to Fusion.", "ok");
  } catch (err) {
    setStatus(err?.message || String(err), "err");
  } finally {
    state.busy = false;
    refresh();
  }
}

let ocrWorker = null;
async function terminateOcr() {
  if (ocrWorker) {
    try { await ocrWorker.terminate(); } catch { /* ignore */ }
    ocrWorker = null;
  }
}

async function runOcr() {
  if (state.busy) return;
  if (!state.screenshot) { setStatus("Capture a screenshot first, then run OCR.", "err"); return; }
  if (!window.Tesseract) { setStatus("OCR engine is not loaded (vendor/tesseract.min.js missing).", "err"); return; }
  state.busy = true;
  refresh();
  setStatus("Loading local OCR engine…", "busy");
  try {
    await terminateOcr();
    const lang = els.ocrLang.value || "eng";
    const worker = await window.Tesseract.createWorker(lang, 1, {
      workerPath: chrome.runtime.getURL("vendor/worker.min.js"),
      corePath: chrome.runtime.getURL("vendor/tesseract-core"),
      langPath: chrome.runtime.getURL("vendor/lang"),
      workerBlobURL: false,
      logger: (m) => {
        if (m?.status) {
          const pct = typeof m.progress === "number" ? ` ${Math.round(m.progress * 100)}%` : "";
          setStatus(`OCR: ${m.status}${pct}`, "busy");
        }
      },
    });
    ocrWorker = worker;
    setStatus("Running OCR on the screenshot…", "busy");
    const { data } = await worker.recognize(state.screenshot);
    const text = (data?.text || "").replace(/\n{3,}/g, "\n\n").trim();
    await terminateOcr();
    if (!text) {
      setStatus("OCR finished but found no text in the screenshot.", "err");
    } else {
      els.text.value = text;
      state.ocrUsed = true;
      if (!els.title.value) els.title.value = "OCR capture";
      setStatus(`OCR finished · ${text.length} chars. You can edit the text before sending.`, "ok");
      els.ocrNote.textContent = "OCR text extracted locally with Tesseract.js — review it for mistakes before sending.";
    }
  } catch (err) {
    await terminateOcr();
    setStatus(`OCR failed: ${err?.message || err}`, "err");
  } finally {
    state.busy = false;
    refresh();
  }
}

function slugify(value) {
  return (value || "capture").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "capture";
}

function buildPayload() {
  const includeShot = els.includeShot.checked && state.screenshot;
  return {
    action: "capture",
    title: els.title.value.trim() || "Web capture",
    url: els.url.value.trim(),
    kind: state.ocrUsed ? "ocr" : "page",
    text: els.text.value.trim(),
    image: includeShot ? state.screenshot : "",
    captured_at: new Date().toISOString(),
  };
}

async function sendCapture() {
  if (state.busy) return;
  if (!els.text.value.trim() && !(state.screenshot && els.includeShot.checked)) {
    setStatus("Capture a page or run OCR first.", "err");
    return;
  }
  state.busy = true;
  refresh();
  setStatus("Sending to Ionity Fusion…", "busy");
  try {
    const result = await sendNative(buildPayload());
    state.bridgeOk = true;
    els.bridgeStatus.textContent = "Fusion connected";
    els.bridgeStatus.className = "pill pill-ok";
    setStatus(result.message || `Saved to ${result.workspace || "your Fusion inbox"}.`, "ok");
  } catch (err) {
    state.bridgeOk = false;
    els.bridgeStatus.textContent = "Fusion offline";
    els.bridgeStatus.className = "pill pill-warn";
    setStatus(`${err?.message || err} — use “Save as files” to download the capture instead.`, "err");
  } finally {
    state.busy = false;
    refresh();
  }
}

function buildMarkdown() {
  const title = els.title.value.trim() || "Web capture";
  const url = els.url.value.trim();
  const now = new Date().toISOString();
  return [
    "---",
    `title: "${title.replace(/"/g, '\\"')}"`,
    `source: "${url.replace(/"/g, '\\"')}"`,
    `captured_at: "${now}"`,
    `kind: "${state.ocrUsed ? "ocr" : "page"}"`,
    "---",
    "",
    `# ${title}`,
    "",
    url ? `> Source: ${url}` : "",
    `> Captured: ${now}`,
    "",
    els.text.value.trim(),
    "",
  ].filter((line, i, arr) => !(line === "" && arr[i - 1] === "" && i > 0)).join("\n");
}

async function saveFiles() {
  if (state.busy) return;
  state.busy = true;
  refresh();
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const base = `${stamp}-${slugify(els.title.value)}`;
    const md = buildMarkdown();
    const mdBlob = new Blob([md], { type: "text/markdown" });
    const mdUrl = URL.createObjectURL(mdBlob);
    await chrome.downloads.download({ url: mdUrl, filename: `Ionity Captures/${base}.md`, saveAs: false });
    setTimeout(() => URL.revokeObjectURL(mdUrl), 30000);
    if (els.includeShot.checked && state.screenshot) {
      const imgBlob = await (await fetch(state.screenshot)).blob();
      const imgUrl = URL.createObjectURL(imgBlob);
      await chrome.downloads.download({ url: imgUrl, filename: `Ionity Captures/${base}.png`, saveAs: false });
      setTimeout(() => URL.revokeObjectURL(imgUrl), 30000);
    }
    setStatus(`Saved Markdown${els.includeShot.checked && state.screenshot ? " + screenshot" : ""} to your Downloads → Ionity Captures folder.`, "ok");
  } catch (err) {
    setStatus(`Could not save files: ${err?.message || err}`, "err");
  } finally {
    state.busy = false;
    refresh();
  }
}

els.captureBtn.addEventListener("click", () => void capturePage());
els.shotBtn.addEventListener("click", () => void captureShotOnly());
els.ocrBtn.addEventListener("click", () => void runOcr());
els.sendBtn.addEventListener("click", () => void sendCapture());
els.saveBtn.addEventListener("click", () => void saveFiles());
els.text.addEventListener("input", refresh);
els.title.addEventListener("input", refresh);
els.includeShot.addEventListener("change", refresh);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void pingBridge();
});

refresh();
void pingBridge();
