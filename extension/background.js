// Browser MCP Extension - Service Worker
// Handles WebSocket communication with MCP host and Chrome API interactions

const WS_URL = 'ws://localhost:8765';
const RECONNECT_INTERVAL = 2000;
const KEEPALIVE_INTERVAL = 20000; // Keep service worker alive

let ws = null;
let reconnectTimer = null;

// Keep service worker alive using chrome.alarms
// MV3 service workers terminate after 30s of inactivity
async function setupKeepAlive() {
  // Create an alarm that fires every 20 seconds to keep the service worker active
  await chrome.alarms.create('keepAlive', { periodInMinutes: 0.3 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keepAlive') {
    // This keeps the service worker alive
    // Also check WebSocket connection
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      connect();
    }
  }
});

// Connect to MCP host via WebSocket
function connect() {
  // Clean up existing connection
  if (ws) {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      return; // Already connected or connecting
    }
    ws = null;
  }

  try {
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      console.log('Connected to MCP host');
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    ws.onmessage = async (event) => {
      try {
        const message = JSON.parse(event.data);
        await handleRequest(message);
      } catch (error) {
        console.error('Failed to handle message:', error);
      }
    };

    ws.onclose = () => {
      console.log('Disconnected from MCP host');
      ws = null;
      scheduleReconnect();
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      ws = null;
    };
  } catch (error) {
    console.error('Failed to connect:', error);
    ws = null;
    scheduleReconnect();
  }
}

// Schedule reconnection attempt
function scheduleReconnect() {
  if (reconnectTimer) return;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    console.log('Attempting to reconnect...');
    connect();
  }, RECONNECT_INTERVAL);
}

// Send response back to MCP host
function sendResponse(id, result, error) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.error('Cannot send response: WebSocket not connected');
    return;
  }

  const response = { id };
  if (error) {
    response.error = error;
  } else {
    response.result = result;
  }

  ws.send(JSON.stringify(response));
}

// Browser action handlers
const handlers = {
  // Get current active tab
  async activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      throw new Error('No active tab found');
    }
    return {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      windowId: tab.windowId,
      index: tab.index,
      pinned: tab.pinned,
      status: tab.status
    };
  },

  // Get list of all open tabs
  async listTabs() {
    const tabs = await chrome.tabs.query({});
    return tabs.map(tab => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      active: tab.active,
      windowId: tab.windowId,
      index: tab.index,
      pinned: tab.pinned,
      status: tab.status
    }));
  },

  // Get content from a specific tab
  async getTabContent(params) {
    const { tabId, format = 'text', waitForDynamic = true, timeout = 5000 } = params;

    if (!tabId) {
      throw new Error('tabId is required');
    }

    // Check if tab exists and get its status
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      throw new Error(`Tab ${tabId} not found`);
    }

    // Wait for tab to finish loading if it's still loading
    if (tab.status !== 'complete') {
      await new Promise((resolve) => {
        const listener = (updatedTabId, changeInfo) => {
          if (updatedTabId === tabId && changeInfo.status === 'complete') {
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        };
        chrome.tabs.onUpdated.addListener(listener);
        // Timeout fallback
        setTimeout(() => {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }, timeout);
      });
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: async (format, waitForDynamic, timeout) => {
        // Helper to wait for dynamic content
        const waitForContent = async () => {
          if (!waitForDynamic) return;

          // Wait for any pending images
          const images = Array.from(document.images);
          await Promise.all(
            images
              .filter(img => !img.complete)
              .map(img => new Promise(resolve => {
                img.onload = resolve;
                img.onerror = resolve;
                setTimeout(resolve, 2000);
              }))
          );

          // Wait for network idle (no new requests for 500ms)
          await new Promise(resolve => {
            let lastCount = 0;
            let stableTime = 0;
            const checkStable = () => {
              const currentCount = performance.getEntriesByType('resource').length;
              if (currentCount === lastCount) {
                stableTime += 100;
                if (stableTime >= 500) {
                  resolve();
                  return;
                }
              } else {
                stableTime = 0;
                lastCount = currentCount;
              }
              if (stableTime < timeout) {
                setTimeout(checkStable, 100);
              } else {
                resolve();
              }
            };
            checkStable();
          });

          // Small additional delay for final renders
          await new Promise(r => setTimeout(r, 200));
        };

        await waitForContent();

        if (format === 'text') {
          return document.body.innerText;
        }

        if (format === 'html') {
          return document.documentElement.outerHTML;
        }

        // Single file format - inline all resources
        if (format === 'singleFile') {
          const inlineResources = async () => {
            // Clone the document to avoid modifying the original
            const clone = document.documentElement.cloneNode(true);

            // Helper to convert URL to base64
            const urlToBase64 = async (url) => {
              try {
                const response = await fetch(url);
                const blob = await response.blob();
                return new Promise((resolve) => {
                  const reader = new FileReader();
                  reader.onloadend = () => resolve(reader.result);
                  reader.onerror = () => resolve(null);
                  reader.readAsDataURL(blob);
                });
              } catch {
                return null;
              }
            };

            // Inline all stylesheets
            const styleLinks = clone.querySelectorAll('link[rel="stylesheet"]');
            for (const link of styleLinks) {
              try {
                const href = link.href;
                if (!href) continue;
                const response = await fetch(href);
                let cssText = await response.text();

                // Resolve relative URLs in CSS
                const baseUrl = href.substring(0, href.lastIndexOf('/') + 1);
                cssText = cssText.replace(/url\(['"]?([^'")\s]+)['"]?\)/g, (match, url) => {
                  if (url.startsWith('data:') || url.startsWith('http')) return match;
                  const absoluteUrl = new URL(url, baseUrl).href;
                  return `url('${absoluteUrl}')`;
                });

                const style = document.createElement('style');
                style.textContent = cssText;
                link.parentNode.replaceChild(style, link);
              } catch {
                // Keep original link if fetch fails
              }
            }

            // Inline all images
            const images = clone.querySelectorAll('img[src]');
            for (const img of images) {
              const src = img.src;
              if (!src || src.startsWith('data:')) continue;
              const dataUrl = await urlToBase64(src);
              if (dataUrl) {
                img.src = dataUrl;
              }
            }

            // Inline background images in style attributes
            const elementsWithStyle = clone.querySelectorAll('[style*="url("]');
            for (const el of elementsWithStyle) {
              const style = el.getAttribute('style');
              const urlMatch = style.match(/url\(['"]?([^'")\s]+)['"]?\)/);
              if (urlMatch && !urlMatch[1].startsWith('data:')) {
                const dataUrl = await urlToBase64(urlMatch[1]);
                if (dataUrl) {
                  el.setAttribute('style', style.replace(urlMatch[0], `url('${dataUrl}')`));
                }
              }
            }

            // Inline CSS background images
            const styles = clone.querySelectorAll('style');
            for (const style of styles) {
              let cssText = style.textContent;
              const urlMatches = cssText.matchAll(/url\(['"]?([^'")\s]+)['"]?\)/g);
              for (const match of urlMatches) {
                if (match[1].startsWith('data:')) continue;
                const dataUrl = await urlToBase64(match[1]);
                if (dataUrl) {
                  cssText = cssText.replace(match[0], `url('${dataUrl}')`);
                }
              }
              style.textContent = cssText;
            }

            // Add base tag for any remaining relative URLs
            const existingBase = clone.querySelector('base');
            if (!existingBase) {
              const base = document.createElement('base');
              base.href = window.location.href;
              const head = clone.querySelector('head');
              if (head) {
                head.insertBefore(base, head.firstChild);
              }
            }

            return '<!DOCTYPE html>\n' + clone.outerHTML;
          };

          return await inlineResources();
        }

        return document.body.innerText;
      },
      args: [format, waitForDynamic, timeout]
    });

    if (results && results[0]) {
      return {
        tabId,
        content: results[0].result,
        format
      };
    }

    throw new Error('Failed to extract content from tab');
  },

  // Find tabs matching a URL pattern
  async findTab(params) {
    const { url, matchType = 'contains' } = params;

    if (!url) {
      throw new Error('url is required');
    }

    const allTabs = await chrome.tabs.query({});
    let matchedTabs;

    switch (matchType) {
      case 'exact':
        matchedTabs = allTabs.filter(tab => tab.url === url);
        break;
      case 'startsWith':
        matchedTabs = allTabs.filter(tab => tab.url?.startsWith(url));
        break;
      case 'regex':
        const regex = new RegExp(url);
        matchedTabs = allTabs.filter(tab => regex.test(tab.url || ''));
        break;
      case 'contains':
      default:
        matchedTabs = allTabs.filter(tab => tab.url?.includes(url));
        break;
    }

    return matchedTabs.map(tab => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      active: tab.active,
      windowId: tab.windowId
    }));
  },

  // Execute JavaScript on a specific tab
  async executeScript(params) {
    const { tabId, script } = params;

    if (!tabId) {
      throw new Error('tabId is required');
    }

    if (!script) {
      throw new Error('script is required');
    }

    // Check if tab exists
    try {
      await chrome.tabs.get(tabId);
    } catch {
      throw new Error(`Tab ${tabId} not found`);
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (code) => {
        try {
          const fn = new Function(`return (async () => { ${code} })()`);
          return fn();
        } catch (e) {
          return { error: e.message };
        }
      },
      args: [script],
      world: 'MAIN'
    });

    if (results && results[0]) {
      const res = results[0].result;
      if (res && typeof res === 'object' && res.error) {
        return { tabId, result: null, error: res.error };
      }
      return { tabId, result: res };
    }

    return { tabId, result: null };
  },

  // Open a URL in a new or existing tab
  async openUrl(params) {
    const { url, newTab = true, tabId } = params;

    if (!url) {
      throw new Error('url is required');
    }

    let tab;

    if (newTab || !tabId) {
      tab = await chrome.tabs.create({ url, active: true });
    } else {
      tab = await chrome.tabs.update(tabId, { url, active: true });
    }

    return {
      id: tab.id,
      url: tab.url || url,
      title: tab.title,
      windowId: tab.windowId
    };
  }
};

// Handle incoming requests from MCP host
async function handleRequest(message) {
  const { id, action, params = {} } = message;

  if (!handlers[action]) {
    sendResponse(id, null, `Unknown action: ${action}`);
    return;
  }

  try {
    const result = await handlers[action](params);
    sendResponse(id, result);
  } catch (error) {
    sendResponse(id, null, error.message);
  }
}

// Initialize connection on startup
chrome.runtime.onStartup.addListener(() => {
  console.log('Browser MCP extension started');
  setupKeepAlive();
  connect();
});

chrome.runtime.onInstalled.addListener(() => {
  console.log('Browser MCP extension installed');
  setupKeepAlive();
  connect();
});

// Also connect immediately when service worker loads
setupKeepAlive();
connect();
