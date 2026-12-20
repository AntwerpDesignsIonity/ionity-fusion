# Ionity Fusion Capture — Chrome / Edge extension

A Manifest V3 side-panel companion for Ionity Fusion. Capture a page, a selection or the visible
screenshot with **on-demand, fully offline OCR** (Tesseract.js + bundled `eng`/`afr` language data)
and send it into Fusion's workspace `inbox/`, the Chat Canvas and the folder's `.ionity.ai` memory.

## What it does

- **Capture page** — visible-tab screenshot + page title, URL, selected text and readable page text.
- **Screenshot** — visible-tab screenshot only.
- **Run OCR on screenshot** — local Tesseract.js OCR (English / Afrikaans), only when you press it.
  Useful for image-only pages, canvas apps, scanned PDFs and Canva designs with raster text.
- **Send to Ionity Fusion** — posts the capture to Fusion's native messaging host
  (`com.ionity.fusion.bridge`). Fusion writes `inbox/<timestamp>-<slug>.md` (+ `.png`) under the
  active workspace, appends a `capture` entry to the root `.ionity.ai`, and the indexer/Canvas picks
  it up. If no workspace is open in Fusion, the capture is saved to the download folder's
  `Ionity Fusion Inbox` instead.
- **Save as files** — fallback that downloads the Markdown and screenshot to
  `Downloads/Ionity Captures/` when the native host is not registered.
- **Right-click → Send selection to Ionity Fusion** — quick capture of highlighted text from any page.
- No remote code, no analytics, no network calls from the extension itself. OCR and language data are
  bundled locally.

## Install the extension

1. Open `chrome://extensions` (Chrome), `edge://extensions` (Edge) or `brave://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this `chrome-extension/` folder (or unzip
   `IonityFusion-chrome-extension.zip` from the release first).
4. The extension ID is pinned to `opojoiifndlojbpiknledokhlcfinahn` by the manifest `key`.

## Register the native host

The Windows installer registers the native messaging host automatically (Chrome, Edge, Chromium and
Brave under the current user). For a portable build or after rebuilding `IonityFusion.exe`:

```powershell
pwsh -NoProfile -File scripts\install-native-host.ps1 -ExePath "..\dist\IonityFusion.exe"
```

On Linux, after installing/unpacking the Linux build:

```bash
bash scripts/install-native-host.sh /path/to/IonityFusion-linux-x64
```

The host manifest points at `IonityFusion.exe --native-bridge` (or the Linux binary) and allows only
this extension ID. The bridge uses Chrome's length-prefixed stdin/stdout native messaging protocol —
there is no listening port.

## Use it

1. Open a page (e.g. Canva, Google Drive, Gmail, GitHub). Click the Ionity Fusion Capture icon — the
   side panel opens and the header shows **Fusion connected**.
2. Press **Capture page**. For image-only content press **Run OCR on screenshot** (pick the language),
   review/edit the text, then **Send to Ionity Fusion**.
3. Switch to Fusion → Chat → **Canvas → Files** (or the Workspace file list). The capture appears in
   the `inbox/` folder and the `.ionity.ai` folder note records the `capture` entry with source URL,
   kind and excerpt. Ask AEDi about it in Chat.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab`, `host_permissions` (`<all_urls>`) | Read/capture the active page only when you press a capture button (Chrome requires `<all_urls>` or `activeTab` for visible-tab screenshots and scripted page extraction, including after navigation) |
| `scripting` | Extract page title, URL, selection and readable text |
| `sidePanel` | The capture UI lives in Chrome's side panel |
| `nativeMessaging` | Send captures to `com.ionity.fusion.bridge` |
| `downloads` | "Save as files" fallback |
| `contextMenus` | Right-click "Send selection to Ionity Fusion" |
| `notifications` | Tell you when a right-click selection was saved or the bridge is unavailable |
| `storage` | Reserved for local preferences |

The extension only reads/captures a page when you press **Capture page**, **Screenshot**, or the
right-click **Send selection** menu; there is no background page scraping, analytics or remote code.

## Third-party notices

- Tesseract.js (`vendor/tesseract.min.js`, `vendor/worker.min.js`) — Apache-2.0.
- tesseract.js-core (`vendor/tesseract-core/*.wasm.js`) — Apache-2.0.
- tessdata `eng` / `afr` traineddata — Apache-2.0 (tessdata_fast/4.0.0 via
  `tessdata.projectnaptha.com`).
- Icons use Ionity Fusion brand art from the main repository.
