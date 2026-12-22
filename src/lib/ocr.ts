// AEDi Sight — optional lightweight on-device OCR (Tesseract.js WASM, English).
// Everything runs locally in the WebView; nothing leaves this PC. Assets live in /public/ocr
// (loaded on demand, ~18 MB total) and the feature is off by default in Settings.

interface TesseractLike {
  createWorker: (
    lang: string,
    oem?: number,
    options?: {
      workerPath?: string;
      corePath?: string;
      langPath?: string;
      workerBlobURL?: boolean;
      logger?: (m: { status?: string; progress?: number }) => void;
    },
  ) => Promise<{
    recognize: (image: string | Blob | File) => Promise<{ data?: { text?: string } }>;
    terminate: () => Promise<unknown>;
  }>;
}

let scriptPromise: Promise<TesseractLike> | null = null;

function loadTesseract(): Promise<TesseractLike> {
  const existing = (window as unknown as { Tesseract?: TesseractLike }).Tesseract;
  if (existing?.createWorker) return Promise.resolve(existing);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<TesseractLike>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/ocr/tesseract.min.js";
    script.async = true;
    script.onload = () => {
      const t = (window as unknown as { Tesseract?: TesseractLike }).Tesseract;
      if (t?.createWorker) resolve(t);
      else {
        scriptPromise = null;
        reject(new Error("AEDi Sight OCR engine loaded but did not initialise."));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("AEDi Sight OCR engine files are missing from /ocr."));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export async function aediSightOcr(dataUrl: string, onProgress?: (message: string) => void): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) throw new Error("AEDi Sight needs an image to read.");
  const Tesseract = await loadTesseract();
  onProgress?.("AEDi Sight: loading local OCR engine…");
  const worker = await Tesseract.createWorker("eng", 1, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr/core",
    langPath: "/ocr/lang",
    workerBlobURL: false,
    logger: (m) => {
      if (m?.status) {
        const pct = typeof m.progress === "number" ? ` ${Math.round(m.progress * 100)}%` : "";
        onProgress?.(`AEDi Sight: ${m.status}${pct}`);
      }
    },
  });
  try {
    onProgress?.("AEDi Sight: reading image text locally…");
    const { data } = await worker.recognize(dataUrl);
    return (data?.text ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  } finally {
    try { await worker.terminate(); } catch { /* ignore worker shutdown errors */ }
  }
}

export function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(path);
}
