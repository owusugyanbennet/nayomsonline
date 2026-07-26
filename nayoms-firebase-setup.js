// ═══════════════════════════════════════════════════════════════════
//  NAYOMS IMPORTATION — Firebase Database Setup & Integration
//  Full backend for the e-commerce MVP
//  Database: Firebase Firestore (NoSQL) + Firebase Auth + Storage
// ═══════════════════════════════════════════════════════════════════
//
//  STEP 1 — Create Firebase project
//  ─────────────────────────────────
//  1. Go to https://console.firebase.google.com
//  2. Click "Add project" → name it "nayoms-importation"
//  3. Enable Google Analytics (optional but recommended)
//  4. In the project, click "Web" (</>)  to register your web app
//  5. Copy the firebaseConfig object below and replace the placeholders
//
//  STEP 2 — Enable services in Firebase Console
//  ─────────────────────────────────────────────
//  • Authentication → Sign-in method → enable "Phone"
//  • Firestore Database → Create database → Start in "test mode"
//  • Storage → Get started (for product images later)
//
//  STEP 3 — Paste this config into your nayoms-importation.html
//  ─────────────────────────────────────────────────────────────
//  Replace the <script> section at the bottom of the HTML file
// ═══════════════════════════════════════════════════════════════════

// ── FIREBASE CONFIG (replace with yours from Firebase console) ──────
// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCk6wEHGuHOS1oTQmdt4TYgFAICJGUvyXc",
  authDomain: "nayoms-importation.firebaseapp.com",
  projectId: "nayoms-importation",
  storageBucket: "nayoms-importation.firebasestorage.app",
  messagingSenderId: "1067542289406",
  appId: "1:1067542289406:web:4451266a339369ae9c7eaf",
  measurementId: "G-SRR50HMPHP"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);


// ═══════════════════════════════════════════════════════════════════
//  DATABASE STRUCTURE  (Firestore Collections)
// ═══════════════════════════════════════════════════════════════════
//
//  /categories/{id}         — product categories
//  /products/{id}           — all items admin uploads
//  /users/{uid}             — customer accounts
//  /orders/{id}             — every placed order
//  /orders/{id}/items/{id}  — line items inside each order
//  /notifications/{id}      — delivery messages sent to customers
//  /admins/{uid}            — admin user records
//
// ═══════════════════════════════════════════════════════════════════


// ─────────────────────────────────────────────────
//  PASTE THIS BLOCK INTO YOUR HTML <head>
// ─────────────────────────────────────────────────
const HTML_IMPORTS = `
<!-- Firebase SDKs — paste inside <head> of nayoms-importation.html -->
<script type="module">
  import { initializeApp }        from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
  import { getFirestore, collection, doc, addDoc, setDoc, getDoc,
           getDocs, updateDoc, deleteDoc, query, where,
           orderBy, onSnapshot, serverTimestamp }
         from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
  import { getAuth, signInWithPhoneNumber, RecaptchaVerifier,
           createUserWithEmailAndPassword, signInWithEmailAndPassword,
           signOut, onAuthStateChanged }
         from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
  import { getStorage, ref, uploadBytes, getDownloadURL }
         from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

  // Make available globally for the rest of the script
  window.__fb = { initializeApp, getFirestore, collection, doc, addDoc, setDoc,
    getDoc, getDocs, updateDoc, deleteDoc, query, where, orderBy,
    onSnapshot, serverTimestamp, getAuth, signInWithPhoneNumber,
    RecaptchaVerifier, createUserWithEmailAndPassword,
    signInWithEmailAndPassword, signOut, onAuthStateChanged,
    getStorage, ref, uploadBytes, getDownloadURL };
<\/script>
`;


// ═══════════════════════════════════════════════════════════════════
//  FIRESTORE SECURITY RULES
//  Paste these in Firebase Console → Firestore → Rules
// ═══════════════════════════════════════════════════════════════════
const FIRESTORE_RULES = `
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // Anyone can read products and categories (public shop)
    match /products/{productId} {
      allow read: if true;
      allow write: if isAdmin();
    }
    match /categories/{catId} {
      allow read: if true;
      allow write: if isAdmin();
    }

    // Users can read/write only their own data
    match /users/{userId} {
      allow read, update: if request.auth.uid == userId;
      allow create: if request.auth != null;
      allow read: if isAdmin();
    }

    // Users can create orders, read own orders. Admin reads all.
    match /orders/{orderId} {
      allow create: if request.auth != null;
      allow read:   if request.auth.uid == resource.data.userId || isAdmin();
      allow update: if isAdmin();

      match /items/{itemId} {
        allow read:  if request.auth.uid == get(/databases/$(database)/documents/orders/$(orderId)).data.userId || isAdmin();
        allow write: if isAdmin();
      }
    }

    // Only admins can read/write notifications
    match /notifications/{notifId} {
      allow read:  if request.auth.uid == resource.data.userId || isAdmin();
      allow write: if isAdmin();
    }

    // Admin collection — only admins
    match /admins/{adminId} {
      allow read, write: if isAdmin();
    }

    function isAdmin() {
      return request.auth != null &&
        exists(/databases/$(database)/documents/admins/$(request.auth.uid));
    }
  }
}
`;


// ═══════════════════════════════════════════════════════════════════
//  JAVASCRIPT INTEGRATION — Drop this inside nayoms-importation.html
//  Replace the entire <script> block at the bottom of the HTML
// ═══════════════════════════════════════════════════════════════════

const FULL_FIREBASE_INTEGRATION = `
<script type="module">
import { initializeApp }     from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, collection, doc, addDoc, setDoc, getDoc,
         getDocs, updateDoc, deleteDoc, query, where,
         orderBy, onSnapshot, serverTimestamp }
       from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getAuth, createUserWithEmailAndPassword,
         signInWithEmailAndPassword, signOut, onAuthStateChanged }
       from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// ── 1. INIT ──────────────────────────────────────────────────────
const firebaseConfig = {
  apiKey:            "AIzaSyCk6wEHGuHOS1oTQmdt4TYgFAICJGUvyXc",
  authDomain:        "nayoms-importation.firebaseapp.com",
  projectId:         "nayoms-importation",
  storageBucket:     "nayoms-importation.appspot.com",
  messagingSenderId: "1067542289406",
  appId:             "1:1067542289406:web:4451266a339369ae9c7eaf"
};
const app  = initializeApp(firebaseConfig);
const db   = getFirestore(app);
const auth = getAuth(app);

// ── 2. SEED INITIAL CATEGORIES (run once) ──────────────────────
async function seedCategories() {
  const cats = ["Fashion","Electronics","Beauty","Home","Food"];
  const icons = { Fashion:"👗", Electronics:"📱", Beauty:"✨", Home:"🏠", Food:"🍱" };
  for (const name of cats) {
    await setDoc(doc(db, "categories", name.toLowerCase()), {
      name, icon_emoji: icons[name], sort_order: cats.indexOf(name)
    });
  }
}

// ── 3. PRODUCTS ──────────────────────────────────────────────────

// Admin: add a new product
async function adminAddProduct(productData) {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) throw new Error("Not authenticated as admin");
  const ref = await addDoc(collection(db, "products"), {
    ...productData,          // { name, description, price, category_id, emoji_icon, badge_label, status, stock_count }
    admin_id:    adminUid,
    created_at:  serverTimestamp(),
    updated_at:  serverTimestamp()
  });
  showToast("Product added ✓");
  return ref.id;
}

// Admin: update product price or status
async function adminUpdateProduct(productId, updates) {
  await updateDoc(doc(db, "products", productId), {
    ...updates,
    updated_at: serverTimestamp()
  });
  showToast("Product updated ✓");
}

// Admin: delete product
async function adminDeleteProduct(productId) {
  await deleteDoc(doc(db, "products", productId));
  showToast("Product removed");
}

// Public: load all available products (real-time listener)
function listenProducts(callback) {
  const q = query(collection(db, "products"), orderBy("created_at", "desc"));
  return onSnapshot(q, (snap) => {
    const products = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    callback(products);
  });
}

// ── 4. USERS (Customers) ─────────────────────────────────────────

// Register new customer
async function registerCustomer(email, password, profileData) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await setDoc(doc(db, "users", cred.user.uid), {
    full_name:        profileData.full_name,
    phone_number:     profileData.phone_number,
    delivery_address: profileData.delivery_address,
    region:           profileData.region || "Ashanti",
    created_at:       serverTimestamp(),
    last_login:       serverTimestamp()
  });
  showToast("Account created! Welcome " + profileData.full_name + " 🎉");
  return cred.user;
}

// Sign in customer
async function loginCustomer(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  await updateDoc(doc(db, "users", cred.user.uid), { last_login: serverTimestamp() });
  return cred.user;
}

// Sign out
async function logoutCustomer() {
  await signOut(auth);
  showToast("Signed out successfully");
}

// Auth state listener (call on page load)
onAuthStateChanged(auth, async (user) => {
  if (user) {
    const userDoc = await getDoc(doc(db, "users", user.uid));
    if (userDoc.exists()) {
      window.currentUser = { uid: user.uid, ...userDoc.data() };
      showProfile();
    } else {
      // Check if this is an admin
      const adminDoc = await getDoc(doc(db, "admins", user.uid));
      if (adminDoc.exists()) window.currentUser = { uid: user.uid, role: "admin", ...adminDoc.data() };
    }
  } else {
    window.currentUser = null;
  }
});

// ── 5. ORDERS ────────────────────────────────────────────────────

// Customer: place an order (called when they open WhatsApp checkout)
async function placeOrder(cartItems) {
  const user = auth.currentUser;
  const userId   = user ? user.uid : "guest";
  const userDoc  = user ? (await getDoc(doc(db, "users", user.uid))).data() : {};
  const total    = cartItems.reduce((s, i) => s + i.price * i.qty, 0);
  const orderId  = "ORD-" + Date.now().toString(36).toUpperCase();

  const orderRef = await addDoc(collection(db, "orders"), {
    order_ref:        orderId,
    user_id:          userId,
    customer_name:    userDoc.full_name    || "Guest",
    customer_phone:   userDoc.phone_number || "Unknown",
    delivery_address: userDoc.delivery_address || "To confirm",
    total_amount:     total,
    status:           "Pending",
    payment_method:   "WhatsApp",
    whatsapp_session: "https://wa.me/233505996190",
    ordered_at:       serverTimestamp(),
    updated_at:       serverTimestamp()
  });

  // Save each line item as a sub-collection
  for (const item of cartItems) {
    await addDoc(collection(db, "orders", orderRef.id, "items"), {
      product_id:   item.id,
      product_name: item.name,
      unit_price:   item.price,
      quantity:     item.qty,
      subtotal:     item.price * item.qty
    });
  }

  // Build WhatsApp message
  const lines   = cartItems.map(i => "• " + i.name + " x" + i.qty + " = GHS " + (i.price * i.qty).toLocaleString()).join("\\n");
  const msg     = "Hello NAYOMS IMPORTATION! 👋\\n\\nOrder Ref: *" + orderId + "*\\n\\n" + lines + "\\n\\n*Total: GHS " + total.toLocaleString() + "*\\n\\nName: " + (userDoc.full_name || "Guest") + "\\n\\nKindly assist with payment terms. Thank you!";
  window.open("https://wa.me/233505996190?text=" + encodeURIComponent(msg), "_blank");
  return orderRef.id;
}

// Customer: load own orders (real-time)
function listenMyOrders(userId, callback) {
  const q = query(collection(db, "orders"), where("user_id", "==", userId), orderBy("ordered_at", "desc"));
  return onSnapshot(q, (snap) => {
    const orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    callback(orders);
  });
}

// Admin: load ALL orders (real-time)
function listenAllOrders(callback) {
  const q = query(collection(db, "orders"), orderBy("ordered_at", "desc"));
  return onSnapshot(q, (snap) => {
    const orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    callback(orders);
  });
}

// Admin: update order delivery status
async function adminUpdateOrderStatus(orderId, newStatus) {
  await updateDoc(doc(db, "orders", orderId), {
    status:     newStatus,
    updated_at: serverTimestamp()
  });
  showToast("Order updated → " + newStatus);
}

// ── 6. NOTIFICATIONS ─────────────────────────────────────────────

// Admin: send a delivery notification via WhatsApp + log it
async function adminSendNotification({ customerPhone, customerName, orderId, orderRef, status, userId }) {
  const msg = "Hello " + customerName + "! 👋\\n\\nYour NAYOMS IMPORTATION order *" + orderRef + "* update:\\n✅ Status: *" + status + "*\\n\\nFor questions, reply here.\\n— NAYOMS IMPORTATION\\n📞 0245720941";

  // Log notification in Firestore
  await addDoc(collection(db, "notifications"), {
    order_id:       orderId,
    user_id:        userId || "unknown",
    message:        msg,
    delivery_status: status,
    sent_via:       "WhatsApp",
    whatsapp_number: customerPhone,
    is_read:        false,
    sent_at:        serverTimestamp()
  });

  // Open WhatsApp
  const phone = customerPhone.replace(/^0/, "233");
  window.open("https://wa.me/" + phone + "?text=" + encodeURIComponent(msg), "_blank");
  showToast("Notification sent ✓");
}

// ── 7. ADMIN BOOTSTRAP ───────────────────────────────────────────
// Run this ONCE to make yourself an admin.
// After running, comment it out.
async function bootstrapAdmin() {
  // First sign in with email/password (create in Firebase Auth console manually)
  const email    = "admin@nayomsimport.com";   // change this
  const password = "YourSecurePassword123!";   // change this
  const cred     = await signInWithEmailAndPassword(auth, email, password);
  await setDoc(doc(db, "admins", cred.user.uid), {
    full_name:    "NAYOMS Admin",
    phone_number: "0505996190",
    email,
    role:         "super_admin",
    created_at:   serverTimestamp()
  });
  console.log("Admin bootstrapped. UID:", cred.user.uid);
}

// ── EXPOSE FUNCTIONS GLOBALLY so existing HTML buttons still work ──
window.adminAddProduct        = adminAddProduct;
window.adminUpdateProduct     = adminUpdateProduct;
window.adminDeleteProduct     = adminDeleteProduct;
window.listenProducts         = listenProducts;
window.registerCustomer       = registerCustomer;
window.loginCustomer          = loginCustomer;
window.logoutCustomer         = logoutCustomer;
window.placeOrder             = placeOrder;
window.listenMyOrders         = listenMyOrders;
window.listenAllOrders        = listenAllOrders;
window.adminUpdateOrderStatus = adminUpdateOrderStatus;
window.adminSendNotification  = adminSendNotification;

// ── AUTO-LOAD products on page ready ──
listenProducts((products) => {
  window.__products = products;
  renderProducts("all");
});

<\/script>
`;


// ═══════════════════════════════════════════════════════════════════
//  HOSTING ON NETLIFY (Free — Recommended for MVP)
//  ─────────────────────────────────────────────
//  1. Create account at https://netlify.com
//  2. Drag your nayoms-importation.html file onto the Netlify dashboard
//  3. Your site goes live instantly at yoursite.netlify.app
//  4. Add a custom domain later (e.g. nayomsimport.com) for ~$12/yr
//
//  OR — Host on Firebase Hosting (same Google account)
//  ───────────────────────────────────────────────────
//  npm install -g firebase-tools
//  firebase login
//  firebase init hosting       (choose your project, public dir = .)
//  firebase deploy
//  → Live at nayoms-importation.web.app
//
// ═══════════════════════════════════════════════════════════════════


// ═══════════════════════════════════════════════════════════════════
//  QUICK REFERENCE — Firestore Collection Paths
// ═══════════════════════════════════════════════════════════════════
const COLLECTION_PATHS = {
  categories:    "categories",
  products:      "products",
  users:         "users",
  orders:        "orders",
  orderItems:    (orderId) => `orders/${orderId}/items`,
  notifications: "notifications",
  admins:        "admins"
};

// ═══════════════════════════════════════════════════════════════════
//  PRODUCT DOCUMENT SHAPE (what admin uploads)
// ═══════════════════════════════════════════════════════════════════
const PRODUCT_SCHEMA_EXAMPLE = {
  admin_id:    "uid-of-admin",         // auto-set
  category_id: "electronics",          // from categories collection
  name:        "Wireless Earbuds",
  description: "High-quality Bluetooth earbuds with long battery.",
  price:       180.00,                 // GHS
  emoji_icon:  "🎧",
  badge_label: "New",                  // "Hot", "Sale", "New", or ""
  status:      "Available",            // "Available" | "Out of Stock"
  stock_count: 25,
  created_at:  "serverTimestamp()",
  updated_at:  "serverTimestamp()"
};
async function checkoutWhatsApp() {
  if (!window.cart.length) return;
  await placeOrder(window.cart);   // will redirect to account if not logged in
}

function showPage(page) {
  if (page === "admin" && window.currentUser?.role !== "admin") {
    showToast("Admin access only");
    return;
  }
  // … existing code
}

// ── NEW AUTH FLOW (Phone + SMS verification) ───────────────────────

// Called when user clicks "Send Verification Code"
function startRegister() {
  const name    = document.getElementById('reg-name').value.trim();
  const phone   = document.getElementById('reg-phone').value.trim();
  const address = document.getElementById('reg-address').value.trim();

  if (!name || !phone) {
    showToast('Please enter name and phone number');
    return;
  }

  // Call the Firebase function we exposed on window
  sendVerificationCode(phone, {
    full_name: name,
    delivery_address: address
  });

  // Show OTP input, hide the send button
  document.getElementById('otp-section').style.display = 'block';
  document.getElementById('send-code-btn').style.display = 'none';
}

// Called when user clicks "Verify & Create Account"
function confirmCode() {
  const code = document.getElementById('reg-otp').value.trim();
  if (!code || code.length < 6) {
    showToast('Enter the 6-digit code');
    return;
  }
  confirmVerificationCode(code);   // Firebase function
}
// ═══════════════════════════════════════════════════════════════════
//  ORDER DOCUMENT SHAPE (what gets stored per customer order)
// ═══════════════════════════════════════════════════════════════════
const ORDER_SCHEMA_EXAMPLE = {
  order_ref:        "ORD-K5X3Z",       // human-readable ID
  user_id:          "uid-of-customer",
  customer_name:    "Akua Mensah",
  customer_phone:   "0244112233",
  delivery_address: "Ahodwo, Kumasi",
  total_amount:     460.00,            // GHS
  status:           "Processing",     // Processing | Shipped | Out for Delivery | Delivered
  payment_method:   "WhatsApp",
  whatsapp_session: "https://wa.me/233505996190",
  ordered_at:       "serverTimestamp()",
  updated_at:       "serverTimestamp()"
  // sub-collection: items → [{ product_id, product_name, unit_price, quantity, subtotal }]
};

// ═══════════════════════════════════════════════════════════════════
//  CHECKLIST — Everything needed before going live
// ═══════════════════════════════════════════════════════════════════
const GO_LIVE_CHECKLIST = [
  "✅  Create Firebase project at console.firebase.google.com",
  "✅  Enable Firestore (test mode to start, then apply rules above)",
  "✅  Enable Authentication → Email/Password",
  "✅  Copy your firebaseConfig and paste into nayoms-importation.html",
  "✅  Replace the bottom <script> block with FULL_FIREBASE_INTEGRATION",
  "✅  Run bootstrapAdmin() once to make yourself admin",
  "✅  Comment out bootstrapAdmin() after running it",
  "✅  Copy-paste FIRESTORE_RULES into Firebase Console → Firestore → Rules",
  "✅  Deploy HTML to Netlify (drag & drop) or Firebase Hosting",
  "✅  Test: add a product, register a customer account, place a test order",
  "✅  Verify WhatsApp checkout opens with correct message",
  "✅  Add custom domain (optional)"
];

console.log("NAYOMS IMPORTATION — Firebase Setup File");
console.log("Go-live checklist:\n" + GO_LIVE_CHECKLIST.join("\n"));
