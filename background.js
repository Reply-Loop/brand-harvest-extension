// BrandHarvest background service worker (Manifest V3)

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

async function getTargetTab(explicitTabId) {
  if (explicitTabId) {
    try {
      return await chrome.tabs.get(explicitTabId);
    } catch {
      // fall through
    }
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab || null;
}

function isInjectableUrl(url) {
  if (!url) return false;
  if (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  ) {
    return false;
  }
  return url.startsWith('http://') || url.startsWith('https://') || url.startsWith('file://');
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === 'SCAN_ACTIVE_TAB') {
      const tab = await getTargetTab(message.tabId);
      if (!tab?.id) {
        sendResponse({ ok: false, error: 'No active browser tab found.' });
        return;
      }
      if (!isInjectableUrl(tab.url)) {
        sendResponse({
          ok: false,
          error: `Cannot extract from restricted Chrome page (${tab.url || 'unknown'}). Open a regular website tab and click Rescan.`,
        });
        return;
      }

      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content/extractor.js'],
        });
        const payload = results?.[0]?.result;
        if (!payload) {
          sendResponse({ ok: false, error: 'Extraction script returned empty data.' });
          return;
        }
        sendResponse({
          ok: true,
          tab: {
            id: tab.id,
            title: tab.title,
            url: tab.url,
            favIconUrl: tab.favIconUrl || null,
          },
          data: payload,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: `Failed to scan page: ${err?.message || String(err)}`,
        });
      }
      return;
    }

    if (message?.type === 'FETCH_ASSET') {
      const { url } = message;
      if (!url || typeof url !== 'string') {
        sendResponse({ ok: false, error: 'Missing asset URL' });
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);

      try {
        const resp = await fetch(url, {
          signal: controller.signal,
          credentials: 'omit',
          cache: 'force-cache',
        });
        clearTimeout(timer);

        if (!resp.ok) {
          sendResponse({ ok: false, error: `HTTP ${resp.status}` });
          return;
        }
        const contentType = resp.headers.get('content-type') || 'application/octet-stream';
        const buffer = await resp.arrayBuffer();
        sendResponse({
          ok: true,
          contentType,
          size: buffer.byteLength,
          base64: arrayBufferToBase64(buffer),
        });
      } catch (err) {
        clearTimeout(timer);
        sendResponse({ ok: false, error: err?.message || 'Fetch failed' });
      }
      return;
    }

    if (message?.type === 'DOWNLOAD_FILE') {
      try {
        const downloadId = await chrome.downloads.download({
          url: message.url,
          filename: message.filename,
          saveAs: Boolean(message.saveAs),
          conflictAction: 'uniquify',
        });
        sendResponse({ ok: true, downloadId });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Download failed' });
      }
      return;
    }

    if (message?.type === 'OPEN_FULL_TAB') {
      try {
        const tab = await getTargetTab(message.tabId);
        const query = tab?.id ? `?tabId=${encodeURIComponent(tab.id)}&mode=tab` : '?mode=tab';
        await chrome.tabs.create({
          url: chrome.runtime.getURL(`sidepanel/sidepanel.html${query}`),
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Could not open tab' });
      }
      return;
    }

    sendResponse({ ok: false, error: 'Unknown message type' });
  })();

  return true; // keep channel open for async sendResponse
});
