#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer } from 'ws';
import { NodeHtmlMarkdown } from 'node-html-markdown';

const WS_PORT = parseInt(process.env.BROWSER_MCP_PORT || '8765', 10);
const DISABLE_EXECUTE_SCRIPT = process.env.BROWSER_MCP_DISABLE_EXECUTE === 'true';

// WebSocket server for extension communication
class ExtensionBridge {
  constructor(port) {
    this.port = port;
    this.ws = null;
    this.pendingRequests = new Map();
    this.requestId = 0;
    this.wss = null;
    this.connectionPromise = null;
    this.connectionResolve = null;
  }

  start() {
    this.wss = new WebSocketServer({ port: this.port });

    this.connectionPromise = new Promise((resolve) => {
      this.connectionResolve = resolve;
    });

    this.wss.on('connection', (ws) => {
      console.error('Extension connected');
      this.ws = ws;

      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());
          this.handleResponse(message);
        } catch (error) {
          console.error('Failed to parse message:', error);
        }
      });

      ws.on('close', () => {
        console.error('Extension disconnected');
        this.ws = null;
        // Reject all pending requests
        for (const [id, { reject }] of this.pendingRequests) {
          reject(new Error('Extension disconnected'));
        }
        this.pendingRequests.clear();
        // Reset connection promise for next connection
        this.connectionPromise = new Promise((resolve) => {
          this.connectionResolve = resolve;
        });
      });

      ws.on('error', (error) => {
        console.error('WebSocket error:', error);
      });

      if (this.connectionResolve) {
        this.connectionResolve();
        this.connectionResolve = null;
      }
    });

    this.wss.on('error', (error) => {
      console.error('WebSocket server error:', error);
    });

    console.error(`WebSocket server listening on port ${this.port}`);
  }

  async waitForConnection(timeout = 10000) {
    if (this.ws && this.ws.readyState === 1) return; // WebSocket.OPEN = 1

    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Connection timeout - ensure the Browser MCP extension is installed and enabled in Chrome')), timeout);
    });

    await Promise.race([this.connectionPromise, timeoutPromise]);
  }

  async sendRequest(action, params = {}) {
    // Check if we need to wait for connection
    if (!this.ws || this.ws.readyState !== 1) { // WebSocket.OPEN = 1
      await this.waitForConnection();
    }

    // Double-check after waiting
    if (!this.ws || this.ws.readyState !== 1) {
      throw new Error('Extension not connected. Please ensure the Browser MCP extension is installed and enabled in Chrome.');
    }

    const id = ++this.requestId;

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });

      try {
        this.ws.send(JSON.stringify({ id, action, params }));
      } catch (error) {
        this.pendingRequests.delete(id);
        reject(error);
        return;
      }

      // Timeout after 30 seconds
      setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error('Request timeout'));
        }
      }, 30000);
    });
  }

  handleResponse(message) {
    const { id, result, error } = message;

    if (id && this.pendingRequests.has(id)) {
      const { resolve, reject } = this.pendingRequests.get(id);
      this.pendingRequests.delete(id);

      if (error) {
        reject(new Error(error));
      } else {
        resolve(result);
      }
    }
  }

  close() {
    if (this.wss) {
      this.wss.close();
    }
  }
}

// Tool definitions
const tools = [
  {
    name: 'browser_active_tab',
    description: 'Get the current active tab in the focused browser window',
    inputSchema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  {
    name: 'browser_list_tabs',
    description: 'Get a list of all open browser tabs with their IDs, URLs, titles, and status',
    inputSchema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  {
    name: 'browser_get_tab_content',
    description: 'Extract the text or HTML content from a specific browser tab. Waits for dynamic content to load by default.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'The ID of the tab to extract content from'
        },
        format: {
          type: 'string',
          enum: ['text', 'html', 'singleFile', 'markdown'],
          description: 'Output format: "text" for plain text, "html" for raw HTML, "singleFile" for self-contained HTML with inlined CSS/images, "markdown" for converted markdown',
          default: 'text'
        },
        waitForDynamic: {
          type: 'boolean',
          description: 'Wait for dynamic/JavaScript content to load (default: true)',
          default: true
        },
        timeout: {
          type: 'number',
          description: 'Maximum time in ms to wait for dynamic content (default: 5000)',
          default: 5000
        }
      },
      required: ['tabId']
    }
  },
  {
    name: 'browser_find_tab',
    description: 'Find browser tabs matching a URL pattern',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'URL pattern to search for'
        },
        matchType: {
          type: 'string',
          enum: ['contains', 'exact', 'startsWith', 'regex'],
          description: 'How to match the URL: contains (default), exact, startsWith, or regex',
          default: 'contains'
        }
      },
      required: ['url']
    }
  },
  {
    name: 'browser_execute_script',
    description: 'Execute JavaScript code on a specific browser tab and return the result',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'The ID of the tab to execute the script on'
        },
        script: {
          type: 'string',
          description: 'JavaScript code to execute. Can use await for async operations. The last expression is returned.'
        }
      },
      required: ['tabId', 'script']
    }
  },
  {
    name: 'browser_open_url',
    description: 'Open a URL in the browser, either in a new tab or an existing tab',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'The URL to open'
        },
        newTab: {
          type: 'boolean',
          description: 'Whether to open in a new tab (default: true)',
          default: true
        },
        tabId: {
          type: 'number',
          description: 'If newTab is false, the ID of the existing tab to navigate'
        }
      },
      required: ['url']
    }
  }
];

// Map tool names to extension actions
const toolActionMap = {
  browser_active_tab: 'activeTab',
  browser_list_tabs: 'listTabs',
  browser_get_tab_content: 'getTabContent',
  browser_find_tab: 'findTab',
  browser_execute_script: 'executeScript',
  browser_open_url: 'openUrl'
};

async function main() {
  // Start WebSocket server for extension communication
  const bridge = new ExtensionBridge(WS_PORT);
  bridge.start();

  // Create MCP server
  const server = new Server(
    {
      name: 'browser-mcp',
      version: '1.0.0'
    },
    {
      capabilities: {
        tools: {}
      }
    }
  );

  // Handle list tools request
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    // Filter out execute_script if disabled
    const availableTools = DISABLE_EXECUTE_SCRIPT
      ? tools.filter(t => t.name !== 'browser_execute_script')
      : tools;
    return { tools: availableTools };
  });

  // Handle tool calls
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    // Block execute_script if disabled
    if (name === 'browser_execute_script' && DISABLE_EXECUTE_SCRIPT) {
      return {
        content: [
          {
            type: 'text',
            text: 'Error: browser_execute_script is disabled via BROWSER_MCP_DISABLE_EXECUTE environment variable'
          }
        ],
        isError: true
      };
    }

    const action = toolActionMap[name];
    if (!action) {
      return {
        content: [
          {
            type: 'text',
            text: `Unknown tool: ${name}`
          }
        ],
        isError: true
      };
    }

    try {
      // Special handling for markdown format
      if (name === 'browser_get_tab_content' && args?.format === 'markdown') {
        // Request HTML from extension
        const htmlArgs = { ...args, format: 'html' };
        const result = await bridge.sendRequest(action, htmlArgs);

        // Convert HTML to markdown
        const markdown = NodeHtmlMarkdown.translate(result.content);

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ...result, content: markdown, format: 'markdown' }, null, 2)
            }
          ]
        };
      }

      const result = await bridge.sendRequest(action, args || {});

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error: ${error.message}`
          }
        ],
        isError: true
      };
    }
  });

  // Handle graceful shutdown
  process.on('SIGINT', () => {
    bridge.close();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    bridge.close();
    process.exit(0);
  });

  // Start stdio transport for MCP
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error('Browser MCP server started');
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
