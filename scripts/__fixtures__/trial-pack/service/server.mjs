// The application of the trial pack (CI-17): one page of a shop, served from memory. It keeps no data
// and takes no writes, so a trial leaves nothing behind.
import { createServer } from 'node:http';

const PORT = 4310;

const PRODUCTS = [
  { name: 'Blue mug', price: '8.50' },
  { name: 'Green mug', price: '9.00' },
  { name: 'Wooden tray', price: '24.00' },
];

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy':
    "default-src 'none'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'permissions-policy': 'camera=(), geolocation=(), microphone=()',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escape = (text) => text.replace(/[&<>"]/g, (character) => ENTITIES[character]);

function page(query) {
  const found = PRODUCTS.filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()));
  const items = found.map(({ name, price }) => `<li>${name}: $${price}</li>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Our Shop</title>
</head>
<body>
<main>
<h1>Products</h1>
<form role="search">
<label for="q">Search products</label>
<input id="q" name="q" type="search" value="${escape(query)}">
<button>Search</button>
</form>
<p role="status">${found.length === 1 ? '1 product' : `${found.length} products`}</p>
${items ? `<ul aria-label="Products">${items}</ul>` : '<p>No product matches your search.</p>'}
</main>
</body>
</html>`;
}

createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  if (pathname === '/favicon.ico') {
    response.writeHead(204, HEADERS);
    response.end();
    return;
  }
  response.writeHead(pathname === '/' ? 200 : 404, HEADERS);
  response.end(pathname === '/' ? page(searchParams.get('q') ?? '') : 'Not found');
}).listen(PORT);

// Docker stops a container with SIGTERM, which a process with id 1 ignores unless it handles it.
process.on('SIGTERM', () => process.exit(0));
