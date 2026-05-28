const mongoose = require("mongoose");

const driverSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, "Please enter a valid email"],
    },
    password: {
      type: String,
      required: true,
      minlength: 6,
      select: false,
    },
    vehicleNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true,
    },
    vehicleModel: {
      type: String,
      required: true,
      trim: true,
    },
    vehicleColor: {
      type: String,
      required: true,
      trim: true,
    },
    vehicleType: {
      type: String,
      enum: ["bike", "mini", "sedan", "suv"],
      default: "mini",
    },
    licenseNumber: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    documents: {
      drivingLicense: { type: String, trim: true, default: "" },
      vehicleRc: { type: String, trim: true, default: "" },
      insurance: { type: String, trim: true, default: "" },
    },
    documentStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    blocked: { type: Boolean, default: false },
    reports: [
      {
        reason: { type: String, trim: true },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    currentLocation: {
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
    status: {
      type: String,
      enum: ["available", "busy", "offline"],
      default: "offline",
      index: true,
    },
    rating: {
      type: Number,
      default: 5.0,
      min: 0,
      max: 5,
    },
    totalRides: {
      type: Number,
      default: 0,
    },
    earnings: {
      type: Number,
      default: 0,
    },
    notifications: [
      {
        title: { type: String, trim: true },
        body: { type: String, trim: true },
        read: { type: Boolean, default: false },
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

// Index for geospatial queries
driverSchema.index({ currentLocation: "2dsphere" });
// Index for finding available drivers
driverSchema.index({ status: 1, currentLocation: "2dsphere" });

// Pre-save middleware to format name
driverSchema.pre("save", function (next) {
  if (this.fullName) {
    this.fullName = this.fullName
      .split(" ")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(" ");
  }
  next();
});

// Hide sensitive fields in JSON
driverSchema.methods.toJSON = function () {
  const o = this.toObject();
  delete o.password;
  delete o.__v;
  return o;
};

module.exports = mongoose.model("Driver", driverSchema);
