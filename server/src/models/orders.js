const mongoose = require("mongoose");
const {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} = require("../constants");

const ordersSchema = new mongoose.Schema(
  {
    products: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
        // اسم الصنف (لطلبات اشبك اللي ممكن ما يكون إلها productId)
        name: {
          ar: { type: String, trim: true },
          en: { type: String, trim: true },
        },
        quantity: { type: Number, required: true, default: 1, min: 1 },
        additions: [
          {
            name: {
              ar: { type: String, trim: true },
              en: { type: String, trim: true },
            },
            price: Number,
          },
        ],
        priceAtPurchase: { type: Number, required: true },
        isSpicy: { type: Boolean, default: false },
        notes: { type: String, default: "" },
        selectedProtein: { type: String }, // meat or chicken
        selectedType: { type: String }, // meal or sandwich
      },
    ],
    totalPrice: { type: Number, required: true },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      // طلبات اشبك ما إلها مستخدم بالتطبيق
      required: function () {
        return this.source !== "ishbek";
      },
      index: true,
    },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: "pending",
      index: true,
    },
    shippingAddress: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "locations",
      default: null,
      required: false,
    },
    payment: {
      status: { type: String, enum: PAYMENT_STATUSES, default: "unpaid" },
      method: { type: String, enum: PAYMENT_METHODS },
      transactionId: { type: String },
      paidAt: { type: Date, default: Date.now },
    },
    orderType: {
      type: String,
      enum: ["delivery", "pickup"],
      required: true,
    },
    promoCode: { type: String, default: null },
    discountAmount: { type: Number, default: 0 },
    confirmedBy: { type: String, default: null },
    userDetails: {
      type: {
        name: { type: String, required: true },
        apartment: { type: String },
        phone: { type: String },
      },
      required: true,
    },
    sequenceNumber: { type: Number, unique: true },

    // Delivery & Dispatch tracking
    assignedRiderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      default: null,
    },
    deliveryOtp: { type: String, default: null },
    assignedAt: { type: Date, default: null },
    shippedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    returnedAt: { type: Date, default: null },

    // Print deduplication timestamps (atomic multi-device print locks)
    kitchenPrintedAt: { type: Date, default: null },
    cashierPrintedAt: { type: Date, default: null },

    // Financial snapshot & settlement fields
    deliveryFeeSnapshot: { type: Number, default: null },
    driverSharePercentageSnapshot: { type: Number, default: null },
    driverShareAmount: { type: Number, default: null },
    ownerShareAmount: { type: Number, default: null },
    payoutStatus: {
      type: String,
      enum: ["UNPAID", "PAID"],
      default: "UNPAID",
      index: true,
    },
    payoutId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DriverPayout",
      default: null,
      index: true,
    },

    // مصدر الطلب، ورقم الطلب عند اشبك (لمنع تخزين نفس الطلب مرتين)
    source: {
      type: String,
      enum: ["app", "ishbek"],
      default: "app",
      index: true,
    },
    ishbekOrderId: { type: String, unique: true, sparse: true },

    // ملاحظة الطلب العامة (من اشبك)
    orderNote: { type: String, default: "" },

    // قناة الطلب عند اشبك (CALL_CENTER, ...)
    channel: { type: String, default: "" },

    // مفتاح عدم التكرار لضمان إنشاء الطلب مرة واحدة فقط بغض النظر عن وسيلة الدفع
    idempotencyKey: { type: String },
  },
  { timestamps: true },
);

ordersSchema.pre("save", async function (next) {
  const doc = this;

  if (doc.isNew) {
    try {
      const lastOrder = await mongoose
        .model("orders")
        .findOne({}, { sequenceNumber: 1 })
        .sort({ sequenceNumber: -1 });

      if (lastOrder && lastOrder.sequenceNumber) {
        doc.sequenceNumber = lastOrder.sequenceNumber + 1;
      } else {
        doc.sequenceNumber = 3140;
      }
      next();
    } catch (error) {
      next(error);
    }
  } else {
    next();
  }
});

// { createdAt } — supports getTodayOrders date-range query + sort
ordersSchema.index({ createdAt: -1 });

// Compound — covers fetchPendingOrders (status filter) + createdAt sort in one scan
ordersSchema.index({ status: 1, createdAt: -1 });
ordersSchema.index({ assignedRiderId: 1 });
ordersSchema.index({ status: 1, orderType: 1 });
ordersSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  },
);
ordersSchema.index(
  { "payment.transactionId": 1 },
  { sparse: true },
);

const Order = mongoose.model("orders", ordersSchema);

module.exports = Order;
