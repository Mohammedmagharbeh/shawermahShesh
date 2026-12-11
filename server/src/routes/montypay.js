const express = require("express");
const axios = require("axios");
const crypto = require("crypto");
const mongoose = require("mongoose");
const Order = require("../models/orders");
const User = require("../models/user");
const Product = require("../models/products");
const Location = require("../models/locations");
const Cart = require("../models/cart");
const CheckoutSession = require("../models/checkoutSession");
const SavedCard = require("../models/savedCard");
const { createOrderLogic } = require("../controller/orderController");
const { recordPromoUsage } = require("../controller/promoCodeController");
const validateJWT = require("../middlewares/validateJWT");
const {
  normalizeNonEmptyString,
  findExistingOrder,
  claimCheckoutSessionById,
  acquireCheckoutLock,
  waitForOrderOrSession,
} = require("../utils/idempotentOrder");
require("dotenv").config();

const router = express.Router();

const MONTY_BASE = process.env.MONTY_BASE;
const MERCHANT_KEY = process.env.MERCHANT_KEY;
const MERCHANT_PASSWORD = process.env.MERCHANT_PASSWORD;

// const getUpperString = (value) =>
  
//   value == null ? "" : String(value).toUpperCase().trim();

const getUpperString = (value) =>
  value == null ? "" : String(value).toUpperCase().trim();

// ✅ دالة تسجيل استخدام البرومو كود (جديدة)
const savePromo = async (order, orderData) => {
  try {
    const promo = orderData?.promoCode || order?.promoCode;
    const userId = orderData?.userId || order?.userId?._id || order?.userId;
    if (promo && userId) {
      await recordPromoUsage(promo, userId, order._id);
    }
  } catch (e) {
    console.error("Failed to record promo usage:", e.message);
  }
};

const md5sha1 = (raw) =>
  crypto
    .createHash("sha1")
    .update(crypto.createHash("md5").update(raw).digest("hex"))
    .digest("hex");

/**
 * 
const md5sha1 = (raw) =>
  crypto
    .createHash("sha1")
    .update(crypto.createHash("md5").update(raw).digest("hex"))
    .digest("hex");

/**
 * فحص hash الـ callback (للتسجيل والتحذير فقط، ما بيوقف العملية).
 * الصيغة المتوقعة: SHA1(MD5(UPPER(id + order_number + order_amount + order_currency + order_description + password)))
 * تأكد من توثيق MontyPay، وإذا طلعت "OK" بكل الطلبات بتقدر تخليه إجباري.
 */
const verifyCallbackHash = (d = {}) => {
  try {
    if (!d.hash || !d.id) return false;
    const expected = md5sha1(
      `${d.id}${d.order_number}${d.order_amount}${d.order_currency}${d.order_description}${MERCHANT_PASSWORD}`.toUpperCase(),
    );
    return expected === d.hash;
  } catch {
    return false;
  }
};

/** MontyPay checkout callback: money captured only when order is settled and txn is a charge type. */
const MONTY_CALLBACK_PAID_TYPES = new Set([
  "SALE",
  "CAPTURE",
  "DEBIT",
  "TRANSFER",
]);

const isSuccessfulMontyPayment = (payload = {}) => {
  const orderStatus = getUpperString(
    payload.order_status ?? payload.orderStatus,
  );
  const txnStatus = getUpperString(payload.status);
  const txnType = getUpperString(payload.type);

  const hasCallbackShape =
    orderStatus.length > 0 ||
    txnType.length > 0 ||
    (payload.order_number != null && payload.order_number !== "");

  if (hasCallbackShape) {
    if (txnStatus !== "SUCCESS") return false;
    if (orderStatus !== "SETTLED") return false;
    if (!MONTY_CALLBACK_PAID_TYPES.has(txnType)) return false;
    return true;
  }

  if (
    payload.payment_id != null &&
    payload.order != null &&
    typeof payload.order === "object"
  ) {
    return getUpperString(payload.status) === "SETTLED";
  }

  return false;
};

const normalizeMontyStatusPayload = (data) => {
  if (!Array.isArray(data) || data.length === 0) return data;
  for (let i = data.length - 1; i >= 0; i -= 1) {
    if (getUpperString(data[i]?.status) === "SETTLED") return data[i];
  }
  return data[data.length - 1];
};

const extractDbOrderId = (...possibleRefs) => {
  for (const ref of possibleRefs) {
    if (ref == null) continue;
    const text = String(ref);
    const direct = text.trim();
    if (mongoose.Types.ObjectId.isValid(direct)) return direct;

    const matches = text.match(/[a-fA-F0-9]{24}/g);
    if (!matches?.length) continue;

    for (let i = matches.length - 1; i >= 0; i -= 1) {
      if (mongoose.Types.ObjectId.isValid(matches[i])) return matches[i];
    }
  }

  return null;
};

const validateOrderStockBeforePayment = async (orderData) => {
  if (!Array.isArray(orderData?.products) || orderData.products.length === 0) {
    return;
  }
  const productIds = orderData.products
    .map((p) => (p.productId && p.productId._id ? p.productId._id : p.productId))
    .filter((id) => id && mongoose.Types.ObjectId.isValid(String(id)))
    .map((id) => String(id));
  if (productIds.length === 0) return;

  const outOfStock = await Product.find({
    _id: { $in: [...new Set(productIds)] },
    inStock: false,
  }).select("name");

  if (outOfStock.length > 0) {
    const names = outOfStock
      .map((p) => p.name?.en || p.name?.ar || "Unknown")
      .join(", ");
    const err = new Error(`One or more products are out of stock: ${names}`);
    err.statusCode = 400;
    throw err;
  }
};

const trySaveCardFromMontyData = async (montyData, order, sourceLabel = "callback") => {
  if (!montyData || !order) return;
  // Never store card_token as recurring_token: only recurring_token supports CVV-free MIT charges
  const recurringToken = normalizeNonEmptyString(
    montyData.recurring_token || montyData.recurringToken,
  );
  const recurringInitTransId = normalizeNonEmptyString(
    montyData.recurring_init_trans_id ||
      montyData.recurringInitTransId ||
      (sourceLabel === "callback"
        ? montyData.id || montyData.trans_id || montyData.payment_id
        : montyData.payment_id || montyData.id || montyData.trans_id),
  );
  const actualUserId = order.userId?._id || order.userId;

  if (recurringToken && recurringInitTransId && actualUserId) {
    try {
      const rawCard =
        montyData.card || montyData.card_number || montyData.card_last4;
      const trimmedCard = typeof rawCard === "string" ? rawCard.trim() : "";
      const last4 = trimmedCard.length >= 4 ? trimmedCard.slice(-4) : undefined;
      const cardBrand =
        montyData.card_brand || montyData.card_type || montyData.brand || "Card";
      const filter = last4
        ? { userId: actualUserId, card_last_4: last4 }
        : { userId: actualUserId, recurring_init_trans_id: recurringInitTransId };

      await SavedCard.findOneAndUpdate(
        filter,
        {
          userId: actualUserId,
          recurring_init_trans_id: recurringInitTransId,
          recurring_token: recurringToken,
          card_token: normalizeNonEmptyString(montyData.card_token),
          ...(last4 ? { card_last_4: last4 } : {}),
          card_brand: cardBrand,
        },
        { upsert: true, new: true },
      );
      console.log(
        `✅ Saved card ****${last4 || "????"} (${cardBrand}) for user ${actualUserId} via ${sourceLabel}`,
      );
    } catch (cardErr) {
      console.error(`Failed to save card info in ${sourceLabel} (non-critical):`, cardErr);
    }
  } else if (
    montyData.recurring_init_trans_id ||
    montyData.recurring_token ||
    montyData.recurringToken ||
    montyData.card_token
  ) {
    console.warn(
      `⚠️ ${sourceLabel} has partial/non-recurring token data, card NOT saved:`,
      {
        hasRecurringToken: !!recurringToken,
        hasInitTransId: !!recurringInitTransId,
        hasCardToken: !!montyData.card_token,
        hasUser: !!actualUserId,
      },
    );
  }
};

const confirmUnpaidLegacyOrder = async (existingOrder, transactionId, io) => {
  const updatedOrder = await Order.findOneAndUpdate(
    { _id: existingOrder._id, "payment.status": { $ne: "paid" } },
    {
      $set: {
        "payment.status": "paid",
        "payment.transactionId": transactionId,
        "payment.paidAt": new Date(),
        status: "Processing",
      },
    },
    { new: true },
  )
    .populate("products.productId")
    .populate("userId")
    .populate("shippingAddress");

  if (!updatedOrder) {
    const current = await Order.findById(existingOrder._id)
      .populate("products.productId")
      .populate("userId")
      .populate("shippingAddress");
    return { order: current || existingOrder, alreadyConfirmed: true };
  }

  if (io) io.emit("newOrder", updatedOrder);

  if (updatedOrder.promoCode) {
    try {
      await recordPromoUsage(
        updatedOrder.promoCode,
        updatedOrder.userId?._id || updatedOrder.userId,
        updatedOrder._id,
      );
    } catch (e) {
      console.error("Failed to record promo usage:", e.message);
    }
  }

  await Cart.findOneAndUpdate(
    { userId: updatedOrder.userId?._id || updatedOrder.userId },
    { products: [] },
  );

  return { order: updatedOrder, alreadyConfirmed: false };
};

const finalizeMontyPayOrder = async ({
  dbOrderId,
  transactionId,
  io,
  waitIfProcessingMs = 5000,
  preclaimedSession = null,
}) => {
  const normalizedTxId = normalizeNonEmptyString(transactionId);
  const orderIdempotencyKey = `montypay:${dbOrderId}`;

  const preExisting = await findExistingOrder({
    orderId: dbOrderId,
    idempotencyKey: orderIdempotencyKey,
    transactionId: normalizedTxId,
  });

  if (preExisting) {
    if (preExisting.payment?.status === "paid") {
      await CheckoutSession.findByIdAndUpdate(dbOrderId, {
        $set: {
          status: "completed",
          orderId: preExisting._id,
          processingStartedAt: null,
        },
      }).catch(() => {});
      return { order: preExisting, alreadyConfirmed: true };
    }
    return confirmUnpaidLegacyOrder(preExisting, normalizedTxId, io);
  }

  let claimedSession = preclaimedSession;
  if (!claimedSession) {
    claimedSession = await claimCheckoutSessionById(dbOrderId, {
      extraSet: normalizedTxId ? { transactionId: normalizedTxId } : {},
      leaseMs: 30000,
    });
  }

  if (!claimedSession) {
    const sessionSnapshot = await CheckoutSession.findById(dbOrderId);
    if (!sessionSnapshot) {
      const raceOrder = await findExistingOrder({
        orderId: dbOrderId,
        idempotencyKey: orderIdempotencyKey,
        transactionId: normalizedTxId,
      });
      if (raceOrder) {
        return raceOrder.payment?.status === "paid"
          ? { order: raceOrder, alreadyConfirmed: true }
          : confirmUnpaidLegacyOrder(raceOrder, normalizedTxId, io);
      }
      return { order: null, alreadyConfirmed: false, notFound: true };
    }

    if (sessionSnapshot.status === "completed") {
      const completedOrder = await findExistingOrder({
        orderId: sessionSnapshot.orderId || dbOrderId,
        idempotencyKey: orderIdempotencyKey,
        transactionId: normalizedTxId || sessionSnapshot.transactionId,
      });
      if (completedOrder) {
        return { order: completedOrder, alreadyConfirmed: true };
      }
      return { order: null, alreadyConfirmed: false, notFound: true };
    }

    if (
      sessionSnapshot.status === "processing" ||
      sessionSnapshot.status === "initiating"
    ) {
      const waited = await waitForOrderOrSession({
        orderId: dbOrderId,
        idempotencyKey: orderIdempotencyKey,
        transactionId: normalizedTxId,
        sessionId: dbOrderId,
        timeoutMs: waitIfProcessingMs,
      });

      if (waited.order) {
        return { order: waited.order, alreadyConfirmed: true };
      }

      if (waited.status === "pending" || waited.status === "failed") {
        claimedSession = await claimCheckoutSessionById(dbOrderId, {
          extraSet: normalizedTxId ? { transactionId: normalizedTxId } : {},
          leaseMs: 30000,
        });
      }

      if (!claimedSession) {
        return { order: null, alreadyConfirmed: false, inProgress: true };
      }
    }
  }

  if (!claimedSession) {
    return { order: null, alreadyConfirmed: false, notFound: true };
  }

  try {
    const recheckedOrder = await findExistingOrder({
      orderId: dbOrderId,
      idempotencyKey: orderIdempotencyKey,
      transactionId: normalizedTxId,
    });
    if (recheckedOrder) {
      await CheckoutSession.findByIdAndUpdate(claimedSession._id, {
        $set: {
          status: "completed",
          orderId: recheckedOrder._id,
          transactionId: normalizedTxId,
          processingStartedAt: null,
        },
      }).catch(() => {});
      return recheckedOrder.payment?.status === "paid"
        ? { order: recheckedOrder, alreadyConfirmed: true }
        : confirmUnpaidLegacyOrder(recheckedOrder, normalizedTxId, io);
    }

    const createdOrder = await createOrderLogic({
      ...claimedSession.orderData,
      _id: claimedSession._id,
      idempotencyKey: orderIdempotencyKey,
      paymentMethod: claimedSession.orderData?.paymentMethod || "card",
      transactionId: normalizedTxId,
      paidAt: new Date(),
      status: "Processing",
      paymentStatus: "paid",
      skipStockCheck: true,
      io,
    });

    await CheckoutSession.findByIdAndUpdate(claimedSession._id, {
      $set: {
        status: "completed",
        orderId: createdOrder._id,
        transactionId: normalizedTxId,
        processingStartedAt: null,
        lastError: null,
      },
    });

    return { order: createdOrder, alreadyConfirmed: false };
  } catch (err) {
    await CheckoutSession.findByIdAndUpdate(claimedSession._id, {
      $set: {
        status: "pending",
        processingStartedAt: null,
        lastError: err.message,
      },
    }).catch(() => {});
    throw err;
  }
};

const acquireOrReuseMontyInitSession = async ({
  rawIdempotencyKey,
  orderData,
}) => {
  if (!rawIdempotencyKey) {
    const created = await CheckoutSession.create({
      orderData,
      paymentGateway: "montypay",
      status: "initiating",
      processingStartedAt: new Date(),
    });
    return { sessionDoc: created, reuseResponse: null };
  }

  const initLockKey = `montypay-init:${rawIdempotencyKey}`;
  const lock = await acquireCheckoutLock({
    idempotencyKey: initLockKey,
    paymentGateway: "montypay",
    orderData,
    initialStatus: "initiating",
    allowedRetryStatuses: ["failed"],
    allowStaleReclaim: true,
    leaseMs: 30000,
  });

  if (lock.acquired) {
    return { sessionDoc: lock.session, reuseResponse: null };
  }

  const existingSession = lock.session;
  if (existingSession?.status === "paid_pending_order") {
    return { sessionDoc: existingSession, reuseResponse: null, paidPendingOrder: true };
  }
  if (existingSession?.status === "completed" && existingSession?.orderId) {
    return {
      sessionDoc: existingSession,
      reuseResponse: {
        statusCode: 200,
        body: {
          success: true,
          dbOrderId: existingSession.orderId,
          alreadyConfirmed: true,
        },
      },
    };
  }
  if (existingSession?.gatewaySessionResponse) {
    return {
      sessionDoc: existingSession,
      reuseResponse: {
        statusCode: 200,
        body: {
          ...existingSession.gatewaySessionResponse,
          success: true,
          dbOrderId: existingSession._id.toString(),
        },
      },
    };
  }
  if (existingSession) {
    const waited = await waitForOrderOrSession({
      orderId: existingSession._id,
      idempotencyKey: `montypay:${existingSession._id.toString()}`,
      sessionId: existingSession._id,
      timeoutMs: 8000,
    });
    if (waited.order) {
      return {
        sessionDoc: existingSession,
        reuseResponse: {
          statusCode: 200,
          body: {
            success: true,
            dbOrderId: waited.order._id,
            alreadyConfirmed: true,
          },
        },
      };
    }
    if (waited.session?.gatewaySessionResponse) {
      return {
        sessionDoc: waited.session,
        reuseResponse: {
          statusCode: 200,
          body: {
            ...waited.session.gatewaySessionResponse,
            success: true,
            dbOrderId: waited.session._id.toString(),
          },
        },
      };
    }
  }

  return {
    sessionDoc: existingSession,
    reuseResponse: {
      statusCode: 409,
      body: { error: "Payment session is already being processed, please wait" },
    },
  };
};

// ─── 0) Redirect Proxy (Deep Links) ──────────────────────────────────────────
router.get("/redirect", (req, res) => {
  const { to } = req.query;
  if (!to) return res.status(400).send("Missing redirect destination");
  res.redirect(to);
});

// ─── 1) Create Payment Session ───────────────────────────────────────────────
router.post("/session", async (req, res) => {
  try {
    const {
      amount,
      currency = "JOD",
      customerName,
      customerEmail,
      customerPhone,
      description,
      orderData,
      successUrl,
      cancelUrl,
      saveCard, // لازم يجي boolean true من الفرونت
    } = req.body;

    if (!amount || !customerName || !customerEmail || !orderData) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    await validateOrderStockBeforePayment(orderData);

    const rawIdempotencyKey = normalizeNonEmptyString(
      req.body.idempotencyKey || req.get("Idempotency-Key"),
    );

    const { sessionDoc, reuseResponse } = await acquireOrReuseMontyInitSession({
      rawIdempotencyKey,
      orderData,
    });
    if (reuseResponse) {
      return res.status(reuseResponse.statusCode).json(reuseResponse.body);
    }

    const dbOrderId = sessionDoc._id.toString();

    const threeDecimalCurrencies = ["JOD", "KWD", "OMR", "BHD", "TND"];
    const decimals = threeDecimalCurrencies.includes(currency.toUpperCase())
      ? 3
      : 2;
    const formattedAmount = Number(amount).toFixed(decimals);

    // ASCII-safe description — MUST be identical in payload and hash
    const safeDescription = description
      ? description.replace(/[^\x00-\x7F]/g, "").trim() || "ORDER"
      : "ORDER";

    const orderNumber = customerPhone
      ? `${customerPhone}-${dbOrderId}`
      : dbOrderId;

    const finalSuccessUrl = successUrl
      ? `${successUrl}?dbOrderId=${dbOrderId}&orderRef=${encodeURIComponent(orderNumber)}`
      : `${process.env.FRONT_BASE}/success?dbOrderId=${dbOrderId}&orderRef=${encodeURIComponent(orderNumber)}`;

    const finalCancelUrl = cancelUrl
      ? `${cancelUrl}?dbOrderId=${dbOrderId}`
      : `${process.env.FRONT_BASE}/cancel?dbOrderId=${dbOrderId}`;

    const reqHost = req.get("host");
    const protocol = req.protocol || "http";
    const actualBackendUrl = `${protocol}://${reqHost}`;

    const proxyUrlIfNeeded = (url) => {
      if (typeof url === "string" && !url.startsWith("http")) {
        return `${actualBackendUrl}/api/montypay/redirect?to=${encodeURIComponent(url)}`;
      }
      return url;
    };

    const payload = {
      merchant_key: MERCHANT_KEY,
      operation: "purchase",
      order: {
        number: orderNumber,
        amount: formattedAmount,
        currency: currency,
        description: safeDescription,
      },
      customer: {
        name: /^[A-Za-z]+(?: [A-Za-z]+)+$/.test(customerName)
          ? customerName
          : "John Doe",
        email: customerEmail,
      },
      success_url: proxyUrlIfNeeded(finalSuccessUrl),
      cancel_url: proxyUrlIfNeeded(finalCancelUrl),
      callback_url: `${process.env.BACK_BASE || "https://shawermahshesh.onrender.com"}/api/montypay/callback`,
    };

    console.log("saveCard received:", saveCard);

    // Per MontyPay: send recurring_init only (without req_token) so callback returns recurring_token + recurring_init_trans_id
    if (saveCard === true || saveCard === "true") {
      payload.recurring_init = true;
    }

    console.log("recurring_init sent:", payload.recurring_init);

    // Hash: SHA1(MD5(UPPER(OrderNumber + Amount + Currency + Description + Password)))
    payload.hash = md5sha1(
      `${orderNumber}${formattedAmount}${currency}${safeDescription}${MERCHANT_PASSWORD}`.toUpperCase(),
    );

    let response;
    try {
      response = await axios.post(`${MONTY_BASE}/session`, payload, {
        headers: { "Content-Type": "application/json" },
      });
    } catch (gatewayErr) {
      await CheckoutSession.findOneAndDelete({
        _id: sessionDoc._id,
        status: "initiating",
      }).catch(() => {});
      throw gatewayErr;
    }

    await CheckoutSession.findByIdAndUpdate(sessionDoc._id, {
      $set: {
        status: "pending",
        processingStartedAt: null,
        gatewaySessionResponse: response.data,
      },
    });

    res.json({ ...response.data, dbOrderId });
  } catch (err) {
    console.error("Session error:", err.response?.data || err.message || err);
    res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : "Payment Session Failed",
      details: err.response?.data || err.message,
    });
  }
});

// ─── 2) Callback — MontyPay confirms payment server-to-server ────────────────
router.post("/callback", async (req, res) => {
  try {
    const data = req.body;
    console.log("MontyPay Callback:", JSON.stringify(data, null, 2));

    const rawStatus = getUpperString(
      data.status || data.payment_status || data.result,
    );
    console.log(
      "MontyPay Callback:",
      "txn status=",
      rawStatus,
      "order_status=",
      getUpperString(data.order_status),
      "type=",
      getUpperString(data.type),
    );

    // فحص الـ hash (تحذير فقط حالياً)
    console.log(
      "Callback hash check:",
      verifyCallbackHash(data) ? "OK" : "MISMATCH/UNVERIFIED",
    );

    // لوق واضح لحقول الـ recurring كلها
    console.log("Recurring-related fields in callback:", {
      recurring_token: data.recurring_token,
      recurring_init_trans_id: data.recurring_init_trans_id,
      card_token: data.card_token,
      allKeys: Object.keys(data),
    });

    const isPaid = isSuccessfulMontyPayment(data);

    if (isPaid) {
      const orderRef =
        data.order?.number ||
        data.order_id ||
        data.merchant_reference ||
        data.reference ||
        data.merchant_order_id ||
        data.order_number ||
        "";
      const dbOrderId = extractDbOrderId(
        data.dbOrderId,
        data.order?.number,
        data.order_number,
        data.merchant_order_id,
        data.merchant_reference,
        data.reference,
        data.order?.id,
        data.order_id,
      );

      if (dbOrderId) {
        const io = req.app.get("io");
        const transactionId =
          data.id ||
          data.payment_id ||
          data.session_id ||
          data.trans_id ||
          null;

        const result = await finalizeMontyPayOrder({
          dbOrderId,
          transactionId,
          io,
          waitIfProcessingMs: 5000,
        });

        if (result.inProgress) {
          console.warn(
            `⏳ Callback: Order ${dbOrderId} is still processing in another request.`,
          );
          return res.status(503).send("IN_PROGRESS");
        }

        if (result.notFound || !result.order) {
          console.warn(
            `⚠️ Callback: neither order nor session found for ID ${dbOrderId}`,
          );
        } else {
          if (result.alreadyConfirmed) {
            console.log(
              `✅ Callback received but Order ${result.order._id} is already paid.`,
            );
          } else {
            console.log(
              `✅ Order ${result.order._id} successfully confirmed via callback.`,
            );
          }
          await trySaveCardFromMontyData(data, result.order, "callback");
        }
      } else {
        console.warn(
          "⚠️  Callback: could not extract valid order ID from:",
          orderRef,
        );
      }
    } else {
      console.warn(
        "⚠️  Callback: Payment not marked as paid. rawStatus:",
        rawStatus,
      );
    }

    res.status(200).send("OK");
  } catch (err) {
    console.error("Callback Error:", err);
    res.status(500).send("ERROR");
  }
});

// ─── 3) Check payment status (admin/debug) ───────────────────────────────────
router.post("/status", async (req, res) => {
  try {
    const { orderNumber } = req.body;

    if (!orderNumber)
      return res.status(400).json({ error: "Missing orderNumber" });

    const hash = md5sha1(`${orderNumber}${MERCHANT_PASSWORD}`.toUpperCase());

    const response = await axios.post(
      `${MONTY_BASE}/payment/status`,
      { merchant_key: MERCHANT_KEY, order_id: orderNumber, hash },
      { headers: { "Content-Type": "application/json" } },
    );

    res.json(response.data);
  } catch (err) {
    console.error("Status check error:", err.response?.data || err);
    res
      .status(500)
      .json({ error: "Status Check Failed", details: err.response?.data });
  }
});

// ─── 4) Verify & Confirm — fallback called from PaymentSuccess page ──────────
router.post("/verify", async (req, res) => {
  try {
    const { dbOrderId, orderRef } = req.body;

    if (!dbOrderId || !orderRef) {
      return res.status(400).json({ error: "Missing dbOrderId or orderRef" });
    }

    if (!mongoose.Types.ObjectId.isValid(String(dbOrderId))) {
      return res.status(400).json({ error: "Invalid dbOrderId" });
    }

    const orderIdempotencyKey = `montypay:${dbOrderId}`;
    const existingOrder = await findExistingOrder({
      orderId: dbOrderId,
      idempotencyKey: orderIdempotencyKey,
    });
    let sessionFound = null;

    if (!existingOrder) {
      sessionFound = await CheckoutSession.findById(dbOrderId);
      if (!sessionFound) {
        return res.status(404).json({ error: "Order/Session not found" });
      }
    }

    // If order is ALREADY paid, never update/re-emit it; only check SavedCard if user has none yet
    if (existingOrder && existingOrder.payment?.status === "paid") {
      const alreadySaved = await SavedCard.exists({
        userId: existingOrder.userId?._id || existingOrder.userId,
      });
      if (!alreadySaved) {
        try {
          const hash = md5sha1(`${orderRef}${MERCHANT_PASSWORD}`.toUpperCase());
          const montyRes = await axios.post(
            `${MONTY_BASE}/payment/status`,
            { merchant_key: MERCHANT_KEY, order_id: orderRef, hash },
            { headers: { "Content-Type": "application/json" } },
          );
          const montyData = normalizeMontyStatusPayload(montyRes.data);
          if (isSuccessfulMontyPayment(montyData)) {
            await trySaveCardFromMontyData(montyData, existingOrder, "verify fallback");
          }
        } catch (cardCheckErr) {
          console.warn(
            "SavedCard check in /verify skipped after error:",
            cardCheckErr.message,
          );
        }
      }
      return res.json({
        success: true,
        alreadyConfirmed: true,
        dbOrderId: existingOrder._id,
      });
    }

    const hash = md5sha1(`${orderRef}${MERCHANT_PASSWORD}`.toUpperCase());

    const montyRes = await axios.post(
      `${MONTY_BASE}/payment/status`,
      { merchant_key: MERCHANT_KEY, order_id: orderRef, hash },
      { headers: { "Content-Type": "application/json" } },
    );

    const montyData = normalizeMontyStatusPayload(montyRes.data);
    const rawStatus = getUpperString(
      montyData.status || montyData.payment_status || montyData.result,
    );
    console.log("MontyPay /verify payment status:", rawStatus);
    const isPaid = isSuccessfulMontyPayment(montyData);

    if (!isPaid) {
      return res.json({
        success: false,
        status: montyData.status,
        reason: montyData.reason,
      });
    }

    const io = req.app.get("io");
    const transactionId =
      montyData.id ||
      montyData.payment_id ||
      montyData.session_id ||
      montyData.trans_id ||
      null;

    const result = await finalizeMontyPayOrder({
      dbOrderId,
      transactionId,
      io,
      waitIfProcessingMs: 5000,
    });

    if (result.notFound) {
      return res.status(404).json({ error: "Order/Session not found" });
    }

    if (result.inProgress) {
      return res.json({
        success: true,
        alreadyConfirmed: true,
        processing: true,
      });
    }

    const finalOrder = result.order;
    if (finalOrder) {
      console.log(
        result.alreadyConfirmed
          ? `✅ Order ${finalOrder._id} already confirmed (verified via /verify).`
          : `✅ Order ${finalOrder._id} confirmed via /verify fallback.`,
      );
      await trySaveCardFromMontyData(montyData, finalOrder, "verify fallback");
    }

    return res.json({
      success: true,
      alreadyConfirmed: Boolean(result.alreadyConfirmed),
      dbOrderId: finalOrder?._id || dbOrderId,
    });
  } catch (err) {
    console.error("Verify error:", err.response?.data || err.message || err);
    res.status(500).json({
      error: "Verification failed",
      details: err.response?.data || err.message,
    });
  }
});

// ─── 5) Get user's saved cards (بدون التوكنات) ───────────────────────────────
router.get("/saved-cards", validateJWT, async (req, res) => {
  try {
    const cards = await SavedCard.find({ userId: req.user._id }).select(
      "_id card_brand card_last_4 isDefault createdAt",
    );
    res.json({ success: true, cards });
  } catch (err) {
    console.error("Fetch cards error:", err);
    res.status(500).json({ error: "Failed to fetch saved cards" });
  }
});

// Delete a saved card (by ID) — only if it belongs to the user
// ─── 5b) Delete a saved card ─────────────────────────────────────────────────
router.delete("/saved-cards/:id", validateJWT, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid card id" });
    }

    const card = await SavedCard.findOneAndDelete({
      _id: id,
      userId: req.user._id,
    });

    if (!card) {
      return res.status(404).json({ error: "Saved card not found" });
    }

    res.json({ success: true, id });
  } catch (err) {
    console.error("Delete card error:", err);
    res.status(500).json({ error: "Failed to delete saved card" });
  }
});

// ─── 6) Pay with saved card (Recurring Sale) ─────────────────────────────────
// router.post("/recurring", validateJWT, async (req, res) => {
//   try {
//     const { amount, currency = "JOD", orderData, savedCardId } = req.body;

//     if (!amount || !orderData || !savedCardId) {
//       return res.status(400).json({ error: "Missing required fields" });
//     }

//     // الكرت لازم يكون تبع نفس المستخدم
//     const savedCard = await SavedCard.findOne({
//       _id: savedCardId,
//       userId: req.user._id,
//     });
//     if (!savedCard) {
//       return res.status(404).json({ error: "Saved card not found" });
//     }

//     // امنع تغيير الـ userId من الفرونت
//     const safeOrderData = { ...orderData, userId: req.user._id };

//     const sessionDoc = await CheckoutSession.create({
//       orderData: safeOrderData,
//       paymentGateway: "montypay",
//     });
//     const dbOrderId = sessionDoc._id.toString();

//     const threeDecimalCurrencies = ["JOD", "KWD", "OMR", "BHD", "TND"];
//     const decimals = threeDecimalCurrencies.includes(currency.toUpperCase())
//       ? 3
//       : 2;
//     const formattedAmount = Number(amount).toFixed(decimals);
//     const safeDescription = "Recurring Order";

//     const cardTokenToUse = savedCard.card_token || savedCard.recurring_token;

//     // 1) إذا كان فيه recurring_token حقيقي ومختلف عن الـ card_token وموجود init_trans_id، جرب الشحن المباشر
//     // if (
//     //   savedCard.recurring_init_trans_id &&
//         if (
//       false && // ✅ معطّل: الشحن المباشر بدون CVV كان ينشئ الطلب قبل تأكيد الزبون
//       savedCard.recurring_init_trans_id &&
//       savedCard.recurring_token &&
//       savedCard.recurring_token !== savedCard.card_token &&
//       savedCard.recurring_token.length < 50
//     ) {
//       try {
//         const payload = {
//           merchant_key: MERCHANT_KEY,
//           recurring_init_trans_id: savedCard.recurring_init_trans_id,
//           recurring_token: savedCard.recurring_token,
//           order: {
//             number: dbOrderId,
//             amount: formattedAmount,
//             description: safeDescription,
//           },
//         };

//         payload.hash = md5sha1(
//           `${savedCard.recurring_init_trans_id}${savedCard.recurring_token}${dbOrderId}${formattedAmount}${safeDescription}${MERCHANT_PASSWORD}`.toUpperCase(),
//         );

//         const response = await axios.post(
//           `${MONTY_BASE}/payment/recurring`,
//           payload,
//           { headers: { "Content-Type": "application/json" } },
//         );

//         const data = response.data;
//         console.log("MontyPay Recurring direct response:", JSON.stringify(data, null, 2));

//         if (getUpperString(data.status) === "SETTLED") {
//           const io = req.app.get("io");
//           const transactionId = data.payment_id || data.id || null;

//           const finalOrder = await createOrderLogic({
//             ...safeOrderData,
//             paymentMethod: safeOrderData.paymentMethod || "card",
//             transactionId,
//             paidAt: new Date(),
//             status: "Processing",
//             paymentStatus: "paid",
//             io,
//           });
//           await CheckoutSession.findByIdAndDelete(dbOrderId);
//           await savePromo(updatedOrder, session.orderData);
//           return res.json({ success: true, dbOrderId: finalOrder._id });
//         }
//       } catch (directErr) {
//         console.warn("Direct recurring sale failed, falling back to card_token session:", directErr.response?.data || directErr.message);
//       }
//     }

//     // 2) Fallback: استخدام Checkout Session مع card_token المخزن
//     // هذا البروتوكول الرسمي من MontyPay لشحن كروت الـ Card on File
//     if (cardTokenToUse) {
//       const customerPhone = safeOrderData.userDetails?.phone || req.user.phone || "";
//       const customerName = safeOrderData.userDetails?.name || req.user.name || "Customer";
//       const orderNumber = customerPhone ? `${customerPhone}-${dbOrderId}` : dbOrderId;

//       const finalSuccessUrl = `${process.env.FRONT_BASE}/success?dbOrderId=${dbOrderId}&orderRef=${encodeURIComponent(orderNumber)}`;
//       const finalCancelUrl = `${process.env.FRONT_BASE}/cancel?dbOrderId=${dbOrderId}`;

//       const sessionPayload = {
//         merchant_key: MERCHANT_KEY,
//         operation: "purchase",
//         order: {
//           number: orderNumber,
//           amount: formattedAmount,
//           currency: currency,
//           description: safeDescription,
//         },
//         customer: {
//           name: /^[A-Za-z]+(?: [A-Za-z]+)+$/.test(customerName) ? customerName : "Customer User",
//           email: req.user.email || "customer@example.com",
//         },
//         card_token: [cardTokenToUse],
//         success_url: finalSuccessUrl,
//         cancel_url: finalCancelUrl,
//         callback_url: `${process.env.BACK_BASE || "https://shawermahshesh.onrender.com"}/api/montypay/callback`,
//       };

//       sessionPayload.hash = md5sha1(
//         `${orderNumber}${formattedAmount}${currency}${safeDescription}${MERCHANT_PASSWORD}`.toUpperCase(),
//       );

//       const sessionResponse = await axios.post(`${MONTY_BASE}/session`, sessionPayload, {
//         headers: { "Content-Type": "application/json" },
//       });

//       return res.json({
//         success: true,
//         redirect_url: sessionResponse.data.redirect_url,
//         dbOrderId,
//       });
//     }

//     return res.status(400).json({
//       error: "No valid token available for this card",
//     });
//   } catch (err) {
//     console.error("Recurring error:", err.response?.data || err.message || err);
//     res.status(500).json({
//       error: "Recurring payment failed",
//       details: err.response?.data || err.message,
//     });
//   }
// });

// ─── 6) Pay with saved card (Recurring Sale) ─────────────────────────────────
const NON_SETTLED_RECURRING_STATUSES = new Set([
  "PENDING",
  "PREPARE",
  "3DS",
  "REDIRECT",
  "DECLINED",
  "ERROR",
  "FAILED",
  "VOID",
  "REVERSAL",
  "REFUND",
  "CHARGEBACK",
]);

const TERMINAL_DECLINE_STATUSES = new Set([
  "DECLINED",
  "ERROR",
  "FAILED",
  "VOID",
  "REVERSAL",
]);

const extractMontyTransactionId = (payload = {}) =>
  normalizeNonEmptyString(
    payload?.trans_id ||
      payload?.payment_id ||
      payload?.id ||
      payload?.session_id,
  );

const isSettledDirectRecurring = (directData) => {
  if (!directData || typeof directData !== "object") return false;
  const status = getUpperString(directData.status || directData.order_status);
  const result = getUpperString(directData.result);
  if (status === "SETTLED") return true;
  if (result === "SUCCESS" && (!status || !NON_SETTLED_RECURRING_STATUSES.has(status))) {
    return true;
  }
  return false;
};

const isPendingDirectRecurring = (directData) => {
  if (!directData || typeof directData !== "object") return false;
  const status = getUpperString(directData.status || directData.order_status);
  const result = getUpperString(directData.result);
  return status === "PENDING" || status === "PREPARE" || result === "ACCEPTED";
};

const buildDirectRecurringErrorMessage = (directData, directErr) => {
  const errData = directErr?.response?.data;
  return (
    directData?.reason ||
    directData?.error_message ||
    directData?.message ||
    errData?.error_message ||
    errData?.reason ||
    errData?.message ||
    (typeof errData === "string" ? errData : null) ||
    directErr?.message ||
    "Recurring payment failed"
  );
};

const fetchMontyOrderStatus = async (orderRef) => {
  const hash = md5sha1(`${orderRef}${MERCHANT_PASSWORD}`.toUpperCase());
  const response = await axios.post(
    `${MONTY_BASE}/payment/status`,
    { merchant_key: MERCHANT_KEY, order_id: orderRef, hash },
    { headers: { "Content-Type": "application/json" } },
  );
  return normalizeMontyStatusPayload(response.data);
};

const waitForRecurringSettlement = async ({
  dbOrderId,
  sessionId,
  initialTxId = null,
  timeoutMs = Number(process.env.MONTY_RECURRING_POLL_MS || 8000),
  intervalMs = Number(process.env.MONTY_RECURRING_POLL_INTERVAL_MS || 1500),
}) => {
  const deadline = Date.now() + timeoutMs;
  let latestStatusData = null;

  while (Date.now() <= deadline) {
    const existingOrder = await findExistingOrder({
      orderId: dbOrderId,
      idempotencyKey: `montypay:${dbOrderId}`,
      transactionId: initialTxId,
    });
    if (existingOrder) {
      return { settled: true, order: existingOrder, transactionId: initialTxId };
    }

    const snap = await CheckoutSession.findById(sessionId);
    if (snap?.status === "completed" && snap?.orderId) {
      const completedOrder = await findExistingOrder({
        orderId: snap.orderId,
        idempotencyKey: `montypay:${dbOrderId}`,
      });
      if (completedOrder) {
        return { settled: true, order: completedOrder, transactionId: snap.transactionId };
      }
    }

    try {
      latestStatusData = await fetchMontyOrderStatus(dbOrderId);
      const status = getUpperString(
        latestStatusData?.status || latestStatusData?.order_status,
      );
      const txId = extractMontyTransactionId(latestStatusData) || initialTxId;

      if (status === "SETTLED" || isSuccessfulMontyPayment(latestStatusData)) {
        return { settled: true, transactionId: txId, statusData: latestStatusData };
      }
      if (TERMINAL_DECLINE_STATUSES.has(status)) {
        return { settled: false, declined: true, statusData: latestStatusData };
      }
    } catch (pollErr) {
      console.warn(
        "MontyPay recurring status check failed:",
        pollErr.response?.data || pollErr.message,
      );
    }

    if (Date.now() + intervalMs > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  return { settled: false, declined: false, statusData: latestStatusData };
};

const completeDirectRecurringOrder = async ({
  sessionDoc,
  dbOrderId,
  transactionId,
  io,
  preclaimedSession = null,
}) => {
  try {
    const finalized = await finalizeMontyPayOrder({
      dbOrderId,
      transactionId,
      io,
      waitIfProcessingMs: 5000,
      preclaimedSession,
    });

    if (finalized.inProgress) {
      const err = new Error("Recurring order is currently being finalized, please wait");
      err.statusCode = 409;
      throw err;
    }

    return {
      success: true,
      dbOrderId: finalized.order?._id || sessionDoc._id,
      alreadyConfirmed: Boolean(finalized.alreadyConfirmed),
    };
  } catch (orderErr) {
    if (orderErr.statusCode === 409) throw orderErr;
    await CheckoutSession.findByIdAndUpdate(sessionDoc._id, {
      $set: {
        status: "paid_pending_order",
        transactionId,
        processingStartedAt: null,
        lastError: orderErr.message,
      },
    }).catch(() => {});
    throw orderErr;
  }
};

router.post("/recurring", validateJWT, async (req, res) => {
  let sessionDoc = null;
  try {
    const { amount, currency = "JOD", orderData, savedCardId } = req.body;

    if (!amount || !orderData || !savedCardId) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // الكرت لازم يكون تبع نفس المستخدم
    const savedCard = await SavedCard.findOne({
      _id: savedCardId,
      userId: req.user._id,
    });
    if (!savedCard) {
      return res.status(404).json({ error: "Saved card not found" });
    }

    const recurringToken = normalizeNonEmptyString(savedCard.recurring_token);
    const cardToken = normalizeNonEmptyString(savedCard.card_token);
    const recurringInitTransId = normalizeNonEmptyString(
      savedCard.recurring_init_trans_id,
    );
    const hasValidRecurringToken =
      Boolean(recurringInitTransId) &&
      Boolean(recurringToken) &&
      recurringToken !== cardToken;

    console.log("SavedCard debug:", {
      hasInitTransId: Boolean(recurringInitTransId),
      hasRecurringToken: Boolean(recurringToken),
      hasCardToken: Boolean(cardToken),
      sameToken: Boolean(recurringToken && recurringToken === cardToken),
      tokenLength: recurringToken?.length,
      hasValidRecurringToken,
    });

    // Never redirect saved-card checkout to MontyPay hosted CVV website
    if (!hasValidRecurringToken) {
      return res.status(400).json({
        error:
          "This saved card cannot be charged automatically. Please delete it and pay once by card to save it again.",
        code: "INVALID_RECURRING_TOKEN",
      });
    }

    // امنع تغيير الـ userId من الفرونت
    const safeOrderData = { ...orderData, userId: req.user._id };
    await validateOrderStockBeforePayment(safeOrderData);

    const rawIdempotencyKey = normalizeNonEmptyString(
      req.body.idempotencyKey || req.get("Idempotency-Key"),
    );

    const initResult = await acquireOrReuseMontyInitSession({
      rawIdempotencyKey,
      orderData: safeOrderData,
    });
    sessionDoc = initResult.sessionDoc;
    if (initResult.reuseResponse) {
      return res.status(initResult.reuseResponse.statusCode).json(initResult.reuseResponse.body);
    }
    const dbOrderId = sessionDoc._id.toString();

    if (initResult.paidPendingOrder) {
      const io = req.app.get("io");
      const processingDoc = await CheckoutSession.findOneAndUpdate(
        { _id: sessionDoc._id, status: "paid_pending_order" },
        { $set: { status: "processing", processingStartedAt: new Date() } },
        { new: true },
      );
      const result = await completeDirectRecurringOrder({
        sessionDoc,
        dbOrderId,
        transactionId: sessionDoc.transactionId,
        io,
        preclaimedSession: processingDoc,
      });
      return res.json(result);
    }

    const threeDecimalCurrencies = ["JOD", "KWD", "OMR", "BHD", "TND"];
    const decimals = threeDecimalCurrencies.includes(currency.toUpperCase())
      ? 3
      : 2;
    const formattedAmount = Number(amount).toFixed(decimals);
    const safeDescription = "Recurring Order";

    const payload = {
      merchant_key: MERCHANT_KEY,
      recurring_init_trans_id: recurringInitTransId,
      recurring_token: recurringToken,
      order: {
        number: dbOrderId,
        amount: formattedAmount,
        description: safeDescription,
      },
    };

    payload.hash = md5sha1(
      `${recurringInitTransId}${recurringToken}${dbOrderId}${formattedAmount}${safeDescription}${MERCHANT_PASSWORD}`.toUpperCase(),
    );

    let directData = null;
    try {
      const response = await axios.post(
        `${MONTY_BASE}/payment/recurring`,
        payload,
        { headers: { "Content-Type": "application/json" } },
      );
      directData = response.data;
      console.log(
        "MontyPay Recurring direct response:",
        JSON.stringify(directData, null, 2),
      );
    } catch (directErr) {
      const errHttpStatus = directErr?.response?.status;
      console.warn(
        "Direct recurring sale request failed:",
        directErr.response?.data || directErr.message,
      );

      // Ambiguous timeout/5xx: verify once whether MontyPay captured the charge before failing
      if (!errHttpStatus || errHttpStatus >= 500) {
        const recoveredStatus = await fetchMontyOrderStatus(dbOrderId).catch(() => null);
        if (recoveredStatus && isSettledDirectRecurring(recoveredStatus)) {
          const io = req.app.get("io");
          const recoveredTxId = extractMontyTransactionId(recoveredStatus);
          const processingSession = await CheckoutSession.findOneAndUpdate(
            { _id: sessionDoc._id, status: "initiating" },
            {
              $set: {
                status: "processing",
                transactionId: recoveredTxId,
                processingStartedAt: new Date(),
              },
            },
            { new: true },
          );
          const result = await completeDirectRecurringOrder({
            sessionDoc,
            dbOrderId,
            transactionId: recoveredTxId,
            io,
            preclaimedSession: processingSession || sessionDoc,
          });
          return res.json(result);
        }
      }

      await CheckoutSession.findOneAndDelete({
        _id: sessionDoc._id,
        status: "initiating",
      }).catch(() => {});

      return res.status(errHttpStatus && errHttpStatus < 500 ? 400 : 502).json({
        error: buildDirectRecurringErrorMessage(null, directErr),
        details: directErr.response?.data || directErr.message,
      });
    }

    const io = req.app.get("io");
    const directTxId = extractMontyTransactionId(directData);

    if (isSettledDirectRecurring(directData)) {
      const processingSession = await CheckoutSession.findOneAndUpdate(
        { _id: sessionDoc._id, status: "initiating" },
        {
          $set: {
            status: "processing",
            transactionId: directTxId,
            processingStartedAt: new Date(),
          },
        },
        { new: true },
      );
      const result = await completeDirectRecurringOrder({
        sessionDoc,
        dbOrderId,
        transactionId: directTxId,
        io,
        preclaimedSession: processingSession || sessionDoc,
      });
      return res.json(result);
    }

    if (isPendingDirectRecurring(directData)) {
      await CheckoutSession.findOneAndUpdate(
        { _id: sessionDoc._id, status: "initiating" },
        {
          $set: {
            status: "pending",
            transactionId: directTxId,
            processingStartedAt: null,
          },
        },
      );

      const settlement = await waitForRecurringSettlement({
        dbOrderId,
        sessionId: sessionDoc._id,
        initialTxId: directTxId,
      });

      if (settlement.order) {
        return res.json({
          success: true,
          dbOrderId: settlement.order._id,
          alreadyConfirmed: true,
        });
      }

      if (settlement.settled) {
        const result = await completeDirectRecurringOrder({
          sessionDoc,
          dbOrderId,
          transactionId: settlement.transactionId || directTxId,
          io,
        });
        return res.json(result);
      }

      if (settlement.declined) {
        await CheckoutSession.findOneAndDelete({
          _id: sessionDoc._id,
          status: "pending",
        }).catch(() => {});
        return res.status(400).json({
          error: buildDirectRecurringErrorMessage(settlement.statusData || directData, null),
          details: settlement.statusData || directData,
        });
      }

      await CheckoutSession.findOneAndUpdate(
        { _id: sessionDoc._id, status: "pending" },
        { $set: { lastError: "Recurring payment pending confirmation" } },
      ).catch(() => {});

      return res.status(202).json({
        success: false,
        pending: true,
        dbOrderId,
        error: "Payment is still being confirmed by your bank. Please wait a moment and check your orders before retrying.",
      });
    }

    const directStatus = getUpperString(directData?.status || directData?.order_status);
    console.warn(
      "Direct recurring not settled, status:",
      directData?.status,
      "| reason:",
      directData?.reason,
    );

    await CheckoutSession.findOneAndDelete({
      _id: sessionDoc._id,
      status: "initiating",
    }).catch(() => {});

    if (directStatus === "3DS" || directStatus === "REDIRECT") {
      return res.status(400).json({
        error:
          directData?.reason ||
          "This saved card requires additional bank verification and cannot be charged automatically. Please delete it or pay once by card.",
        code: "RECURRING_AUTH_REQUIRED",
        details: directData,
      });
    }

    return res.status(400).json({
      error: buildDirectRecurringErrorMessage(directData, null),
      details: directData,
    });
  } catch (err) {
    if (sessionDoc?._id) {
      await CheckoutSession.findOneAndDelete({
        _id: sessionDoc._id,
        status: "initiating",
      }).catch(() => {});
    }
    console.error("Recurring error:", err.response?.data || err.message || err);
    res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : "Recurring payment failed",
      details: err.response?.data || err.message,
    });
  }
});

module.exports = router;
