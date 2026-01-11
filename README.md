# Browser MCP Extension

A Chrome extension that provides MCP (Model Context Protocol) tools for browser automation, allowing LLMs like Claude to interact with browser tabs.

## Features

- **browser_list_tabs** - Get all open tabs with IDs, URLs, titles, and status
- **browser_get_tab_content** - Extract text or HTML content from any tab
- **browser_find_tab** - Find tabs matching a URL pattern
- **browser_execute_script** - Execute JavaScript on any tab
- **browser_open_url** - Open URLs in new or existing tabs

## Architecture

```
┌─────────────┐    stdio    ┌──────────────────┐   WebSocket    ┌─────────────────┐
│  Claude Code │◄──────────►│  MCP Host (Node) │◄──────────────►│ Chrome Extension│
└─────────────┘             │  localhost:8765  │                │  (Service Worker)│
                            └──────────────────┘                └─────────────────┘
```

## Installation

### 1. Install the Chrome Extension

1. Open Chrome and navigate to `chrome://extensions`
2. Enable "Developer mode" (toggle in top right)
3. Click "Load unpacked"
4. Select the `extension` directory from this project

### 2. Install the MCP Host

```bash
cd host
npm install
```

### 3. Configure Claude Code

Add to your Claude Code MCP settings (`~/.claude/settings.json` or project's `.claude/settings.json`):

```json
{
  "mcpServers": {
    "browser": {
      "command": "node",
      "args": ["/path/to/browser-mcp-extension/host/mcp-host.js"]
    }
  }
}
```

Replace `/path/to/browser-mcp-extension` with the actual path.

## Usage

Once configured, Claude Code will have access to browser tools:

### List all tabs
```
Use browser_list_tabs to see all open tabs
```

### Get page content
```
Use browser_get_tab_content with tabId 123 to extract the page text
```

### Find tabs by URL
```
Use browser_find_tab to find tabs containing "github.com"
```

### Execute JavaScript
```
Use browser_execute_script on tab 123 to run: return document.title
```

### Open a URL
```
Use browser_open_url to open https://example.com
```

## Tool Reference

### browser_list_tabs
Returns all open tabs.

**Response:**
```json
[
  {
    "id": 123,
    "url": "https://example.com",
    "title": "Example",
    "active": true,
    "windowId": 1,
    "index": 0,
    "pinned": false,
    "status": "complete"
  }
]
```

### browser_get_tab_content
Extract content from a tab.

**Parameters:**
- `tabId` (required): Tab ID
- `format`: `"text"` (default) or `"html"`

### browser_find_tab
Find tabs by URL pattern.

**Parameters:**
- `url` (required): URL pattern to match
- `matchType`: `"contains"` (default), `"exact"`, `"startsWith"`, or `"regex"`

### browser_execute_script
Execute JavaScript on a tab.

**Parameters:**
- `tabId` (required): Tab ID
- `script` (required): JavaScript code to execute

**Example scripts:**
- `return document.title` - Get page title
- `return document.querySelectorAll('a').length` - Count links
- `document.body.style.background = 'red'` - Change background

### browser_open_url
Open a URL.

**Parameters:**
- `url` (required): URL to open
- `newTab`: `true` (default) or `false`
- `tabId`: If `newTab` is false, the tab to navigate

## Troubleshooting

### Extension not connecting
1. Ensure the MCP host is running (started by Claude Code)
2. Check Chrome extension is enabled at `chrome://extensions`
3. Check the extension's service worker console for errors (click "service worker" link on extension card)

### Permission errors
Some pages (chrome://, file://, extension pages) have restricted access. The extension cannot execute scripts on these pages.

### WebSocket connection failed
The MCP host runs a WebSocket server on port 8765. Ensure no other service is using this port.

## Development

### Extension logs
1. Go to `chrome://extensions`
2. Click "service worker" under Browser MCP extension
3. View console output

### MCP host logs
The host logs to stderr. When running via Claude Code, check the MCP server logs.

## Security Notes

- `browser_execute_script` can run arbitrary JavaScript - use with caution
- The extension has access to all URLs via `<all_urls>` permission
- WebSocket communication is local only (localhost:8765)
