const http = require('http');
const fs = require('fs');
const path = require('path');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.NAYOMS_DATA_DIR ? path.resolve(process.env.NAYOMS_DATA_DIR) : path.join(__dirname, 'data');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const HTML_FILE = path.join(__dirname, 'nayoms-importation.html');

function ensureDataFiles() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(PRODUCTS_FILE)) {
    fs.writeFileSync(PRODUCTS_FILE, JSON.stringify([], null, 2));
  }
  if (!fs.existsSync(ORDERS_FILE)) {
    fs.writeFileSync(ORDERS_FILE, JSON.stringify([], null, 2));
  }
}

function readJson(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(content);
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function getDiscountPercent(status) {
  return status === 'Available' || status === 'Out of Stock' ? 20 : 0;
}

function sendText(res, statusCode, payload, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(statusCode, { 'Content-Type': contentType });
  res.end(payload);
}

function isValidImageEntry(entry) {
  const normalized = String(entry || '').trim();
  return Boolean(normalized && (normalized.startsWith('data:image/') || normalized.startsWith('http://') || normalized.startsWith('https://')));
}

function normalizeImages(payload, existingProduct = {}) {
  const entries = [];
  if (Array.isArray(payload.images)) {
    entries.push(...payload.images);
  } else if (payload.images) {
    entries.push(payload.images);
  }
  if (payload.image) entries.push(payload.image);
  if (payload.imageUrl) entries.push(payload.imageUrl);
  if (Array.isArray(existingProduct?.images)) entries.push(...existingProduct.images);
  if (existingProduct?.image) entries.push(existingProduct.image);

  return [...new Set(entries
    .map((entry) => String(entry).trim())
    .filter(isValidImageEntry))];
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

ensureDataFiles();

function startServer(port) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { status: 'ok', message: 'NAYOMS API is running' });
    }

    if (req.method === 'GET' && url.pathname === '/api/products') {
      const products = readJson(PRODUCTS_FILE);
      return sendJson(res, 200, products);
    }

    if (req.method === 'POST' && url.pathname === '/api/products') {
      try {
        const payload = await parseBody(req);
        const products = readJson(PRODUCTS_FILE);
        const status = payload.status || 'Available';
        const discountPercent = Number(payload.discountPercent ?? getDiscountPercent(status));
        const images = normalizeImages(payload);
        const product = {
          id: `prod-${Date.now()}`,
          name: payload.name || 'Unnamed Product',
          category: payload.category || 'Other',
          price: Number(payload.price || 0),
          status,
          discountPercent,
          description: payload.description || 'Imported product',
          emoji: payload.emoji || '📦',
          badge: payload.badge || '',
          image: images[0] || '',
          images,
          createdAt: new Date().toISOString()
        };
        products.unshift(product);
        writeJson(PRODUCTS_FILE, products);
        return sendJson(res, 201, product);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'PUT' && url.pathname.startsWith('/api/products/')) {
      try {
        const id = url.pathname.split('/').pop();
        const payload = await parseBody(req);
        const products = readJson(PRODUCTS_FILE);
        const index = products.findIndex(product => product.id === id);
        if (index === -1) return sendJson(res, 404, { error: 'Product not found' });
        const status = payload.status || products[index].status || 'Available';
        const discountPercent = Number(payload.discountPercent ?? products[index].discountPercent ?? getDiscountPercent(status));
        const images = normalizeImages(payload, products[index]);
        products[index] = {
          ...products[index],
          ...payload,
          status,
          discountPercent,
          image: images[0] || payload.image || products[index].image || '',
          images,
          updatedAt: new Date().toISOString()
        };
        writeJson(PRODUCTS_FILE, products);
        return sendJson(res, 200, products[index]);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/products/')) {
      const id = url.pathname.split('/').pop();
      const products = readJson(PRODUCTS_FILE);
      const nextProducts = products.filter(product => product.id !== id);
      if (nextProducts.length === products.length) return sendJson(res, 404, { error: 'Product not found' });
      writeJson(PRODUCTS_FILE, nextProducts);
      return sendJson(res, 200, { success: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/orders') {
      const orders = readJson(ORDERS_FILE);
      return sendJson(res, 200, orders);
    }

    if (req.method === 'POST' && url.pathname === '/api/orders') {
      try {
        const payload = await parseBody(req);
        const orders = readJson(ORDERS_FILE);
        const order = {
          id: `ord-${Date.now()}`,
          ...payload,
          status: payload.status || 'Pending',
          createdAt: new Date().toISOString()
        };
        orders.unshift(order);
        writeJson(ORDERS_FILE, orders);
        return sendJson(res, 201, order);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'PUT' && url.pathname.startsWith('/api/orders/')) {
      try {
        const id = url.pathname.split('/').pop();
        const payload = await parseBody(req);
        const orders = readJson(ORDERS_FILE);
        const index = orders.findIndex((order) => order.id === id);
        if (index === -1) return sendJson(res, 404, { error: 'Order not found' });
        orders[index] = {
          ...orders[index],
          ...payload,
          status: payload.status || orders[index].status || 'Pending',
          updatedAt: new Date().toISOString()
        };
        writeJson(ORDERS_FILE, orders);
        return sendJson(res, 200, orders[index]);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return sendText(res, 200, fs.readFileSync(HTML_FILE, 'utf8'), 'text/html; charset=utf-8');
    }

    if (req.method === 'GET' && url.pathname === '/nayoms-importation.html') {
      return sendText(res, 200, fs.readFileSync(HTML_FILE, 'utf8'), 'text/html; charset=utf-8');
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      const fallbackPort = port + 1;
      console.warn(`Port ${port} is busy, trying ${fallbackPort}`);
      startServer(fallbackPort);
      return;
    }

    console.error(error);
    process.exit(1);
  });

  const ready = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      console.log(`NAYOMS full-stack server running on http://${HOST}:${port}`);
      resolve(server);
    });
  });

  return ready;
}

if (require.main === module) {
  startServer(PORT);
}

module.exports = { startServer };
