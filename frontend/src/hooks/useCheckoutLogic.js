import { useState, useEffect, useMemo, useCallback, useRef } from "react";

const generateIdempotencyKey = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
};
import { useSearchParams, useNavigate } from "react-router-dom";
import { useCart } from "@/contexts/CartContext";
import { useUser } from "@/contexts/UserContext";
import toast from "react-hot-toast";
import {
  TEST_PRODUCT_ID,
  DEFAULT_FORM_STATE,
  TEST_MODE_DEFAULTS,
  CLIQ_STEPS,
  ORANGE_STEPS,
  PAYMENT_METHODS,
  ORDER_TYPES,
  VALIDATION_KEYS,
} from "@/components/checkout/constants";
import { validateOrder } from "@/utils/orderValidation";
import { sanitizeAndValidateInput } from "@/utils/orderValidation";
import PaymentService from "@/services/paymentService";
import PromoService from "@/services/promoService";
import {
  getServicers,
  rtpOtpValidate,
  rtpOtpConfirm,
} from "@/services/orangeMoneyService";

export const useCheckoutLogic = (t) => {
  const { cart, refreshCart } = useCart();
  const { user } = useUser();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // --- State ---
  const [areas, setAreas] = useState([]);
  const [orangeServicers, setOrangeServicers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState(null);

  // Saved Cards state
  const [savedCards, setSavedCards] = useState([]);

  // Synchronous submission lock & per-attempt idempotency keys (prevents double-clicks/Enter races)
  const submittingRef = useRef(false);
  const montyPayAttemptKeyRef = useRef(generateIdempotencyKey());
  const cliqAttemptKeyRef = useRef(generateIdempotencyKey());

  useEffect(() => {
    const loadCards = async () => {
      if (user?.token) {
        try {
          const cards = await PaymentService.fetchSavedCards(user.token);
          setSavedCards(cards);
        } catch (err) {
          console.error("Failed to fetch saved cards:", err);
        }
      }
    };
    loadCards();
  }, [user?.token]);

  // ✅ Promo Code State
  const [appliedPromo, setAppliedPromo] = useState(null); // { code, discountPercentage }
  const [isPromoChecking, setIsPromoChecking] = useState(false);

  const [formState, setFormState] = useState(() => ({
    ...DEFAULT_FORM_STATE,
    details: {
      ...DEFAULT_FORM_STATE.details,
      name: user?.name || user?.username || "",
      apartment: user?.apartment || "",
      phone: user?.phone || "",
    },
  }));

  // --- Derived State (Test Mode) ---
  const isTestMode = useMemo(() => {
    const hasTestProduct = cart.products.some(
      (p) => (p.productId._id || p.productId) === TEST_PRODUCT_ID,
    );
    return searchParams.get("test") === "1" || hasTestProduct;
  }, [cart.products, searchParams]);

  // --- Price Calculation Engine ---
  const orderSummary = useMemo(() => {
    let originalSubtotal = 0;
    let finalSubtotal = 0;
    let totalAdditions = 0;

    cart.products.forEach((item) => {
      const {
        productId,
        additions = [],
        quantity,
        selectedProtein,
        selectedType,
      } = item;
      let basePrice = Number(productId.basePrice || 0);

      if (productId.prices) {
        if (selectedProtein && selectedType) {
          basePrice =
            productId.prices[selectedProtein]?.[selectedType] ?? basePrice;
        } else if (selectedProtein) {
          basePrice = productId.prices[selectedProtein] ?? basePrice;
        } else if (selectedType) {
          basePrice = productId.prices[selectedType] ?? basePrice;
        }
      }

      const additionsCost = additions.reduce(
        (sum, add) => sum + Number(add.price || 0),
        0,
      );
      const discountAmount =
        (basePrice * Number(productId.discount || 0)) / 100;

      originalSubtotal += (basePrice + additionsCost) * quantity;
      finalSubtotal += (basePrice - discountAmount + additionsCost) * quantity;
      totalAdditions += additionsCost * quantity;
    });

    const deliveryCost =
      formState.orderType === ORDER_TYPES.DELIVERY
        ? formState.selectedArea?.deliveryCost || 0
        : 0;

    // ✅ Promo Code Discount (applied on product subtotal, not delivery)
    const promoDiscountPercentage = appliedPromo?.discountPercentage || 0;
    const promoDiscountAmount = isTestMode
      ? 0
      : (finalSubtotal * promoDiscountPercentage) / 100;

    const totalBeforePromo = finalSubtotal + deliveryCost;
    const finalTotal = isTestMode
      ? TEST_MODE_DEFAULTS.TOTAL_AMOUNT
      : Math.max(totalBeforePromo - promoDiscountAmount, 0);

    return {
      subtotal: finalSubtotal,
      originalSubtotal,
      savings: originalSubtotal - finalSubtotal,
      deliveryCost,
      totalAdditions,
      promoCode: appliedPromo?.code || null,
      promoDiscountPercentage,
      promoDiscountAmount,
      total: finalTotal,
    };
  }, [
    cart.products,
    formState.orderType,
    formState.selectedArea,
    isTestMode,
    appliedPromo,
  ]);

  // --- Effects ---

  useEffect(() => {
    if (!user) return;
    setFormState((prev) => ({
      ...prev,
      details: {
        ...prev.details,
        name: prev.details.name || user.name || user.username || "",
        apartment: prev.details.apartment || user.apartment || "",
        phone: prev.details.phone || user.phone || "",
      },
    }));
  }, [user]);
  useEffect(() => {
    if (isTestMode) {
      setFormState((prev) => ({
        ...prev,
        orderType: TEST_MODE_DEFAULTS.ORDER_TYPE,
        details: { ...prev.details, name: TEST_MODE_DEFAULTS.NAME },
      }));
    } else if (!cart.products?.length) {
      navigate("/products");
    }
  }, [isTestMode, cart.products, navigate]);

  useEffect(() => {
    const fetchAreas = async () => {
      if (!user?.token) {
        setIsLoading(false);
        return;
      }
      try {
        const locations = await PaymentService.fetchAreas(user.token);
        setAreas(locations);
      } catch (e) {
        console.error("Location fetch error:", e);
        setError(t(VALIDATION_KEYS.FETCH_AREA_ERROR));
      } finally {
        setIsLoading(false);
      }
    };
    fetchAreas();
  }, [user?.token, t]);

  useEffect(() => {
    const fetchServicers = async () => {
      try {
        const data = await getServicers();
        setOrangeServicers(Array.isArray(data) ? data : []);
      } catch (e) {
        console.error("Servicers fetch error:", e);
        setOrangeServicers([]);
      }
    };
    fetchServicers();
  }, []);

  // --- Handlers ---

  const updateForm = useCallback((field, value) => {
    setFormState((prev) => ({ ...prev, [field]: value }));
  }, []);

  const updateDetails = useCallback((field, value) => {
    const sanitizedValue = sanitizeAndValidateInput(field, value);
    setFormState((prev) => ({
      ...prev,
      details: { ...prev.details, [field]: sanitizedValue },
    }));
  }, []);

  // ✅ Promo Code Handlers — التحقق يحتاج توكن المستخدم عشان السيرفر
  // يعرف مين هو ويحسب قديش استخدم هالكود قبل هيك (الحد الأقصى للاستخدام)
  const applyPromoCode = useCallback(
    async (code) => {
      if (isTestMode) {
        const message =
          t("promo_not_allowed_test") || "لا يمكن استخدام كود خصم بوضع التجربة";
        toast.error(message);
        return;
      }
      if (!user?.token) {
        const message =
          t("login_required_for_promo") ||
          "الرجاء تسجيل الدخول لاستخدام كود الخصم";
        toast.error(message);
        throw new Error(message);
      }
      setIsPromoChecking(true);
      try {
        const data = await PromoService.validatePromoCode(code, user.token);
        if (!data || !data.isActive) {
          throw new Error(t("promo_invalid") || "الكود غير صالح");
        }
        setAppliedPromo({
          code: data.code,
          discountPercentage: data.discountPercentage,
        });
        toast.success(t("promo_applied") || "تم تطبيق الكود بنجاح");
      } catch (err) {
        // ✅ رسالة السيرفر (متل "تجاوزت الحد المسموح") بتوصل هون مباشرة
        const message =
          err?.response?.data?.message ||
          err.message ||
          t("promo_invalid") ||
          "الكود غير صالح";
        toast.error(message);
        throw new Error(message);
      } finally {
        setIsPromoChecking(false);
      }
    },
    [isTestMode, t, user?.token],
  );

  const removePromoCode = useCallback(() => {
    setAppliedPromo(null);
  }, []);

  const deleteSavedCard = useCallback(
  async (cardId) => {
    try {
      await PaymentService.deleteSavedCard(cardId, user?.token);
      setSavedCards((prev) => prev.filter((c) => c._id !== cardId));
      setFormState((prev) =>
        prev.savedCardId === cardId ? { ...prev, savedCardId: null } : prev,
      );
      toast.success("تم حذف البطاقة");
    } catch (err) {
      console.error("Delete card failed:", err);
      toast.error("فشل حذف البطاقة");
    }
  },
  [user?.token],
);

  // Rotate MontyPay attempt key when checkout selections change, and reset lock on bfcache restore
  useEffect(() => {
    montyPayAttemptKeyRef.current = generateIdempotencyKey();
  }, [
    cart.products,
    formState.orderType,
    formState.selectedArea?._id,
    formState.paymentMethod,
    formState.savedCardId,
    appliedPromo?.code,
  ]);

  useEffect(() => {
    cliqAttemptKeyRef.current = generateIdempotencyKey();
  }, [formState.otp, formState.cliqPhone]);

  useEffect(() => {
    const handlePageShow = (event) => {
      if (event.persisted) {
        submittingRef.current = false;
        setIsSubmitting(false);
        montyPayAttemptKeyRef.current = generateIdempotencyKey();
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  const handleMontyPayFlow = useCallback(async () => {
  if (formState.savedCardId) {
    const result = await PaymentService.montyPayRecurring({
      cart,
      formState,
      user,
      orderSummary,
      savedCardId: formState.savedCardId,
      token: user?.token,
      promoCode: appliedPromo?.code || null,
      discountAmount: orderSummary.promoDiscountAmount || 0,
      idempotencyKey: montyPayAttemptKeyRef.current,
    });

    if (!result?.dbOrderId) {
      throw new Error("Recurring payment did not complete directly");
    }

    navigate(`/success?dbOrderId=${result.dbOrderId}`);
    return;
  } else {
    const redirectUrl = await PaymentService.montyPay({
      cart,
      formState,
      user,
      orderSummary,
      isTestMode,
      promoCode: appliedPromo?.code || null,
      discountAmount: orderSummary.promoDiscountAmount || 0,
      idempotencyKey: montyPayAttemptKeyRef.current,
    });
    window.location.href = redirectUrl;
  }
}, [cart, formState, user, orderSummary, isTestMode, appliedPromo, navigate]);

  // const handleMontyPayFlow = useCallback(async () => {
  //   if (formState.savedCardId) {
  //     // Use recurring payment flow
  //     const result = await PaymentService.montyPayRecurring({
  //       cart,
  //       formState,
  //       user,
  //       orderSummary,
  //       savedCardId: formState.savedCardId,
  //       token: user?.token,
  //     });

  //     if (result?.redirectUrl) {
  //       window.location.href = result.redirectUrl;
  //       return;
  //     }

  //     if (result?.dbOrderId) {
  //       navigate(`/success?dbOrderId=${result.dbOrderId}`);
  //     }
  //   } else {
  //     // Use standard checkout session flow
  //     const redirectUrl = await PaymentService.montyPay({
  //       cart,
  //       formState,
  //       user,
  //       orderSummary,
  //       isTestMode,
  //       promoCode: appliedPromo?.code || null,
  //     });
  //     window.location.href = redirectUrl;
  //   }
  // }, [cart, formState, user, orderSummary, isTestMode, appliedPromo, navigate]);

  // CliQ handlers
//   const handleMontyPayFlow = useCallback(async () => {
//   if (formState.savedCardId) {
//     const result = await PaymentService.montyPayRecurring({
//       cart,
//       formState,
//       user,
//       orderSummary,
//       savedCardId: formState.savedCardId,
//       token: user?.token,
//       promoCode: appliedPromo?.code || null,                       // ✅ جديد
//       discountAmount: orderSummary.promoDiscountAmount || 0,       // ✅ جديد
//     });

//     if (result?.redirectUrl) {
//       window.location.href = result.redirectUrl;
//       return;
//     }

//     if (result?.dbOrderId) {
//       navigate(`/success?dbOrderId=${result.dbOrderId}`);
//     }
//   } else {
//     const redirectUrl = await PaymentService.montyPay({
//       cart,
//       formState,
//       user,
//       orderSummary,
//       isTestMode,
//       promoCode: appliedPromo?.code || null,
//       discountAmount: orderSummary.promoDiscountAmount || 0,       // ✅ جديد
//     });
//     window.location.href = redirectUrl;
//   }
// }, [cart, formState, user, orderSummary, isTestMode, appliedPromo, navigate]);
  
  const handleZainCashFlow = useCallback(async () => {
    cliqAttemptKeyRef.current = generateIdempotencyKey();
    setFormState((prev) => ({
      ...prev,
      cliqStep: CLIQ_STEPS.PHONE_INPUT,
      cliqPhone: "",
    }));
  }, []);

  const sendCliqOtp = useCallback(async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await PaymentService.zainCash.initiate({
        orderSummary,
        phone: formState.cliqPhone,
      });
      setFormState((prev) => ({ ...prev, cliqStep: CLIQ_STEPS.OTP_SENT }));
      toast.success("تم إرسال OTP على " + formState.cliqPhone);
    } catch (error) {
      toast.error(error.message || "فشل إرسال OTP");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [orderSummary, formState.cliqPhone]);

  const confirmCliqPayment = useCallback(async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const orderData = {
        products: cart.products.map((p) => ({
          productId: p.productId._id,
          quantity: p.quantity,
          isSpicy: p.isSpicy || false,
          additions: p.additions || [],
          notes: p.notes || "",
          selectedProtein: p.selectedProtein || null,
          selectedType: p.selectedType || null,
        })),
        userId: user?._id,
        shippingAddress: formState.selectedArea?._id || null,
        orderType: formState.orderType,
        userDetails: formState.details,
        paymentMethod: "cliq",
        promoCode: appliedPromo?.code || null,
        discountAmount: orderSummary.promoDiscountAmount || 0,
        totalPrice: orderSummary.total,
      };

      const result = await PaymentService.zainCash.confirm({
        orderSummary,
        phone: formState.cliqPhone,
        otp: formState.otp,
        orderId: formState.orderId || null,
        orderData,
        idempotencyKey: cliqAttemptKeyRef.current,
      });

      toast.success("تم الدفع بنجاح!");
      navigate(`/success?dbOrderId=${result?.orderId}`);
    } catch (error) {
      toast.error(error.message || "فشل التحقق");
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [cart, user, orderSummary, formState, navigate, appliedPromo]);

  // Orange Money handlers

  const handleOrangeMoneyFlow = useCallback(async () => {
    setFormState((prev) => ({
      ...prev,
      orangeStep: ORANGE_STEPS.SELECT_BANK,
      orangePhone: "",
      orangeServicerCode: "",
      orangeMerchantReference: "",
    }));
  }, []);

  const sendOrangeOtp = useCallback(async () => {
    if (!formState.orangePhone || !formState.orangeServicerCode) {
      toast.error("أدخل رقم التلفون واختر البنك");
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const result = await rtpOtpValidate({
        phone: formState.orangePhone,
        amount: orderSummary.total,
        servicerCode: formState.orangeServicerCode,
      });

      setFormState((prev) => ({
        ...prev,
        orangeStep: ORANGE_STEPS.OTP_SENT,
        orangeMerchantReference: result.merchantReference,
      }));
      toast.success("تم إرسال OTP على رقمك");
    } catch (error) {
      toast.error(error.message || "فشل إرسال OTP");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [formState.orangePhone, formState.orangeServicerCode, orderSummary.total]);

  const confirmOrangePayment = useCallback(async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const orderData = {
        products: cart.products.map((p) => {
          const product = p.productId;
          let basePrice = Number(product.basePrice || 0);

          if (product.prices) {
            if (p.selectedProtein && p.selectedType) {
              basePrice =
                product.prices[p.selectedProtein]?.[p.selectedType] ??
                basePrice;
            } else if (p.selectedProtein) {
              basePrice = product.prices[p.selectedProtein] ?? basePrice;
            } else if (p.selectedType) {
              basePrice = product.prices[p.selectedType] ?? basePrice;
            }
          }

          const discount = Number(product.discount || 0);
          const priceAtPurchase =
            discount > 0 ? basePrice - (basePrice * discount) / 100 : basePrice;

          return {
            productId: product._id,
            quantity: p.quantity,
            isSpicy: p.isSpicy || false,
            additions: p.additions || [],
            notes: p.notes || "",
            selectedProtein: p.selectedProtein || null,
            selectedType: p.selectedType || null,
            priceAtPurchase,
          };
        }),
        totalPrice: orderSummary.total,
        userId: user?._id,
        shippingAddress: formState.selectedArea?._id || null,
        orderType: formState.orderType,
        userDetails: formState.details,
        paymentMethod: "orange_money",
        promoCode: appliedPromo?.code || null,
        discountAmount: orderSummary.promoDiscountAmount || 0,
      };

      const result = await rtpOtpConfirm({
        phone: formState.orangePhone,
        amount: orderSummary.total,
        servicerCode: formState.orangeServicerCode,
        merchantReference: formState.orangeMerchantReference,
        otp: formState.otp,
        orderData,
      });

      toast.success("تم الدفع بنجاح!");
      navigate(`/success?dbOrderId=${result?.orderId}`);
    } catch (error) {
      toast.error(error.message || "فشل التحقق");
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [cart, user, orderSummary, formState, navigate, appliedPromo]);

  // Main payment handler
  const handlePayment = useCallback(
    async (e) => {
      e.preventDefault();

      if (submittingRef.current) return;

      const validation = validateOrder({ cart, formState, isTestMode });
      if (!validation.isValid) {
        validation.errors.forEach((err) => toast.error(t(err) || err));
        return;
      }

      submittingRef.current = true;
      setIsSubmitting(true);

      // Verify stock right before proceeding to payment gateway
      try {
        const res = await fetch(`${import.meta.env.VITE_BASE_URL}/cart/${user._id}`, {
          headers: {
            "Content-Type": "application/json",
            authorization: `Bearer ${user.token}`,
          },
        });
        if (res.ok) {
          const data = await res.json();
          const serverHasOutOfStock = data?.products?.some(
            (item) => item.productId && item.productId.inStock === false
          );
          if (serverHasOutOfStock) {
            toast.error(t("cart_out_of_stock_warning", "One or more items in your cart are currently out of stock. Please remove them to proceed."));
            await refreshCart();
            submittingRef.current = false;
            setIsSubmitting(false);
            return;
          }
        }
      } catch (error) {
        console.error("Cart stock validation error:", error);
        // proceed if the check fails due to network, etc (backend createOrder will still catch it)
      }

      if (formState.paymentMethod === PAYMENT_METHODS.CLIQ) {
        await handleZainCashFlow();
        submittingRef.current = false;
        setIsSubmitting(false); // remove loading state when modal opens
        return;
      }

      if (formState.paymentMethod === PAYMENT_METHODS.ORANGE_MONEY) {
        await handleOrangeMoneyFlow();
        submittingRef.current = false;
        setIsSubmitting(false); // remove loading state when modal opens
        return;
      }

      try {
        await handleMontyPayFlow();
        // Keep lock engaged while browser navigates away to MontyPay / success
      } catch (err) {
        toast.error(err.message || t(VALIDATION_KEYS.CHECKOUT_FAILED));
        montyPayAttemptKeyRef.current = generateIdempotencyKey();
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [
      cart,
      formState,
      isTestMode,
      t,
      user,
      refreshCart,
      handleZainCashFlow,
      handleOrangeMoneyFlow,
      handleMontyPayFlow,
    ],
  );

  return {
    areas,
    orangeServicers,
    orderSummary,
    formState,
    isLoading,
    isSubmitting,
    isTestMode,
    error,
    updateForm,
    updateDetails,
    handlePayment,
    // CliQ
    sendCliqOtp,
    confirmCliqPayment,
    // Orange Money
    sendOrangeOtp,
    confirmOrangePayment,
    // ✅ Promo Code
    appliedPromo,
    isPromoChecking,
    applyPromoCode,
    removePromoCode,
    savedCards,
    deleteSavedCard,   // ← جديد
  };
};
