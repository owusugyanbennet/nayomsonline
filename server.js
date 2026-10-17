const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.NAYOMS_DATA_DIR ? path.resolve(process.env.NAYOMS_DATA_DIR) : path.join(__dirname, 'data');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const HTML_FILE = path.join(__dirname, 'nayoms-importation.html');
const OTP_LIFETIME_MS = 10 * 60 * 1000;
const OTP_RESEND_DELAY_MS = 60 * 1000;
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const otpChallenges = new Map();
const otpLastSentAt = new Map();
const sessions = new Map();

function ensureDataFiles() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const filePath of [PRODUCTS_FILE, ORDERS_FILE, USERS_FILE]) {
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify([], null, 2));
    }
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
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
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
      if (body.length > 1024 * 1024) {
        reject(new Error('Request body is too large'));
        req.destroy();
      }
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

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('233') && digits.length === 12) return `+${digits}`;
  if (digits.startsWith('0') && digits.length === 10) return `+233${digits.slice(1)}`;
  if (digits.length === 9) return `+233${digits}`;
  return '';
}

function isValidGhanaPhone(phone) {
  return /^\+233[2-9]\d{8}$/.test(phone);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const digest = crypto.pbkdf2Sync(password, salt, 210000, 64, 'sha512').toString('hex');
  return { salt, digest };
}

function passwordsMatch(password, user) {
  const digest = crypto.pbkdf2Sync(password, user.passwordSalt, 210000, 64, 'sha512');
  const expected = Buffer.from(user.passwordHash, 'hex');
  return expected.length === digest.length && crypto.timingSafeEqual(expected, digest);
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    address: user.address || '',
    createdAt: user.createdAt
  };
}

function getSessionUser(req) {
  const session = getSession(req);
  if (!session || session.role !== 'customer') return null;
  const user = readJson(USERS_FILE).find((entry) => entry.id === session.userId);
  return user || null;
}

function getSession(req) {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)nayoms_session=([a-f0-9]+)/);
  if (!match) return null;
  const session = sessions.get(match[1]);
  if (!session || session.expiresAt <= Date.now()) {
    sessions.delete(match[1]);
    return null;
  }
  return session;
}

function isAdmin(req) {
  return getSession(req)?.role === 'admin';
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `nayoms_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_LIFETIME_MS / 1000}${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `nayoms_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function createSession(user, res) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { userId: user.id, role: 'customer', expiresAt: Date.now() + SESSION_LIFETIME_MS });
  setSessionCookie(res, token);
}

function createAdminSession(res) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { role: 'admin', expiresAt: Date.now() + SESSION_LIFETIME_MS });
  setSessionCookie(res, token);
}

function otpChallengeKey(purpose, phone) {
  return `${purpose}:${phone}`;
}

async function sendSms(phone, code) {
  const arkeselApiKey = process.env.ARKESEL_API_KEY;
  const arkeselSenderId = process.env.ARKESEL_SENDER_ID;
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  const provider = process.env.SMS_PROVIDER || (arkeselApiKey || arkeselSenderId ? 'arkesel' : 'twilio');

  if (!arkeselApiKey && !arkeselSenderId && !sid && !token && !from && !process.env.SMS_PROVIDER && process.env.NODE_ENV !== 'production') {
    return { developmentCode: code };
  }

  if (provider === 'arkesel') {
    if (!arkeselApiKey || !arkeselSenderId) {
      throw new Error('Arkesel SMS is not configured. Set ARKESEL_API_KEY and ARKESEL_SENDER_ID.');
    }
    const response = await fetch('https://sms.arkesel.com/api/v2/sms/send', {
      method: 'POST',
      headers: {
        'api-key': arkeselApiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        sender: arkeselSenderId,
        message: `Your NAYOMS verification code is ${code}. It expires in 10 minutes.`,
        recipients: [phone.replace(/^\+/, '')]
      })
    });
    if (!response.ok) throw new Error('Arkesel could not send the SMS. Check your API key, sender ID, and account balance.');
    return {};
  }

  if (provider !== 'twilio') {
    throw new Error('Unsupported SMS_PROVIDER. Use "arkesel" or "twilio".');
  }
  const configured = [sid, token, from].filter(Boolean).length;
  if (configured !== 3) {
    throw new Error('Twilio SMS is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER.');
  }
  const body = new URLSearchParams({
    To: phone,
    From: from,
    Body: `Your NAYOMS verification code is ${code}. It expires in 10 minutes.`
  });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body
  });
  if (!response.ok) throw new Error('The SMS provider could not send the verification code.');
  return {};
}

async function createOtpChallenge(purpose, phone, data = {}) {
  const key = otpChallengeKey(purpose, phone);
  if ((otpLastSentAt.get(key) || 0) > Date.now() - OTP_RESEND_DELAY_MS) {
    throw new Error('Please wait before requesting another verification code.');
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const salt = crypto.randomBytes(16).toString('hex');
  const delivery = await sendSms(phone, code);
  otpLastSentAt.set(key, Date.now());
  otpChallenges.set(key, {
    salt,
    codeHash: crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex'),
    data,
    attempts: 0,
    sentAt: Date.now(),
    expiresAt: Date.now() + OTP_LIFETIME_MS
  });
  return {
    message: 'If the number can receive messages, a verification code has been sent.',
    expiresIn: OTP_LIFETIME_MS / 1000,
    ...delivery
  };
}

function verifyOtp(purpose, phone, code) {
  const key = otpChallengeKey(purpose, phone);
  const challenge = otpChallenges.get(key);
  if (!challenge || challenge.expiresAt <= Date.now()) {
    otpChallenges.delete(key);
    return null;
  }
  challenge.attempts += 1;
  const submitted = crypto.createHash('sha256').update(`${challenge.salt}:${code}`).digest();
  const expected = Buffer.from(challenge.codeHash, 'hex');
  if (challenge.attempts > 5 || submitted.length !== expected.length || !crypto.timingSafeEqual(submitted, expected)) {
    if (challenge.attempts >= 5) otpChallenges.delete(key);
    return null;
  }
  otpChallenges.delete(key);
  return challenge;
}

ensureDataFiles();

function startServer(port) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { status: 'ok', message: 'NAYOMS API is running' });
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/register/request-code') {
      try {
        const payload = await parseBody(req);
        const name = String(payload.name || '').trim();
        const phone = normalizePhone(payload.phone);
        const address = String(payload.address || '').trim();
        const password = String(payload.password || '');
        if (!name || name.length > 100 || !isValidGhanaPhone(phone)) {
          return sendJson(res, 400, { error: 'Enter your name and a valid Ghana phone number.' });
        }
        if (password.length < 8 || password.length > 128) {
          return sendJson(res, 400, { error: 'Password must be between 8 and 128 characters.' });
        }
        const users = readJson(USERS_FILE);
        if (users.some((user) => user.phone === phone)) {
          return sendJson(res, 409, { error: 'An account already exists for this phone number. Sign in or reset your password.' });
        }
        const passwordCredentials = hashPassword(password);
        return sendJson(res, 200, await createOtpChallenge('register', phone, {
          name,
          address,
          ...passwordCredentials
        }));
      } catch (error) {
        return sendJson(res, error.message.includes('wait before') ? 429 : 503, { error: error.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/register/verify-code') {
      try {
        const payload = await parseBody(req);
        const phone = normalizePhone(payload.phone);
        const code = String(payload.code || '');
        if (!isValidGhanaPhone(phone) || !/^\d{6}$/.test(code)) {
          return sendJson(res, 400, { error: 'Enter a valid phone number and 6-digit verification code.' });
        }
        const challenge = verifyOtp('register', phone, code);
        if (!challenge) return sendJson(res, 400, { error: 'The code is invalid or expired. Request a new code and try again.' });
        const users = readJson(USERS_FILE);
        if (users.some((user) => user.phone === phone)) {
          return sendJson(res, 409, { error: 'An account already exists for this phone number.' });
        }
        const user = {
          id: `user-${crypto.randomUUID()}`,
          phone,
          name: challenge.data.name,
          address: challenge.data.address,
          passwordSalt: challenge.data.salt,
          passwordHash: challenge.data.digest,
          createdAt: new Date().toISOString()
        };
        users.push(user);
        writeJson(USERS_FILE, users);
        createSession(user, res);
        return sendJson(res, 201, { user: publicUser(user) });
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      try {
        const payload = await parseBody(req);
        const phone = normalizePhone(payload.phone);
        const password = String(payload.password || '');
        if (!isValidGhanaPhone(phone) || !password || password.length > 128) {
          return sendJson(res, 400, { error: 'Enter your phone number and password.' });
        }
        const user = readJson(USERS_FILE).find((entry) => entry.phone === phone);
        if (!user || !passwordsMatch(password, user)) {
          return sendJson(res, 401, { error: 'The phone number or password is incorrect.' });
        }
        createSession(user, res);
        return sendJson(res, 200, { user: publicUser(user) });
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/password/request-code') {
      try {
        const payload = await parseBody(req);
        const phone = normalizePhone(payload.phone);
        if (!isValidGhanaPhone(phone)) {
          return sendJson(res, 400, { error: 'Enter a valid Ghana phone number.' });
        }
        const user = readJson(USERS_FILE).find((entry) => entry.phone === phone);
        if (!user) {
          return sendJson(res, 200, { message: 'If an account exists for that number, a verification code has been sent.', expiresIn: OTP_LIFETIME_MS / 1000 });
        }
        return sendJson(res, 200, await createOtpChallenge('reset', phone));
      } catch (error) {
        return sendJson(res, error.message.includes('wait before') ? 429 : 503, { error: error.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/password/reset') {
      try {
        const payload = await parseBody(req);
        const phone = normalizePhone(payload.phone);
        const code = String(payload.code || '');
        const password = String(payload.password || '');
        if (!isValidGhanaPhone(phone) || !/^\d{6}$/.test(code) || password.length < 8 || password.length > 128) {
          return sendJson(res, 400, { error: 'Enter a valid phone number, 6-digit code, and password of at least 8 characters.' });
        }
        const challenge = verifyOtp('reset', phone, code);
        if (!challenge) return sendJson(res, 400, { error: 'The code is invalid or expired. Request a new code and try again.' });
        const users = readJson(USERS_FILE);
        const index = users.findIndex((user) => user.phone === phone);
        if (index === -1) return sendJson(res, 400, { error: 'The code is invalid or expired. Request a new code and try again.' });
        const credentials = hashPassword(password);
        users[index] = { ...users[index], passwordSalt: credentials.salt, passwordHash: credentials.digest };
        writeJson(USERS_FILE, users);
        return sendJson(res, 200, { message: 'Password changed. You can now sign in.' });
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/auth/me') {
      const user = getSessionUser(req);
      if (!user) return sendJson(res, 401, { error: 'You are not signed in.' });
      return sendJson(res, 200, { user: publicUser(user) });
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const cookie = req.headers.cookie || '';
      const match = cookie.match(/(?:^|;\s*)nayoms_session=([a-f0-9]+)/);
      if (match) sessions.delete(match[1]);
      clearSessionCookie(res);
      return sendJson(res, 200, { success: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/admin/login') {
      try {
        const configuredPassword = process.env.NAYOMS_ADMIN_PASSWORD || '';
        if (configuredPassword.length < 12) {
          return sendJson(res, 503, { error: 'Admin access is not configured. Set NAYOMS_ADMIN_PASSWORD to a value of at least 12 characters.' });
        }
        const payload = await parseBody(req);
        const submittedPassword = String(payload.password || '');
        const submitted = Buffer.from(submittedPassword);
        const expected = Buffer.from(configuredPassword);
        const matches = submitted.length === expected.length && crypto.timingSafeEqual(submitted, expected);
        if (!matches) return sendJson(res, 401, { error: 'Incorrect admin password.' });
        createAdminSession(res);
        return sendJson(res, 200, { success: true });
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/admin/me') {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Admin sign-in required.' });
      return sendJson(res, 200, { authenticated: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/my/orders') {
      const user = getSessionUser(req);
      if (!user) return sendJson(res, 401, { error: 'Please sign in to view your orders.' });
      const orders = readJson(ORDERS_FILE).filter((order) => order.user_id === user.id);
      return sendJson(res, 200, orders);
    }

    if (req.method === 'GET' && url.pathname === '/api/products') {
      const products = readJson(PRODUCTS_FILE);
      return sendJson(res, 200, products);
    }

    if (req.method === 'POST' && url.pathname === '/api/products') {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Admin sign-in required.' });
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
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Admin sign-in required.' });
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
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Admin sign-in required.' });
      const id = url.pathname.split('/').pop();
      const products = readJson(PRODUCTS_FILE);
      const nextProducts = products.filter(product => product.id !== id);
      if (nextProducts.length === products.length) return sendJson(res, 404, { error: 'Product not found' });
      writeJson(PRODUCTS_FILE, nextProducts);
      return sendJson(res, 200, { success: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/orders') {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Admin sign-in required.' });
      const orders = readJson(ORDERS_FILE);
      return sendJson(res, 200, orders);
    }

    if (req.method === 'POST' && url.pathname === '/api/orders') {
      try {
        const user = getSessionUser(req);
        if (!user) return sendJson(res, 401, { error: 'Please sign in before placing an order.' });
        const payload = await parseBody(req);
        if (!Array.isArray(payload.items) || payload.items.length === 0) {
          return sendJson(res, 400, { error: 'An order must contain at least one item.' });
        }
        const orders = readJson(ORDERS_FILE);
        const order = {
          id: `ord-${Date.now()}`,
          ...payload,
          user_id: user.id,
          customer_name: user.name,
          customer_phone: user.phone,
          delivery_address: user.address || payload.delivery_address || 'To confirm',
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
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'Admin sign-in required.' });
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
