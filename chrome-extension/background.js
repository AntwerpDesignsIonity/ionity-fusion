// Ionity Fusion Capture — service worker
// Handles the action click (opens the side panel) and the right-click "Send selection" menu.
const HOST = "com.ionity.fusion.bridge";
const MENU_ID = "ionity-capture-selection";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Send selection to Ionity Fusion",
      contexts: ["selection"],
    });
  });
});

function sendNative(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(HOST, payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (!response) {
        reject(new Error("No response from Ionity Fusion."));
      } else if (!response.ok) {
        reject(new Error(response.error || "Ionity Fusion bridge error."));
      } else {
        resolve(response);
      }
    });
  });
}

function notify(title, message) {
  chrome.notifications.create({
    type: "basic",
    iconUrl: "icons/icon128.png",
    title,
    message: String(message || "").slice(0, 220),
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        title: document.title || "Web selection",
        url: location.href,
        text: window.getSelection()?.toString() || "",
      }),
    });
    const data = injection?.result;
    if (!data?.text?.trim()) {
      notify("Nothing selected", "Select some text on the page first.");
      return;
    }
    const result = await sendNative({
      action: "capture",
      title: data.title,
      url: data.url,
      kind: "selection",
      text: data.text.trim(),
      captured_at: new Date().toISOString(),
    });
    notify("Sent to Ionity Fusion", result.message || "Selection saved to the workspace inbox.");
  } catch (err) {
    notify("Ionity Fusion bridge unavailable", err?.message || String(err));
  }
});
