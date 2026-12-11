// product Constants
const CATEGORIES = [
  { en: "Burgers", ar: "برجر" },
  { en: "Snacks", ar: " سناكات" },
  { en: "Drinks", ar: "مشروبات" },
  { en: "Shawarma", ar: "شاورما" },
  { en: "Box", ar: "بوكس" },
  { en: " Sheesh Dishes", ar: " أطباق شيش" },
  { en: "Kids", ar: "أطفال" },
  { en: "Sides", ar: "جانبية" },
];

// Order Constants
const ORDER_STATUSES = Object.freeze([
  "Processing",
  "Confirmed",
  "Shipped",
  "OutForDelivery",
  "ReadyForPickup",
  "Delivered",
  "Submitted",
  "Cancelled",
]);
const PAYMENT_METHODS = Object.freeze(["cash", "card", "cliq", "orange_money",]);
const PAYMENT_STATUSES = Object.freeze(["unpaid", "paid"]);

const USER_ROLES = Object.freeze(["user", "employee", "admin", "hr", "rider", "cashier"]);

// Driver Statuses & Branch QR
const DRIVER_STATUSES = Object.freeze([
  "unavailable",
  "available",
  "assigned",
  "on_delivery",
  "returning",
]);

const BRANCH_QR_CODE = "shawarmasheesh_branch_1_checkin";

// Kitchen thermal printers & default routing
const KITCHEN_PRINTERS = Object.freeze(["shawermah", "burger", "snack", "cafe"]);

const PRODUCT_PRINTER_OVERRIDES = Object.freeze({
  "69d8f37b0d197335a04b3fc5": "shawermah", // فتة شيش
  "69d8e8860d197335a04b3f52": "snack",     // سناك بوكس
});

const CATEGORY_PRINTER_MAPPING = Object.freeze({
  snack: [
    "69d8e98d0d197335a04b3f61", // سناكات
    "6a4556bb1d418c5cf3980821", // مأكولات بحرية
    "69d8f3530d197335a04b3fc2", // اطباق شيش (باستثناء فتة شيش)
  ],
  burger: [
    "69d8ede10d197335a04b3f95", // برجر لحم
    "69d8f0530d197335a04b3faa", // برجر دجاج
    "69d8f3e20d197335a04b3fce", // وجبات الأطفال
    "69d8e83f0d197335a04b3f4f", // وجبات جماعية (باستثناء سناك بوكس)
  ],
  cafe: ["6a4fb60b6774757996012c41"], // كافية وحلويات شيش
});

/**
 * Resolves the default kitchen printer for a product based on the current rules
 * (product-specific overrides -> category mapping -> shawermah default).
 */
function getDefaultPrinterForProduct(productId, categoryId) {
  const prodId = productId ? String(productId) : null;
  if (prodId && PRODUCT_PRINTER_OVERRIDES[prodId]) {
    return PRODUCT_PRINTER_OVERRIDES[prodId];
  }

  const catId = categoryId ? String(categoryId) : null;
  if (catId) {
    if (CATEGORY_PRINTER_MAPPING.snack.includes(catId)) return "snack";
    if (CATEGORY_PRINTER_MAPPING.burger.includes(catId)) return "burger";
    if (CATEGORY_PRINTER_MAPPING.cafe.includes(catId)) return "cafe";
  }

  return "shawermah";
}

module.exports = {
  CATEGORIES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  USER_ROLES,
  DRIVER_STATUSES,
  BRANCH_QR_CODE,
  KITCHEN_PRINTERS,
  PRODUCT_PRINTER_OVERRIDES,
  CATEGORY_PRINTER_MAPPING,
  getDefaultPrinterForProduct,
};
