const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Driver = require("../models/Driver");
const AppError = require("../utils/AppError");
const { signToken } = require("../utils/jwt");

function makeCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function publicUser(user) {
  const safe = user.toObject ? user.toObject() : { ...user };
  delete safe.password;
  delete safe.otpCode;
  delete safe.resetCode;
  delete safe.__v;
  return safe;
}

async function register(req, res, next) {
  try {
    const fullName = String(req.body.fullName || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const { password } = req.body;
    const existing = await User.findOne({ email });
    if (existing) {
      throw new AppError("Email already registered", 400);
    }
    const hash = await bcrypt.hash(password, 12);
    const otpCode = makeCode();
    const user = await User.create({
      fullName,
      email,
      password: hash,
      role: "user",
      otpCode,
      otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      notifications: [{ title: "Welcome", body: "Your Drive Me Crazy account is ready." }],
    });
    const token = signToken({
      sub: user._id.toString(),
      role: user.role,
    });
    res.status(201).json({
      message: "Registered successfully",
      token,
      otpCode,
      user: user.toJSON(),
    });
  } catch (e) {
    next(e);
  }
}

async function login(req, res, next) {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const { password } = req.body;
    const { userType = 'user' } = req.body;
    
    let user = null;
    let driver = null;
    let tokenPayload = {};
    
    if (userType === 'driver') {
      driver = await Driver.findOne({ email }).select("+password");
      if (!driver) {
        throw new AppError("Invalid email or password", 401);
      }
      const ok = await bcrypt.compare(password, driver.password);
      if (!ok) {
        throw new AppError("Invalid email or password", 401);
      }
      tokenPayload = {
        sub: driver._id.toString(),
        type: 'driver',
      };
      const token = signToken(tokenPayload);
      const safe = driver.toJSON();
      res.json({
        message: "Driver login successful",
        token,
        driver: safe,
      });
    } else {
      user = await User.findOne({ email }).select("+password");
      if (!user) {
        throw new AppError("Invalid email or password", 401);
      }
      if (user.blocked) {
        throw new AppError("This account is blocked. Contact support.", 403);
      }
      const ok = await bcrypt.compare(password, user.password);
      if (!ok) {
        throw new AppError("Invalid email or password", 401);
      }
      tokenPayload = {
        sub: user._id.toString(),
        role: user.role,
        type: 'user',
      };
      const token = signToken(tokenPayload);
      const safe = user.toObject();
      delete safe.password;
      res.json({
        message: "Login successful",
        token,
        user: safe,
      });
    }
  } catch (e) {
    next(e);
  }
}

async function me(req, res) {
  if (req.userType === 'driver') {
    res.json({
      id: req.driver._id,
      email: req.driver.email,
      fullName: req.driver.fullName,
      phone: req.driver.phone,
      vehicleNumber: req.driver.vehicleNumber,
      vehicleModel: req.driver.vehicleModel,
      status: req.driver.status,
      rating: req.driver.rating,
      totalRides: req.driver.totalRides,
      earnings: req.driver.earnings,
      userType: 'driver',
    });
  } else {
    res.json({
      id: req.user._id,
      email: req.user.email,
      fullName: req.user.fullName,
      role: req.user.role,
      userType: 'user',
    });
  }
}

async function updateProfile(req, res, next) {
  try {
    const model = req.userType === "driver" ? Driver : User;
    const account = await model.findById(req.userType === "driver" ? req.driver._id : req.user._id);
    if (!account) throw new AppError("Profile not found", 404);
    ["fullName", "phone", "avatarUrl"].forEach((field) => {
      if (req.body[field] !== undefined) account[field] = String(req.body[field]).trim();
    });
    await account.save();
    res.json({ message: "Profile updated", profile: publicUser(account) });
  } catch (e) {
    next(e);
  }
}

async function sendOtp(req, res, next) {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const user = await User.findOne({ email }).select("+otpCode");
    if (!user) throw new AppError("Account not found", 404);
    user.otpCode = makeCode();
    user.otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();
    res.json({ message: "OTP sent", otpCode: user.otpCode });
  } catch (e) {
    next(e);
  }
}

async function verifyOtp(req, res, next) {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const code = String(req.body.code || "").trim();
    const user = await User.findOne({ email }).select("+otpCode");
    if (!user || !user.otpCode || user.otpCode !== code || user.otpExpiresAt < new Date()) {
      throw new AppError("Invalid or expired OTP", 400);
    }
    user.isOtpVerified = true;
    user.otpCode = undefined;
    user.otpExpiresAt = undefined;
    await user.save();
    res.json({ message: "OTP verified", user: publicUser(user) });
  } catch (e) {
    next(e);
  }
}

async function forgotPassword(req, res, next) {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const user = await User.findOne({ email }).select("+resetCode");
    if (!user) throw new AppError("Account not found", 404);
    user.resetCode = makeCode();
    user.resetExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();
    res.json({ message: "Password reset code sent", resetCode: user.resetCode });
  } catch (e) {
    next(e);
  }
}

async function resetPassword(req, res, next) {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const code = String(req.body.code || "").trim();
    const password = String(req.body.password || "");
    const user = await User.findOne({ email }).select("+resetCode +password");
    if (!user || user.resetCode !== code || user.resetExpiresAt < new Date()) {
      throw new AppError("Invalid or expired reset code", 400);
    }
    if (password.length < 6) throw new AppError("Password must be at least 6 characters", 400);
    user.password = await bcrypt.hash(password, 12);
    user.resetCode = undefined;
    user.resetExpiresAt = undefined;
    await user.save();
    res.json({ message: "Password updated" });
  } catch (e) {
    next(e);
  }
}

async function socialLogin(req, res, next) {
  try {
    const provider = ["google", "facebook"].includes(req.body.provider) ? req.body.provider : "google";
    const email = String(req.body.email || "").trim().toLowerCase();
    const fullName = String(req.body.fullName || provider + " user").trim();
    if (!email) throw new AppError("Email is required", 400);
    let user = await User.findOne({ email });
    if (!user) {
      user = await User.create({
        fullName,
        email,
        password: await bcrypt.hash(makeCode(), 12),
        socialProvider: provider,
        isOtpVerified: true,
      });
    }
    const token = signToken({ sub: user._id.toString(), role: user.role, type: "user" });
    res.json({ message: `${provider} login successful`, token, user: publicUser(user) });
  } catch (e) {
    next(e);
  }
}

async function notifications(req, res, next) {
  try {
    const account = req.userType === "driver" ? req.driver : req.user;
    res.json(account.notifications || []);
  } catch (e) {
    next(e);
  }
}

module.exports = {
  register,
  login,
  me,
  updateProfile,
  sendOtp,
  verifyOtp,
  forgotPassword,
  resetPassword,
  socialLogin,
  notifications,
};
