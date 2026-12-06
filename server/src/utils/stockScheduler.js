const cron = require("node-cron");
const Product = require("../models/products");

// ============================================
// ✏️ إعدادات الجدولة
// ============================================
const SCHEDULES = [
  {
    label: "فطور شيش",
    categoryId: "6b0497c79aee7d350cc2c552",
    from: "09:00", // يفتح الساعة 9 الصبح
    to: "12:00",   // يسكّر الساعة 12 الظهر
  },
];
// ============================================

const TZ = "Asia/Amman";

const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

// الوقت الحالي بتوقيت عمّان (مستقل عن توقيت السيرفر)
const nowInMinutes = () => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour").value) % 24;
  const m = Number(parts.find((p) => p.type === "minute").value);
  return h * 60 + m;
};

const isWithinWindow = (current, from, to) =>
  from <= to
    ? current >= from && current < to
    : current >= from || current < to;

// آخر حالة طبّقناها لكل صنف (عشان نغيّر فقط لحظة الانتقال)
const lastState = {};

async function applyState(schedule, shouldBeInStock, io) {
  const products = await Product.find({
    category: schedule.categoryId,
    inStock: { $ne: shouldBeInStock },
  }).select("_id");

  if (products.length === 0) return;

  await Product.updateMany(
    { _id: { $in: products.map((p) => p._id) } },
    { $set: { inStock: shouldBeInStock } },
  );

  products.forEach((p) =>
    io.emit("product:stockUpdated", {
      productId: p._id,
      inStock: shouldBeInStock,
    }),
  );

  console.log(
    `[stockScheduler] ${schedule.label} -> ${shouldBeInStock ? "IN" : "OUT"} (${products.length} منتج)`,
  );
}

function startStockScheduler(io) {
  const tick = async () => {
    const current = nowInMinutes();

    for (const s of SCHEDULES) {
      try {
        const shouldBeInStock = isWithinWindow(
          current,
          toMinutes(s.from),
          toMinutes(s.to),
        );

        // نطبّق فقط إذا تغيرت الحالة (أو أول تشغيل للسيرفر)
        if (lastState[s.categoryId] !== shouldBeInStock) {
          await applyState(s, shouldBeInStock, io);
          lastState[s.categoryId] = shouldBeInStock;
        }
      } catch (err) {
        console.error("[stockScheduler] error:", err);
      }
    }
  };

  tick(); // مرة عند تشغيل السيرفر
  cron.schedule("* * * * *", tick, { timezone: TZ });

  console.log("[stockScheduler] started");
}

module.exports = { startStockScheduler };