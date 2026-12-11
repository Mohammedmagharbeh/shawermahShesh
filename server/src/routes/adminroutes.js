const express = require("express");
const routes = express.Router();
require("dotenv").config();

const {
  postEat,
  updatedfood,
  deletefood,
  reorderProducts,
  updateProductPrinter,
  updateUserRole,
  addUser,
} = require("../controller/admincontroller");
const validateJWT = require("../middlewares/validateJWT");
const requireRole = require("../middlewares/requireRole");

routes.post("/postfood", validateJWT, requireRole("admin"), postEat);
routes.put(
  "/updatefood/:id",
  validateJWT,
  requireRole("admin", "employee"),
  updatedfood,
);
routes.put(
  "/updatefood-printer/:id",
  validateJWT,
  requireRole("admin"),
  updateProductPrinter,
);
routes.delete("/deletefood/:id", validateJWT, requireRole("admin"), deletefood);
routes.put("/reorder", validateJWT, requireRole("admin"), reorderProducts);

// user management
routes.put("/user/:id", validateJWT, requireRole("admin"), updateUserRole);

routes.post("/user/add", validateJWT, requireRole("admin"), addUser);

module.exports = routes;
