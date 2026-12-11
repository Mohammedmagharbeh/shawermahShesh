const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const { initiatePayment, confirmPayment } = require("../controller/zainCash");
const { createOrderLogic } = require("../controller/orderController");
const Order = require("../models/orders");
const User = require("../models/user");
const Product = require("../models/products");
const Location = require("../models/locations");
const CheckoutSession = require("../models/checkoutSession");
const {
  normalizeNonEmptyString,
  findExistingOrder,
  acquireCheckoutLock,
  waitForOrderOrSession,
} = require("../utils/idempotentOrder");

// ─── Pre-payment validation (prevent charging for invalid/out-of-stock order) ─
async function validateZainOrderPreconditions(orderData) {
  if (!orderData) return;
  const { userId, products, orderType, shippingAddress, userDetails } = orderData;
  if (
    !userId ||
    !Array.isArray(products) ||
    products.length === 0 ||
    !orderType ||
    (orderType === "delivery" && !shippingAddress) ||
    !userDetails?.name
  ) {
    const err = new Error("بيانات الطلب غير مكتملة");
    err.statusCode = 400;
    throw err;
  }

  const foundUser = await User.findById(userId).select("_id");
  if (!foundUser) {
    const err = new Error("User not found");
    err.statusCode = 404;
    throw err;
  }

  if (orderType === "delivery") {
    const location = await Location.findById(shippingAddress).select("_id");
    if (!location) {
      const err = new Error("Invalid shipping address");
      err.statusCode = 400;
      throw err;
    }
  }

  const productIds = products.map((p) =>
    p.productId?._id ? p.productId._id : p.productId,
  );
  const uniqueProductIds = [...new Set(productIds.map((id) => id.toString()))];
  const dbProducts = await Product.find({ _id: { $in: uniqueProductIds } }).select(
    "_id inStock name",
  );

  const missing = uniqueProductIds.filter(
    (id) => !dbProducts.some((dp) => dp._id.toString() === id),
  );
  if (missing.length) {
    const err = new Error(`Products not found: ${missing.join(", ")}`);
    err.statusCode = 404;
    throw err;
  }

  const outOfStock = dbProducts.filter((p) => p.inStock === false);
  if (outOfStock.length) {
    const err = new Error(
      `One or more products are out of stock: ${outOfStock.map((p) => p.name?.en || p.name?.ar || "Unknown").join(", ")}`,
    );
    err.statusCode = 400;
    throw err;
  }
}

// ─── Helper: هل رد ZainCash يعتبر نجاح؟ ─────────────────────────────────────

/**
 * ZainCash بترجع ErrorCode بصيغتين:
 *   - "0"       (بعض البيئات)
 *   - "Success" (البيئة الإنتاجية)
 * الدالة تتعامل مع كلا الحالتين.
 */
function isZainSuccess(result) {
  // إذا رجع ZCMerchDebitTrigerPaymentResult = false → فشل مؤكد
  if (result?.ZCMerchDebitTrigerPaymentResult === false) return false;

  const errorCode = result?.ErrorObj?.ErrorCode;

  // لا يوجد ErrorObj → نجاح
  if (!errorCode) return true;

  // "0" أو "Success" أو "success" → نجاح
  return errorCode === "0" || errorCode?.toLowerCase() === "success";
}

// ─── Route 1: Initiate — إرسال OTP للعميل ────────────────────────────────────
router.post("/zain/initiate", async (req, res) => {
  try {
    const { amount, mobile } = req.body;

    if (!amount || !mobile) {
      return res.status(400).json({ message: "المبلغ ورقم الهاتف مطلوبان" });
    }

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("TIMEOUT")), 10000),
    );

    const result = await Promise.race([
      initiatePayment({ amount, mobile }),
      timeoutPromise,
    ]);

    if (result.error || result.ErrorObj.Result !== "Success") {
      return res.status(400).json({
        message: "فشل في إرسال الرمز",
        detail: result.message || result.error,
      });
    }

    return res.json(result);
  } catch (error) {
    console.error("[ZainCash] Initiate Route Error:", error.message);

    if (error.message === "TIMEOUT") {
      return res.status(504).json({
        message: "انتهت مهلة الاتصال بخدمة زين كاش. الرجاء المحاولة مرة أخرى.",
        error: "ZainCash API connection timeout",
      });
    }

    res.status(500).json({
      message: "OTP initiation failed",
      error: error.response?.data || error.message,
    });
  }
});

// ─── Route 2: Confirm — التحقق من OTP وإنشاء الطلب ──────────────────────────
router.post("/zain/confirm", async (req, res) => {
  let lockSession = null;
  let paymentConfirmed = false;

  try {
    const { amount, mobile, otp, note, orderData } = req.body;

    if (!otp) {
      return res.status(400).json({ message: "رمز التحقق (OTP) مطلوب" });
    }

    if (orderData) {
      await validateZainOrderPreconditions(orderData);
    }

    const rawIdempotencyKey = normalizeNonEmptyString(
      req.body.idempotencyKey || req.get("Idempotency-Key"),
    );
    const normalizedMobile = String(mobile || "").replace(/[\s-]/g, "");
    const formattedAmt =
      amount != null && !Number.isNaN(Number(amount))
        ? Number(amount).toFixed(3)
        : String(amount || "");
    const lockKey = rawIdempotencyKey
      ? `zaincash:${rawIdempotencyKey}`
      : `zaincash-otp:${orderData?.userId || "anon"}:${normalizedMobile}:${formattedAmt}:${String(otp).trim()}`;

    const preExistingOrder = await findExistingOrder({ idempotencyKey: lockKey });
    if (preExistingOrder) {
      return res.json({
        orderId: preExistingOrder._id,
        orderCreated: true,
        alreadyConfirmed: true,
      });
    }

    const lock = await acquireCheckoutLock({
      idempotencyKey: lockKey,
      paymentGateway: "zaincash",
      orderData: orderData || {},
      initialStatus: "processing",
      allowedRetryStatuses: ["failed", "paid_pending_order"],
      allowStaleReclaim: false,
    });

    if (!lock.acquired) {
      const existingSession = lock.session;
      if (existingSession?.status === "completed") {
        const completedOrder = await findExistingOrder({
          orderId: existingSession.orderId || existingSession._id,
          idempotencyKey: lockKey,
          transactionId: existingSession.transactionId,
        });
        return res.json({
          ...(existingSession.gatewaySessionResponse || {}),
          orderId: completedOrder?._id || existingSession.orderId || null,
          orderCreated: Boolean(completedOrder || existingSession.orderId),
          alreadyConfirmed: true,
        });
      }

      if (existingSession?.status === "processing") {
        const waited = await waitForOrderOrSession({
          orderId: existingSession._id,
          idempotencyKey: lockKey,
          sessionId: existingSession._id,
          timeoutMs: 15000,
        });
        if (waited.status === "completed") {
          return res.json({
            ...(waited.session?.gatewaySessionResponse || {}),
            orderId: waited.order?._id || waited.session?.orderId || null,
            orderCreated: Boolean(waited.order || waited.session?.orderId),
            alreadyConfirmed: true,
          });
        }
        return res.status(409).json({
          message: "جاري معالجة عملية الدفع، يرجى الانتظار وعدم تكرار الطلب.",
        });
      }

      return res.status(409).json({
        message: "جاري معالجة عملية الدفع، يرجى الانتظار.",
      });
    }

    lockSession = lock.session;

    let result;
    if (
      lockSession.gatewaySessionResponse &&
      isZainSuccess(lockSession.gatewaySessionResponse)
    ) {
      result = lockSession.gatewaySessionResponse;
      paymentConfirmed = true;
    } else {
      // Step 1: تأكيد الدفع مع ZainCash (مرة واحدة فقط لهذا القفل)
      result = await confirmPayment({ amount, mobile, otp, note });

      console.log(
        "[ZainCash] Confirm raw result:",
        JSON.stringify(result, null, 2),
      );

      if (!isZainSuccess(result)) {
        await CheckoutSession.findByIdAndUpdate(lockSession._id, {
          $set: {
            status: "failed",
            processingStartedAt: null,
            lastError:
              result?.ErrorObj?.ErrorMessage ||
              result?.Description ||
              result?.ErrorMsg ||
              "Payment verification failed",
          },
        }).catch(() => {});

        return res.status(400).json({
          message: "فشل تأكيد عملية الدفع",
          detail:
            result?.ErrorObj?.ErrorMessage ||
            result?.Description ||
            result?.ErrorMsg ||
            "Payment verification failed",
        });
      }

      paymentConfirmed = true;
      const confirmedTxId = normalizeNonEmptyString(
        result?.RefID || result?.TransactionID || result?.refId,
      );
      await CheckoutSession.findByIdAndUpdate(lockSession._id, {
        $set: {
          status: "paid_pending_order",
          gatewaySessionResponse: result,
          transactionId: confirmedTxId,
        },
      }).catch(() => {});
    }

    const transactionId = normalizeNonEmptyString(
      result?.RefID ||
        result?.TransactionID ||
        result?.refId ||
        lockSession.transactionId,
    );

    // Step 2: الدفع نجح — إنشاء الطلب في قاعدة البيانات (بشكل ذري بدون تكرار)
    let order = null;
    const effectiveOrderData = orderData || lockSession.orderData;
    if (effectiveOrderData && Object.keys(effectiveOrderData).length > 0) {
      try {
        order = await findExistingOrder({
          orderId: lockSession._id,
          idempotencyKey: lockKey,
          transactionId,
        });

        if (!order) {
          const io = req.app.get("io");
          order = await createOrderLogic({
            ...effectiveOrderData,
            _id: lockSession._id,
            idempotencyKey: lockKey,
            paymentMethod: "cliq",
            transactionId,
            paidAt: new Date(),
            status: "Processing",
            paymentStatus: "paid",
            skipStockCheck: true,
            io,
          });
        }

        await CheckoutSession.findByIdAndUpdate(lockSession._id, {
          $set: {
            status: "completed",
            orderId: order._id,
            transactionId,
            processingStartedAt: null,
            lastError: null,
          },
        });

        console.log(
          `✅ ZainCash order ${order._id} created and paid. RefID: ${transactionId}`,
        );
      } catch (orderError) {
        console.error("[ZainCash] Order creation error:", orderError.message);
        await CheckoutSession.findByIdAndUpdate(lockSession._id, {
          $set: {
            status: "paid_pending_order",
            processingStartedAt: null,
            lastError: orderError.message,
          },
        }).catch(() => {});

        return res.status(500).json({
          message:
            "تم الدفع بنجاح لكن حدث خطأ في إنشاء الطلب. يرجى التواصل مع الدعم.",
          paymentResult: result,
          orderError: orderError.message,
        });
      }
    } else {
      await CheckoutSession.findByIdAndUpdate(lockSession._id, {
        $set: {
          status: "completed",
          processingStartedAt: null,
        },
      }).catch(() => {});
    }

    return res.json({
      ...result,
      orderId: order?._id || null,
      orderCreated: !!order,
    });
  } catch (error) {
    if (lockSession) {
      await CheckoutSession.findByIdAndUpdate(lockSession._id, {
        $set: {
          status: paymentConfirmed ? "paid_pending_order" : "failed",
          processingStartedAt: null,
          lastError: error.message,
        },
      }).catch(() => {});
    }
    console.error("[ZainCash] Confirm Route Error:", error.message);
    res.status(error.statusCode || 500).json({
      message: error.statusCode ? error.message : "Payment confirmation failed",
      error: error.response?.data || error.message,
    });
  }
});
module.exports = router;

// موقف اذا صارت بنرجع نعدل

// const express = require("express");
// const router = express.Router();
// const mongoose = require("mongoose");
// const { initiatePayment, confirmPayment } = require("../controller/zainCash");
// const Order = require("../models/orders");
// const User = require("../models/user");
// const Product = require("../models/products");
// const Location = require("../models/locations");
// const Cart = require("../models/cart");
// const CheckoutSession = require("../models/checkoutSession"); // ✅ جديد
// const { recordPromoUsage } = require("../controller/promoCodeController"); // ✅ جديد

// // ─── Shared helpers ───────────────────────────────────────────────────────────

// const getAdditionFromProduct = (matchedProduct, addRef) => {
//   if (!matchedProduct || !Array.isArray(matchedProduct.additions)) return null;
//   if (addRef?._id) {
//     const found = matchedProduct.additions.find(
//       (a) => a._id.toString() === addRef._id.toString(),
//     );
//     if (found)
//       return {
//         _id: found._id,
//         name: found.name,
//         price: Number(found.price || 0),
//       };
//   }
//   if (addRef?.name?.en) {
//     const found = matchedProduct.additions.find(
//       (a) => a.name?.en === addRef.name.en,
//     );
//     if (found)
//       return {
//         _id: found._id,
//         name: found.name,
//         price: Number(found.price || 0),
//       };
//   }
//   return null;
// };

// const getVariationPrice = (matchedProduct, selectedProtein, selectedType) => {
//   if (!matchedProduct) return 0;
//   if (
//     selectedProtein &&
//     selectedType &&
//     matchedProduct.prices?.[selectedProtein]?.[selectedType] != null
//   )
//     return Number(matchedProduct.prices[selectedProtein][selectedType]);
//   if (selectedType && matchedProduct.prices?.[selectedType] != null)
//     return Number(matchedProduct.prices[selectedType]);
//   if (selectedProtein && matchedProduct.prices?.[selectedProtein] != null)
//     return Number(matchedProduct.prices[selectedProtein]);
//   return Number(matchedProduct.basePrice || 0);
// };

// // ─── createZainOrder ──────────────────────────────────────────────────────────

// async function createZainOrder({
//   userId,
//   products,
//   shippingAddress,
//   orderType,
//   userDetails,
//   paymentMethod,
//   transactionId,
//   promoCode, // ✅ جديد
//   discountAmount, // ✅ جديد
//   io,
// }) {
//   const foundUser = await User.findById(userId);
//   if (!foundUser) throw new Error("User not found");

//   let location = null;
//   if (orderType === "delivery") {
//     location = await Location.findById(shippingAddress);
//     if (!location) throw new Error("Invalid shipping address");
//   }

//   const productIds = products.map((p) =>
//     p.productId?._id ? p.productId._id : p.productId,
//   );
//   const uniqueProductIds = [...new Set(productIds.map((id) => id.toString()))];
//   const dbProducts = await Product.find({ _id: { $in: uniqueProductIds } });

//   const missing = uniqueProductIds.filter(
//     (id) => !dbProducts.some((dp) => dp._id.toString() === id),
//   );
//   if (missing.length)
//     throw new Error(`Products not found: ${missing.join(", ")}`);

//   const enrichedProducts = products.map((p) => {
//     const productId = p.productId?._id
//       ? p.productId._id.toString()
//       : p.productId.toString();
//     const matchedProduct = dbProducts.find(
//       (dp) => dp._id.toString() === productId,
//     );
//     const quantity = Number(p.quantity || 1);
//     const basePriceRaw = getVariationPrice(
//       matchedProduct,
//       p.selectedProtein,
//       p.selectedType,
//     );
//     const discountPct = Number(matchedProduct.discount || 0);
//     const priceAtPurchase =
//       discountPct > 0
//         ? basePriceRaw - (basePriceRaw * discountPct) / 100
//         : basePriceRaw;

//     const normalizedAdditions = (p.additions || []).map((add) => {
//       if (add && add.price !== undefined && (add.name || add._id)) {
//         return {
//           _id: add._id || undefined,
//           name: add.name || undefined,
//           price: Number(add.price || 0),
//           quantity: Number(add.quantity || 1),
//         };
//       }
//       const resolved = getAdditionFromProduct(matchedProduct, add);
//       if (resolved)
//         return {
//           _id: resolved._id,
//           name: resolved.name,
//           price: Number(resolved.price || 0),
//           quantity: 1,
//         };
//       return {
//         _id: add?._id,
//         name: add?.name,
//         price: 0,
//         quantity: Number(add?.quantity || 1),
//       };
//     });

//     return {
//       productId,
//       quantity,
//       additions: normalizedAdditions,
//       priceAtPurchase: Number(priceAtPurchase || 0),
//       isSpicy: Boolean(p.isSpicy || false),
//       notes: p.notes || "",
//       selectedProtein: p.selectedProtein || null,
//       selectedType: p.selectedType || null,
//     };
//   });

//   const productsTotal = enrichedProducts.reduce((sum, item) => {
//     const addSum = (item.additions || []).reduce(
//       (a, add) => a + Number(add.price || 0) * Number(add.quantity || 1),
//       0,
//     );
//     return (
//       sum +
//       (Number(item.priceAtPurchase || 0) + addSum) * Number(item.quantity || 1)
//     );
//   }, 0);

//   // ✅ تطبيق خصم البرومو كود على السعر الإجمالي (بدون التوصيل)
//   const promoDiscount = Number(discountAmount || 0);
//   const totalPrice = Math.max(
//     Number(productsTotal) - promoDiscount + Number(location?.deliveryCost || 0),
//     0,
//   );

//   const newOrder = await Order.create({
//     userId,
//     products: enrichedProducts,
//     totalPrice,
//     status: "Processing",
//     shippingAddress: orderType === "delivery" ? shippingAddress : null,
//     payment: {
//       status: "paid",
//       method: paymentMethod || "cliq",
//       transactionId: transactionId || null,
//       paidAt: new Date(),
//     },
//     orderType,
//     userDetails,
//     promoCode: promoCode || null, // ✅ جديد
//     discountAmount: promoDiscount, // ✅ جديد
//   });

//   const populatedOrder = await newOrder.populate([
//     { path: "products.productId" },
//     { path: "userId" },
//     { path: "shippingAddress" },
//   ]);

//   if (io) {
//     io.emit("newOrder", populatedOrder);
//   }

//   await Cart.findOneAndUpdate({ userId }, { products: [] });

//   // ✅ تسجيل استخدام كود الخصم — بعد نجاح إنشاء الطلب مباشرة
//   if (promoCode) {
//     try {
//       await recordPromoUsage(promoCode, userId, populatedOrder._id);
//     } catch (e) {
//       console.error("Failed to record promo usage:", e.message);
//     }
//   }

//   return populatedOrder;
// }

// // ─── Helper: هل رد ZainCash يعتبر نجاح؟ ─────────────────────────────────────

// /**
//  * ZainCash بترجع ErrorCode بصيغتين:
//  *   - "0"       (بعض البيئات)
//  *   - "Success" (البيئة الإنتاجية)
//  * الدالة تتعامل مع كلا الحالتين.
//  */
// function isZainSuccess(result) {
//   // إذا رجع ZCMerchDebitTrigerPaymentResult = false → فشل مؤكد
//   if (result?.ZCMerchDebitTrigerPaymentResult === false) return false;

//   const errorCode = result?.ErrorObj?.ErrorCode;

//   // لا يوجد ErrorObj → نجاح
//   if (!errorCode) return true;

//   // "0" أو "Success" أو "success" → نجاح
//   return errorCode === "0" || errorCode?.toLowerCase() === "success";
// }

// // ─── Route 1: Initiate — إرسال OTP للعميل ────────────────────────────────────
// router.post("/zain/initiate", async (req, res) => {
//   try {
//     const { amount, mobile } = req.body;

//     if (!amount || !mobile) {
//       return res.status(400).json({ message: "المبلغ ورقم الهاتف مطلوبان" });
//     }

//     const timeoutPromise = new Promise((_, reject) =>
//       setTimeout(() => reject(new Error("TIMEOUT")), 10000),
//     );

//     const result = await Promise.race([
//       initiatePayment({ amount, mobile }),
//       timeoutPromise,
//     ]);

//     if (result.error || result.ErrorObj.Result !== "Success") {
//       return res.status(400).json({
//         message: "فشل في إرسال الرمز",
//         detail: result.message || result.error,
//       });
//     }

//     return res.json(result);
//   } catch (error) {
//     console.error("[ZainCash] Initiate Route Error:", error.message);

//     if (error.message === "TIMEOUT") {
//       return res.status(504).json({
//         message: "انتهت مهلة الاتصال بخدمة زين كاش. الرجاء المحاولة مرة أخرى.",
//         error: "ZainCash API connection timeout",
//       });
//     }

//     res.status(500).json({
//       message: "OTP initiation failed",
//       error: error.response?.data || error.message,
//     });
//   }
// });

// // ─── Route 2: Confirm — التحقق من OTP وإنشاء الطلب ──────────────────────────
// router.post("/zain/confirm", async (req, res) => {
//   try {
//     const { amount, mobile, otp, note, orderData } = req.body;

//     if (!otp) {
//       return res.status(400).json({ message: "رمز التحقق (OTP) مطلوب" });
//     }

//     // ✅ الخطوة 0: احفظ بيانات الطلب قبل أي خصم فعلي.
//     // لو فشل إنشاء الأوردر لاحقاً لأي سبب، البيانات محفوظة بالـ DB ومو ضايعة.
//     let session = null;
//     if (orderData) {
//       session = await CheckoutSession.create({
//         orderData,
//         paymentGateway: "zaincash",
//       });
//     }

//     // Step 1: تأكيد الدفع مع ZainCash (هون بيصير الخصم الفعلي من حساب الزبون)
//     let result;
//     try {
//       result = await confirmPayment({ amount, mobile, otp, note });
//     } catch (payErr) {
//       // فشل الاتصال بزين كاش نفسه — ما في خصم مؤكد، نحذف السيشن ونرجع خطأ
//       if (session) await CheckoutSession.findByIdAndDelete(session._id);
//       throw payErr;
//     }

//     console.log(
//       "[ZainCash] Confirm raw result:",
//       JSON.stringify(result, null, 2),
//     );

//     if (!isZainSuccess(result)) {
//       if (session) await CheckoutSession.findByIdAndDelete(session._id);
//       return res.status(400).json({
//         message: "فشل تأكيد عملية الدفع",
//         detail:
//           result?.ErrorObj?.ErrorMessage ||
//           result?.Description ||
//           result?.ErrorMsg ||
//           "Payment verification failed",
//       });
//     }

//     // ✅ الدفع نجح ومؤكد من زين كاش (الفلوس انخصمت فعلياً).
//     // من هون فصاعداً لازم نضمن إنشاء الأوردر أو، بالحد الأدنى، حفظ أثر يسمح بالاسترجاع.
//     const transactionId =
//       result?.RefID || result?.TransactionID || result?.refId || null;

//     // ✅ حماية إضافية: لو نفس RefID انعمله أوردر مسبقاً (retry من الفرونت مثلاً)
//     if (transactionId) {
//       const existing = await Order.findOne({
//         "payment.transactionId": transactionId,
//       });
//       if (existing) {
//         if (session) await CheckoutSession.findByIdAndDelete(session._id);
//         return res.json({
//           ...result,
//           orderId: existing._id,
//           orderCreated: true,
//         });
//       }
//     }

//     let order = null;
//     if (session) {
//       try {
//         const io = req.app.get("io");
//         order = await createZainOrder({
//           ...session.orderData,
//           paymentMethod: "cliq",
//           transactionId,
//           io,
//         });

//         // نحذف السيشن فقط بعد نجاح إنشاء الأوردر فعلياً
//         await CheckoutSession.findByIdAndDelete(session._id);

//         console.log(
//           `✅ ZainCash order ${order._id} created and paid. RefID: ${transactionId}`,
//         );
//       } catch (orderError) {
//         // ⚠️ الفلوس انخصمت والأوردر فشل — السيشن بتضل موجودة بالـ DB (ما بنحذفها)
//         // عشان يصير فيها استرجاع لاحقاً عن طريق /zain/recover بدون إعادة خصم.
//         console.error(
//           `⚠️ PAID BUT ORDER FAILED. RefID=${transactionId} sessionId=${session._id}:`,
//           orderError.message,
//         );
//         return res.status(500).json({
//           message:
//             "تم الدفع بنجاح لكن حدث خطأ في إنشاء الطلب. سيتم إتمامه تلقائياً، أو تواصل مع الدعم مع رقم العملية.",
//           refId: transactionId,
//           sessionId: session._id,
//           paymentResult: result,
//         });
//       }
//     }

//     return res.json({
//       ...result,
//       orderId: order?._id || null,
//       orderCreated: !!order,
//     });
//   } catch (error) {
//     console.error("[ZainCash] Confirm Route Error:", error.message);
//     res.status(500).json({
//       message: "Payment confirmation failed",
//       error: error.response?.data || error.message,
//     });
//   }
// });

// // ─── Route 3: Recover — استرجاع طلب انخصم ولم يوصل للداشبورد ────────────────
// // يُستدعى يدوياً من لوحة الدعم (أو من فرونت العميل عند رجوعه لصفحة فشل الطلب)
// // باستخدام sessionId الذي يُرجعه /zain/confirm عند فشل إنشاء الأوردر.
// router.post("/zain/recover", async (req, res) => {
//   try {
//     const { sessionId, transactionId } = req.body;

//     if (!sessionId) {
//       return res.status(400).json({ message: "sessionId مطلوب" });
//     }

//     const session = await CheckoutSession.findById(sessionId);
//     if (!session) {
//       return res.status(404).json({
//         message: "لا يوجد شيء للاسترجاع، ربما تمت معالجة الطلب مسبقاً",
//       });
//     }

//     // حماية إضافية لو انعمل استرجاع أكتر من مرة لنفس العملية
//     if (transactionId) {
//       const existing = await Order.findOne({
//         "payment.transactionId": transactionId,
//       });
//       if (existing) {
//         await CheckoutSession.findByIdAndDelete(sessionId);
//         return res.json({ success: true, orderId: existing._id });
//       }
//     }

//     const io = req.app.get("io");
//     const order = await createZainOrder({
//       ...session.orderData,
//       paymentMethod: "cliq",
//       transactionId: transactionId || null,
//       io,
//     });

//     await CheckoutSession.findByIdAndDelete(sessionId);

//     console.log(`✅ ZainCash order ${order._id} recovered via /zain/recover.`);

//     return res.json({ success: true, orderId: order._id });
//   } catch (error) {
//     console.error("[ZainCash] Recover Route Error:", error.message);
//     res.status(500).json({
//       message: "فشل الاسترجاع",
//       error: error.message,
//     });
//   }
// });

// module.exports = router;
