const mongoose = require("mongoose");

const locationSchema = new mongoose.Schema({
  address: {
    type: String,
    required: true,
    trim: true,
  },
  coordinates: {
    type: {
      type: String,
      enum: ["Point"],
      default: "Point",
    },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator(v) {
          return (
            Array.isArray(v) &&
            v.length === 2 &&
            v[0] >= -180 &&
            v[0] <= 180 &&
            v[1] >= -90 &&
            v[1] <= 90
          );
        },
        message: "Coordinates must be [lng, lat]",
      },
    },
  },
});

const rideSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    driverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Driver",
      default: null,
      index: true,
    },
    pickupLocation: {
      type: locationSchema,
      required: true,
    },
    dropoffLocation: {
      type: locationSchema,
      required: true,
    },
    distanceKm: { type: Number, required: true },
    durationMin: { type: Number, required: true },
    fare: { type: Number, required: true },
    subtotal: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    couponCode: { type: String, trim: true, default: "" },
    surgeMultiplier: { type: Number, default: 1 },
    rideType: {
      type: String,
      enum: ["bike", "mini", "sedan", "suv", "standard", "premium", "shared"],
      default: "mini",
    },
    paymentMethod: {
      type: String,
      enum: ["cash", "upi", "card", "wallet"],
      default: "cash",
    },
    paymentStatus: {
      type: String,
      enum: ["pending", "paid", "failed", "refunded"],
      default: "pending",
    },
    paymentId: { type: String, trim: true, default: "" },
    scheduledFor: Date,
    etaMin: { type: Number, default: 0 },
    route: [
      {
        lat: Number,
        lng: Number,
      },
    ],
    status: {
      type: String,
      enum: ["scheduled", "searching", "pending", "accepted", "rejected", "confirmed", "arrived", "in_progress", "completed", "cancelled"],
      default: "searching",
      index: true,
    },
    simulatedDriverName: { type: String, trim: true },
    confirmedAt: Date,
    arrivedAt: Date,
    startedAt: Date,
    completedAt: Date,
    cancelledAt: Date,
    ratings: {
      userToDriver: {
        rating: { type: Number, min: 1, max: 5 },
        feedback: { type: String, trim: true },
        createdAt: Date,
      },
      driverToUser: {
        rating: { type: Number, min: 1, max: 5 },
        feedback: { type: String, trim: true },
        createdAt: Date,
      },
    },
  },
  { timestamps: true }
);

rideSchema.index({ status: 1, createdAt: -1 });
rideSchema.index({ "pickupLocation.coordinates": "2dsphere" });

rideSchema.methods.toJSON = function () {
  const o = this.toObject();
  delete o.__v;
  return o;
};

module.exports = mongoose.model("Ride", rideSchema);
