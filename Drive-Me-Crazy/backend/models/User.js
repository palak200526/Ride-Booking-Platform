const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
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
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
    phone: { type: String, trim: true, default: "" },
    avatarUrl: { type: String, trim: true, default: "" },
    isOtpVerified: { type: Boolean, default: false },
    otpCode: { type: String, select: false },
    otpExpiresAt: Date,
    resetCode: { type: String, select: false },
    resetExpiresAt: Date,
    socialProvider: {
      type: String,
      enum: ["local", "google", "facebook"],
      default: "local",
    },
    walletBalance: { type: Number, default: 500 },
    walletTransactions: [
      {
        type: { type: String, enum: ["credit", "debit"], required: true },
        amount: { type: Number, required: true },
        description: { type: String, trim: true },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    blocked: { type: Boolean, default: false },
    reports: [
      {
        reason: { type: String, trim: true },
        createdAt: { type: Date, default: Date.now },
      },
    ],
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

userSchema.pre("save", function (next) {
  if (this.fullName) {
    this.fullName = this.fullName
      .split(" ")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(" ");
  }
  next();
});

userSchema.methods.toJSON = function () {
  const o = this.toObject();
  delete o.password;
  delete o.__v;
  return o;
};

module.exports = mongoose.model("User", userSchema);
