const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

function requestJson(serverUrl, pathName, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: serverUrl.port,
        path: pathName,
        method: options.method || 'GET',
        headers: options.headers || {}
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try {
            resolve({ statusCode: res.statusCode, body: body ? JSON.parse(body) : {} });
          } catch (error) {
            reject(error);
          }
        });
      }
    );
    req.on('error', reject);
    if (options.body) req.write(JSON.stringify(options.body));
    req.end();
  });
}

test('admin can update order status and products can store image data URLs', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nayoms-test-'));
  process.env.NAYOMS_DATA_DIR = tempDir;

  delete require.cache[require.resolve('../server')];
  const { startServer } = require('../server');
  const server = await startServer(0);
  const address = server.address();
  const serverUrl = { port: address.port };

  try {
    const orderResponse = await requestJson(serverUrl, '/api/orders', {
      method: 'POST',
      body: {
        order_ref: 'ORD-TEST',
        customer_name: 'Ada',
        total_amount: 100,
        status: 'Pending',
        items: []
      }
    });
    assert.equal(orderResponse.statusCode, 201);

    const updatedOrderResponse = await requestJson(serverUrl, `/api/orders/${orderResponse.body.id}`, {
      method: 'PUT',
      body: { status: 'Processing' }
    });
    assert.equal(updatedOrderResponse.statusCode, 200);
    assert.equal(updatedOrderResponse.body.status, 'Processing');

    const productResponse = await requestJson(serverUrl, '/api/products', {
      method: 'POST',
      body: {
        name: 'Premium Bag',
        category: 'Fashion',
        price: 120,
        status: 'Available',
        description: 'A test item',
        image: 'data:image/png;base64,AAAA',
        images: ['https://img/one.jpg', 'https://img/two.jpg']
      }
    });
    assert.equal(productResponse.statusCode, 201);
    assert.deepEqual(productResponse.body.images, ['https://img/one.jpg', 'https://img/two.jpg', 'data:image/png;base64,AAAA']);
    assert.equal(productResponse.body.image, 'https://img/one.jpg');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
