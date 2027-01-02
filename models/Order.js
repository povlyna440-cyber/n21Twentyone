const mongoose = require("mongoose");

const orderSchema = new mongoose.Schema(

  {

    name: {
      type: String,
      required: true
    },

    phone: {
      type: String,
      required: true
    },

    address: {
      type: String,
      required: true
    },

    note: {
      type: String,
      default: ""
    },

    deliverySchedule: {
      type: String,
      default: ""
    },

    paymentMethod: {
      type: String,
      default: ""
    },

    paymentStatus: {
      type: String,
      default: "pending"
    },

    paymentNoticeSubmittedAt: {
      type: Date,
      default: null
    },

    telegramNotifiedAt: {
      type: Date,
      default: null
    },

    checkoutRequestId: {
      type: String,
      default: ""
    },

    telegramUserId: {
      type: String,
      default: "",
      index: true
    },

    cart: {
      type: Array,
      default: []
    },

    total: {
      type: Number,
      default: 0
    },

    slip: {
      type: String,
      default: ""
    },

    status: {
      type: String,
      default: "pending"
    }

  },

  {
    timestamps: true
  }

);

module.exports =
  mongoose.model("Order", orderSchema);