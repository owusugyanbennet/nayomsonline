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
            resolve({ statusCode: res.statusCode, body: body ? JSON.parse(body) : {}, headers: res.headers });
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
  const originalDataDir = process.env.NAYOMS_DATA_DIR;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAdminPassword = process.env.NAYOMS_ADMIN_PASSWORD;
  const originalFetch = global.fetch;
  const providerEnv = Object.fromEntries([
    'SMS_PROVIDER',
    'ARKESEL_API_KEY',
    'ARKESEL_SENDER_ID',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_FROM_NUMBER'
  ].map((key) => [key, process.env[key]]));
  process.env.NAYOMS_DATA_DIR = tempDir;
  process.env.NODE_ENV = 'test';
  process.env.NAYOMS_ADMIN_PASSWORD = 'test admin passphrase';
  for (const key of Object.keys(providerEnv)) delete process.env[key];

  delete require.cache[require.resolve('../server')];
  const { startServer } = require('../server');
  const server = await startServer(0);
  const address = server.address();
  const serverUrl = { port: address.port };

  try {
    process.env.NODE_ENV = 'production';
    const productionOtpResponse = await requestJson(serverUrl, '/api/auth/register/request-code', {
      method: 'POST',
      body: { name: 'Test', phone: '0241234568', password: 'correct horse' }
    });
    assert.equal(productionOtpResponse.statusCode, 503);
    assert.equal(productionOtpResponse.body.developmentCode, undefined);

    process.env.SMS_PROVIDER = 'arkesel';
    process.env.ARKESEL_API_KEY = 'test-api-key';
    process.env.ARKESEL_SENDER_ID = 'NAYOMS';
    process.env.NODE_ENV = 'production';
    let arkeselRequest;
    global.fetch = async (url, options) => {
      arkeselRequest = { url, options };
      return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
    };
    const arkeselOtpResponse = await requestJson(serverUrl, '/api/auth/register/request-code', {
      method: 'POST',
      body: { name: 'Test', phone: '0241234569', password: 'correct horse' }
    });
    assert.equal(arkeselOtpResponse.statusCode, 200);
    assert.equal(arkeselOtpResponse.body.developmentCode, undefined);
    assert.equal(arkeselRequest.url, 'https://sms.arkesel.com/api/v2/sms/send');
    assert.equal(arkeselRequest.options.headers['api-key'], 'test-api-key');
    assert.deepEqual(JSON.parse(arkeselRequest.options.body).recipients, ['233241234569']);
    assert.match(JSON.parse(arkeselRequest.options.body).message, /\d{6}/);

    global.fetch = originalFetch;
    for (const key of Object.keys(providerEnv)) delete process.env[key];
    process.env.NODE_ENV = 'test';

    assert.equal((await requestJson(serverUrl, '/api/orders')).statusCode, 401);
    assert.equal((await requestJson(serverUrl, '/api/products', {
      method: 'POST',
      body: { name: 'Unauthorized item' }
    })).statusCode, 401);
    assert.equal((await requestJson(serverUrl, '/api/admin/login', {
      method: 'POST',
      body: { password: 'incorrect password' }
    })).statusCode, 401);
    const adminLoginResponse = await requestJson(serverUrl, '/api/admin/login', {
      method: 'POST',
      body: { password: process.env.NAYOMS_ADMIN_PASSWORD }
    });
    assert.equal(adminLoginResponse.statusCode, 200);
    const adminCookie = adminLoginResponse.headers['set-cookie'][0].split(';')[0];

    const otpResponse = await requestJson(serverUrl, '/api/auth/register/request-code', {
      method: 'POST',
      body: {
        name: 'Ada',
        phone: '0241234567',
        address: 'Accra',
        password: 'correct horse'
      }
    });
    assert.equal(otpResponse.statusCode, 200);
    assert.match(otpResponse.body.developmentCode, /^\d{6}$/);
    const incorrectCode = otpResponse.body.developmentCode === '000000' ? '000001' : '000000';
    const rejectedRegistration = await requestJson(serverUrl, '/api/auth/register/verify-code', {
      method: 'POST',
      body: { phone: '0241234567', code: incorrectCode }
    });
    assert.equal(rejectedRegistration.statusCode, 400);

    const registrationResponse = await requestJson(serverUrl, '/api/auth/register/verify-code', {
      method: 'POST',
      body: { phone: '0241234567', code: otpResponse.body.developmentCode }
    });
    assert.equal(registrationResponse.statusCode, 201);
    assert.equal(registrationResponse.body.user.phone, '+233241234567');
    assert.equal(registrationResponse.body.user.passwordHash, undefined);
    const sessionCookie = registrationResponse.headers['set-cookie'][0].split(';')[0];

    const orderResponse = await requestJson(serverUrl, '/api/orders', {
      method: 'POST',
      headers: { Cookie: sessionCookie },
      body: {
        order_ref: 'ORD-TEST',
        total_amount: 100,
        status: 'Pending',
        items: [{ product_name: 'Test item', quantity: 1 }]
      }
    });
    assert.equal(orderResponse.statusCode, 201);
    assert.equal(orderResponse.body.customer_name, 'Ada');

    const privateOrdersResponse = await requestJson(serverUrl, '/api/my/orders', {
      headers: { Cookie: sessionCookie }
    });
    assert.equal(privateOrdersResponse.statusCode, 200);
    assert.equal(privateOrdersResponse.body.length, 1);
    assert.equal((await requestJson(serverUrl, '/api/my/orders')).statusCode, 401);

    const updatedOrderResponse = await requestJson(serverUrl, `/api/orders/${orderResponse.body.id}`, {
      method: 'PUT',
      headers: { Cookie: adminCookie },
      body: { status: 'Processing' }
    });
    assert.equal(updatedOrderResponse.statusCode, 200);
    assert.equal(updatedOrderResponse.body.status, 'Processing');

    const resetCodeResponse = await requestJson(serverUrl, '/api/auth/password/request-code', {
      method: 'POST',
      body: { phone: '+233241234567' }
    });
    assert.equal(resetCodeResponse.statusCode, 200);
    const passwordResetResponse = await requestJson(serverUrl, '/api/auth/password/reset', {
      method: 'POST',
      body: {
        phone: '+233241234567',
        code: resetCodeResponse.body.developmentCode,
        password: 'new safe password'
      }
    });
    assert.equal(passwordResetResponse.statusCode, 200);
    assert.equal((await requestJson(serverUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '0241234567', password: 'correct horse' }
    })).statusCode, 401);
    assert.equal((await requestJson(serverUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '0241234567', password: 'new safe password' }
    })).statusCode, 200);

    const productResponse = await requestJson(serverUrl, '/api/products', {
      method: 'POST',
      headers: { Cookie: adminCookie },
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
    if (originalDataDir === undefined) delete process.env.NAYOMS_DATA_DIR;
    else process.env.NAYOMS_DATA_DIR = originalDataDir;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalAdminPassword === undefined) delete process.env.NAYOMS_ADMIN_PASSWORD;
    else process.env.NAYOMS_ADMIN_PASSWORD = originalAdminPassword;
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(providerEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
