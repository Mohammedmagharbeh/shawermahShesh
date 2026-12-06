const dotenv = require("dotenv");
dotenv.config(); // MUST be first — before any module that reads process.env
const cors = require('cors'); // أضف هذا السطر
const express = require('express'); // هذا السطر هو الذي يحل المشكلة
const orderRoutes = require("./routes/orderRoutes");
const userroutes = require("./routes/userroutes");
const adminroutes = require("./routes/adminroutes");
const cartRoutes = require("./routes/cartRoutes");
const locationsRoute = require("./routes/locationsRoute");
const montypay = require("./routes/montypay");
const bodyParser = require('body-parser'); // أضف هذا السطر
const additions = require("./routes/additions");
const slideRoutes = require("./routes/slideRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
 const db = require("./config/db");
const connectDB = require("./config/db");
const http = require("http");
const { Server } = require("socket.io");
const jobRoutes = require("./routes/jobRoutes");
const applicationRoutes = require("./routes/applicationRoutes");
const zainCash = require("./routes/zainCash");
const orangeMoneyRoutes = require("./routes/orangeMoney");
const promoCodeRoutes = require("./routes/promoCodeRoutes");
const pushRoutes = require("./routes/push");
const deliveryRoutes = require("./routes/deliveryRoutes");
const { startIshbekPoller } = require("./utils/ishbekPoller");
const { startStockScheduler } = require("./utils/stockScheduler"); // ✅ جديد

// const notifications = require("./routes/notifications");

// const emailRoutes = require("./routes/emailRoutes");

const app = express();
app.use(cors());
app.use(bodyParser.json({ limit: "50mb" }));
app.use(bodyParser.urlencoded({ extended: true, limit: "50mb" }));

connectDB();

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST", "PUT", "DELETE"] }, // to-do
});

io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);
  socket.on("disconnect", () => console.log("Client disconnected:", socket.id));
});

app.set("io", io);

startIshbekPoller(io);
startStockScheduler(io); // ✅ جديد

// Register routes

app.use("/api", userroutes);
app.use("/api/admin", adminroutes);
app.use("/api/order", orderRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/locations", locationsRoute);
app.use("/api/montypay", montypay);

app.use("/api/additions", additions);
app.use("/api/slides", slideRoutes);
app.use("/api/categories", categoryRoutes);
// app.use("/api/email", emailRoutes);
app.use("/api/jobs", jobRoutes);
app.use("/api/apply", applicationRoutes);
app.use("/api/zaincash", zainCash);
app.use("/api/orange", orangeMoneyRoutes);
app.use("/api/promo-codes", promoCodeRoutes);
app.use("/api/delivery", deliveryRoutes);
app.use("/api/push", require("./routes/push"));
module.exports = server;