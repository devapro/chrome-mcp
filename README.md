# Browser MCP Extension

A Chrome extension that provides MCP (Model Context Protocol) tools for browser automation, allowing LLMs like Claude to interact with browser tabs.

## Features

- **browser_active_tab** - Get the current active tab
- **browser_list_tabs** - Get all open tabs with IDs, URLs, titles, and status
- **browser_get_tab_content** - Extract content in multiple formats (text, HTML, markdown, single-file)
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

The extension uses `chrome.alarms` to keep the service worker alive and maintain a persistent WebSocket connection.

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

### Configuration Options

You can configure the MCP host using environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `BROWSER_MCP_PORT` | `8765` | WebSocket server port |
| `BROWSER_MCP_DISABLE_EXECUTE` | `false` | Set to `true` to disable `browser_execute_script` |

**Example with script execution disabled (recommended for untrusted environments):**

```json
{
  "mcpServers": {
    "browser": {
      "command": "node",
      "args": ["/path/to/browser-mcp-extension/host/mcp-host.js"],
      "env": {
        "BROWSER_MCP_DISABLE_EXECUTE": "true"
      }
    }
  }
}
```

**Example with custom port:**

```json
{
  "mcpServers": {
    "browser": {
      "command": "node",
      "args": ["/path/to/browser-mcp-extension/host/mcp-host.js"],
      "env": {
        "BROWSER_MCP_PORT": "9000"
      }
    }
  }
}
```

> **Note:** If you change the port, you must also update `WS_URL` in `extension/background.js` to match.

## Usage

Once configured, Claude Code will have access to browser tools:

### Get active tab
```
Use browser_active_tab to get the current tab
```

### List all tabs
```
Use browser_list_tabs to see all open tabs
```

### Get page content
```
Use browser_get_tab_content with tabId 123 to extract the page text
Use browser_get_tab_content with tabId 123 and format "markdown" to get markdown
Use browser_get_tab_content with tabId 123 and format "singleFile" to get self-contained HTML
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

### browser_active_tab
Returns the current active tab in the focused window.

**Parameters:** None

**Response:**
```json
{
  "id": 123,
  "url": "https://example.com",
  "title": "Example",
  "windowId": 1,
  "index": 0,
  "pinned": false,
  "status": "complete"
}
```

### browser_list_tabs
Returns all open tabs.

**Parameters:** None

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
Extract content from a tab with support for multiple formats and dynamic content.

**Parameters:**
| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `tabId` | number | Yes | - | Tab ID to extract content from |
| `format` | string | No | `"text"` | Output format (see below) |
| `waitForDynamic` | boolean | No | `true` | Wait for dynamic/JS content to load |
| `timeout` | number | No | `5000` | Max time (ms) to wait for dynamic content |

**Format Options:**
| Format | Description |
|--------|-------------|
| `text` | Plain text content (default) |
| `html` | Raw HTML as-is |
| `markdown` | HTML converted to markdown |
| `singleFile` | Self-contained HTML with all CSS and images inlined as base64 |

**Response:**
```json
{
  "tabId": 123,
  "content": "...",
  "format": "text"
}
```

### browser_find_tab
Find tabs by URL pattern.

**Parameters:**
| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `url` | string | Yes | - | URL pattern to match |
| `matchType` | string | No | `"contains"` | Match type |

**Match Types:**
- `contains` - URL contains the pattern (default)
- `exact` - URL exactly matches
- `startsWith` - URL starts with pattern
- `regex` - Pattern is a regular expression

**Response:**
```json
[
  {
    "id": 123,
    "url": "https://github.com/example",
    "title": "Example Repo",
    "active": false,
    "windowId": 1
  }
]
```

### browser_execute_script
Execute JavaScript on a tab.

**Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `tabId` | number | Yes | Tab ID to execute script on |
| `script` | string | Yes | JavaScript code to execute |

**Example scripts:**
- `return document.title` - Get page title
- `return document.querySelectorAll('a').length` - Count links
- `return [...document.querySelectorAll('h1, h2, h3')].map(h => h.textContent)` - Get headings
- `document.body.style.background = 'red'` - Change background

**Response:**
```json
{
  "tabId": 123,
  "result": "Page Title"
}
```

### browser_open_url
Open a URL in a new or existing tab.

**Parameters:**
| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `url` | string | Yes | - | URL to open |
| `newTab` | boolean | No | `true` | Open in new tab |
| `tabId` | number | No | - | Tab to navigate (if `newTab` is false) |

**Response:**
```json
{
  "id": 124,
  "url": "https://example.com",
  "title": "",
  "windowId": 1
}
```

## Troubleshooting

### Extension not connecting
1. Ensure the MCP host is running (started by Claude Code)
2. Check Chrome extension is enabled at `chrome://extensions`
3. Click the refresh icon on the extension card to reload it
4. Check the extension's service worker console for errors (click "service worker" link)

### Permission errors
Some pages have restricted access and cannot be scripted:
- `chrome://` pages
- `chrome-extension://` pages
- `file://` pages (unless enabled in extension settings)
- Chrome Web Store pages

### WebSocket connection failed
The MCP host runs a WebSocket server on port 8765. Ensure no other service is using this port.

### Dynamic content not captured
If page content is incomplete:
1. Increase the `timeout` parameter (e.g., `10000` for 10 seconds)
2. Ensure `waitForDynamic` is `true` (default)
3. For very dynamic pages, you may need to use `browser_execute_script` to wait for specific elements

## Development

### Extension logs
1. Go to `chrome://extensions`
2. Click "service worker" under Browser MCP extension
3. View console output

### MCP host logs
The host logs to stderr. When running via Claude Code, check the MCP server logs.

### Testing changes
1. Edit extension files in `extension/`
2. Go to `chrome://extensions`
3. Click the refresh icon on the extension card
4. For host changes, restart Claude Code or the MCP server

## Dependencies

### MCP Host (Node.js)
- `@modelcontextprotocol/sdk` - MCP protocol implementation
- `ws` - WebSocket server
- `node-html-markdown` - HTML to markdown conversion

### Chrome Extension
- Manifest V3
- Permissions: `tabs`, `scripting`, `activeTab`, `alarms`
- Host permissions: `<all_urls>`

## Security Notes

- `browser_execute_script` can run arbitrary JavaScript - use with caution
- The extension has access to all URLs via `<all_urls>` permission
- WebSocket communication is local only (localhost:8765)
- The `singleFile` format fetches and inlines external resources
