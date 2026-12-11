const mongoose = require("mongoose");

const checkoutSessionSchema = new mongoose.Schema(
  {
    orderData: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
      description:
        "Holds the entire payload necessary to create a finalized Order document",
    },
    paymentGateway: {
      type: String,
      enum: ["montypay", "zaincash", "orange_money"],
      default: "montypay",
    },
    status: {
      type: String,
      enum: [
        "initiating",
        "pending",
        "processing",
        "paid_pending_order",
        "completed",
        "failed",
      ],
      default: "pending",
    },
    processingStartedAt: {
      type: Date,
      default: null,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "orders",
      default: null,
    },
    idempotencyKey: {
      type: String,
    },
    transactionId: {
      type: String,
      default: null,
    },
    gatewaySessionResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    otpConfirmed: {
      type: Boolean,
      default: false,
    },
    lastError: {
      type: String,
      default: null,
    },
    // TTL index: 2 hours. Abandoned or unconfirmed sessions are purged automatically.
    createdAt: {
      type: Date,
      default: Date.now,
      expires: "2h",
    },
  },
  { timestamps: true },
);

checkoutSessionSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  },
);

module.exports = mongoose.model("CheckoutSession", checkoutSessionSchema);



// بعد تعديل الخصم والمصاري بس معطل لانه الامور سالكة

// const mongoose = require("mongoose");

// const checkoutSessionSchema = new mongoose.Schema(
//   {
//     orderData: {
//       type: mongoose.Schema.Types.Mixed,
//       required: true,
//       description:
//         "Holds the entire payload necessary to create a finalized Order document",
//     },
//     paymentGateway: {
//       type: String,
//       enum: ["montypay", "zaincash"],
//       default: "montypay",
//     },
//     // TTL index: 2 hours. Abandoned or unconfirmed sessions are purged automatically.
//     createdAt: {
//       type: Date,
//       default: Date.now,
//       expires: "2h",
//     },
//   },
//   { timestamps: true },
// );

// module.exports = mongoose.model("CheckoutSession", checkoutSessionSchema);