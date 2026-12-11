const mongoose = require("mongoose");
const Order = require("../models/orders");
const CheckoutSession = require("../models/checkoutSession");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeNonEmptyString(val) {
  if (val == null) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function isDuplicateKeyError(err) {
  return Boolean(err && (err.code === 11000 || err.code === 11001));
}

function isSequenceDuplicateError(err) {
  if (!isDuplicateKeyError(err)) return false;
  if (err.keyPattern && Object.prototype.hasOwnProperty.call(err.keyPattern, "sequenceNumber")) {
    return true;
  }
  if (err.keyValue && Object.prototype.hasOwnProperty.call(err.keyValue, "sequenceNumber")) {
    return true;
  }
  return String(err.message || "").includes("sequenceNumber");
}

function isOrderIdentityDuplicateError(err) {
  return isDuplicateKeyError(err) && !isSequenceDuplicateError(err);
}

async function findExistingOrder({
  orderId = null,
  idempotencyKey = null,
  transactionId = null,
  OrderModel = Order,
} = {}) {
  const orConditions = [];

  if (orderId && mongoose.Types.ObjectId.isValid(String(orderId))) {
    orConditions.push({ _id: orderId });
  }

  const normalizedKey = normalizeNonEmptyString(idempotencyKey);
  if (normalizedKey) {
    orConditions.push({ idempotencyKey: normalizedKey });
  }

  const normalizedTxId = normalizeNonEmptyString(transactionId);
  if (normalizedTxId) {
    orConditions.push({ "payment.transactionId": normalizedTxId });
  }

  if (orConditions.length === 0) return null;

  if (orConditions.length === 1 && orConditions[0]._id) {
    return OrderModel.findById(orConditions[0]._id);
  }

  return OrderModel.findOne(
    orConditions.length === 1 ? orConditions[0] : { $or: orConditions },
  );
}

async function createOrderWithSeqRetry(OrderModel, orderPayload, maxRetries = 5) {
  let lastErr;
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      return await OrderModel.create({ ...orderPayload });
    } catch (err) {
      lastErr = err;
      if (isSequenceDuplicateError(err) && attempt < maxRetries - 1) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function claimCheckoutSessionById(
  sessionId,
  {
    extraSet = {},
    leaseMs = 30000,
    CheckoutSessionModel = CheckoutSession,
  } = {},
) {
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - leaseMs);

  return CheckoutSessionModel.findOneAndUpdate(
    {
      _id: sessionId,
      $or: [
        { status: "pending" },
        { status: "failed" },
        { status: { $exists: false } },
        { status: "processing", processingStartedAt: { $lt: staleCutoff } },
      ],
    },
    {
      $set: {
        status: "processing",
        processingStartedAt: now,
        ...extraSet,
      },
    },
    { new: true },
  );
}

async function acquireCheckoutLock({
  idempotencyKey,
  paymentGateway,
  orderData = {},
  initialStatus = "processing",
  allowedRetryStatuses = ["failed"],
  allowStaleReclaim = false,
  leaseMs = 60000,
  CheckoutSessionModel = CheckoutSession,
} = {}) {
  const key = normalizeNonEmptyString(idempotencyKey);
  if (!key) {
    throw new Error("idempotencyKey is required");
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let existing = await CheckoutSessionModel.findOne({ idempotencyKey: key });

    if (!existing) {
      try {
        const created = await CheckoutSessionModel.create({
          idempotencyKey: key,
          paymentGateway,
          orderData,
          status: initialStatus,
          processingStartedAt: new Date(),
        });
        return { acquired: true, session: created };
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        existing = await CheckoutSessionModel.findOne({ idempotencyKey: key });
      }
    }

    if (!existing) {
      continue;
    }

    const now = new Date();
    const staleCutoff = new Date(now.getTime() - leaseMs);
    const isStaleProcessing =
      allowStaleReclaim &&
      existing.status === "processing" &&
      existing.processingStartedAt &&
      new Date(existing.processingStartedAt) < staleCutoff;

    if (allowedRetryStatuses.includes(existing.status) || isStaleProcessing) {
      const orConditions = allowedRetryStatuses.map((status) => ({ status }));
      if (allowStaleReclaim) {
        orConditions.push({
          status: "processing",
          processingStartedAt: { $lt: staleCutoff },
        });
      }

      const claimed = await CheckoutSessionModel.findOneAndUpdate(
        {
          _id: existing._id,
          $or: orConditions,
        },
        {
          $set: {
            status: initialStatus,
            processingStartedAt: now,
            lastError: null,
            ...(orderData && Object.keys(orderData).length > 0
              ? { orderData }
              : {}),
          },
        },
        { new: true },
      );

      if (claimed) {
        return { acquired: true, session: claimed };
      }

      const refreshed = await CheckoutSessionModel.findOne({ idempotencyKey: key });
      return { acquired: false, session: refreshed };
    }

    return { acquired: false, session: existing };
  }

  throw new Error("Could not acquire checkout session lock");
}

async function waitForOrderOrSession({
  orderId = null,
  idempotencyKey = null,
  transactionId = null,
  sessionId = null,
  sessionKey = null,
  timeoutMs = 5000,
  intervalMs = 150,
  OrderModel = Order,
  CheckoutSessionModel = CheckoutSession,
} = {}) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    const existingOrder = await findExistingOrder({
      orderId,
      idempotencyKey,
      transactionId,
      OrderModel,
    });
    if (existingOrder) {
      return { status: "completed", order: existingOrder, session: null };
    }

    let session = null;
    if (sessionId) {
      session = await CheckoutSessionModel.findById(sessionId);
    } else if (sessionKey) {
      session = await CheckoutSessionModel.findOne({ idempotencyKey: sessionKey });
    }

    if (!session) {
      const afterOrder = await findExistingOrder({
        orderId,
        idempotencyKey,
        transactionId,
        OrderModel,
      });
      return afterOrder
        ? { status: "completed", order: afterOrder, session: null }
        : { status: "missing", order: null, session: null };
    }

    if (session.status === "completed") {
      const resolvedOrder = await findExistingOrder({
        orderId: session.orderId || orderId,
        idempotencyKey,
        transactionId: transactionId || session.transactionId,
        OrderModel,
      });
      return { status: "completed", order: resolvedOrder, session };
    }

    if (
      session.status === "failed" ||
      session.status === "pending" ||
      session.status === "paid_pending_order"
    ) {
      return { status: session.status, order: null, session };
    }

    if (Date.now() + intervalMs > deadline) {
      break;
    }
    await sleep(intervalMs);
  }

  const finalOrder = await findExistingOrder({
    orderId,
    idempotencyKey,
    transactionId,
    OrderModel,
  });
  if (finalOrder) {
    return { status: "completed", order: finalOrder, session: null };
  }

  const finalSession = sessionId
    ? await CheckoutSessionModel.findById(sessionId)
    : sessionKey
      ? await CheckoutSessionModel.findOne({ idempotencyKey: sessionKey })
      : null;

  return {
    status: finalSession?.status || "missing",
    order: null,
    session: finalSession,
  };
}

module.exports = {
  normalizeNonEmptyString,
  isDuplicateKeyError,
  isSequenceDuplicateError,
  isOrderIdentityDuplicateError,
  findExistingOrder,
  createOrderWithSeqRetry,
  claimCheckoutSessionById,
  acquireCheckoutLock,
  waitForOrderOrSession,
};
