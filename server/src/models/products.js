const mongoose = require("mongoose");
const { KITCHEN_PRINTERS } = require("../constants");

const productSchema = new mongoose.Schema(
  {
    name: {
      ar: { type: String, required: true },
      en: { type: String, required: true },
    },

    image: { type: String, default: "" },

    category: {
      type: mongoose.Schema.Types.ObjectId,
      index: true,
      ref: "Category",
      required: true,
    },

    description: {
      ar: { type: String, required: true, trim: true },
      en: { type: String, required: true, trim: true },
    },

    isSpicy: { type: Boolean, default: false },

    basePrice: { type: Number, required: true, min: 0 },
    hasTypeChoices: { type: Boolean, default: false },
    hasProteinChoices: { type: Boolean, default: false },

    prices: { type: mongoose.Schema.Types.Mixed, default: {} },
    discount: { type: Number, default: 0, min: 0, max: 100 },

    additions: [
      {
        name: {
          ar: { type: String, required: true, trim: true },
          en: { type: String, required: true, trim: true },
        },
        price: { type: Number, required: true, min: 0 },
      },
    ],
    additionsSelectionType: { type: String, enum: ["radio", "checkbox"] },
    
    additionCategories: [
      {
        name: {
          ar: { type: String, required: true, trim: true },
          en: { type: String, required: true, trim: true },
        },
        selectionType: { type: String, enum: ["radio", "checkbox"], default: "checkbox" },
        items: [
          {
            name: {
              ar: { type: String, required: true, trim: true },
              en: { type: String, required: true, trim: true },
            },
            price: { type: Number, required: true, min: 0 },
          }
        ]
      }
    ],
    
    inStock: { type: Boolean, default: true },
    position: { type: Number, default: 0 },
    printer: {
      type: String,
      enum: [...KITCHEN_PRINTERS, null],
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Product", productSchema);
