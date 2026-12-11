const express = require("express");
const router = express.Router();
const validateJWT = require("../middlewares/validateJWT");
const requireRole = require("../middlewares/requireRole");

const {
  getDeliverySettings,
  updateDeliverySettings,
  getDeliveryQueue,
  assignOrderToDriver,
  unassignOrder,
  completePickupOrder,
  confirmPickup,
  verifyDeliveryOtp,
  qrCheckIn,
  manualCheckIn,
  getMyDriverStatus,
  getDriverAnalytics,
  riderLogout,
  createDriverPayout,
  getDriverPayouts,
  voidDriverPayout,
  getMyEarnings,
} = require("../controller/deliveryController");

// ==========================================
// Delivery Settings Routes
// (Read: authenticated staff/riders; Write: ADMIN ONLY)
// ==========================================
router.get("/settings", validateJWT, getDeliverySettings);
router.put(
  "/settings",
  validateJWT,
  requireRole("admin"),
  updateDeliverySettings
);

// ==========================================
// Staff Delivery & Dispatch Routes
// (admin, employee, cashier)
// ==========================================

// 1. Get ready-for-pickup delivery orders & available drivers (FIFO)
router.get(
  "/queue",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  getDeliveryQueue
);

// 2. Assign order to an available driver
router.post(
  "/assign",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  assignOrderToDriver
);

// 2.1 Unassign order from driver and revert to ready
router.post(
  "/unassign/:orderId",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  unassignOrder
);

// 2.2 Complete branch pickup order at counter
router.post(
  "/complete-pickup/:orderId",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  completePickupOrder
);

// 6. Manual check-in override for a driver
router.post(
  "/manual-checkin/:riderId",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  manualCheckIn
);

// 8. Driver Analytics & KPI statistics
router.get(
  "/driver-stats",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  getDriverAnalytics
);

// 9. Driver Payout Settlement: Create payout receipt (admin, employee, cashier)
router.post(
  "/driver-payouts",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  createDriverPayout
);

// 10. Driver Payout History: Get payouts for a driver (admin, employee, cashier)
router.get(
  "/driver-payouts/:driverId",
  validateJWT,
  requireRole("admin", "employee", "cashier"),
  getDriverPayouts
);

// 11. Void Driver Payout: Admin only voiding with reason
router.post(
  "/driver-payouts/:payoutId/void",
  validateJWT,
  requireRole("admin"),
  voidDriverPayout
);

// ==========================================
// Rider / Driver Mobile Workflow Routes
// (rider, admin)
// ==========================================

// 12. Driver: Fetch my earnings for current 4:00 AM business day
router.get(
  "/my-earnings",
  validateJWT,
  requireRole("rider", "admin"),
  getMyEarnings
);

// 7. Get rider's own status and current assigned order
router.get(
  "/my-status",
  validateJWT,
  requireRole("rider", "admin"),
  getMyDriverStatus
);

// 3. Confirm physical pickup from branch (Order -> Shipped, Driver -> on_delivery, generates OTP)
// Allowed for rider (self) as well as dispatch staff (admin, employee, cashier) handing over to driver
router.post(
  "/confirm-pickup",
  validateJWT,
  requireRole("rider", "admin", "employee", "cashier"),
  confirmPickup
);

// 4. Verify customer delivery OTP (Order -> Delivered/Submitted, Driver -> returning)
router.post(
  "/verify-otp",
  validateJWT,
  requireRole("rider", "admin"),
  verifyDeliveryOtp
);

// 5. Scan branch QR code upon return (Driver -> available, records returnedAt)
router.post(
  "/qr-checkin",
  validateJWT,
  requireRole("rider", "admin"),
  qrCheckIn
);

// 5.1 Rider Logout (Driver -> unavailable, reverts assigned order to queue)
router.post(
  "/rider-logout",
  validateJWT,
  requireRole("rider", "admin"),
  riderLogout
);

module.exports = router;
