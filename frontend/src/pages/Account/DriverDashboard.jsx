// import { useEffect, useState, useRef } from "react";
// import { useUser } from "@/contexts/UserContext";
// import { deliveryService } from "@/services/deliveryService";
// import { io } from "socket.io-client";
// import toast from "react-hot-toast";
// import { useTranslation } from "react-i18next";
// import {
//   Bike,
//   Package,
//   MapPin,
//   Phone,
//   User,
//   CheckCircle2,
//   QrCode,
//   RefreshCw,
//   ExternalLink,
//   ShieldCheck,
//   AlertTriangle,
//   Clock,
//   Navigation,
//   KeyRound,
//   Camera,
//   X,
//   Volume2,
//   LogOut,
//   ChevronDown,
//   ChevronUp,
//   DollarSign,
//   Eye,
// } from "lucide-react";
// import { Button } from "@/components/ui/button";
// import { Badge } from "@/components/ui/badge";
// import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
// import {
//   Dialog,
//   DialogContent,
//   DialogHeader,
//   DialogTitle,
// } from "@/components/ui/dialog";

// const BRANCH_QR_CODE = "shawarmasheesh_branch_1_checkin";

// export default function DriverDashboard() {
//   const { user, logout } = useUser();
//   const { t, i18n } = useTranslation();
//   const isRtl = i18n.language === "ar";
//   const isAdmin = user?.role === "admin";

//   const [loading, setLoading] = useState(true);
//   const [driver, setDriver] = useState(null);
//   const [currentOrder, setCurrentOrder] = useState(null);
//   const [activeOrders, setActiveOrders] = useState([]);
//   const [selectedOrderId, setSelectedOrderId] = useState(null);

//   // Admin simulation: list of all registered riders
//   const [allRiders, setAllRiders] = useState([]);
//   const [selectedRiderId, setSelectedRiderId] = useState("");

//   // Effective rider ID to query and act upon
//   const activeRiderId =
//     isAdmin && selectedRiderId ? selectedRiderId : user?._id || user?.id;

//   // OTP inputs: 3 separate digits
//   const [otpDigits, setOtpDigits] = useState(["", "", ""]);
//   const [verifyingOtp, setVerifyingOtp] = useState(false);
//   const otpInputRefs = [useRef(null), useRef(null), useRef(null)];

//   // Live queue position
//   const [queuePosition, setQueuePosition] = useState(null);
//   const [totalAvailableDrivers, setTotalAvailableDrivers] = useState(null);

//   // 5-minute timer for OTP Override (Customer Unreachable)
//   const [secondsAtDelivery, setSecondsAtDelivery] = useState(0);

//   // Pickup confirmation loading
//   const [confirmingPickup, setConfirmingPickup] = useState(false);

//   // QR scanner state
//   const [showScannerModal, setShowScannerModal] = useState(false);
//   const [manualQrInput, setManualQrInput] = useState("");
//   const [checkingInQr, setCheckingInQr] = useState(false);
//   const videoRef = useRef(null);
//   const streamRef = useRef(null);

//   // My Earnings Today state (4:00 AM business day cutoff, strictly read-only)
//   const [earningsData, setEarningsData] = useState(null);
//   const [showEarningsList, setShowEarningsList] = useState(false);

//   // Fetch driver earnings (today's 4:00 AM business day, read-only)
//   const fetchEarnings = async () => {
//     if (!user?.token) return;
//     try {
//       const res = await deliveryService.getMyEarnings(
//         user.token,
//         isAdmin && activeRiderId ? activeRiderId : null
//       );
//       if (res?.success) {
//         setEarningsData(res.earnings || res);
//       }
//     } catch (err) {
//       console.error("Failed to load driver earnings:", err);
//     }
//   };

//   // Fetch driver's active status and assigned order
//   const fetchDriverStatus = async (silent = false) => {
//     if (!user?.token) return;
//     if (!silent && !driver) setLoading(true);

//     try {
//       const res = await deliveryService.getMyStatus(
//         user.token,
//         isAdmin && activeRiderId ? activeRiderId : null,
//       );

//       if (res?.success) {
//         setDriver(res.rider);
//         setQueuePosition(res.queuePosition || null);
//         setTotalAvailableDrivers(res.totalAvailableDrivers || null);
//         const ordersList =
//           res.activeOrders || (res.currentOrder ? [res.currentOrder] : []);
//         setActiveOrders(ordersList);
//         setSelectedOrderId((prev) => {
//           if (prev && ordersList.some((o) => o._id === prev)) return prev;
//           return ordersList[0]?._id || null;
//         });
//         setCurrentOrder(res.currentOrder);
//       }
//     } catch (error) {
//       console.error("Failed to load driver status:", error);
//     } finally {
//       setLoading(false);
//     }
//   };

//   // If user is admin, fetch available fleet to populate simulation selector
//   const fetchFleetForAdmin = async () => {
//     if (!isAdmin || !user?.token) return;
//     try {
//       const queueData = await deliveryService.getQueue(user.token);
//       if (queueData?.success) {
//         const drivers =
//           queueData.allDrivers || queueData.availableDrivers || [];
//         setAllRiders(drivers);
//         // Default to the first rider if nothing selected yet
//         if (!selectedRiderId && drivers.length > 0) {
//           setSelectedRiderId(drivers[0]._id);
//         }
//       }
//     } catch (err) {
//       console.error("Failed to load fleet for admin:", err);
//     }
//   };

//   useEffect(() => {
//     if (isAdmin) {
//       fetchFleetForAdmin();
//     }
//   }, [isAdmin, user?.token]);

//   useEffect(() => {
//     fetchDriverStatus();
//     fetchEarnings();
//   }, [user?.token, activeRiderId]);

//   // Periodic lightweight background sync (every 4 seconds) to guarantee freshness
//   useEffect(() => {
//     const timer = setInterval(() => {
//       fetchDriverStatus(true);
//       fetchEarnings();
//     }, 4000);
//     return () => clearInterval(timer);
//   }, [user?.token, activeRiderId]);

//   // Socket.IO real-time listener for assignment and status changes
//   useEffect(() => {
//     const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
//     const socket = io(socketUrl, {
//       transports: ["websocket", "polling"],
//     });

//     socket.on("connect", () => {
//       console.log("[Driver] Connected to real-time events");
//     });

//     socket.on("driverAssigned", (data) => {
//       const currentTarget = String(activeRiderId || "");
//       const eventRider = String(data.riderId || data.rider?._id || "");
//       if (!currentTarget || currentTarget === eventRider) {
//         toast.success("تم تعيين طلب جديد لك! يرجى استلامه من الكاونتر 🛵", {
//           duration: 6000,
//           icon: "🛵",
//         });
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     });

//     socket.on("driverStatusChanged", (data) => {
//       const currentTarget = String(activeRiderId || "");
//       const eventRider = String(data.riderId || "");
//       if (!currentTarget || currentTarget === eventRider) {
//         if (data.driverStatus) {
//           setDriver((prev) => ({
//             ...(prev || {}),
//             driverStatus: data.driverStatus,
//             currentOrderId: data.currentOrderId || null,
//           }));
//           if (
//             data.driverStatus === "returning" ||
//             data.driverStatus === "available"
//           ) {
//             setCurrentOrder(null);
//           }
//         }
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     });

//     socket.on("driverAvailable", (data) => {
//       const currentTarget = String(activeRiderId || "");
//       const eventRider = String(data.riderId || data.rider?._id || "");
//       if (!currentTarget || currentTarget === eventRider) {
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     });

//     socket.on("updatedOrder", (data) => {
//       if (currentOrder && String(data._id) === String(currentOrder._id)) {
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     });

//     socket.on("orderUpdated", (data) => {
//       if (currentOrder && String(data._id) === String(currentOrder._id)) {
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     });

//     return () => {
//       socket.disconnect();
//     };
//   }, [activeRiderId, currentOrder?._id]);

//   // Current active order being viewed/actioned
//   const currentActiveOrder =
//     activeOrders.find((o) => o._id === selectedOrderId) ||
//     activeOrders[0] ||
//     currentOrder;

//   // Delivery timer tracking elapsed seconds since dispatch for OTP override
//   useEffect(() => {
//     if (
//       currentActiveOrder?.status === "Shipped" ||
//       driver?.driverStatus === "on_delivery"
//     ) {
//       const startTime = currentActiveOrder?.shippedAt
//         ? new Date(currentActiveOrder.shippedAt).getTime()
//         : Date.now();

//       const updateTimer = () => {
//         const elapsed = Math.floor((Date.now() - startTime) / 1000);
//         setSecondsAtDelivery(Math.max(elapsed, 0));
//       };
//       updateTimer();
//       const interval = setInterval(updateTimer, 1000);
//       return () => clearInterval(interval);
//     } else {
//       setSecondsAtDelivery(0);
//     }
//   }, [
//     currentActiveOrder?._id,
//     currentActiveOrder?.status,
//     currentActiveOrder?.shippedAt,
//     driver?.driverStatus,
//   ]);

//   const canForceSubmit = secondsAtDelivery >= 300; // 5 minutes (300 seconds)

//   // Confirm Pickup action (single or all)
//   const handleConfirmPickup = async (orderId = null, all = false) => {
//     const targetOrderId =
//       orderId ||
//       currentActiveOrder?._id ||
//       currentOrder?._id ||
//       driver?.currentOrderId;

//     if (!targetOrderId && !all) {
//       toast.error("لا يوجد طلب مخصص قيد الاستلام");
//       return;
//     }

//     setConfirmingPickup(true);
//     try {
//       const res = await deliveryService.confirmPickup(
//         all ? null : targetOrderId,
//         user.token,
//         isAdmin ? activeRiderId : null,
//         all ? { all: true } : {},
//       );
//       if (res?.success) {
//         toast.success(
//           all
//             ? "تم تأكيد استلام جميع الطلبات! انطلق للتوصيل 🚗"
//             : "تم تأكيد استلام الطلب! توجه الآن إلى عنوان الزبون 🚗",
//         );
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     } catch (error) {
//       console.error("Confirm pickup error:", error);
//       toast.error(error.response?.data?.message || "فشل تأكيد الاستلام");
//     } finally {
//       setConfirmingPickup(false);
//     }
//   };

//   // OTP Input handlers
//   const handleOtpChange = (index, value) => {
//     if (value && !/^\d+$/.test(value)) return;
//     const newDigits = [...otpDigits];
//     newDigits[index] = value.slice(-1);
//     setOtpDigits(newDigits);

//     // Auto-focus next input
//     if (value && index < 2) {
//       otpInputRefs[index + 1].current?.focus();
//     }
//   };

//   const handleOtpKeyDown = (index, e) => {
//     if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
//       otpInputRefs[index - 1].current?.focus();
//     }
//   };

//   // Verify OTP action (supports normal OTP or Force Submit override)
//   const handleVerifyOtp = async (forceSubmit = false) => {
//     const targetOrderId =
//       currentActiveOrder?._id || currentOrder?._id || driver?.currentOrderId;

//     const fullOtp = otpDigits.join("");
//     if (!forceSubmit && fullOtp.length !== 3) {
//       toast.error("يرجى إدخال رمز التحقق المكون من 3 أرقام");
//       return;
//     }

//     if (forceSubmit) {
//       const confirmOverride = window.confirm(
//         "هل أنت متأكد من تعذر الوصول إلى الزبون وإغلاق الطلب قسرياً؟",
//       );
//       if (!confirmOverride) return;
//     }

//     setVerifyingOtp(true);
//     try {
//       const res = await deliveryService.verifyOtp(
//         {
//           orderId: targetOrderId,
//           otp: forceSubmit ? null : fullOtp,
//           forceSubmit: !!forceSubmit,
//           overrideReason: "customer_unreachable",
//           riderId: isAdmin ? activeRiderId : null,
//         },
//         user.token,
//       );
//       if (res?.success) {
//         setOtpDigits(["", "", ""]);
//         if (
//           res.rider?.driverStatus === "returning" ||
//           res.rider?.driverStatus === "available"
//         ) {
//           toast.success(
//             forceSubmit
//               ? "تم إغلاق الطلب قسرياً (تعذر الوصول للزبون). يرجى العودة للفرع وتسليم الوجبة 👏"
//               : "تم تسليم جميع الطلبات بنجاح! شكراً لجهودك، توجه الآن للعودة إلى الفرع 👏",
//             { duration: 5000 },
//           );
//         } else {
//           toast.success(
//             forceSubmit
//               ? "تم إغلاق الطلب استثنائياً! انتقل للطلب التالي 👏"
//               : res.message || "تم تسليم الطلب بنجاح! انتقل للطلب التالي 👏",
//             { duration: 5000 },
//           );
//         }
//         if (res.rider) {
//           setDriver(res.rider);
//         }
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     } catch (error) {
//       console.error("Verify OTP error:", error);
//       toast.error(error.response?.data?.message || "رمز التحقق غير صحيح");
//     } finally {
//       setVerifyingOtp(false);
//     }
//   };

//   // QR Check-in action
//   const handleQrCheckIn = async (codeToUse = null) => {
//     const code = codeToUse || manualQrInput.trim() || BRANCH_QR_CODE;
//     setCheckingInQr(true);
//     try {
//       const res = await deliveryService.qrCheckIn(
//         code,
//         user.token,
//         isAdmin ? activeRiderId : null,
//       );
//       if (res?.success) {
//         toast.success(
//           "تم تسجيل العودة للفرع بنجاح! أنت الآن في طابور الانتظار 🟢",
//         );
//         setShowScannerModal(false);
//         stopCamera();
//         fetchDriverStatus(true);
//         fetchEarnings();
//       }
//     } catch (error) {
//       console.error("QR check-in error:", error);
//       toast.error(error.response?.data?.message || "رمز QR غير صحيح");
//     } finally {
//       setCheckingInQr(false);
//     }
//   };

//   // Start device camera for QR scanner modal
//   const startCamera = async () => {
//     setShowScannerModal(true);
//     try {
//       const stream = await navigator.mediaDevices.getUserMedia({
//         video: { facingMode: "environment" },
//       });
//       streamRef.current = stream;
//       if (videoRef.current) {
//         videoRef.current.srcObject = stream;
//       }
//     } catch (err) {
//       console.warn("Camera access failed or denied:", err);
//     }
//   };

//   const stopCamera = () => {
//     if (streamRef.current) {
//       streamRef.current.getTracks().forEach((track) => track.stop());
//       streamRef.current = null;
//     }
//   };

//   if (loading && !driver) {
//     return (
//       <div className="min-h-screen flex items-center justify-center bg-gray-50">
//         <div className="flex flex-col items-center gap-3">
//           <div className="w-12 h-12 border-4 border-red-600 border-t-transparent rounded-full animate-spin" />
//           <p className="text-gray-600 font-bold">جاري تحميل بيانات السائق...</p>
//         </div>
//       </div>
//     );
//   }

//   const handleDashboardLogout = async () => {
//     if (
//       window.confirm(
//         "هل أنت متأكد من رغبتك في تسجيل الخروج؟ ستتحول حالتك إلى غير متاح حتى تسجل الدخول وتمسح رمز الـ QR.",
//       )
//     ) {
//       try {
//         await deliveryService.riderLogout(
//           user?.token,
//           isAdmin ? activeRiderId : null,
//         );
//       } catch (err) {
//         console.warn("Rider logout error:", err);
//       }
//       logout();
//     }
//   };

//   const driverStatus = driver?.driverStatus || "unavailable";

//   const pendingPickupOrders = activeOrders.filter(
//     (o) => o.status === "ReadyForPickup",
//   );
//   const isCurrentOrderPendingPickup =
//     currentActiveOrder?.status === "ReadyForPickup" ||
//     (!currentActiveOrder && driverStatus === "assigned");

//   const hasActiveOrders =
//     activeOrders.length > 0 ||
//     driverStatus === "assigned" ||
//     driverStatus === "on_delivery";

//   return (
//     <div
//       dir={isRtl ? "rtl" : "ltr"}
//       className="min-h-screen bg-gray-100 py-6 px-4 sm:px-6 max-w-lg mx-auto pb-16"
//     >
//       <div className="space-y-4">
//         {/* Admin Preview Mode Switcher */}
//         {isAdmin && (
//           <div className="bg-gradient-to-r from-indigo-900 to-indigo-800 text-white rounded-3xl p-4 shadow-lg border border-indigo-700/50 space-y-2.5">
//             <div className="flex items-center justify-between">
//               <div className="flex items-center gap-2">
//                 <Eye className="w-4 h-4 text-indigo-300" />
//                 <span className="text-xs font-black uppercase tracking-wider text-indigo-200">
//                   وضع معاينة المشرف (Admin Preview)
//                 </span>
//               </div>
//               <Badge className="bg-indigo-600 text-white text-[10px] px-2 py-0.5">
//                 تجربة كاملة
//               </Badge>
//             </div>

//             <div className="space-y-1">
//               <label className="text-[11px] text-indigo-200 font-bold">
//                 اختر السائق المراد معاينة شاشته وتجربة خطواته:
//               </label>
//               <select
//                 value={selectedRiderId}
//                 onChange={(e) => {
//                   setSelectedRiderId(e.target.value);
//                 }}
//                 className="w-full bg-white text-gray-900 font-bold text-xs p-2.5 rounded-xl border border-indigo-300 shadow-inner focus:outline-none focus:ring-2 focus:ring-indigo-400"
//               >
//                 {allRiders.length === 0 ? (
//                   <option value={user?._id || user?.id}>
//                     {user?.name || user?.username} (حسابك الإداري)
//                   </option>
//                 ) : (
//                   allRiders.map((r) => {
//                     let statusAr = "غير متاح 🔴";
//                     if (r.driverStatus === "available")
//                       statusAr = "متاح بالفرع 🟢";
//                     if (r.driverStatus === "assigned")
//                       statusAr = "معين له طلب 📦";
//                     if (r.driverStatus === "on_delivery")
//                       statusAr = "قيد التوصيل 🚗";
//                     if (r.driverStatus === "returning")
//                       statusAr = "عائد للفرع 🛵";

//                     return (
//                       <option key={r._id} value={r._id}>
//                         {r.name || r.username} ({statusAr} -{" "}
//                         {r.phone || "بدون هاتف"})
//                       </option>
//                     );
//                   })
//                 )}
//               </select>
//             </div>
//           </div>
//         )}

//         {/* Driver Header Card */}
//         <div className="bg-gradient-to-r from-red-700 via-red-600 to-red-800 rounded-3xl p-5 text-white shadow-xl flex items-center justify-between">
//           <div className="flex items-center gap-3">
//             <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white border border-white/30 shadow-inner">
//               <Bike className="w-6 h-6" />
//             </div>
//             <div>
//               <p className="text-xs text-red-200 font-medium">سائق التوصيل</p>
//               <h2 className="text-lg font-black tracking-tight">
//                 {driver?.name || driver?.username || user?.username}
//               </h2>
//             </div>
//           </div>

//           <div className="flex items-center gap-2">
//             {(driverStatus === "unavailable" ||
//               driverStatus === "returning") && (
//               <Button
//                 size="sm"
//                 onClick={startCamera}
//                 className="bg-white/20 hover:bg-white/30 text-white border border-white/30 rounded-xl h-9 text-xs font-bold px-3 shadow-sm flex items-center gap-1.5"
//               >
//                 <Camera className="w-4 h-4" />
//                 <span>مسح QR 📷</span>
//               </Button>
//             )}
//             <Button
//               variant="ghost"
//               size="sm"
//               onClick={() => fetchDriverStatus(false)}
//               className="text-white hover:bg-white/20 rounded-xl h-9 w-9 p-0"
//               title="تحديث الحالة"
//             >
//               <RefreshCw className="w-4 h-4" />
//             </Button>
//             <Button
//               variant="ghost"
//               size="sm"
//               onClick={handleDashboardLogout}
//               className="text-red-200 hover:text-white hover:bg-white/20 rounded-xl h-9 w-9 p-0"
//               title="تسجيل الخروج"
//             >
//               <LogOut className="w-4 h-4" />
//             </Button>
//           </div>
//         </div>

//         {/* ======================================================== */}
//         {/* أرباحي اليوم Panel (Read-only, 4:00 AM cutoff) */}
//         {/* ======================================================== */}
//         {(() => {
//           const defaultEarnings = {
//             completedOrderCount: 0,
//             totalEarnedToday: 0,
//             paidToday: 0,
//             unpaidToday: 0,
//             settlementState: "NONE",
//             priorUnpaidAmount: 0,
//             todayOrders: [],
//           };
//           const currentEarnings = earningsData || defaultEarnings;

//           return (
//             <div className="bg-white rounded-3xl border border-emerald-200/80 shadow-md p-5 space-y-4">
//               <div className="flex items-center justify-between flex-wrap gap-2">
//                 <div className="flex items-center gap-3">
//                   <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center font-bold">
//                     <DollarSign className="w-5 h-5" />
//                   </div>
//                   <div>
//                     <div className="flex items-center gap-2">
//                       <h3 className="text-base font-black text-gray-900">
//                         أرباحي اليوم
//                       </h3>
//                       <span className="text-[11px] font-semibold text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
//                         دورة 4:00 ص
//                       </span>
//                     </div>
//                     <p className="text-xs text-gray-500 font-medium">
//                       ملخص أرباح وحصص التوصيل لليوم التشغيلي الحالي
//                     </p>
//                   </div>
//                 </div>

//                 {/* Settlement Status Badge */}
//                 {currentEarnings.settlementState === "SETTLED" ? (
//                   <Badge className="bg-emerald-100 hover:bg-emerald-100 text-emerald-800 border-emerald-300 font-black px-3 py-1 rounded-full text-xs">
//                     تم الصرف بالكامل 🟢
//                   </Badge>
//                 ) : currentEarnings.settlementState === "PARTIAL" ? (
//                   <Badge className="bg-amber-100 hover:bg-amber-100 text-amber-800 border-amber-300 font-black px-3 py-1 rounded-full text-xs">
//                     مستحق جزئياً 🟠
//                   </Badge>
//                 ) : currentEarnings.settlementState === "UNPAID" ? (
//                   <Badge className="bg-rose-100 hover:bg-rose-100 text-rose-800 border-rose-300 font-black px-3 py-1 rounded-full text-xs">
//                     بانتظار الصرف 🔴
//                   </Badge>
//                 ) : null}
//               </div>

//               {/* Prior Unpaid Banner (if prior unpaid balances exist) */}
//               {currentEarnings.priorUnpaidAmount > 0 && (
//                 <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 flex items-center gap-3 text-amber-900">
//                   <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
//                   <div className="text-xs sm:text-sm">
//                     <span>رصيد سابق مستحق: </span>
//                     <span className="font-black text-amber-950">
//                       {(currentEarnings.priorUnpaidAmount || 0).toFixed(2)} JOD
//                     </span>
//                     <span className="text-amber-700 text-xs block sm:inline sm:mr-2">
//                       (طلبات من أيام سابقة بانتظار صرف الإدارة)
//                     </span>
//                   </div>
//                 </div>
//               )}

//               {/* 3-KPI Cards Grid */}
//               <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
//                 <div className="bg-gray-50/80 rounded-2xl p-4 border border-gray-100 flex flex-col justify-between">
//                   <span className="text-xs font-bold text-gray-500">
//                     الطلبات المسلمة اليوم
//                   </span>
//                   <span className="text-2xl font-black text-gray-800 mt-1">
//                     {currentEarnings.completedOrderCount || 0}
//                   </span>
//                 </div>

//                 <div className="bg-gray-50/80 rounded-2xl p-4 border border-gray-100 flex flex-col justify-between">
//                   <span className="text-xs font-bold text-gray-500">
//                     إجمالي أرباح اليوم
//                   </span>
//                   <span className="text-2xl font-black text-emerald-600 mt-1">
//                     {(currentEarnings.totalEarnedToday || 0).toFixed(2)}{" "}
//                     <span className="text-sm font-bold text-gray-500">JOD</span>
//                   </span>
//                 </div>

//                 <div className="bg-emerald-50/90 rounded-2xl p-4 border border-emerald-200/90 shadow-sm flex flex-col justify-between">
//                   <span className="text-xs font-bold text-emerald-800">
//                     المستحق للصرف الآن
//                   </span>
//                   <span className="text-2xl font-black text-emerald-700 mt-1">
//                     {(currentEarnings.unpaidToday || 0).toFixed(2)}{" "}
//                     <span className="text-sm font-bold text-emerald-600">JOD</span>
//                   </span>
//                 </div>
//               </div>

//               {/* Expandable Order List Toggle */}
//               {currentEarnings.todayOrders && currentEarnings.todayOrders.length > 0 ? (
//                 <div className="pt-1">
//                   <Button
//                     variant="ghost"
//                     size="sm"
//                     onClick={() => setShowEarningsList((prev) => !prev)}
//                     className="w-full text-xs font-bold text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-xl py-2 flex items-center justify-center gap-1.5 border border-dashed border-gray-200"
//                   >
//                     <span>
//                       {showEarningsList
//                         ? "إخفاء تفاصيل طلبات اليوم"
//                         : `عرض تفاصيل طلبات اليوم المسلمة (${currentEarnings.todayOrders.length})`}
//                     </span>
//                     {showEarningsList ? (
//                       <ChevronUp className="w-4 h-4" />
//                     ) : (
//                       <ChevronDown className="w-4 h-4" />
//                     )}
//                   </Button>

//                   {showEarningsList && (
//                     <div className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
//                       {currentEarnings.todayOrders.map((ord) => (
//                         <div
//                           key={ord._id}
//                           className="bg-gray-50/70 border border-gray-100 hover:border-gray-200 rounded-2xl p-3 flex items-center justify-between transition-colors"
//                         >
//                           <div className="flex items-center gap-3">
//                             <div className="w-8 h-8 rounded-xl bg-white border border-gray-200 flex items-center justify-center font-black text-xs text-gray-700">
//                               #{ord.orderNumber}
//                             </div>
//                             <div>
//                               <div className="text-xs font-semibold text-gray-500">
//                                 {ord.submittedAt
//                                   ? new Date(ord.submittedAt).toLocaleTimeString(
//                                       "ar-JO",
//                                       {
//                                         hour: "2-digit",
//                                         minute: "2-digit",
//                                       },
//                                     )
//                                   : "-"}
//                               </div>
//                               <div className="text-xs text-gray-500 mt-0.5">
//                                 أجرة التوصيل:{" "}
//                                 <span className="font-semibold text-gray-700">
//                                   {(ord.deliveryFee || 0).toFixed(2)} JOD
//                                 </span>
//                               </div>
//                             </div>
//                           </div>

//                           <div className="flex items-center gap-3">
//                             <div className="text-left rtl:text-right">
//                               <span className="text-[11px] text-gray-400 block">
//                                 حصتك
//                               </span>
//                               <span className="text-sm font-black text-emerald-600">
//                                 {(ord.driverShareAmount || 0).toFixed(2)} JOD
//                               </span>
//                             </div>

//                             <Badge
//                               className={`text-[11px] font-bold rounded-lg px-2 py-0.5 ${
//                                 ord.payoutStatus === "PAID"
//                                   ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
//                                   : "bg-rose-100 text-rose-800 hover:bg-rose-100"
//                               }`}
//                             >
//                               {ord.payoutStatus === "PAID"
//                                 ? "تم الصرف ✓"
//                                 : "مستحق"}
//                             </Badge>
//                           </div>
//                         </div>
//                       ))}
//                     </div>
//                   )}
//                 </div>
//               ) : (
//                 <p className="text-center text-xs text-gray-400 pt-1">
//                   لم يتم تسليم أي طلبات في دورة اليوم التشغيلية بعد
//                 </p>
//               )}
//             </div>
//           );
//         })()}

//         {/* ======================================================== */}
//         {/* STATE 0: UNAVAILABLE (غير متاح - يجب مسح QR للبدء) */}
//         {/* ======================================================== */}
//         {driverStatus === "unavailable" && (
//           <Card className="rounded-3xl border-2 border-red-300 bg-white shadow-lg overflow-hidden text-center p-6 space-y-5">
//             <div className="w-20 h-20 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto shadow-inner ring-8 ring-red-50">
//               <QrCode className="w-10 h-10 text-red-600" />
//             </div>

//             <div>
//               <Badge className="bg-red-600 text-white px-3 py-1 text-sm font-bold rounded-full mb-2">
//                 غير متاح - خارج الخدمة 🔴
//               </Badge>
//               <h3 className="text-xl font-black text-gray-900">
//                 تسجيل الحضور وبدء الوردية 🛵
//               </h3>
//               <p className="text-xs text-gray-500 mt-1 max-w-xs mx-auto leading-relaxed">
//                 أنت حالياً غير متاح لاستقبال الطلبات. يجب مسح باركود الـ QR
//                 الخاص بالفرع لبدء ورديتك والدخول في طابور الانتظار.
//               </p>
//             </div>

//             <div className="space-y-3 pt-2">
//               <Button
//                 onClick={startCamera}
//                 className="w-full bg-gradient-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800 text-white rounded-2xl h-12 font-black text-base shadow-lg shadow-red-600/30 flex items-center justify-center gap-2"
//               >
//                 <Camera className="w-5 h-5" />
//                 <span>فتح الكاميرا لمسح باركود الفرع (QR)</span>
//               </Button>

//               <Button
//                 variant="outline"
//                 onClick={() => handleQrCheckIn(BRANCH_QR_CODE)}
//                 disabled={checkingInQr}
//                 className="w-full border-red-200 text-red-700 hover:bg-red-50 rounded-2xl h-11 text-xs font-bold flex items-center justify-center gap-2"
//               >
//                 {checkingInQr ? (
//                   <RefreshCw className="w-4 h-4 animate-spin text-red-700" />
//                 ) : (
//                   <>
//                     <CheckCircle2 className="w-4 h-4 text-red-600" />
//                     {/* <span>تسجيل وصول يدوي سريع (بدون كاميرا)</span> */}
//                   </>
//                 )}
//               </Button>
//             </div>
//           </Card>
//         )}

//         {/* ======================================================== */}
//         {/* STATE 1: AVAILABLE (متاح بالفرع - في قائمة الانتظار) */}
//         {/* ======================================================== */}
//         {driverStatus === "available" && (
//           <Card className="rounded-3xl border-2 border-emerald-400 bg-white shadow-lg overflow-hidden text-center p-6 space-y-5">
//             <div className="w-20 h-20 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-inner ring-8 ring-emerald-50">
//               <CheckCircle2 className="w-10 h-10 animate-bounce" />
//             </div>

//             <div>
//               <Badge className="bg-emerald-600 text-white px-3 py-1 text-sm font-bold rounded-full mb-2">
//                 أنت متاح بالفرع 🟢
//               </Badge>
//               <h3 className="text-xl font-black text-gray-900">
//                 في قائمة انتظار الطلبات
//               </h3>
//               <p className="text-xs text-gray-500 max-w-xs mx-auto mt-2 leading-relaxed">
//                 يرجى البقاء في استراحة الفرع. عند قيام الكاونتر بتعيين طلب جديد
//                 لك، ستظهر تفاصيله وزر تأكيد الاستلام هنا فوراً.
//               </p>
//             </div>

//             <div className="bg-gray-50 rounded-2xl p-4 border border-gray-100 flex items-center justify-between text-xs text-gray-600">
//               <span className="flex items-center gap-1.5 font-bold">
//                 <Clock className="w-4 h-4 text-emerald-600" />
//                 آخر تسجيل دخول للفرع:
//               </span>
//               <span className="font-mono font-bold text-gray-900">
//                 {driver?.returnedAt
//                   ? new Date(driver.returnedAt).toLocaleTimeString("ar-JO", {
//                       hour: "2-digit",
//                       minute: "2-digit",
//                     })
//                   : "الآن"}
//               </span>
//             </div>

//             {/* Live Queue Position Box */}
//             {queuePosition && (
//               <div className="bg-emerald-50 border-2 border-emerald-200 rounded-2xl p-4 text-center space-y-1">
//                 <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider block">
//                   موقعك الحالي في طابور الانطلاق 🛵
//                 </span>
//                 <p className="text-base font-black text-emerald-950">
//                   أنت رقم{" "}
//                   <span className="text-2xl text-emerald-600 font-extrabold mx-1">
//                     #{queuePosition}
//                   </span>{" "}
//                   في الدور من أصل {totalAvailableDrivers || 1} سائقين متاحين
//                 </p>
//               </div>
//             )}
//           </Card>
//         )}

//         {/* Active Orders Switcher Tabs (Shown when driver has multiple orders) */}
//         {activeOrders.length > 1 && (
//           <div className="bg-white rounded-3xl p-3.5 shadow-md border border-gray-200 space-y-2">
//             <div className="flex items-center justify-between px-1">
//               <span className="text-xs font-black text-gray-800 flex items-center gap-1.5">
//                 <Package className="w-4 h-4 text-red-600" />
//                 لديك {activeOrders.length} طلبات مخصصة لك:
//               </span>
//               <span className="text-[10px] text-gray-500 font-bold">
//                 اضغط لاختيار الطلب
//               </span>
//             </div>

//             <div className="flex gap-2 overflow-x-auto pb-1">
//               {activeOrders.map((ord, idx) => {
//                 const isSelected = ord._id === currentActiveOrder?._id;
//                 const isReady = ord.status === "ReadyForPickup";
//                 return (
//                   <button
//                     key={ord._id}
//                     type="button"
//                     onClick={() => setSelectedOrderId(ord._id)}
//                     className={`px-3 py-2 rounded-2xl text-xs font-bold transition-all border flex items-center gap-2 flex-shrink-0 ${
//                       isSelected
//                         ? "bg-red-600 text-white border-red-600 shadow-md scale-102"
//                         : "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100"
//                     }`}
//                   >
//                     <span>طلب #{ord.sequenceNumber || ord._id.slice(-4)}</span>
//                     <span
//                       className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
//                         isSelected
//                           ? "bg-white/20 text-white"
//                           : isReady
//                             ? "bg-amber-100 text-amber-800"
//                             : "bg-blue-100 text-blue-800"
//                       }`}
//                     >
//                       {isReady ? "بانتظار الاستلام" : "قيد التوصيل"}
//                     </span>
//                   </button>
//                 );
//               })}
//             </div>
//           </div>
//         )}

//         {/* ======================================================== */}
//         {/* ACTIVE ORDERS / DELIVERY MANAGEMENT */}
//         {/* ======================================================== */}
//         {hasActiveOrders && (
//           <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-300">
//             {/* IF the selected order is pending pickup from counter */}
//             {isCurrentOrderPendingPickup ? (
//               <>
//                 {/* Alert Banner: status info only, no redundant button */}
//                 <div className="bg-amber-500 text-white rounded-3xl p-4 shadow-lg flex items-center gap-3">
//                   <Package className="w-8 h-8 flex-shrink-0 animate-pulse" />
//                   <div>
//                     <h3 className="font-black text-base">
//                       {pendingPickupOrders.length > 1
//                         ? `لديك ${pendingPickupOrders.length} طلبات بانتظار الاستلام! 📦`
//                         : "طلب جديد بانتظار الاستلام من الكاونتر! 📦"}
//                     </h3>
//                     <p className="text-xs text-amber-100 font-medium">
//                       استلم الوجبات من كاونتر المطبخ ثم اضغط على زر تأكيد
//                       الاستلام
//                     </p>
//                   </div>
//                 </div>

//                 {/* Order Details Card */}
//                 {currentActiveOrder ? (
//                   <Card className="rounded-3xl border border-gray-200 bg-white shadow-md overflow-hidden">
//                     <CardHeader className="bg-gray-50 p-4 border-b border-gray-100 flex flex-row items-center justify-between">
//                       <div>
//                         <p className="text-xs text-gray-500 font-bold">
//                           رقم الطلب
//                         </p>
//                         <h3 className="text-2xl font-black text-red-700">
//                           #
//                           {currentActiveOrder.sequenceNumber ||
//                             currentActiveOrder._id?.slice(-6)}
//                         </h3>
//                       </div>
//                       <Badge className="bg-amber-500 text-white font-bold">
//                         جاهز للاستلام من الكاونتر 📦
//                       </Badge>
//                     </CardHeader>

//                     <CardContent className="p-5 space-y-4 text-sm">
//                       {/* Customer Details */}
//                       <div className="space-y-2 bg-gray-50 p-3.5 rounded-2xl border border-gray-100">
//                         <div className="flex items-center gap-2 font-bold text-gray-900">
//                           <User className="w-4 h-4 text-red-600" />
//                           <span>
//                             {currentActiveOrder.userDetails?.name ||
//                               currentActiveOrder.userId?.name ||
//                               "زبون"}
//                           </span>
//                         </div>
//                         <div className="flex items-center gap-2 text-xs text-gray-600">
//                           <Phone className="w-4 h-4 text-gray-400" />
//                           <a
//                             href={`tel:${currentActiveOrder.userDetails?.phone || currentActiveOrder.userId?.phone}`}
//                             className="font-mono text-red-700 underline font-bold"
//                             dir="ltr"
//                           >
//                             {currentActiveOrder.userDetails?.phone ||
//                               currentActiveOrder.userId?.phone ||
//                               "-"}
//                           </a>
//                         </div>
//                         <div className="flex items-start gap-2 text-xs text-gray-700 pt-1">
//                           <MapPin className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
//                           <span className="font-medium">
//                             {currentActiveOrder.shippingAddress?.name ||
//                               currentActiveOrder.shippingAddress?.area ||
//                               currentActiveOrder.shippingAddress?.details ||
//                               "عنوان الزبون"}
//                             {currentActiveOrder.userDetails?.apartment &&
//                               ` (شقة/طابق: ${currentActiveOrder.userDetails.apartment})`}
//                           </span>
//                         </div>
//                       </div>

//                       {/* Items */}
//                       <div className="space-y-1.5 border-t border-gray-100 pt-3">
//                         <p className="text-xs font-bold text-gray-500">
//                           محتويات الوجبة:
//                         </p>
//                         <div className="space-y-1">
//                           {currentActiveOrder.products?.map((item, idx) => (
//                             <div
//                               key={idx}
//                               className="flex justify-between items-center text-xs bg-gray-50 p-2 rounded-xl"
//                             >
//                               <span className="font-bold text-gray-800">
//                                 {item.quantity}×{" "}
//                                 {item.productId?.name?.ar ||
//                                   item.name?.ar ||
//                                   "وجبة"}
//                               </span>
//                               <span className="text-gray-500 font-mono">
//                                 {item.priceAtPurchase?.toFixed(2)} JOD
//                               </span>
//                             </div>
//                           ))}
//                         </div>
//                       </div>

//                       {/* ONLY ONE Confirmation Button */}
//                       <div className="pt-2">
//                         {pendingPickupOrders.length > 1 ? (
//                           <Button
//                             onClick={() => handleConfirmPickup(null, true)}
//                             disabled={confirmingPickup}
//                             className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-black py-6 rounded-2xl shadow-lg shadow-amber-200 text-base"
//                           >
//                             {confirmingPickup ? (
//                               "جاري التأكيد..."
//                             ) : (
//                               <>
//                                 <Bike className="w-5 h-5 ml-2" />
//                                 تأكيد استلام جميع الطلبات (
//                                 {pendingPickupOrders.length} طلبات) وبدء الرحلة
//                                 🚀
//                               </>
//                             )}
//                           </Button>
//                         ) : (
//                           <Button
//                             onClick={() =>
//                               handleConfirmPickup(currentActiveOrder._id)
//                             }
//                             disabled={confirmingPickup}
//                             className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-black py-6 rounded-2xl shadow-lg shadow-amber-200 text-base"
//                           >
//                             {confirmingPickup ? (
//                               "جاري التأكيد..."
//                             ) : (
//                               <>
//                                 <Bike className="w-5 h-5 ml-2" />
//                                 تأكيد استلام هذا الطلب (#
//                                 {currentActiveOrder.sequenceNumber ||
//                                   currentActiveOrder._id?.slice(-4)}
//                                 ) وبدء التوصيل 🚗
//                               </>
//                             )}
//                           </Button>
//                         )}
//                       </div>
//                     </CardContent>
//                   </Card>
//                 ) : (
//                   <Card className="rounded-3xl border border-gray-200 bg-white p-6 text-center space-y-4">
//                     <Package className="w-12 h-12 text-amber-500 mx-auto animate-bounce" />
//                     <h3 className="font-bold text-gray-800">
//                       تم تعيين طلب جديد لك!
//                     </h3>
//                     <p className="text-xs text-gray-500">
//                       جاري جلب تفاصيل الوجبة من السيرفر...
//                     </p>
//                     <div className="flex gap-2 justify-center">
//                       <Button
//                         onClick={() => fetchDriverStatus(false)}
//                         variant="outline"
//                         className="rounded-xl text-xs font-bold"
//                       >
//                         <RefreshCw className="w-3.5 h-3.5 ml-1.5" />
//                         تحديث الآن
//                       </Button>
//                     </div>
//                   </Card>
//                 )}
//               </>
//             ) : (
//               /* IF the selected order has ALREADY been collected -> In-Transit Delivery & OTP Verification */
//               <>
//                 {/* Status Banner */}
//                 <div className="bg-blue-600 text-white rounded-3xl p-4 shadow-lg flex items-center justify-between">
//                   <div className="flex items-center gap-3">
//                     <Navigation className="w-7 h-7 flex-shrink-0 animate-spin-slow" />
//                     <div>
//                       <h3 className="font-black text-base">
//                         في الطريق إلى الزبون
//                       </h3>
//                       <p className="text-xs text-blue-100">
//                         طلب #
//                         {currentActiveOrder?.sequenceNumber ||
//                           currentActiveOrder?._id?.slice(-6) ||
//                           "الحالي"}
//                         {activeOrders.length > 1 &&
//                           ` (1 من ${activeOrders.length} طلبات)`}
//                       </p>
//                     </div>
//                   </div>
//                   <Badge className="bg-white text-blue-700 font-black">
//                     جاري التوصيل 🚗
//                   </Badge>
//                 </div>

//                 {/* Destination & Contact Card */}
//                 {currentActiveOrder && (
//                   <Card className="rounded-3xl border border-gray-200 bg-white shadow-md p-5 space-y-4">
//                     <div className="space-y-2">
//                       <div className="flex items-center justify-between">
//                         <p className="text-xs font-bold text-gray-400 uppercase tracking-wider">
//                           وجهة التوصيل للطلب #
//                           {currentActiveOrder.sequenceNumber ||
//                             currentActiveOrder._id?.slice(-4)}
//                         </p>
//                         <span className="text-xs font-black text-red-600">
//                           {currentActiveOrder.totalPrice?.toFixed(2)} JOD
//                         </span>
//                       </div>
//                       <div className="flex items-start gap-2 text-sm text-gray-900 font-bold">
//                         <MapPin className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
//                         <span>
//                           {currentActiveOrder.shippingAddress?.name ||
//                             currentActiveOrder.shippingAddress?.area ||
//                             currentActiveOrder.shippingAddress?.details ||
//                             "عنوان الزبون"}
//                           {currentActiveOrder.userDetails?.apartment && (
//                             <span className="block text-xs font-normal text-gray-500 mt-1">
//                               الطابق / الشقة:{" "}
//                               {currentActiveOrder.userDetails.apartment}
//                             </span>
//                           )}
//                         </span>
//                       </div>
//                     </div>

//                     {/* Pre-paid Notice (All orders are 100% pre-paid) */}
//                     <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 flex items-center gap-2.5 text-xs text-emerald-800 font-bold">
//                       <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
//                       <span>
//                         الطلب مدفوع إلكترونياً مسبقاً بالكامل (لا تطلب أي مبالغ
//                         نقدية من الزبون) ✅
//                       </span>
//                     </div>

//                     {/* Call Customer */}
//                     <div className="grid grid-cols-2 gap-3 pt-2 border-t border-gray-100">
//                       <a
//                         href={`tel:${currentActiveOrder.userDetails?.phone || currentActiveOrder.userId?.phone}`}
//                         className="flex items-center justify-center gap-2 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 p-3 rounded-2xl font-bold text-xs border border-emerald-200 transition-colors"
//                       >
//                         <Phone className="w-4 h-4 text-emerald-600" />
//                         اتصال بالزبون
//                       </a>
//                     </div>
//                   </Card>
//                 )}

//                 {/* Hand-off & OTP Verification Box */}
//                 <Card className="rounded-3xl border-2 border-red-500 bg-white shadow-xl overflow-hidden p-6 space-y-5 text-center">
//                   <div className="w-16 h-16 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
//                     <KeyRound className="w-8 h-8" />
//                   </div>

//                   <div>
//                     <h3 className="text-xl font-black text-gray-900">
//                       رمز تأكيد الاستلام (OTP) للطلب #
//                       {currentActiveOrder?.sequenceNumber ||
//                         currentActiveOrder?._id?.slice(-4)}
//                     </h3>
//                     <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
//                       اطلب رمز التحقق المكون من <strong>3 أرقام</strong> من
//                       الزبون عند تسليمه الطلب لإغلاق العملية
//                     </p>
//                   </div>

//                   {/* 3-Digit Input Boxes */}
//                   <div className="flex justify-center gap-3 my-4" dir="ltr">
//                     {[0, 1, 2].map((idx) => (
//                       <input
//                         key={idx}
//                         ref={otpInputRefs[idx]}
//                         type="text"
//                         inputMode="numeric"
//                         maxLength={1}
//                         value={otpDigits[idx]}
//                         onChange={(e) => handleOtpChange(idx, e.target.value)}
//                         onKeyDown={(e) => handleOtpKeyDown(idx, e)}
//                         className="w-16 h-18 text-center text-3xl font-black rounded-2xl border-2 border-gray-300 focus:border-red-600 focus:ring-4 focus:ring-red-100 outline-none transition-all bg-gray-50 font-mono shadow-inner"
//                       />
//                     ))}
//                   </div>

//                   <Button
//                     onClick={() => handleVerifyOtp(false)}
//                     disabled={verifyingOtp || otpDigits.join("").length !== 3}
//                     className="w-full bg-gradient-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800 text-white font-black py-6 rounded-2xl shadow-xl shadow-red-200 text-base"
//                   >
//                     {verifyingOtp ? (
//                       "جاري التحقق..."
//                     ) : (
//                       <>
//                         <ShieldCheck className="w-5 h-5 ml-2" />
//                         تأكيد الرمز وإنهاء التسليم لهذا الطلب ✅
//                       </>
//                     )}
//                   </Button>

//                   {/* Fallback OTP Override: Force Submit if Customer is Unreachable after 5 minutes */}
//                   {canForceSubmit && (
//                     <div className="pt-3 border-t border-dashed border-red-200 mt-2 space-y-2.5">
//                       <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 text-right">
//                         <div className="flex items-center gap-2 text-amber-900 font-bold text-xs mb-1">
//                           <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
//                           <span>
//                             تعذر الوصول إلى الزبون (أكثر من 5 دقائق في الموقع)
//                           </span>
//                         </div>
//                         <p className="text-[11px] text-amber-700 leading-relaxed">
//                           إذا كان هاتف الزبون مغلقاً أو لم يقم بالرد بعد وصولك،
//                           يمكنك إنهاء الطلب قسرياً وإرجاع الوجبة إلى الفرع.
//                         </p>
//                       </div>
//                       <Button
//                         type="button"
//                         onClick={() => handleVerifyOtp(true)}
//                         disabled={verifyingOtp}
//                         variant="outline"
//                         className="w-full border-2 border-red-500 text-red-600 hover:bg-red-50 hover:text-red-700 font-black py-5 rounded-2xl text-xs flex items-center justify-center gap-2 shadow-sm"
//                       >
//                         <AlertTriangle className="w-4 h-4 text-red-600" />
//                         <span>
//                           إغلاق الطلب قسرياً / تعذر الوصول للزبون (Force Submit)
//                         </span>
//                       </Button>
//                     </div>
//                   )}
//                 </Card>
//               </>
//             )}
//           </div>
//         )}

//         {/* ======================================================== */}
//         {/* STATE 4: RETURNING (عائد إلى الفرع - مسح QR) */}
//         {/* ======================================================== */}
//         {driverStatus === "returning" && (
//           <Card className="rounded-3xl border-2 border-purple-400 bg-white shadow-xl overflow-hidden p-6 space-y-6 text-center">
//             <div className="w-20 h-20 rounded-full bg-purple-100 text-purple-600 flex items-center justify-center mx-auto shadow-inner ring-8 ring-purple-50">
//               <Navigation className="w-10 h-10 animate-pulse" />
//             </div>

//             <div>
//               <Badge className="bg-purple-600 text-white px-3 py-1 text-sm font-bold rounded-full mb-2">
//                 في طريق العودة للفرع 🚗
//               </Badge>
//               <h3 className="text-xl font-black text-gray-900">
//                 تسجيل العودة للفرع
//               </h3>
//               <p className="text-xs text-gray-500 max-w-xs mx-auto mt-2 leading-relaxed">
//                 عند وصولك إلى كاونتر الفرع، امسح رمز الـ QR لتسجيل وقت عودتك
//                 وحجز دورك في طابور الانتظار.
//               </p>
//             </div>

//             <div className="space-y-3 pt-2">
//               <Button
//                 onClick={startCamera}
//                 className="w-full bg-gradient-to-r from-purple-600 to-purple-700 hover:from-purple-700 hover:to-purple-800 text-white font-black py-6 rounded-2xl shadow-lg shadow-purple-200 text-base"
//               >
//                 <Camera className="w-5 h-5 ml-2" />
//                 مسح رمز QR الفرع 📷
//               </Button>

//               {/* Quick Check-in Button Fallback (in case camera is broken) */}
//               {/* <Button
//                 variant="outline"
//                 onClick={() => handleQrCheckIn(BRANCH_QR_CODE)}
//                 disabled={checkingInQr}
//                 className="w-full border-purple-200 text-purple-700 hover:bg-purple-50 font-bold rounded-2xl py-3 text-xs"
//               >
//                 <CheckCircle2 className="w-4 h-4 ml-1.5" />
//                 {checkingInQr
//                   ? "جاري تسجيل العودة..."
//                   : "تسجيل عودة سريع بالفرع (بدون كاميرا)"}
//               </Button> */}
//             </div>
//           </Card>
//         )}
//       </div>

//       {/* QR Scanner Modal with Camera and Manual Entry */}
//       <Dialog
//         open={showScannerModal}
//         onOpenChange={(open) => {
//           if (!open) stopCamera();
//           setShowScannerModal(open);
//         }}
//       >
//         <DialogContent
//           className="max-w-md rounded-3xl p-6 text-center"
//           dir={isRtl ? "rtl" : "ltr"}
//         >
//           <DialogHeader>
//             <DialogTitle className="text-xl font-black text-gray-900">
//               مسح رمز QR الفرع
//             </DialogTitle>
//           </DialogHeader>

//           <div className="my-4 space-y-4">
//             <div className="relative w-full aspect-square bg-black rounded-2xl overflow-hidden flex items-center justify-center border-2 border-red-500 shadow-inner">
//               <video
//                 ref={videoRef}
//                 autoPlay
//                 playsInline
//                 className="w-full h-full object-cover"
//               />
//               <div className="absolute inset-0 border-2 border-red-500/50 pointer-events-none rounded-2xl flex items-center justify-center">
//                 <div className="w-48 h-48 border-2 border-dashed border-red-400 rounded-xl animate-pulse" />
//               </div>
//             </div>

//             <p className="text-xs text-gray-500">
//               وجّه الكاميرا نحو الرمز المعلق بكاونتر الفرع
//             </p>

//             {/* One-tap Confirmation Fallback */}
//             <Button
//               onClick={() => handleQrCheckIn(BRANCH_QR_CODE)}
//               disabled={checkingInQr}
//               className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl text-sm"
//             >
//               {checkingInQr
//                 ? "جاري التحقق..."
//                 : "تأكيد مسح رمز الفرع الحالي 📍"}
//             </Button>
//           </div>
//         </DialogContent>
//       </Dialog>
//     </div>
//   );
// }

import { useEffect, useState, useRef } from "react";
import { useUser } from "@/contexts/UserContext";
import { deliveryService } from "@/services/deliveryService";
import { io } from "socket.io-client";
import toast from "react-hot-toast";
import { useTranslation } from "react-i18next";
import {
  Bike,
  Package,
  MapPin,
  Phone,
  User,
  CheckCircle2,
  QrCode,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Clock,
  Navigation,
  KeyRound,
  Camera,
  X,
  Volume2,
  LogOut,
  ChevronDown,
  ChevronUp,
  DollarSign,
  Eye,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const BRANCH_QR_CODE = "shawarmasheesh_branch_1_checkin";

export default function DriverDashboard() {
  const { user, logout } = useUser();
  const { t, i18n } = useTranslation();
  const isRtl = i18n.language === "ar";
  const isAdmin = user?.role === "admin";

  const [loading, setLoading] = useState(true);
  const [driver, setDriver] = useState(null);
  const [currentOrder, setCurrentOrder] = useState(null);
  const [activeOrders, setActiveOrders] = useState([]);
  const [selectedOrderId, setSelectedOrderId] = useState(null);

  // Admin simulation: list of all registered riders
  const [allRiders, setAllRiders] = useState([]);
  const [selectedRiderId, setSelectedRiderId] = useState("");

  // Effective rider ID to query and act upon
  const activeRiderId =
    isAdmin && selectedRiderId ? selectedRiderId : user?._id || user?.id;

  // OTP inputs: 3 separate digits
  const [otpDigits, setOtpDigits] = useState(["", "", ""]);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const otpInputRefs = [useRef(null), useRef(null), useRef(null)];

  // Live queue position
  const [queuePosition, setQueuePosition] = useState(null);
  const [totalAvailableDrivers, setTotalAvailableDrivers] = useState(null);

  // 5-minute timer for OTP Override (Customer Unreachable)
  const [secondsAtDelivery, setSecondsAtDelivery] = useState(0);

  // QR scanner state
  const [showScannerModal, setShowScannerModal] = useState(false);
  const [manualQrInput, setManualQrInput] = useState("");
  const [checkingInQr, setCheckingInQr] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  // My Earnings Today state (4:00 AM business day cutoff, strictly read-only)
  const [earningsData, setEarningsData] = useState(null);
  const [showEarningsList, setShowEarningsList] = useState(false);

  // Fetch driver earnings (today's 4:00 AM business day, read-only)
  const fetchEarnings = async () => {
    if (!user?.token) return;
    try {
      const res = await deliveryService.getMyEarnings(
        user.token,
        isAdmin && activeRiderId ? activeRiderId : null
      );
      if (res?.success) {
        setEarningsData(res.earnings || res);
      }
    } catch (err) {
      console.error("Failed to load driver earnings:", err);
    }
  };

  // Fetch driver's active status and assigned order
  const fetchDriverStatus = async (silent = false) => {
    if (!user?.token) return;
    if (!silent && !driver) setLoading(true);

    try {
      const res = await deliveryService.getMyStatus(
        user.token,
        isAdmin && activeRiderId ? activeRiderId : null,
      );

      if (res?.success) {
        setDriver(res.rider);
        setQueuePosition(res.queuePosition || null);
        setTotalAvailableDrivers(res.totalAvailableDrivers || null);
        const ordersList =
          res.activeOrders || (res.currentOrder ? [res.currentOrder] : []);
        setActiveOrders(ordersList);
        setSelectedOrderId((prev) => {
          if (prev && ordersList.some((o) => o._id === prev)) return prev;
          return ordersList[0]?._id || null;
        });
        setCurrentOrder(res.currentOrder);
      }
    } catch (error) {
      console.error("Failed to load driver status:", error);
    } finally {
      setLoading(false);
    }
  };

  // If user is admin, fetch available fleet to populate simulation selector
  const fetchFleetForAdmin = async () => {
    if (!isAdmin || !user?.token) return;
    try {
      const queueData = await deliveryService.getQueue(user.token);
      if (queueData?.success) {
        const drivers =
          queueData.allDrivers || queueData.availableDrivers || [];
        setAllRiders(drivers);
        // Default to the first rider if nothing selected yet
        if (!selectedRiderId && drivers.length > 0) {
          setSelectedRiderId(drivers[0]._id);
        }
      }
    } catch (err) {
      console.error("Failed to load fleet for admin:", err);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      fetchFleetForAdmin();
    }
  }, [isAdmin, user?.token]);

  useEffect(() => {
    fetchDriverStatus();
    fetchEarnings();
  }, [user?.token, activeRiderId]);

  // Periodic lightweight background sync (every 4 seconds) to guarantee freshness
  useEffect(() => {
    const timer = setInterval(() => {
      fetchDriverStatus(true);
      fetchEarnings();
    }, 4000);
    return () => clearInterval(timer);
  }, [user?.token, activeRiderId]);

  // Socket.IO real-time listener for assignment and status changes
  useEffect(() => {
    const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
    const socket = io(socketUrl, {
      transports: ["websocket", "polling"],
    });

    socket.on("connect", () => {
      console.log("[Driver] Connected to real-time events");
    });

    socket.on("driverAssigned", (data) => {
      const currentTarget = String(activeRiderId || "");
      const eventRider = String(data.riderId || data.rider?._id || "");
      if (!currentTarget || currentTarget === eventRider) {
        const orderNo =
          data.sequenceNumber || data.orderNumber || data.order?.sequenceNumber;
        toast.success(
          orderNo
            ? `تم تعيين الطلب رقم #${orderNo} لك! توجه إلى الكاونتر لاستلامه 🛵`
            : "تم تعيين طلب جديد لك! توجه إلى الكاونتر لاستلامه 🛵",
          {
            duration: 6000,
            icon: "🛵",
          },
        );
        fetchDriverStatus(true);
        fetchEarnings();
      }
    });

    socket.on("driverStatusChanged", (data) => {
      const currentTarget = String(activeRiderId || "");
      const eventRider = String(data.riderId || "");
      if (!currentTarget || currentTarget === eventRider) {
        if (data.driverStatus) {
          setDriver((prev) => ({
            ...(prev || {}),
            driverStatus: data.driverStatus,
            currentOrderId: data.currentOrderId || null,
          }));
          if (
            data.driverStatus === "returning" ||
            data.driverStatus === "available"
          ) {
            setCurrentOrder(null);
          }
          if (data.driverStatus === "on_delivery") {
            toast.success("سلّمك الكاشير الطلب! انطلق للتوصيل 🚗", {
              duration: 5000,
            });
          }
        }
        fetchDriverStatus(true);
        fetchEarnings();
      }
    });

    socket.on("driverAvailable", (data) => {
      const currentTarget = String(activeRiderId || "");
      const eventRider = String(data.riderId || data.rider?._id || "");
      if (!currentTarget || currentTarget === eventRider) {
        fetchDriverStatus(true);
        fetchEarnings();
      }
    });

    socket.on("updatedOrder", (data) => {
      if (currentOrder && String(data._id) === String(currentOrder._id)) {
        fetchDriverStatus(true);
        fetchEarnings();
      }
    });

    socket.on("orderUpdated", (data) => {
      if (currentOrder && String(data._id) === String(currentOrder._id)) {
        fetchDriverStatus(true);
        fetchEarnings();
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [activeRiderId, currentOrder?._id]);

  // Current active order being viewed/actioned
  const currentActiveOrder =
    activeOrders.find((o) => o._id === selectedOrderId) ||
    activeOrders[0] ||
    currentOrder;

  // Delivery timer tracking elapsed seconds since dispatch for OTP override
  useEffect(() => {
    if (
      currentActiveOrder?.status === "Shipped" ||
      driver?.driverStatus === "on_delivery"
    ) {
      const startTime = currentActiveOrder?.shippedAt
        ? new Date(currentActiveOrder.shippedAt).getTime()
        : Date.now();

      const updateTimer = () => {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        setSecondsAtDelivery(Math.max(elapsed, 0));
      };
      updateTimer();
      const interval = setInterval(updateTimer, 1000);
      return () => clearInterval(interval);
    } else {
      setSecondsAtDelivery(0);
    }
  }, [
    currentActiveOrder?._id,
    currentActiveOrder?.status,
    currentActiveOrder?.shippedAt,
    driver?.driverStatus,
  ]);

  const canForceSubmit = secondsAtDelivery >= 300; // 5 minutes (300 seconds)

  // NOTE: Pickup confirmation is now done by the CASHIER from the Dispatch page.
  // The driver only waits at the counter, then the order flips to "Shipped"
  // and the OTP entry screen appears automatically.

  // OTP Input handlers
  const handleOtpChange = (index, value) => {
    if (value && !/^\d+$/.test(value)) return;
    const newDigits = [...otpDigits];
    newDigits[index] = value.slice(-1);
    setOtpDigits(newDigits);

    // Auto-focus next input
    if (value && index < 2) {
      otpInputRefs[index + 1].current?.focus();
    }
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === "Backspace" && !otpDigits[index] && index > 0) {
      otpInputRefs[index - 1].current?.focus();
    }
  };

  // Verify OTP action (supports normal OTP or Force Submit override)
  const handleVerifyOtp = async (forceSubmit = false) => {
    const targetOrderId =
      currentActiveOrder?._id || currentOrder?._id || driver?.currentOrderId;

    const fullOtp = otpDigits.join("");
    if (!forceSubmit && fullOtp.length !== 3) {
      toast.error("يرجى إدخال رمز التحقق المكون من 3 أرقام");
      return;
    }

    if (forceSubmit) {
      const confirmOverride = window.confirm(
        "هل أنت متأكد من تعذر الوصول إلى الزبون وإغلاق الطلب قسرياً؟",
      );
      if (!confirmOverride) return;
    }

    setVerifyingOtp(true);
    try {
      const res = await deliveryService.verifyOtp(
        {
          orderId: targetOrderId,
          otp: forceSubmit ? null : fullOtp,
          forceSubmit: !!forceSubmit,
          overrideReason: "customer_unreachable",
          riderId: isAdmin ? activeRiderId : null,
        },
        user.token,
      );
      if (res?.success) {
        setOtpDigits(["", "", ""]);
        if (
          res.rider?.driverStatus === "returning" ||
          res.rider?.driverStatus === "available"
        ) {
          toast.success(
            forceSubmit
              ? "تم إغلاق الطلب قسرياً (تعذر الوصول للزبون). يرجى العودة للفرع وتسليم الوجبة 👏"
              : "تم تسليم جميع الطلبات بنجاح! شكراً لجهودك، توجه الآن للعودة إلى الفرع 👏",
            { duration: 5000 },
          );
        } else {
          toast.success(
            forceSubmit
              ? "تم إغلاق الطلب استثنائياً! انتقل للطلب التالي 👏"
              : res.message || "تم تسليم الطلب بنجاح! انتقل للطلب التالي 👏",
            { duration: 5000 },
          );
        }
        if (res.rider) {
          setDriver(res.rider);
        }
        fetchDriverStatus(true);
        fetchEarnings();
      }
    } catch (error) {
      console.error("Verify OTP error:", error);
      toast.error(error.response?.data?.message || "رمز التحقق غير صحيح");
    } finally {
      setVerifyingOtp(false);
    }
  };

  // QR Check-in action
  const handleQrCheckIn = async (codeToUse = null) => {
    const code = codeToUse || manualQrInput.trim() || BRANCH_QR_CODE;
    setCheckingInQr(true);
    try {
      const res = await deliveryService.qrCheckIn(
        code,
        user.token,
        isAdmin ? activeRiderId : null,
      );
      if (res?.success) {
        toast.success(
          "تم تسجيل العودة للفرع بنجاح! أنت الآن في طابور الانتظار 🟢",
        );
        setShowScannerModal(false);
        stopCamera();
        fetchDriverStatus(true);
        fetchEarnings();
      }
    } catch (error) {
      console.error("QR check-in error:", error);
      toast.error(error.response?.data?.message || "رمز QR غير صحيح");
    } finally {
      setCheckingInQr(false);
    }
  };

  // Start device camera for QR scanner modal
  const startCamera = async () => {
    setShowScannerModal(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      console.warn("Camera access failed or denied:", err);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  if (loading && !driver) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 border-4 border-red-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-gray-600 font-bold">جاري تحميل بيانات السائق...</p>
        </div>
      </div>
    );
  }

  const handleDashboardLogout = async () => {
    if (
      window.confirm(
        "هل أنت متأكد من رغبتك في تسجيل الخروج؟ ستتحول حالتك إلى غير متاح حتى تسجل الدخول وتمسح رمز الـ QR.",
      )
    ) {
      try {
        await deliveryService.riderLogout(
          user?.token,
          isAdmin ? activeRiderId : null,
        );
      } catch (err) {
        console.warn("Rider logout error:", err);
      }
      logout();
    }
  };

  const driverStatus = driver?.driverStatus || "unavailable";

  const pendingPickupOrders = activeOrders.filter(
    (o) => o.status === "ReadyForPickup",
  );
  const isCurrentOrderPendingPickup =
    currentActiveOrder?.status === "ReadyForPickup" ||
    (!currentActiveOrder && driverStatus === "assigned");

  const hasActiveOrders =
    activeOrders.length > 0 ||
    driverStatus === "assigned" ||
    driverStatus === "on_delivery";

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className="min-h-screen bg-gray-100 py-6 px-4 sm:px-6 max-w-lg mx-auto pb-16"
    >
      <div className="space-y-4">
        {/* Admin Preview Mode Switcher */}
        {isAdmin && (
          <div className="bg-gradient-to-r from-indigo-900 to-indigo-800 text-white rounded-3xl p-4 shadow-lg border border-indigo-700/50 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-indigo-300" />
                <span className="text-xs font-black uppercase tracking-wider text-indigo-200">
                  وضع معاينة المشرف (Admin Preview)
                </span>
              </div>
              <Badge className="bg-indigo-600 text-white text-[10px] px-2 py-0.5">
                تجربة كاملة
              </Badge>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-indigo-200 font-bold">
                اختر السائق المراد معاينة شاشته وتجربة خطواته:
              </label>
              <select
                value={selectedRiderId}
                onChange={(e) => {
                  setSelectedRiderId(e.target.value);
                }}
                className="w-full bg-white text-gray-900 font-bold text-xs p-2.5 rounded-xl border border-indigo-300 shadow-inner focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                {allRiders.length === 0 ? (
                  <option value={user?._id || user?.id}>
                    {user?.name || user?.username} (حسابك الإداري)
                  </option>
                ) : (
                  allRiders.map((r) => {
                    let statusAr = "غير متاح 🔴";
                    if (r.driverStatus === "available")
                      statusAr = "متاح بالفرع 🟢";
                    if (r.driverStatus === "assigned")
                      statusAr = "معين له طلب 📦";
                    if (r.driverStatus === "on_delivery")
                      statusAr = "قيد التوصيل 🚗";
                    if (r.driverStatus === "returning")
                      statusAr = "عائد للفرع 🛵";

                    return (
                      <option key={r._id} value={r._id}>
                        {r.name || r.username} ({statusAr} -{" "}
                        {r.phone || "بدون هاتف"})
                      </option>
                    );
                  })
                )}
              </select>
            </div>
          </div>
        )}

        {/* Driver Header Card */}
        <div className="bg-gradient-to-r from-red-700 via-red-600 to-red-800 rounded-3xl p-5 text-white shadow-xl flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white border border-white/30 shadow-inner">
              <Bike className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs text-red-200 font-medium">سائق التوصيل</p>
              <h2 className="text-lg font-black tracking-tight">
                {driver?.name || driver?.username || user?.username}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(driverStatus === "unavailable" ||
              driverStatus === "returning") && (
              <Button
                size="sm"
                onClick={startCamera}
                className="bg-white/20 hover:bg-white/30 text-white border border-white/30 rounded-xl h-9 text-xs font-bold px-3 shadow-sm flex items-center gap-1.5"
              >
                <Camera className="w-4 h-4" />
                <span>مسح QR 📷</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => fetchDriverStatus(false)}
              className="text-white hover:bg-white/20 rounded-xl h-9 w-9 p-0"
              title="تحديث الحالة"
            >
              <RefreshCw className="w-4 h-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDashboardLogout}
              className="text-red-200 hover:text-white hover:bg-white/20 rounded-xl h-9 w-9 p-0"
              title="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* ======================================================== */}
        {/* أرباحي اليوم Panel (Read-only, 4:00 AM cutoff) */}
        {/* ======================================================== */}
        {(() => {
          const defaultEarnings = {
            completedOrderCount: 0,
            totalEarnedToday: 0,
            paidToday: 0,
            unpaidToday: 0,
            settlementState: "NONE",
            priorUnpaidAmount: 0,
            todayOrders: [],
          };
          const currentEarnings = earningsData || defaultEarnings;

          return (
            <div className="bg-white rounded-3xl border border-emerald-200/80 shadow-md p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center font-bold">
                    <DollarSign className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-black text-gray-900">
                        أرباحي اليوم
                      </h3>
                      <span className="text-[11px] font-semibold text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                        دورة 4:00 ص
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 font-medium">
                      ملخص أرباح وحصص التوصيل لليوم التشغيلي الحالي
                    </p>
                  </div>
                </div>

                {/* Settlement Status Badge */}
                {currentEarnings.settlementState === "SETTLED" ? (
                  <Badge className="bg-emerald-100 hover:bg-emerald-100 text-emerald-800 border-emerald-300 font-black px-3 py-1 rounded-full text-xs">
                    تم الصرف بالكامل 🟢
                  </Badge>
                ) : currentEarnings.settlementState === "PARTIAL" ? (
                  <Badge className="bg-amber-100 hover:bg-amber-100 text-amber-800 border-amber-300 font-black px-3 py-1 rounded-full text-xs">
                    مستحق جزئياً 🟠
                  </Badge>
                ) : currentEarnings.settlementState === "UNPAID" ? (
                  <Badge className="bg-rose-100 hover:bg-rose-100 text-rose-800 border-rose-300 font-black px-3 py-1 rounded-full text-xs">
                    بانتظار الصرف 🔴
                  </Badge>
                ) : null}
              </div>

              {/* Prior Unpaid Banner (if prior unpaid balances exist) */}
              {currentEarnings.priorUnpaidAmount > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 flex items-center gap-3 text-amber-900">
                  <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
                  <div className="text-xs sm:text-sm">
                    <span>رصيد سابق مستحق: </span>
                    <span className="font-black text-amber-950">
                      {(currentEarnings.priorUnpaidAmount || 0).toFixed(2)} JOD
                    </span>
                    <span className="text-amber-700 text-xs block sm:inline sm:mr-2">
                      (طلبات من أيام سابقة بانتظار صرف الإدارة)
                    </span>
                  </div>
                </div>
              )}

              {/* 3-KPI Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-gray-50/80 rounded-2xl p-4 border border-gray-100 flex flex-col justify-between">
                  <span className="text-xs font-bold text-gray-500">
                    الطلبات المسلمة اليوم
                  </span>
                  <span className="text-2xl font-black text-gray-800 mt-1">
                    {currentEarnings.completedOrderCount || 0}
                  </span>
                </div>

                <div className="bg-gray-50/80 rounded-2xl p-4 border border-gray-100 flex flex-col justify-between">
                  <span className="text-xs font-bold text-gray-500">
                    إجمالي أرباح اليوم
                  </span>
                  <span className="text-2xl font-black text-emerald-600 mt-1">
                    {(currentEarnings.totalEarnedToday || 0).toFixed(2)}{" "}
                    <span className="text-sm font-bold text-gray-500">JOD</span>
                  </span>
                </div>

                <div className="bg-emerald-50/90 rounded-2xl p-4 border border-emerald-200/90 shadow-sm flex flex-col justify-between">
                  <span className="text-xs font-bold text-emerald-800">
                    المستحق للصرف الآن
                  </span>
                  <span className="text-2xl font-black text-emerald-700 mt-1">
                    {(currentEarnings.unpaidToday || 0).toFixed(2)}{" "}
                    <span className="text-sm font-bold text-emerald-600">JOD</span>
                  </span>
                </div>
              </div>

              {/* Expandable Order List Toggle */}
              {currentEarnings.todayOrders && currentEarnings.todayOrders.length > 0 ? (
                <div className="pt-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowEarningsList((prev) => !prev)}
                    className="w-full text-xs font-bold text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-xl py-2 flex items-center justify-center gap-1.5 border border-dashed border-gray-200"
                  >
                    <span>
                      {showEarningsList
                        ? "إخفاء تفاصيل طلبات اليوم"
                        : `عرض تفاصيل طلبات اليوم المسلمة (${currentEarnings.todayOrders.length})`}
                    </span>
                    {showEarningsList ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </Button>

                  {showEarningsList && (
                    <div className="mt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
                      {currentEarnings.todayOrders.map((ord) => (
                        <div
                          key={ord._id}
                          className="bg-gray-50/70 border border-gray-100 hover:border-gray-200 rounded-2xl p-3 flex items-center justify-between transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-xl bg-white border border-gray-200 flex items-center justify-center font-black text-xs text-gray-700">
                              #{ord.orderNumber}
                            </div>
                            <div>
                              <div className="text-xs font-semibold text-gray-500">
                                {ord.submittedAt
                                  ? new Date(ord.submittedAt).toLocaleTimeString(
                                      "ar-JO",
                                      {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      },
                                    )
                                  : "-"}
                              </div>
                              <div className="text-xs text-gray-500 mt-0.5">
                                أجرة التوصيل:{" "}
                                <span className="font-semibold text-gray-700">
                                  {(ord.deliveryFee || 0).toFixed(2)} JOD
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="text-left rtl:text-right">
                              <span className="text-[11px] text-gray-400 block">
                                حصتك
                              </span>
                              <span className="text-sm font-black text-emerald-600">
                                {(ord.driverShareAmount || 0).toFixed(2)} JOD
                              </span>
                            </div>

                            <Badge
                              className={`text-[11px] font-bold rounded-lg px-2 py-0.5 ${
                                ord.payoutStatus === "PAID"
                                  ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                                  : "bg-rose-100 text-rose-800 hover:bg-rose-100"
                              }`}
                            >
                              {ord.payoutStatus === "PAID"
                                ? "تم الصرف ✓"
                                : "مستحق"}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-center text-xs text-gray-400 pt-1">
                  لم يتم تسليم أي طلبات في دورة اليوم التشغيلية بعد
                </p>
              )}
            </div>
          );
        })()}

        {/* ======================================================== */}
        {/* STATE 0: UNAVAILABLE (غير متاح - يجب مسح QR للبدء) */}
        {/* ======================================================== */}
        {driverStatus === "unavailable" && (
          <Card className="rounded-3xl border-2 border-red-300 bg-white shadow-lg overflow-hidden text-center p-6 space-y-5">
            <div className="w-20 h-20 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto shadow-inner ring-8 ring-red-50">
              <QrCode className="w-10 h-10 text-red-600" />
            </div>

            <div>
              <Badge className="bg-red-600 text-white px-3 py-1 text-sm font-bold rounded-full mb-2">
                غير متاح - خارج الخدمة 🔴
              </Badge>
              <h3 className="text-xl font-black text-gray-900">
                تسجيل الحضور وبدء الوردية 🛵
              </h3>
              <p className="text-xs text-gray-500 mt-1 max-w-xs mx-auto leading-relaxed">
                أنت حالياً غير متاح لاستقبال الطلبات. يجب مسح باركود الـ QR
                الخاص بالفرع لبدء ورديتك والدخول في طابور الانتظار.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <Button
                onClick={startCamera}
                className="w-full bg-gradient-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800 text-white rounded-2xl h-12 font-black text-base shadow-lg shadow-red-600/30 flex items-center justify-center gap-2"
              >
                <Camera className="w-5 h-5" />
                <span>فتح الكاميرا لمسح باركود الفرع (QR)</span>
              </Button>

              {/* <Button
                variant="outline"
                onClick={() => handleQrCheckIn(BRANCH_QR_CODE)}
                disabled={checkingInQr}
                className="w-full border-red-200 text-red-700 hover:bg-red-50 rounded-2xl h-11 text-xs font-bold flex items-center justify-center gap-2"
              > */}
                {checkingInQr ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-red-700" />
                ) : (
                  <>
                    {/* <CheckCircle2 className="w-4 h-4 text-red-600" /> */}
                    {/* <span>تسجيل وصول يدوي سريع (بدون كاميرا)</span> */}
                  </>
                )}
              {/* </Button> */}
            </div>
          </Card>
        )}

        {/* ======================================================== */}
        {/* STATE 1: AVAILABLE (متاح بالفرع - في قائمة الانتظار) */}
        {/* ======================================================== */}
        {driverStatus === "available" && (
          <Card className="rounded-3xl border-2 border-emerald-400 bg-white shadow-lg overflow-hidden text-center p-6 space-y-5">
            <div className="w-20 h-20 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-inner ring-8 ring-emerald-50">
              <CheckCircle2 className="w-10 h-10 animate-bounce" />
            </div>

            <div>
              <Badge className="bg-emerald-600 text-white px-3 py-1 text-sm font-bold rounded-full mb-2">
                أنت متاح بالفرع 🟢
              </Badge>
              <h3 className="text-xl font-black text-gray-900">
                في قائمة انتظار الطلبات
              </h3>
              <p className="text-xs text-gray-500 max-w-xs mx-auto mt-2 leading-relaxed">
                يرجى البقاء في استراحة الفرع. عند قيام الكاونتر بتعيين طلب جديد
                لك، سيصلك إشعار برقم الطلب وتظهر تفاصيله هنا فوراً.
              </p>
            </div>

            <div className="bg-gray-50 rounded-2xl p-4 border border-gray-100 flex items-center justify-between text-xs text-gray-600">
              <span className="flex items-center gap-1.5 font-bold">
                <Clock className="w-4 h-4 text-emerald-600" />
                آخر تسجيل دخول للفرع:
              </span>
              <span className="font-mono font-bold text-gray-900">
                {driver?.returnedAt
                  ? new Date(driver.returnedAt).toLocaleTimeString("ar-JO", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "الآن"}
              </span>
            </div>

            {/* Live Queue Position Box */}
            {queuePosition && (
              <div className="bg-emerald-50 border-2 border-emerald-200 rounded-2xl p-4 text-center space-y-1">
                <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider block">
                  موقعك الحالي في طابور الانطلاق 🛵
                </span>
                <p className="text-base font-black text-emerald-950">
                  أنت رقم{" "}
                  <span className="text-2xl text-emerald-600 font-extrabold mx-1">
                    #{queuePosition}
                  </span>{" "}
                  في الدور من أصل {totalAvailableDrivers || 1} سائقين متاحين
                </p>
              </div>
            )}
          </Card>
        )}

        {/* Active Orders Switcher Tabs (Shown when driver has multiple orders) */}
        {activeOrders.length > 1 && (
          <div className="bg-white rounded-3xl p-3.5 shadow-md border border-gray-200 space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-black text-gray-800 flex items-center gap-1.5">
                <Package className="w-4 h-4 text-red-600" />
                لديك {activeOrders.length} طلبات مخصصة لك:
              </span>
              <span className="text-[10px] text-gray-500 font-bold">
                اضغط لاختيار الطلب
              </span>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {activeOrders.map((ord, idx) => {
                const isSelected = ord._id === currentActiveOrder?._id;
                const isReady = ord.status === "ReadyForPickup";
                return (
                  <button
                    key={ord._id}
                    type="button"
                    onClick={() => setSelectedOrderId(ord._id)}
                    className={`px-3 py-2 rounded-2xl text-xs font-bold transition-all border flex items-center gap-2 flex-shrink-0 ${
                      isSelected
                        ? "bg-red-600 text-white border-red-600 shadow-md scale-102"
                        : "bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    <span>طلب #{ord.sequenceNumber || ord._id.slice(-4)}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        isSelected
                          ? "bg-white/20 text-white"
                          : isReady
                            ? "bg-amber-100 text-amber-800"
                            : "bg-blue-100 text-blue-800"
                      }`}
                    >
                      {isReady ? "بانتظار الاستلام" : "قيد التوصيل"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* ACTIVE ORDERS / DELIVERY MANAGEMENT */}
        {/* ======================================================== */}
        {hasActiveOrders && (
          <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-300">
            {/* IF the selected order is pending pickup from counter */}
            {isCurrentOrderPendingPickup ? (
              <>
                {/* Alert Banner: status info only */}
                <div className="bg-amber-500 text-white rounded-3xl p-4 shadow-lg flex items-center gap-3">
                  <Package className="w-8 h-8 flex-shrink-0 animate-pulse" />
                  <div>
                    <h3 className="font-black text-base">
                      {pendingPickupOrders.length > 1
                        ? `تم تعيين ${pendingPickupOrders.length} طلبات لك! 📦`
                        : currentActiveOrder
                          ? `تم تعيين الطلب رقم #${
                              currentActiveOrder.sequenceNumber ||
                              currentActiveOrder._id?.slice(-4)
                            } لك! 📦`
                          : "تم تعيين طلب جديد لك! 📦"}
                    </h3>
                    <p className="text-xs text-amber-100 font-medium">
                      توجه إلى الكاونتر لاستلام الوجبات من الكاشير
                    </p>
                  </div>
                </div>

                {/* Order Details Card */}
                {currentActiveOrder ? (
                  <Card className="rounded-3xl border border-gray-200 bg-white shadow-md overflow-hidden">
                    <CardHeader className="bg-gray-50 p-4 border-b border-gray-100 flex flex-row items-center justify-between">
                      <div>
                        <p className="text-xs text-gray-500 font-bold">
                          رقم الطلب
                        </p>
                        <h3 className="text-2xl font-black text-red-700">
                          #
                          {currentActiveOrder.sequenceNumber ||
                            currentActiveOrder._id?.slice(-6)}
                        </h3>
                      </div>
                      <Badge className="bg-amber-500 text-white font-bold">
                        بانتظار تسليم الكاشير 📦
                      </Badge>
                    </CardHeader>

                    <CardContent className="p-5 space-y-4 text-sm">
                      {/* Customer Details */}
                      <div className="space-y-2 bg-gray-50 p-3.5 rounded-2xl border border-gray-100">
                        <div className="flex items-center gap-2 font-bold text-gray-900">
                          <User className="w-4 h-4 text-red-600" />
                          <span>
                            {currentActiveOrder.userDetails?.name ||
                              currentActiveOrder.userId?.name ||
                              "زبون"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-gray-600">
                          <Phone className="w-4 h-4 text-gray-400" />
                          <a
                            href={`tel:${currentActiveOrder.userDetails?.phone || currentActiveOrder.userId?.phone}`}
                            className="font-mono text-red-700 underline font-bold"
                            dir="ltr"
                          >
                            {currentActiveOrder.userDetails?.phone ||
                              currentActiveOrder.userId?.phone ||
                              "-"}
                          </a>
                        </div>
                        <div className="flex items-start gap-2 text-xs text-gray-700 pt-1">
                          <MapPin className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                          <span className="font-medium">
                            {currentActiveOrder.shippingAddress?.name ||
                              currentActiveOrder.shippingAddress?.area ||
                              currentActiveOrder.shippingAddress?.details ||
                              "عنوان الزبون"}
                            {currentActiveOrder.userDetails?.apartment &&
                              ` (شقة/طابق: ${currentActiveOrder.userDetails.apartment})`}
                          </span>
                        </div>
                      </div>

                      {/* Items */}
                      <div className="space-y-1.5 border-t border-gray-100 pt-3">
                        <p className="text-xs font-bold text-gray-500">
                          محتويات الوجبة:
                        </p>
                        <div className="space-y-1">
                          {currentActiveOrder.products?.map((item, idx) => (
                            <div
                              key={idx}
                              className="flex justify-between items-center text-xs bg-gray-50 p-2 rounded-xl"
                            >
                              <span className="font-bold text-gray-800">
                                {item.quantity}×{" "}
                                {item.productId?.name?.ar ||
                                  item.name?.ar ||
                                  "وجبة"}
                              </span>
                              <span className="text-gray-500 font-mono">
                                {item.priceAtPurchase?.toFixed(2)} JOD
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* السائق لا يؤكد الاستلام: الكاشير هو من يسلّم الطلب من صفحة الإرسال */}
                      <div className="pt-2">
                        <div className="w-full bg-amber-50 border-2 border-dashed border-amber-300 text-amber-900 rounded-2xl p-4 text-center space-y-1">
                          <Clock className="w-6 h-6 text-amber-600 mx-auto animate-pulse" />
                          <p className="font-black text-sm">
                            توجه للكاونتر لاستلام الطلب
                          </p>
                          <p className="text-xs text-amber-800 font-medium">
                            عندما يسلّمك الكاشير الطلب ستظهر لك شاشة إدخال رمز
                            التحقق (OTP) تلقائياً.
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="rounded-3xl border border-gray-200 bg-white p-6 text-center space-y-4">
                    <Package className="w-12 h-12 text-amber-500 mx-auto animate-bounce" />
                    <h3 className="font-bold text-gray-800">
                      تم تعيين طلب جديد لك!
                    </h3>
                    <p className="text-xs text-gray-500">
                      جاري جلب تفاصيل الوجبة من السيرفر...
                    </p>
                    <div className="flex gap-2 justify-center">
                      <Button
                        onClick={() => fetchDriverStatus(false)}
                        variant="outline"
                        className="rounded-xl text-xs font-bold"
                      >
                        <RefreshCw className="w-3.5 h-3.5 ml-1.5" />
                        تحديث الآن
                      </Button>
                    </div>
                  </Card>
                )}
              </>
            ) : (
              /* IF the selected order has ALREADY been handed over by the cashier -> In-Transit Delivery & OTP Verification */
              <>
                {/* Status Banner */}
                <div className="bg-blue-600 text-white rounded-3xl p-4 shadow-lg flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Navigation className="w-7 h-7 flex-shrink-0 animate-spin-slow" />
                    <div>
                      <h3 className="font-black text-base">
                        في الطريق إلى الزبون
                      </h3>
                      <p className="text-xs text-blue-100">
                        طلب #
                        {currentActiveOrder?.sequenceNumber ||
                          currentActiveOrder?._id?.slice(-6) ||
                          "الحالي"}
                        {activeOrders.length > 1 &&
                          ` (1 من ${activeOrders.length} طلبات)`}
                      </p>
                    </div>
                  </div>
                  <Badge className="bg-white text-blue-700 font-black">
                    جاري التوصيل 🚗
                  </Badge>
                </div>

                {/* Destination & Contact Card */}
                {currentActiveOrder && (
                  <Card className="rounded-3xl border border-gray-200 bg-white shadow-md p-5 space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                          وجهة التوصيل للطلب #
                          {currentActiveOrder.sequenceNumber ||
                            currentActiveOrder._id?.slice(-4)}
                        </p>
                        <span className="text-xs font-black text-red-600">
                          {currentActiveOrder.totalPrice?.toFixed(2)} JOD
                        </span>
                      </div>
                      <div className="flex items-start gap-2 text-sm text-gray-900 font-bold">
                        <MapPin className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                        <span>
                          {currentActiveOrder.shippingAddress?.name ||
                            currentActiveOrder.shippingAddress?.area ||
                            currentActiveOrder.shippingAddress?.details ||
                            "عنوان الزبون"}
                          {currentActiveOrder.userDetails?.apartment && (
                            <span className="block text-xs font-normal text-gray-500 mt-1">
                              الطابق / الشقة:{" "}
                              {currentActiveOrder.userDetails.apartment}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Pre-paid Notice (All orders are 100% pre-paid) */}
                    <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 flex items-center gap-2.5 text-xs text-emerald-800 font-bold">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                      <span>
                        الطلب مدفوع إلكترونياً مسبقاً بالكامل (لا تطلب أي مبالغ
                        نقدية من الزبون) ✅
                      </span>
                    </div>

                    {/* Call Customer */}
                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-gray-100">
                      <a
                        href={`tel:${currentActiveOrder.userDetails?.phone || currentActiveOrder.userId?.phone}`}
                        className="flex items-center justify-center gap-2 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 p-3 rounded-2xl font-bold text-xs border border-emerald-200 transition-colors"
                      >
                        <Phone className="w-4 h-4 text-emerald-600" />
                        اتصال بالزبون
                      </a>
                    </div>
                  </Card>
                )}

                {/* Hand-off & OTP Verification Box */}
                <Card className="rounded-3xl border-2 border-red-500 bg-white shadow-xl overflow-hidden p-6 space-y-5 text-center">
                  <div className="w-16 h-16 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
                    <KeyRound className="w-8 h-8" />
                  </div>

                  <div>
                    <h3 className="text-xl font-black text-gray-900">
                      رمز تأكيد الاستلام (OTP) للطلب #
                      {currentActiveOrder?.sequenceNumber ||
                        currentActiveOrder?._id?.slice(-4)}
                    </h3>
                    <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">
                      اطلب رمز التحقق المكون من <strong>3 أرقام</strong> من
                      الزبون عند تسليمه الطلب لإغلاق العملية
                    </p>
                  </div>

                  {/* 3-Digit Input Boxes */}
                  <div className="flex justify-center gap-3 my-4" dir="ltr">
                    {[0, 1, 2].map((idx) => (
                      <input
                        key={idx}
                        ref={otpInputRefs[idx]}
                        type="text"
                        inputMode="numeric"
                        maxLength={1}
                        value={otpDigits[idx]}
                        onChange={(e) => handleOtpChange(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        className="w-16 h-18 text-center text-3xl font-black rounded-2xl border-2 border-gray-300 focus:border-red-600 focus:ring-4 focus:ring-red-100 outline-none transition-all bg-gray-50 font-mono shadow-inner"
                      />
                    ))}
                  </div>

                  <Button
                    onClick={() => handleVerifyOtp(false)}
                    disabled={verifyingOtp || otpDigits.join("").length !== 3}
                    className="w-full bg-gradient-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800 text-white font-black py-6 rounded-2xl shadow-xl shadow-red-200 text-base"
                  >
                    {verifyingOtp ? (
                      "جاري التحقق..."
                    ) : (
                      <>
                        <ShieldCheck className="w-5 h-5 ml-2" />
                        تأكيد الرمز وإنهاء التسليم لهذا الطلب ✅
                      </>
                    )}
                  </Button>

                  {/* Fallback OTP Override: Force Submit if Customer is Unreachable after 5 minutes */}
                  {canForceSubmit && (
                    <div className="pt-3 border-t border-dashed border-red-200 mt-2 space-y-2.5">
                      <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 text-right">
                        <div className="flex items-center gap-2 text-amber-900 font-bold text-xs mb-1">
                          <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                          <span>
                            تعذر الوصول إلى الزبون (أكثر من 5 دقائق في الموقع)
                          </span>
                        </div>
                        <p className="text-[11px] text-amber-700 leading-relaxed">
                          إذا كان هاتف الزبون مغلقاً أو لم يقم بالرد بعد وصولك،
                          يمكنك إنهاء الطلب قسرياً وإرجاع الوجبة إلى الفرع.
                        </p>
                      </div>
                      <Button
                        type="button"
                        onClick={() => handleVerifyOtp(true)}
                        disabled={verifyingOtp}
                        variant="outline"
                        className="w-full border-2 border-red-500 text-red-600 hover:bg-red-50 hover:text-red-700 font-black py-5 rounded-2xl text-xs flex items-center justify-center gap-2 shadow-sm"
                      >
                        <AlertTriangle className="w-4 h-4 text-red-600" />
                        <span>
                          إغلاق الطلب قسرياً / تعذر الوصول للزبون (Force Submit)
                        </span>
                      </Button>
                    </div>
                  )}
                </Card>
              </>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* STATE 4: RETURNING (عائد إلى الفرع - مسح QR) */}
        {/* ======================================================== */}
        {driverStatus === "returning" && (
          <Card className="rounded-3xl border-2 border-purple-400 bg-white shadow-xl overflow-hidden p-6 space-y-6 text-center">
            <div className="w-20 h-20 rounded-full bg-purple-100 text-purple-600 flex items-center justify-center mx-auto shadow-inner ring-8 ring-purple-50">
              <Navigation className="w-10 h-10 animate-pulse" />
            </div>

            <div>
              <Badge className="bg-purple-600 text-white px-3 py-1 text-sm font-bold rounded-full mb-2">
                في طريق العودة للفرع 🚗
              </Badge>
              <h3 className="text-xl font-black text-gray-900">
                تسجيل العودة للفرع
              </h3>
              <p className="text-xs text-gray-500 max-w-xs mx-auto mt-2 leading-relaxed">
                عند وصولك إلى كاونتر الفرع، امسح رمز الـ QR لتسجيل وقت عودتك
                وحجز دورك في طابور الانتظار.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <Button
                onClick={startCamera}
                className="w-full bg-gradient-to-r from-purple-600 to-purple-700 hover:from-purple-700 hover:to-purple-800 text-white font-black py-6 rounded-2xl shadow-lg shadow-purple-200 text-base"
              >
                <Camera className="w-5 h-5 ml-2" />
                مسح رمز QR الفرع 📷
              </Button>
            </div>
          </Card>
        )}
      </div>

      {/* QR Scanner Modal with Camera and Manual Entry */}
      <Dialog
        open={showScannerModal}
        onOpenChange={(open) => {
          if (!open) stopCamera();
          setShowScannerModal(open);
        }}
      >
        <DialogContent
          className="max-w-md rounded-3xl p-6 text-center"
          dir={isRtl ? "rtl" : "ltr"}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-black text-gray-900">
              مسح رمز QR الفرع
            </DialogTitle>
          </DialogHeader>

          <div className="my-4 space-y-4">
            <div className="relative w-full aspect-square bg-black rounded-2xl overflow-hidden flex items-center justify-center border-2 border-red-500 shadow-inner">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 border-2 border-red-500/50 pointer-events-none rounded-2xl flex items-center justify-center">
                <div className="w-48 h-48 border-2 border-dashed border-red-400 rounded-xl animate-pulse" />
              </div>
            </div>

            <p className="text-xs text-gray-500">
              وجّه الكاميرا نحو الرمز المعلق بكاونتر الفرع
            </p>

            {/* One-tap Confirmation Fallback */}
            <Button
              onClick={() => handleQrCheckIn(BRANCH_QR_CODE)}
              disabled={checkingInQr}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3.5 rounded-xl text-sm"
            >
              {checkingInQr
                ? "جاري التحقق..."
                : "تأكيد مسح رمز الفرع الحالي 📍"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}