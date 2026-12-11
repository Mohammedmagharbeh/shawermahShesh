// const express = require("express");
// const router = express.Router();
// const {
//   getServicers,
//   rtpOtpValidate,
//   rtpOtpConfirm,
//   inquiryRequestToPayStatus,
// } = require("../controller/orangeMoneyService");
// const Order = require("../models/orders");
// const Cart = require("../models/cart");
// const { v4: uuidv4 } = require("uuid");

// const ORANGE_MIN_AMOUNT = 15; // الحد الأدنى للدفع عبر Orange Money

// // GET /orange/servicers
// router.get("/servicers", async (req, res) => {
//   try {
//     const servicers = await getServicers();
//     res.json({ success: true, servicers });
//   } catch (err) {
//     console.error("=== SERVICERS ERROR ===", err.message);
//     res.status(500).json({ success: false, error: err.message });
//   }
// });

// // POST /orange/initiate
// router.post("/initiate", async (req, res) => {
//   try {
//     const { phone, amount, servicerCode } = req.body;
//     console.log("=== INITIATE REQUEST ===", { phone, amount, servicerCode });

//     if (!phone || !amount || !servicerCode) {
//       return res.status(400).json({
//         success: false,
//         error: "phone, amount, servicerCode مطلوبين",
//       });
//     }

//     // ✅ التحقق من الحد الأدنى للمبلغ (حماية من تحايل الفرونت)
//     if (parseFloat(amount) < ORANGE_MIN_AMOUNT) {
//       return res.status(400).json({
//         success: false,
//         error: `الحد الأدنى للدفع عبر Orange Money هو ${ORANGE_MIN_AMOUNT} دينار`,
//       });
//     }

//     const alias = `00962${phone.replace(/^0/, "")}`;
//     const merchantReference = uuidv4().replace(/-/g, "").slice(0, 32);

//     console.log("=== INITIATE ALIAS ===", alias);
//     console.log("=== INITIATE MERCHANT REF ===", merchantReference);

//     const result = await rtpOtpValidate({
//       alias,
//       aliasType: "MOBL",
//       amount,
//       servicerCode,
//       merchantReference,
//     });

//     console.log("=== INITIATE RESULT ===", JSON.stringify(result, null, 2));

//     if (!result.isSuccess) {
//       console.error("=== INITIATE FAILED ===", result.errors);
//       return res.status(400).json({
//         success: false,
//         error: result.errors?.[0]?.description || "فشل إرسال OTP",
//       });
//     }

//     res.json({
//       success: true,
//       merchantReference,
//       message: "تم إرسال OTP على رقمك",
//     });
//   } catch (err) {
//     console.error("=== INITIATE ERROR ===", err.message);
//     res.status(500).json({ success: false, error: err.message });
//   }
// });

// // POST /orange/confirm
// router.post("/confirm", async (req, res) => {
//   try {
//     const { phone, amount, servicerCode, merchantReference, otp, orderData } =
//       req.body;
//     console.log("=== CONFIRM REQUEST ===", {
//       phone,
//       amount,
//       servicerCode,
//       merchantReference,
//       otp,
//     });

//     // ─── التحقق من البيانات الأساسية ───────────────────────────────────────
//     if (!phone || !amount || !servicerCode || !merchantReference || !otp) {
//       return res.status(400).json({ success: false, error: "بيانات ناقصة" });
//     }

//     // ✅ التحقق من الحد الأدنى هون كمان (حماية مزدوجة)
//     if (parseFloat(amount) < ORANGE_MIN_AMOUNT) {
//       return res.status(400).json({
//         success: false,
//         error: `الحد الأدنى للدفع عبر Orange Money هو ${ORANGE_MIN_AMOUNT} دينار`,
//       });
//     }

//     if (!orderData?.totalPrice) {
//       return res
//         .status(400)
//         .json({ success: false, error: "orderData.totalPrice مطلوب" });
//     }

//     if (!Array.isArray(orderData.products) || orderData.products.length === 0) {
//       return res
//         .status(400)
//         .json({ success: false, error: "orderData.products مطلوب" });
//     }

//     if (!orderData.products.every((p) => p.priceAtPurchase != null)) {
//       return res
//         .status(400)
//         .json({ success: false, error: "كل منتج لازم يحتوي priceAtPurchase" });
//     }

//     // ─── إرسال OTP للأورنج ─────────────────────────────────────────────────
//     const alias = `00962${phone.replace(/^0/, "")}`;

//     const result = await rtpOtpConfirm({
//       alias,
//       aliasType: "MOBL",
//       amount,
//       servicerCode,
//       merchantReference,
//       otp,
//     });

//     console.log("=== CONFIRM RESULT ===", JSON.stringify(result, null, 2));

//     if (!result.isSuccess) {
//       console.error("=== CONFIRM FAILED ===", result.errors);
//       return res.status(400).json({
//         success: false,
//         error: result.errors?.[0]?.description || "فشل التحقق من OTP",
//       });
//     }

//     // ─── انتظر 3 ثواني ثم تحقق من حالة الدفع الفعلية ─────────────────────
//     console.log("=== WAITING 3 SECONDS FOR INQUIRY ===");
//     await new Promise((resolve) => setTimeout(resolve, 3000));

//     const statusCheck = await inquiryRequestToPayStatus({ merchantReference });
//     console.log("=== INQUIRY RESULT ===", JSON.stringify(statusCheck, null, 2));

//     // ─── التحقق من الحالة الفعلية للدفع ───────────────────────────────────
//     // StatusCode: 2 + StatusMessageEn: "Paid" = الدفع تم فعلاً (مؤكد من اللوقز)
//     const isActuallyPaid =
//       statusCheck?.StatusCode === 2 && statusCheck?.StatusMessageEn === "Paid";

//     console.log("=== IS ACTUALLY PAID ===", isActuallyPaid);
//     console.log("=== STATUS MESSAGE EN ===", statusCheck?.StatusMessageEn);
//     console.log("=== STATUS CODE ===", statusCheck?.StatusCode);

//     if (!isActuallyPaid) {
//       console.error("=== PAYMENT NOT CONFIRMED BY INQUIRY ===", statusCheck);
//       return res.status(400).json({
//         success: false,
//         error:
//           statusCheck?.StatusMessageAr ||
//           statusCheck?.StatusMessageEn ||
//           "رمز OTP غير صحيح أو انتهت صلاحيته",
//       });
//     }

//     // ─── إنشاء الأوردر بعد التأكد من نجاح الدفع ──────────────────────────
//     const { payment: _ignored, ...cleanOrderData } = orderData;

//     const order = await Order.create({
//       ...cleanOrderData,
//       status: "Processing",
//       payment: {
//         method: "orange_money",
//         transactionId:
//           statusCheck.TransactionReference ||
//           result.TransactionReference ||
//           merchantReference,
//         status: "paid",
//         paidAt: new Date(),
//       },
//     });

//     const populatedOrder = await order.populate([
//       { path: "products.productId" },
//       { path: "userId" },
//       { path: "shippingAddress" },
//     ]);

//     await Cart.findOneAndUpdate({ userId: orderData.userId }, { products: [] });

//     const io = req.app.get("io");
//     if (io) io.emit("newOrder", populatedOrder);

//     console.log("=== ORDER CREATED ===", order._id);

//     return res.json({
//       success: true,
//       orderId: order._id,
//       transactionReference:
//         statusCheck.TransactionReference || merchantReference,
//       inquiryStatus: statusCheck.StatusMessageEn,
//     });
//   } catch (err) {
//     console.error("=== CONFIRM ERROR ===", err.message);
//     res.status(500).json({ success: false, error: err.message });
//   }
// });

// module.exports = router;

  const express = require("express");
  const router = express.Router();
  const mongoose = require("mongoose");
  const {
    getServicers,
    rtpOtpValidate,
    rtpOtpConfirm,
    inquiryRequestToPayStatus,
  } = require("../controller/orangeMoneyService");
  const Order = require("../models/orders");
  const Cart = require("../models/cart");
  const Product = require("../models/products");
  const CheckoutSession = require("../models/checkoutSession");
  const { v4: uuidv4 } = require("uuid");
  const { recordPromoUsage } = require("../controller/promoCodeController"); // ✅ جديد
  const {
    normalizeNonEmptyString,
    isOrderIdentityDuplicateError,
    findExistingOrder,
    createOrderWithSeqRetry,
    acquireCheckoutLock,
    waitForOrderOrSession,
  } = require("../utils/idempotentOrder");

  const ORANGE_MIN_AMOUNT = 15; // الحد الأدنى للدفع عبر Orange Money

  // GET /orange/servicers
  router.get("/servicers", async (req, res) => {
    try {
      const servicers = await getServicers();
      res.json({ success: true, servicers });
    } catch (err) {
      console.error("=== SERVICERS ERROR ===", err.message);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // POST /orange/initiate
  router.post("/initiate", async (req, res) => {
    try {
      const { phone, amount, servicerCode } = req.body;
      console.log("=== INITIATE REQUEST ===", { phone, amount, servicerCode });

      if (!phone || !amount || !servicerCode) {
        return res.status(400).json({
          success: false,
          error: "phone, amount, servicerCode مطلوبين",
        });
      }

      // ✅ التحقق من الحد الأدنى للمبلغ (حماية من تحايل الفرونت)
      if (parseFloat(amount) < ORANGE_MIN_AMOUNT) {
        return res.status(400).json({
          success: false,
          error: `الحد الأدنى للدفع عبر Orange Money هو ${ORANGE_MIN_AMOUNT} دينار`,
        });
      }

      const alias = `00962${phone.replace(/^0/, "")}`;
      const merchantReference = uuidv4().replace(/-/g, "").slice(0, 32);

      console.log("=== INITIATE ALIAS ===", alias);
      console.log("=== INITIATE MERCHANT REF ===", merchantReference);

      const result = await rtpOtpValidate({
        alias,
        aliasType: "MOBL",
        amount,
        servicerCode,
        merchantReference,
      });

      console.log("=== INITIATE RESULT ===", JSON.stringify(result, null, 2));

      if (!result.isSuccess) {
        console.error("=== INITIATE FAILED ===", result.errors);
        return res.status(400).json({
          success: false,
          error: result.errors?.[0]?.description || "فشل إرسال OTP",
        });
      }

      res.json({
        success: true,
        merchantReference,
        message: "تم إرسال OTP على رقمك",
      });
    } catch (err) {
      console.error("=== INITIATE ERROR ===", err.message);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // POST /orange/confirm
  router.post("/confirm", async (req, res) => {
    let lockSession = null;
    let paymentConfirmed = false;

    try {
      const { phone, amount, servicerCode, merchantReference, otp, orderData } =
        req.body;
      console.log("=== CONFIRM REQUEST ===", {
        phone,
        amount,
        servicerCode,
        merchantReference,
        otp,
      });

      // ─── التحقق من البيانات الأساسية ───────────────────────────────────────
      if (!phone || !amount || !servicerCode || !merchantReference || !otp) {
        return res.status(400).json({ success: false, error: "بيانات ناقصة" });
      }

      // ✅ التحقق من الحد الأدنى هون كمان (حماية مزدوجة)
      if (parseFloat(amount) < ORANGE_MIN_AMOUNT) {
        return res.status(400).json({
          success: false,
          error: `الحد الأدنى للدفع عبر Orange Money هو ${ORANGE_MIN_AMOUNT} دينار`,
        });
      }

      if (!orderData?.totalPrice) {
        return res
          .status(400)
          .json({ success: false, error: "orderData.totalPrice مطلوب" });
      }

      if (!Array.isArray(orderData.products) || orderData.products.length === 0) {
        return res
          .status(400)
          .json({ success: false, error: "orderData.products مطلوب" });
      }

      if (!orderData.products.every((p) => p.priceAtPurchase != null)) {
        return res
          .status(400)
          .json({ success: false, error: "كل منتج لازم يحتوي priceAtPurchase" });
      }

      // Check stock before charging via Orange Money
      const productIds = orderData.products
        .map((p) => (p.productId?._id ? p.productId._id : p.productId))
        .filter((id) => id && mongoose.Types.ObjectId.isValid(String(id)))
        .map((id) => String(id));
      if (productIds.length > 0) {
        const outOfStock = await Product.find({
          _id: { $in: [...new Set(productIds)] },
          inStock: false,
        }).select("name");
        if (outOfStock.length > 0) {
          return res.status(400).json({
            success: false,
            error: `One or more products are out of stock: ${outOfStock.map((p) => p.name?.en || p.name?.ar || "Unknown").join(", ")}`,
          });
        }
      }

      const normalizedRef = String(merchantReference).trim();
      const lockKey = `orange:${normalizedRef}`;

      // Fast check if order already created for this merchantReference
      const preExisting = await findExistingOrder({
        idempotencyKey: lockKey,
        transactionId: normalizedRef,
      });
      if (preExisting) {
        return res.json({
          success: true,
          orderId: preExisting._id,
          transactionReference:
            preExisting.payment?.transactionId || normalizedRef,
          inquiryStatus: "Paid",
          alreadyConfirmed: true,
        });
      }

      const lock = await acquireCheckoutLock({
        idempotencyKey: lockKey,
        paymentGateway: "orange_money",
        orderData,
        initialStatus: "processing",
        allowedRetryStatuses: ["pending", "failed", "paid_pending_order"],
        allowStaleReclaim: false,
      });

      if (!lock.acquired) {
        const existingSession = lock.session;
        if (existingSession?.status === "completed") {
          const completedOrder = await findExistingOrder({
            orderId: existingSession.orderId || existingSession._id,
            idempotencyKey: lockKey,
            transactionId: existingSession.transactionId || normalizedRef,
          });
          return res.json({
            success: true,
            orderId: completedOrder?._id || existingSession.orderId,
            transactionReference:
              completedOrder?.payment?.transactionId ||
              existingSession.transactionId ||
              normalizedRef,
            inquiryStatus: "Paid",
            alreadyConfirmed: true,
          });
        }

        if (existingSession?.status === "processing") {
          const waited = await waitForOrderOrSession({
            orderId: existingSession._id,
            idempotencyKey: lockKey,
            transactionId: normalizedRef,
            sessionId: existingSession._id,
            timeoutMs: 25000,
          });
          if (waited.status === "completed" && waited.order) {
            return res.json({
              success: true,
              orderId: waited.order._id,
              transactionReference:
                waited.order.payment?.transactionId || normalizedRef,
              inquiryStatus: "Paid",
              alreadyConfirmed: true,
            });
          }
          return res.status(409).json({
            success: false,
            error: "جاري تأكيد عملية الدفع، يرجى الانتظار وعدم تكرار الطلب",
          });
        }

        return res.status(409).json({
          success: false,
          error: "جاري تأكيد عملية الدفع، يرجى الانتظار",
        });
      }

      lockSession = lock.session;

      let result = null;
      let statusCheck = null;

      if (lockSession.gatewaySessionResponse?.StatusCode === 2 &&
          lockSession.gatewaySessionResponse?.StatusMessageEn === "Paid") {
        // Reclaimed from paid_pending_order — payment already confirmed by inquiry
        statusCheck = lockSession.gatewaySessionResponse;
        paymentConfirmed = true;
      } else {
        let alreadyPaidFromOtp = false;
        if (lockSession.otpConfirmed) {
          const preInquiry = await inquiryRequestToPayStatus({
            merchantReference: normalizedRef,
          });
          if (
            preInquiry?.StatusCode === 2 &&
            preInquiry?.StatusMessageEn === "Paid"
          ) {
            statusCheck = preInquiry;
            alreadyPaidFromOtp = true;
            paymentConfirmed = true;
          }
        }

        if (!alreadyPaidFromOtp) {
          // ─── إرسال OTP للأورنج ─────────────────────────────────────────────────
          const alias = `00962${phone.replace(/^0/, "")}`;

          result = await rtpOtpConfirm({
            alias,
            aliasType: "MOBL",
            amount,
            servicerCode,
            merchantReference: normalizedRef,
            otp,
          });

          console.log("=== CONFIRM RESULT ===", JSON.stringify(result, null, 2));

          if (!result.isSuccess) {
            console.error("=== CONFIRM FAILED ===", result.errors);
            await CheckoutSession.findByIdAndUpdate(lockSession._id, {
              $set: {
                status: "failed",
                processingStartedAt: null,
                lastError: result.errors?.[0]?.description || "فشل التحقق من OTP",
              },
            }).catch(() => {});

            return res.status(400).json({
              success: false,
              error: result.errors?.[0]?.description || "فشل التحقق من OTP",
            });
          }

          await CheckoutSession.findByIdAndUpdate(lockSession._id, {
            $set: { otpConfirmed: true },
          }).catch(() => {});

          // ─── انتظر 20 ثانية ثم تحقق من حالة الدفع الفعلية ─────────────────────
          console.log("=== WAITING FOR INQUIRY ===");
          await new Promise((resolve) => setTimeout(resolve, 20000));

          statusCheck = await inquiryRequestToPayStatus({
            merchantReference: normalizedRef,
          });
          console.log("=== INQUIRY RESULT ===", JSON.stringify(statusCheck, null, 2));

          const isActuallyPaid =
            statusCheck?.StatusCode === 2 &&
            statusCheck?.StatusMessageEn === "Paid";

          console.log("=== IS ACTUALLY PAID ===", isActuallyPaid);
          console.log("=== STATUS MESSAGE EN ===", statusCheck?.StatusMessageEn);
          console.log("=== STATUS CODE ===", statusCheck?.StatusCode);

          if (!isActuallyPaid) {
            console.error("=== PAYMENT NOT CONFIRMED BY INQUIRY ===", statusCheck);
            await CheckoutSession.findByIdAndUpdate(lockSession._id, {
              $set: {
                status: "failed",
                processingStartedAt: null,
                lastError:
                  statusCheck?.StatusMessageAr ||
                  statusCheck?.StatusMessageEn ||
                  "Payment not confirmed",
              },
            }).catch(() => {});

            return res.status(400).json({
              success: false,
              error:
                statusCheck?.StatusMessageAr ||
                statusCheck?.StatusMessageEn ||
                "رمز OTP غير صحيح أو انتهت صلاحيته",
            });
          }

          paymentConfirmed = true;
        }
      }

      const txRef = normalizeNonEmptyString(
        statusCheck?.TransactionReference ||
          result?.TransactionReference ||
          lockSession.transactionId ||
          normalizedRef,
      );

      await CheckoutSession.findByIdAndUpdate(lockSession._id, {
        $set: {
          status: "paid_pending_order",
          transactionId: txRef,
          gatewaySessionResponse: statusCheck,
        },
      }).catch(() => {});

      // ─── التحقق من عدم إنشاء الطلب مسبقاً ثم إنشاؤه بشكل ذري ──────────────
      let order = await findExistingOrder({
        orderId: lockSession._id,
        idempotencyKey: lockKey,
        transactionId: txRef,
      });

      if (order) {
        await CheckoutSession.findByIdAndUpdate(lockSession._id, {
          $set: {
            status: "completed",
            orderId: order._id,
            transactionId: txRef,
            processingStartedAt: null,
          },
        }).catch(() => {});

        return res.json({
          success: true,
          orderId: order._id,
          transactionReference: order.payment?.transactionId || txRef,
          inquiryStatus: statusCheck?.StatusMessageEn || "Paid",
          alreadyConfirmed: true,
        });
      }

      const effectiveOrderData = orderData || lockSession.orderData;
      const { payment: _ignored, ...cleanOrderData } = effectiveOrderData;

      let newlyCreated = false;
      try {
        order = await createOrderWithSeqRetry(Order, {
          ...cleanOrderData,
          _id: lockSession._id,
          idempotencyKey: lockKey,
          status: "Processing",
          payment: {
            method: "orange_money",
            transactionId: txRef,
            status: "paid",
            paidAt: new Date(),
          },
        });
        newlyCreated = true;
      } catch (createErr) {
        if (isOrderIdentityDuplicateError(createErr)) {
          order = await findExistingOrder({
            orderId: lockSession._id,
            idempotencyKey: lockKey,
            transactionId: txRef,
          });
        }
        if (!order) throw createErr;
      }

      if (newlyCreated) {
        const populatedOrder = await order.populate([
          { path: "products.productId" },
          { path: "userId" },
          { path: "shippingAddress" },
        ]);

        await Cart.findOneAndUpdate(
          { userId: effectiveOrderData.userId },
          { products: [] },
        );

        const io = req.app.get("io");
        if (io) io.emit("newOrder", populatedOrder);

        // ✅ تسجيل استخدام كود الخصم — بعد التأكد إنه الدفع نجح والطلب انحفظ
        if (effectiveOrderData.promoCode) {
          try {
            await recordPromoUsage(
              effectiveOrderData.promoCode,
              effectiveOrderData.userId,
              order._id,
            );
          } catch (e) {
            console.error("Failed to record promo usage:", e.message);
          }
        }
      }

      await CheckoutSession.findByIdAndUpdate(lockSession._id, {
        $set: {
          status: "completed",
          orderId: order._id,
          transactionId: txRef,
          processingStartedAt: null,
          lastError: null,
        },
      });

      console.log("=== ORDER CREATED ===", order._id);

      return res.json({
        success: true,
        orderId: order._id,
        transactionReference: txRef,
        inquiryStatus: statusCheck?.StatusMessageEn || "Paid",
      });
    } catch (err) {
      if (lockSession) {
        await CheckoutSession.findByIdAndUpdate(lockSession._id, {
          $set: {
            status: paymentConfirmed ? "paid_pending_order" : "failed",
            processingStartedAt: null,
            lastError: err.message,
          },
        }).catch(() => {});
      }
      console.error("=== CONFIRM ERROR ===", err.message);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  module.exports = router;