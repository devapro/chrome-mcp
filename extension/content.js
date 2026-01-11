// Browser MCP Extension - Content Script
// Used for advanced content extraction from pages

// Extract readable content from the page
function extractContent(options = {}) {
  const { format = 'text', selector = 'body' } = options;

  const element = document.querySelector(selector);
  if (!element) {
    return { error: `Element not found: ${selector}` };
  }

  if (format === 'html') {
    return { content: element.outerHTML };
  }

  // For text format, try to get clean readable text
  return { content: element.innerText };
}

// Extract metadata from the page
function extractMetadata() {
  const metadata = {
    title: document.title,
    url: window.location.href,
    description: '',
    keywords: '',
    author: '',
    ogImage: '',
    ogTitle: '',
    ogDescription: ''
  };

  // Get meta tags
  const metas = document.getElementsByTagName('meta');
  for (const meta of metas) {
    const name = meta.getAttribute('name')?.toLowerCase();
    const property = meta.getAttribute('property')?.toLowerCase();
    const content = meta.getAttribute('content');

    if (name === 'description') metadata.description = content;
    if (name === 'keywords') metadata.keywords = content;
    if (name === 'author') metadata.author = content;
    if (property === 'og:image') metadata.ogImage = content;
    if (property === 'og:title') metadata.ogTitle = content;
    if (property === 'og:description') metadata.ogDescription = content;
  }

  return metadata;
}

// Extract all links from the page
function extractLinks() {
  const links = [];
  const anchors = document.getElementsByTagName('a');

  for (const anchor of anchors) {
    if (anchor.href) {
      links.push({
        href: anchor.href,
        text: anchor.innerText?.trim() || '',
        title: anchor.title || ''
      });
    }
  }

  return links;
}

// Listen for messages from the background script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { action, options } = message;

  switch (action) {
    case 'extractContent':
      sendResponse(extractContent(options));
      break;
    case 'extractMetadata':
      sendResponse(extractMetadata());
      break;
    case 'extractLinks':
      sendResponse(extractLinks());
      break;
    default:
      sendResponse({ error: `Unknown action: ${action}` });
  }

  return true;
});
