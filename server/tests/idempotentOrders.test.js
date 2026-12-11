const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const mongoose = require("mongoose");
const axios = require("axios");

process.env.MONTY_BASE = "https://monty.mock";
process.env.MERCHANT_KEY = "test-merchant-key";
process.env.MERCHANT_PASSWORD = "test-merchant-password";
process.env.FRONT_BASE = "https://front.mock";
process.env.BACK_BASE = "https://back.mock";
process.env.JWT_SECRET = "test-secret";
process.env.MONTY_RECURRING_POLL_MS = "80";
process.env.MONTY_RECURRING_POLL_INTERVAL_MS = "10";

// Models & controllers we will back with an atomic in-memory Mongo-like store
const Order = require("../src/models/orders");
const CheckoutSession = require("../src/models/checkoutSession");
const SavedCard = require("../src/models/savedCard");
const User = require("../src/models/user");
const Product = require("../src/models/products");
const Location = require("../src/models/locations");
const Cart = require("../src/models/cart");
const Counter = require("../src/models/counter");
const PromoCode = require("../src/models/PromoCode");
const PromoCodeUsage = require("../src/models/PromoCodeUsage");
const zainCashController = require("../src/controller/zainCash");
const orangeMoneyService = require("../src/controller/orangeMoneyService");
const validateJWTPath = require.resolve("../src/middlewares/validateJWT");

// ─── Atomic In-Memory Store Helpers ──────────────────────────────────────────

const IDS = {
  user: new mongoose.Types.ObjectId(),
  product: new mongoose.Types.ObjectId(),
  location: new mongoose.Types.ObjectId(),
  savedCard: new mongoose.Types.ObjectId(),
};

function getByPath(obj, path) {
  if (!obj || !path) return undefined;
  return path.split(".").reduce((acc, part) => (acc == null ? undefined : acc[part]), obj);
}

function setByPath(obj, path, value) {
  const parts = path.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") {
      cur[parts[i]] = {};
    }
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function valuesEqual(a, b) {
  if (a == null && b == null) return a === b;
  if (a == null || b == null) return false;
  if (a instanceof Date || b instanceof Date) {
    return new Date(a).getTime() === new Date(b).getTime();
  }
  return String(a) === String(b);
}

function matchesFilter(doc, filter = {}) {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === "$or") {
      if (!cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const val = getByPath(doc, key);
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)) {
      if ("$exists" in cond) {
        const exists = val !== undefined;
        if (exists !== cond.$exists) return false;
      }
      if ("$ne" in cond) {
        if (valuesEqual(val, cond.$ne)) return false;
      }
      if ("$in" in cond) {
        if (!cond.$in.some((item) => valuesEqual(val, item))) return false;
      }
      if ("$lt" in cond) {
        if (!(val != null && new Date(val).getTime() < new Date(cond.$lt).getTime())) return false;
      }
      if ("$type" in cond && cond.$type === "string") {
        if (typeof val !== "string") return false;
      }
    } else {
      if (!valuesEqual(val, cond)) return false;
    }
  }
  return true;
}

function clonePreservingBson(val) {
  if (val == null || typeof val !== "object") return val;
  if (val instanceof Date) return new Date(val.getTime());
  if (val instanceof mongoose.Types.ObjectId || val._bsontype === "ObjectId") {
    return new mongoose.Types.ObjectId(String(val));
  }
  if (Array.isArray(val)) return val.map(clonePreservingBson);
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = clonePreservingBson(v);
  }
  return out;
}

function makeQuery(result) {
  const q = {
    select() { return q; },
    sort() { return q; },
    lean() { return Promise.resolve(result ? clonePreservingBson(result) : null); },
    populate() { return q; },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    catch(reject) { return Promise.resolve(result).catch(reject); },
  };
  return q;
}

function makeDoc(raw, collectionRef) {
  const doc = clonePreservingBson(raw);
  Object.defineProperty(doc, "populate", {
    enumerable: false,
    value: async () => doc,
  });
  Object.defineProperty(doc, "save", {
    enumerable: false,
    value: async () => {
      const idx = collectionRef.findIndex((d) => String(d._id) === String(doc._id));
      if (idx >= 0) collectionRef[idx] = clonePreservingBson(doc);
      else collectionRef.push(clonePreservingBson(doc));
      return doc;
    },
  });
  return doc;
}

function createInMemoryState() {
  const state = {
    orders: [],
    sessions: [],
    savedCards: [
      {
        _id: IDS.savedCard,
        userId: IDS.user,
        recurring_init_trans_id: "init-tx-1",
        recurring_token: "rec-tok-1",
        card_token: "card-tok-long-token",
        card_last_4: "4242",
        card_brand: "VISA",
      },
    ],
    carts: [{ _id: new mongoose.Types.ObjectId(), userId: IDS.user, products: [{ productId: IDS.product, quantity: 1 }] }],
    counters: {},
    sequenceCounter: 3140,
    simulateSequenceCollisionOnce: false,
    emittedOrders: [],
    zainCalls: 0,
    zainBehavior: "success",
    orangeConfirmCalls: 0,
    orangeInquiryCalls: 0,
    orangeConfirmBehavior: "success",
    orangeInquiryBehavior: "paid",
    montySessionCalls: 0,
    montySessionPayloads: [],
    montyRecurringCalls: 0,
    montyRecurringBehavior: "settled",
    montyVerifyCalls: 0,
    montyStatusBehavior: "settled",
  };

  function dupErr(keyPattern) {
    const err = new Error(`E11000 duplicate key error: ${Object.keys(keyPattern).join(",")}`);
    err.code = 11000;
    err.keyPattern = keyPattern;
    return err;
  }

  // Stub CheckoutSession
  CheckoutSession.findById = (id) => {
    const found = state.sessions.find((s) => String(s._id) === String(id)) || null;
    return makeQuery(found ? makeDoc(found, state.sessions) : null);
  };
  CheckoutSession.findOne = (filter) => {
    const found = state.sessions.find((s) => matchesFilter(s, filter)) || null;
    return makeQuery(found ? makeDoc(found, state.sessions) : null);
  };
  CheckoutSession.create = async (payload) => {
    await new Promise((r) => setTimeout(r, 5));
    const doc = {
      status: "pending",
      processingStartedAt: null,
      orderId: null,
      transactionId: null,
      gatewaySessionResponse: null,
      otpConfirmed: false,
      lastError: null,
      ...clonePreservingBson(payload),
      _id: payload._id ? new mongoose.Types.ObjectId(String(payload._id)) : new mongoose.Types.ObjectId(),
      createdAt: new Date(),
    };
    if (state.sessions.some((s) => String(s._id) === String(doc._id))) {
      throw dupErr({ _id: 1 });
    }
    if (
      typeof doc.idempotencyKey === "string" &&
      state.sessions.some((s) => s.idempotencyKey === doc.idempotencyKey)
    ) {
      throw dupErr({ idempotencyKey: 1 });
    }
    state.sessions.push(doc);
    return makeDoc(doc, state.sessions);
  };
  CheckoutSession.findOneAndUpdate = (filter, update) => {
    const doc = state.sessions.find((s) => matchesFilter(s, filter));
    if (!doc) return makeQuery(null);
    if (update?.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        setByPath(doc, k, v);
      }
    }
    return makeQuery(makeDoc(doc, state.sessions));
  };
  CheckoutSession.findByIdAndUpdate = (id, update) => {
    const doc = state.sessions.find((s) => String(s._id) === String(id));
    if (!doc) return makeQuery(null);
    if (update?.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        setByPath(doc, k, v);
      }
    }
    return makeQuery(makeDoc(doc, state.sessions));
  };
  CheckoutSession.findOneAndDelete = (filter) => {
    const idx = state.sessions.findIndex((s) => matchesFilter(s, filter));
    if (idx < 0) return makeQuery(null);
    const [removed] = state.sessions.splice(idx, 1);
    return makeQuery(removed);
  };
  CheckoutSession.findByIdAndDelete = (id) => {
    const idx = state.sessions.findIndex((s) => String(s._id) === String(id));
    if (idx < 0) return makeQuery(null);
    const [removed] = state.sessions.splice(idx, 1);
    return makeQuery(removed);
  };

  // Stub Order
  Order.findById = (id) => {
    const found = state.orders.find((o) => String(o._id) === String(id)) || null;
    return makeQuery(found ? makeDoc(found, state.orders) : null);
  };
  Order.findOne = (filter) => {
    const found = state.orders.find((o) => matchesFilter(o, filter)) || null;
    return makeQuery(found ? makeDoc(found, state.orders) : null);
  };
  Order.create = async (payload) => {
    // Artificial async delay to force real concurrent overlap!
    await new Promise((r) => setTimeout(r, 25));
    const doc = {
      status: "Processing",
      ...clonePreservingBson(payload),
      _id: payload._id ? new mongoose.Types.ObjectId(String(payload._id)) : new mongoose.Types.ObjectId(),
      createdAt: new Date(),
    };
    if (state.simulateSequenceCollisionOnce) {
      state.simulateSequenceCollisionOnce = false;
      throw dupErr({ sequenceNumber: 1 });
    }
    doc.sequenceNumber = ++state.sequenceCounter;
    if (state.orders.some((o) => String(o._id) === String(doc._id))) {
      throw dupErr({ _id: 1 });
    }
    if (
      typeof doc.idempotencyKey === "string" &&
      state.orders.some((o) => o.idempotencyKey === doc.idempotencyKey)
    ) {
      throw dupErr({ idempotencyKey: 1 });
    }
    if (state.orders.some((o) => o.sequenceNumber === doc.sequenceNumber)) {
      throw dupErr({ sequenceNumber: 1 });
    }
    state.orders.push(doc);
    return makeDoc(doc, state.orders);
  };
  Order.findOneAndUpdate = (filter, update) => {
    const doc = state.orders.find((o) => matchesFilter(o, filter));
    if (!doc) return makeQuery(null);
    if (update?.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        setByPath(doc, k, v);
      }
    }
    return makeQuery(makeDoc(doc, state.orders));
  };
  Order.findByIdAndUpdate = (id, update) => {
    const doc = state.orders.find((o) => String(o._id) === String(id));
    if (!doc) return makeQuery(null);
    if (update?.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        setByPath(doc, k, v);
      }
    }
    return makeQuery(makeDoc(doc, state.orders));
  };

  // Stub Reference Models
  User.findById = (id) => {
    const u = String(id) === String(IDS.user)
      ? { _id: IDS.user, name: "Ahmad Test", phone: "0791234567", email: "test@example.com" }
      : null;
    return makeQuery(u);
  };
  User.findByIdAndUpdate = () => makeQuery(null);

  Location.findById = (id) => {
    const loc = String(id) === String(IDS.location)
      ? { _id: IDS.location, name: "Amman", deliveryCost: 2 }
      : null;
    return makeQuery(loc);
  };

  Product.find = (filter) => {
    const p = {
      _id: IDS.product,
      name: { en: "Shawerma Meal", ar: "وجبة شاورما" },
      basePrice: 10,
      discount: 0,
      inStock: true,
      additions: [],
      additionCategories: [],
      prices: {},
    };
    if (filter?.inStock === false) return makeQuery([]);
    return makeQuery([p]);
  };

  Cart.findOneAndUpdate = (filter) => {
    const c = state.carts.find((x) => String(x.userId) === String(filter.userId));
    if (c) c.products = [];
    return makeQuery(c || null);
  };

  Counter.findOneAndUpdate = ({ date }) => {
    state.counters[date] = (state.counters[date] || 0) + 1;
    return makeQuery({ date, sequence: state.counters[date] });
  };

  SavedCard.findOne = (filter) => {
    const found = state.savedCards.find((c) => matchesFilter(c, filter)) || null;
    return makeQuery(found);
  };
  SavedCard.exists = async (filter) => {
    return state.savedCards.some((c) => matchesFilter(c, filter));
  };
  SavedCard.findOneAndUpdate = (filter, update = {}, opts = {}) => {
    let existing = state.savedCards.find((c) => matchesFilter(c, filter)) || null;
    const setData = update?.$set || update;
    if (existing) {
      for (const [k, v] of Object.entries(setData)) {
        setByPath(existing, k, clonePreservingBson(v));
      }
      return makeQuery(makeDoc(existing, state.savedCards));
    }
    if (!opts?.upsert) return makeQuery(null);
    const created = {
      _id: new mongoose.Types.ObjectId(),
      ...clonePreservingBson(filter),
      ...clonePreservingBson(setData),
      createdAt: new Date(),
    };
    state.savedCards.push(created);
    return makeQuery(makeDoc(created, state.savedCards));
  };

  PromoCode.findOne = () => makeQuery(null);
  PromoCodeUsage.findOne = () => makeQuery(null);
  PromoCodeUsage.create = async (d) => d;

  // Stub Axios for MontyPay API
  axios.post = async (url, payload) => {
    await new Promise((r) => setTimeout(r, 15));
    if (url.endsWith("/session")) {
      state.montySessionCalls += 1;
      state.montySessionPayloads.push(payload);
      return {
        data: {
          redirect_url: `https://monty.mock/pay/${payload.order.number}`,
        },
      };
    }
    if (url.endsWith("/payment/status")) {
      state.montyVerifyCalls += 1;
      if (state.montyStatusBehavior === "pending") {
        return {
          data: {
            id: `tx-monty-${payload.order_id}`,
            trans_id: `tx-monty-${payload.order_id}`,
            order_number: payload.order_id,
            result: "ACCEPTED",
            status: "PENDING",
            order_status: "PENDING",
            type: "SALE",
          },
        };
      }
      if (state.montyStatusBehavior === "declined") {
        return {
          data: {
            id: `tx-monty-${payload.order_id}`,
            order_number: payload.order_id,
            status: "DECLINED",
            reason: "Card declined during status check",
          },
        };
      }
      return {
        data: {
          id: `tx-monty-${payload.order_id}`,
          payment_id: `tx-monty-${payload.order_id}`,
          order_number: payload.order_id,
          status: "SUCCESS",
          order_status: "SETTLED",
          type: "SALE",
        },
      };
    }
    if (url.endsWith("/payment/recurring")) {
      state.montyRecurringCalls += 1;
      if (state.montyRecurringBehavior === "pending_then_settled") {
        return {
          data: {
            action: "RECURRING_SALE",
            result: "ACCEPTED",
            status: "PENDING",
            trans_id: `tx-rec-${payload.order.number}`,
          },
        };
      }
      if (state.montyRecurringBehavior === "3ds") {
        return {
          data: {
            action: "RECURRING_SALE",
            result: "REDIRECT",
            status: "3DS",
            redirect_url: "https://monty.mock/3ds-auth",
            reason: "3DS required",
          },
        };
      }
      if (state.montyRecurringBehavior === "error") {
        const err = new Error("Request failed with status code 400");
        err.response = {
          status: 400,
          data: { error_message: "Invalid recurring token" },
        };
        throw err;
      }
      return {
        data: {
          id: `tx-rec-${payload.order.number}`,
          payment_id: `tx-rec-${payload.order.number}`,
          trans_id: `tx-rec-${payload.order.number}`,
          status: state.montyRecurringBehavior === "settled" ? "SETTLED" : "DECLINED",
          reason: state.montyRecurringBehavior === "settled" ? undefined : "Insufficient funds",
        },
      };
    }
    throw new Error(`Unexpected axios.post URL: ${url}`);
  };

  return (currentState = state);
}

// Stub controller methods and JWT middleware BEFORE requiring routes (which destructure imports)
let currentState = null;

zainCashController.confirmPayment = async ({ otp }) => {
  currentState.zainCalls += 1;
  await new Promise((r) => setTimeout(r, 25));
  if (currentState.zainBehavior === "fail" || otp === "0000") {
    return {
      ZCMerchDebitTrigerPaymentResult: false,
      ErrorObj: { ErrorCode: "101", ErrorMessage: "Invalid OTP" },
    };
  }
  return {
    ZCMerchDebitTrigerPaymentResult: true,
    RefID: `ZC-REF-${currentState.zainCalls}`,
    ErrorObj: { ErrorCode: "0", ErrorMessage: "Success" },
  };
};

orangeMoneyService.rtpOtpConfirm = async ({ otp, merchantReference }) => {
  currentState.orangeConfirmCalls += 1;
  await new Promise((r) => setTimeout(r, 20));
  if (currentState.orangeConfirmBehavior === "fail" || otp === "0000") {
    return { isSuccess: false, errors: [{ description: "Invalid OTP" }] };
  }
  return { isSuccess: true, TransactionReference: `OM-OTP-${merchantReference}` };
};

orangeMoneyService.inquiryRequestToPayStatus = async ({ merchantReference }) => {
  currentState.orangeInquiryCalls += 1;
  if (currentState.orangeInquiryBehavior === "unpaid") {
    return { StatusCode: 3, StatusMessageEn: "Rejected" };
  }
  return {
    StatusCode: 2,
    StatusMessageEn: "Paid",
    TransactionReference: `OM-TX-${merchantReference}`,
  };
};

require.cache[validateJWTPath] = {
  id: validateJWTPath,
  filename: validateJWTPath,
  loaded: true,
  exports: (req, _res, next) => {
    req.user = { _id: IDS.user, phone: "0791234567", email: "test@example.com" };
    next();
  },
};

const montypayRouter = require("../src/routes/montypay");
const zainCashRouter = require("../src/routes/zainCash");
const orangeMoneyRouter = require("../src/routes/orangeMoney");
const orderRouter = require("../src/routes/orderRoutes");

function buildTestServer(state) {
  const app = express();
  app.use(express.json());
  const io = {
    emit(event, payload) {
      if (event === "newOrder") {
        state.emittedOrders.push(payload);
      }
    },
  };
  app.set("io", io);
  app.use("/api/montypay", montypayRouter);
  app.use("/api/zaincash", zainCashRouter);
  app.use("/api/orange", orangeMoneyRouter);
  app.use("/api/order", orderRouter);

  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((res) => server.close(res)),
      });
    });
  });
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, data: json };
}

function sampleOrderData(paymentMethod = "card") {
  return {
    products: [{ productId: IDS.product, quantity: 1, additions: [] }],
    userId: IDS.user,
    shippingAddress: IDS.location,
    orderType: "delivery",
    userDetails: { name: "Ahmad Test", phone: "0791234567", apartment: "5" },
    paymentMethod,
    totalPrice: 12,
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

test("MontyPay Apple Pay race: concurrent /callback and /verify create only ONE order with matching dbOrderId", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    const sessRes = await postJson(`${srv.baseUrl}/api/montypay/session`, {
      amount: 12,
      customerName: "Ahmad Test",
      customerEmail: "test@example.com",
      customerPhone: "0791234567",
      orderData: sampleOrderData("card"),
      idempotencyKey: "applepay-session-1",
    });
    assert.equal(sessRes.status, 200);
    const { dbOrderId } = sessRes.data;
    const orderRef = `0791234567-${dbOrderId}`;

    // Simulate Apple Pay instant redirect (/verify) + MontyPay webhook (/callback) firing simultaneously
    const [cbRes, verifyRes] = await Promise.all([
      postJson(`${srv.baseUrl}/api/montypay/callback`, {
        id: "mp-applepay-tx-1",
        status: "SUCCESS",
        order_status: "SETTLED",
        type: "SALE",
        order_number: orderRef,
      }),
      postJson(`${srv.baseUrl}/api/montypay/verify`, {
        dbOrderId,
        orderRef,
      }),
    ]);

    assert.equal(cbRes.status, 200);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.success, true);

    assert.equal(state.orders.length, 1, "Expected exactly 1 order");
    assert.equal(String(state.orders[0]._id), dbOrderId);
    assert.equal(state.emittedOrders.length, 1, "Expected newOrder emitted exactly once");
  } finally {
    await srv.close();
  }
});

test("MontyPay /verify first (no SavedCard, e.g. Apple Pay), then /callback, then /verify refresh creates only ONE order", async () => {
  const state = createInMemoryState();
  state.savedCards = []; // Apple Pay users typically have no saved card!
  const srv = await buildTestServer(state);
  try {
    const sessRes = await postJson(`${srv.baseUrl}/api/montypay/session`, {
      amount: 12,
      customerName: "Ahmad Test",
      customerEmail: "test@example.com",
      customerPhone: "0791234567",
      orderData: sampleOrderData("card"),
      idempotencyKey: "applepay-session-2",
    });
    const { dbOrderId } = sessRes.data;
    const orderRef = `0791234567-${dbOrderId}`;

    const verify1 = await postJson(`${srv.baseUrl}/api/montypay/verify`, { dbOrderId, orderRef });
    assert.equal(verify1.status, 200);
    assert.equal(verify1.data.success, true);
    assert.equal(String(verify1.data.dbOrderId), dbOrderId);

    const cb = await postJson(`${srv.baseUrl}/api/montypay/callback`, {
      id: "mp-applepay-tx-2",
      status: "SUCCESS",
      order_status: "SETTLED",
      type: "SALE",
      order_number: orderRef,
    });
    assert.equal(cb.status, 200);

    // User refreshes /success page (previously re-emitted newOrder when user had no SavedCard)
    const verify2 = await postJson(`${srv.baseUrl}/api/montypay/verify`, { dbOrderId, orderRef });
    assert.equal(verify2.status, 200);
    assert.equal(verify2.data.alreadyConfirmed, true);

    assert.equal(state.orders.length, 1);
    assert.equal(String(state.orders[0]._id), dbOrderId);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    await srv.close();
  }
});

test("MontyPay /session double-submit with same idempotencyKey reuses single session", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    const payload = {
      amount: 12,
      customerName: "Ahmad Test",
      customerEmail: "test@example.com",
      customerPhone: "0791234567",
      orderData: sampleOrderData("card"),
      idempotencyKey: "double-click-key-1",
    };

    const [r1, r2] = await Promise.all([
      postJson(`${srv.baseUrl}/api/montypay/session`, payload),
      postJson(`${srv.baseUrl}/api/montypay/session`, payload),
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.dbOrderId, r2.data.dbOrderId);
    assert.equal(state.montySessionCalls, 1);
    assert.equal(state.sessions.length, 1);
  } finally {
    await srv.close();
  }
});

test("MontyPay /recurring direct SETTLED + concurrent duplicate request & callback creates only ONE order", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    const payload = {
      amount: 12,
      savedCardId: IDS.savedCard,
      orderData: sampleOrderData("card"),
      idempotencyKey: "rec-key-1",
    };

    const [r1, r2] = await Promise.all([
      postJson(`${srv.baseUrl}/api/montypay/recurring`, payload),
      postJson(`${srv.baseUrl}/api/montypay/recurring`, payload),
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(String(r1.data.dbOrderId), String(r2.data.dbOrderId));
    assert.equal(state.montyRecurringCalls, 1);
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);

    // Late callback arrives for the same session
    const cb = await postJson(`${srv.baseUrl}/api/montypay/callback`, {
      id: `tx-rec-${r1.data.dbOrderId}`,
      status: "SUCCESS",
      order_status: "SETTLED",
      type: "SALE",
      order_number: String(r1.data.dbOrderId),
    });
    assert.equal(cb.status, 200);
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    await srv.close();
  }
});

test("ZainCash /zain/confirm concurrent duplicate requests charge once and create only ONE order; wrong OTP allows retry", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    // 1) Wrong OTP first, then retry with valid OTP
    const badAttempt = await postJson(`${srv.baseUrl}/api/zaincash/zain/confirm`, {
      amount: "12.000",
      mobile: "0791234567",
      otp: "0000",
      orderData: sampleOrderData("cliq"),
      idempotencyKey: "zain-retry-key",
    });
    assert.equal(badAttempt.status, 400);
    assert.equal(state.orders.length, 0);

    // 2) Concurrent duplicate confirms with valid OTP
    const okPayload = {
      amount: "12.000",
      mobile: "0791234567",
      otp: "1234",
      orderData: sampleOrderData("cliq"),
      idempotencyKey: "zain-retry-key",
    };
    const [z1, z2] = await Promise.all([
      postJson(`${srv.baseUrl}/api/zaincash/zain/confirm`, okPayload),
      postJson(`${srv.baseUrl}/api/zaincash/zain/confirm`, okPayload),
    ]);

    assert.equal(z1.status, 200);
    assert.equal(z2.status, 200);
    assert.equal(String(z1.data.orderId), String(z2.data.orderId));
    assert.equal(state.zainCalls, 2, "1 failed OTP call + 1 successful call");
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    await srv.close();
  }
});

test("Orange Money /orange/confirm concurrent duplicate requests charge once and create only ONE order; failed OTP allows retry", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  const origSetTimeout = global.setTimeout;
  // Bypass the 20s Orange inquiry wait during test without affecting shorter timers
  global.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms === 20000 ? 5 : ms, ...args);

  try {
    // 1) Wrong OTP first
    const badRes = await postJson(`${srv.baseUrl}/api/orange/confirm`, {
      phone: "0791234567",
      amount: 16,
      servicerCode: "ORNGJOPX",
      merchantReference: "om-ref-unique-1",
      otp: "0000",
      orderData: { ...sampleOrderData("orange_money"), totalPrice: 16, products: [{ productId: IDS.product, quantity: 1, priceAtPurchase: 14 }] },
    });
    assert.equal(badRes.status, 400);
    assert.equal(state.orders.length, 0);

    // 2) Concurrent confirms with valid OTP for same merchantReference
    const okPayload = {
      phone: "0791234567",
      amount: 16,
      servicerCode: "ORNGJOPX",
      merchantReference: "om-ref-unique-1",
      otp: "123456",
      orderData: { ...sampleOrderData("orange_money"), totalPrice: 16, products: [{ productId: IDS.product, quantity: 1, priceAtPurchase: 14 }] },
    };

    const [o1, o2] = await Promise.all([
      postJson(`${srv.baseUrl}/api/orange/confirm`, okPayload),
      postJson(`${srv.baseUrl}/api/orange/confirm`, okPayload),
    ]);

    assert.equal(o1.status, 200);
    assert.equal(o2.status, 200);
    assert.equal(String(o1.data.orderId), String(o2.data.orderId));
    assert.equal(state.orangeConfirmCalls, 2, "1 failed OTP + 1 valid OTP");
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);

    // 3) Sequential retry after completion returns same order without re-charging
    const o3 = await postJson(`${srv.baseUrl}/api/orange/confirm`, okPayload);
    assert.equal(o3.status, 200);
    assert.equal(o3.data.alreadyConfirmed, true);
    assert.equal(String(o3.data.orderId), String(o1.data.orderId));
    assert.equal(state.orangeConfirmCalls, 2);
    assert.equal(state.orders.length, 1);
  } finally {
    global.setTimeout = origSetTimeout;
    await srv.close();
  }
});

test("Direct /api/order/post is idempotent and retries safely on sequenceNumber collision", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    state.simulateSequenceCollisionOnce = true;

    const payload = {
      ...sampleOrderData("cash"),
      paymentStatus: "unpaid",
      idempotencyKey: "direct-order-key-1",
    };

    const [d1, d2] = await Promise.all([
      postJson(`${srv.baseUrl}/api/order/post`, payload),
      postJson(`${srv.baseUrl}/api/order/post`, payload),
    ]);

    assert.equal(d1.status, 201);
    assert.equal(d2.status, 201);
    assert.equal(String(d1.data.data._id), String(d2.data.data._id));
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    await srv.close();
  }
});

test("MontyPay /recurring SETTLED does NOT fall back to card_token session if order creation fails, and retry recovers cleanly", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  const origCreate = Order.create;
  let failOnce = true;
  Order.create = async (payload) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("Transient DB failure");
    }
    return origCreate(payload);
  };

  try {
    const payload = {
      amount: 12,
      savedCardId: IDS.savedCard,
      orderData: sampleOrderData("card"),
      idempotencyKey: "rec-recover-key",
    };

    const r1 = await postJson(`${srv.baseUrl}/api/montypay/recurring`, payload);
    assert.equal(r1.status, 500);
    assert.equal(state.montyRecurringCalls, 1);
    assert.equal(state.montySessionCalls, 0, "Must NEVER fall back to charging card_token session after SETTLED");
    assert.equal(state.orders.length, 0);

    const r2 = await postJson(`${srv.baseUrl}/api/montypay/recurring`, payload);
    assert.equal(r2.status, 200);
    assert.equal(state.montyRecurringCalls, 1, "Retry must NOT re-charge MontyPay");
    assert.equal(state.montySessionCalls, 0);
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    Order.create = origCreate;
    await srv.close();
  }
});

test("ZainCash legacy client (no idempotencyKey) concurrent confirms and post-payment recovery create only ONE order", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    const payload = {
      amount: "12.000",
      mobile: "0791234567",
      otp: "4321",
      orderData: sampleOrderData("cliq"),
    };

    const [z1, z2] = await Promise.all([
      postJson(`${srv.baseUrl}/api/zaincash/zain/confirm`, payload),
      postJson(`${srv.baseUrl}/api/zaincash/zain/confirm`, payload),
    ]);

    assert.equal(z1.status, 200);
    assert.equal(z2.status, 200);
    assert.equal(String(z1.data.orderId), String(z2.data.orderId));
    assert.equal(state.zainCalls, 1);
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    await srv.close();
  }
});

test("ZainCash post-payment DB failure recovers on retry without re-charging ZainCash", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  const origCreate = Order.create;
  let failOnce = true;
  Order.create = async (payload) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("Transient DB error after ZainCash debit");
    }
    return origCreate(payload);
  };

  try {
    const payload = {
      amount: "12.000",
      mobile: "0791234567",
      otp: "9999",
      orderData: sampleOrderData("cliq"),
      idempotencyKey: "zain-recover-key",
    };

    const r1 = await postJson(`${srv.baseUrl}/api/zaincash/zain/confirm`, payload);
    assert.equal(r1.status, 500);
    assert.equal(state.zainCalls, 1);
    assert.equal(state.orders.length, 0);

    const r2 = await postJson(`${srv.baseUrl}/api/zaincash/zain/confirm`, payload);
    assert.equal(r2.status, 200);
    assert.equal(state.zainCalls, 1, "Must NOT call ZainCash confirmPayment again after payment succeeded");
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    Order.create = origCreate;
    await srv.close();
  }
});

test("Orange Money post-payment DB failure recovers on retry without re-charging Orange Money", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  const origSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms === 20000 ? 5 : ms, ...args);
  const origCreate = Order.create;
  let failOnce = true;
  Order.create = async (payload) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("Transient DB error after Orange payment");
    }
    return origCreate(payload);
  };

  try {
    const payload = {
      phone: "0791234567",
      amount: 16,
      servicerCode: "ORNGJOPX",
      merchantReference: "om-recover-ref-1",
      otp: "123456",
      orderData: { ...sampleOrderData("orange_money"), totalPrice: 16, products: [{ productId: IDS.product, quantity: 1, priceAtPurchase: 14 }] },
    };

    const r1 = await postJson(`${srv.baseUrl}/api/orange/confirm`, payload);
    assert.equal(r1.status, 500);
    assert.equal(state.orangeConfirmCalls, 1);
    assert.equal(state.orders.length, 0);

    const r2 = await postJson(`${srv.baseUrl}/api/orange/confirm`, payload);
    assert.equal(r2.status, 200);
    assert.equal(state.orangeConfirmCalls, 1, "Must NOT re-call rtpOtpConfirm after Orange confirmed Paid");
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    Order.create = origCreate;
    global.setTimeout = origSetTimeout;
    await srv.close();
  }
});

test("MontyPay /session requests recurring_init without req_token, and /callback stores only real recurring_token", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    const s1 = await postJson(`${srv.baseUrl}/api/montypay/session`, {
      amount: 12,
      customerName: "Ahmad Test",
      customerEmail: "test@example.com",
      orderData: sampleOrderData("card"),
      saveCard: true,
      idempotencyKey: "save-card-session-1",
    });
    assert.equal(s1.status, 200);
    assert.equal(state.montySessionPayloads[0].recurring_init, true);
    assert.equal(state.montySessionPayloads[0].req_token, undefined);

    // Callback returning only card_token (no recurring_token) must NOT corrupt/create SavedCard
    const cbOnlyCardToken = await postJson(`${srv.baseUrl}/api/montypay/callback`, {
      id: "tx-cb-card-token-only",
      order_number: `0791234567-${s1.data.dbOrderId}`,
      status: "SUCCESS",
      order_status: "SETTLED",
      type: "SALE",
      card_token: "cit-only-token",
      card: "411111******9999",
    });
    assert.equal(cbOnlyCardToken.status, 200);
    assert.equal(state.orders.length, 1);
    assert.equal(state.savedCards.length, 1, "card_token alone must NOT be saved as a recurring card");

    // Second session where MontyPay returns a long recurring_token (>= 50 chars)
    const longRecurringToken = "rec_tok_".padEnd(64, "a");
    const s2 = await postJson(`${srv.baseUrl}/api/montypay/session`, {
      amount: 12,
      customerName: "Ahmad Test",
      customerEmail: "test@example.com",
      orderData: sampleOrderData("card"),
      saveCard: true,
      idempotencyKey: "save-card-session-2",
    });
    assert.equal(s2.status, 200);

    const cbRealRecurring = await postJson(`${srv.baseUrl}/api/montypay/callback`, {
      id: "tx-cb-recurring-2",
      recurring_init_trans_id: "init-long-trans-2",
      recurring_token: longRecurringToken,
      order_number: `0791234567-${s2.data.dbOrderId}`,
      status: "SUCCESS",
      order_status: "SETTLED",
      type: "SALE",
      card: "555555******1111",
      card_brand: "MASTERCARD",
    });
    assert.equal(cbRealRecurring.status, 200);
    assert.equal(state.orders.length, 2);
    assert.equal(state.savedCards.length, 2);
    const saved = state.savedCards.find((c) => c.card_last_4 === "1111");
    assert.equal(saved.recurring_token, longRecurringToken);
    assert.equal(saved.recurring_init_trans_id, "init-long-trans-2");
  } finally {
    await srv.close();
  }
});

test("MontyPay /recurring charges directly even for tokens >= 50 chars and never returns MontyPay redirect_url", async () => {
  const state = createInMemoryState();
  const longCardId = new mongoose.Types.ObjectId();
  state.savedCards.push({
    _id: longCardId,
    userId: IDS.user,
    recurring_init_trans_id: "init-tx-long-1",
    recurring_token: "rec_tok_long_".padEnd(64, "z"),
    card_token: null,
    card_last_4: "8888",
    card_brand: "VISA",
  });
  const srv = await buildTestServer(state);
  try {
    const res = await postJson(`${srv.baseUrl}/api/montypay/recurring`, {
      amount: 12,
      savedCardId: longCardId,
      orderData: sampleOrderData("card"),
      idempotencyKey: "direct-long-token-key",
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.ok(res.data.dbOrderId);
    assert.equal(res.data.redirect_url, undefined);
    assert.equal(state.montyRecurringCalls, 1);
    assert.equal(state.montySessionCalls, 0);
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    await srv.close();
  }
});

test("MontyPay /recurring resolves async ACCEPTED/PENDING via status settlement directly without redirect_url", async () => {
  const state = createInMemoryState();
  state.montyRecurringBehavior = "pending_then_settled";
  state.montyStatusBehavior = "settled";
  const srv = await buildTestServer(state);
  try {
    const res = await postJson(`${srv.baseUrl}/api/montypay/recurring`, {
      amount: 12,
      savedCardId: IDS.savedCard,
      orderData: sampleOrderData("card"),
      idempotencyKey: "async-pending-rec-key",
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.equal(res.data.redirect_url, undefined);
    assert.ok(res.data.dbOrderId);
    assert.equal(state.montyRecurringCalls, 1);
    assert.ok(state.montyVerifyCalls >= 1);
    assert.equal(state.montySessionCalls, 0);
    assert.equal(state.orders.length, 1);
    assert.equal(String(res.data.dbOrderId), String(state.orders[0]._id));
  } finally {
    await srv.close();
  }
});

test("MontyPay /recurring rejects corrupted card_token cards, DECLINED, and 3DS directly with zero CVV website redirect", async () => {
  const state = createInMemoryState();
  const brokenCardId = new mongoose.Types.ObjectId();
  state.savedCards.push({
    _id: brokenCardId,
    userId: IDS.user,
    recurring_init_trans_id: "init-tx-broken",
    recurring_token: "same-card-token",
    card_token: "same-card-token",
    card_last_4: "3333",
    card_brand: "VISA",
  });
  const srv = await buildTestServer(state);
  try {
    const brokenRes = await postJson(`${srv.baseUrl}/api/montypay/recurring`, {
      amount: 12,
      savedCardId: brokenCardId,
      orderData: sampleOrderData("card"),
      idempotencyKey: "broken-card-key",
    });
    assert.equal(brokenRes.status, 400);
    assert.equal(brokenRes.data.code, "INVALID_RECURRING_TOKEN");
    assert.equal(brokenRes.data.redirect_url, undefined);
    assert.equal(state.montyRecurringCalls, 0);
    assert.equal(state.montySessionCalls, 0);
    assert.equal(state.orders.length, 0);

    state.montyRecurringBehavior = "declined";
    const declinedRes = await postJson(`${srv.baseUrl}/api/montypay/recurring`, {
      amount: 12,
      savedCardId: IDS.savedCard,
      orderData: sampleOrderData("card"),
      idempotencyKey: "declined-card-key",
    });
    assert.equal(declinedRes.status, 400);
    assert.equal(declinedRes.data.error, "Insufficient funds");
    assert.equal(declinedRes.data.redirect_url, undefined);
    assert.equal(state.montySessionCalls, 0);
    assert.equal(state.orders.length, 0);
    assert.equal(state.sessions.length, 0, "Declined session should clean up initiating doc");

    state.montyRecurringBehavior = "3ds";
    const threeDsRes = await postJson(`${srv.baseUrl}/api/montypay/recurring`, {
      amount: 12,
      savedCardId: IDS.savedCard,
      orderData: sampleOrderData("card"),
      idempotencyKey: "threeds-card-key",
    });
    assert.equal(threeDsRes.status, 400);
    assert.equal(threeDsRes.data.code, "RECURRING_AUTH_REQUIRED");
    assert.equal(threeDsRes.data.redirect_url, undefined);
    assert.equal(state.montySessionCalls, 0);
    assert.equal(state.orders.length, 0);
  } finally {
    await srv.close();
  }
});

test("MontyPay /recurring concurrent double-click with same idempotencyKey charges once and creates ONE order", async () => {
  const state = createInMemoryState();
  const srv = await buildTestServer(state);
  try {
    const payload = {
      amount: 12,
      savedCardId: IDS.savedCard,
      orderData: sampleOrderData("card"),
      idempotencyKey: "rec-concurrent-double-tap",
    };

    const [r1, r2] = await Promise.all([
      postJson(`${srv.baseUrl}/api/montypay/recurring`, payload),
      postJson(`${srv.baseUrl}/api/montypay/recurring`, payload),
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.redirect_url, undefined);
    assert.equal(r2.data.redirect_url, undefined);
    assert.equal(String(r1.data.dbOrderId), String(r2.data.dbOrderId));
    assert.equal(state.montyRecurringCalls, 1);
    assert.equal(state.montySessionCalls, 0);
    assert.equal(state.orders.length, 1);
    assert.equal(state.emittedOrders.length, 1);
  } finally {
    await srv.close();
  }
});
