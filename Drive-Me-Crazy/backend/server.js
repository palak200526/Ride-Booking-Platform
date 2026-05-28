require("dotenv").config();

process.env.JWT_SECRET = process.env.JWT_SECRET || "drive-me-crazy-local-secret";

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const { createServer } = require("http");
const { Server } = require("socket.io");
const bcrypt = require("bcryptjs");

const { signToken, verifyTokenString } = require("./utils/jwt");
const {
  haversineKm,
  pseudoCoordsFromString,
  surgeMultiplierAt,
  computeFare,
  fareBreakdown,
} = require("./utils/fare");

const app = express();
const httpServer = createServer(app);
const PORT = Number(process.env.PORT || 5001);
const useMemoryStore =
  process.env.DEMO_MODE === "true" || !process.env.MONGO_URI;

const corsOptions = {
  origin: process.env.CLIENT_ORIGIN
    ? process.env.CLIENT_ORIGIN.split(",").map((s) => s.trim())
    : true,
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MAX || 1000),
  })
);

const io = new Server(httpServer, { cors: corsOptions });

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("No token"));
    const decoded = verifyTokenString(token);
    socket.userId = decoded.sub || decoded.id;
    next();
  } catch {
    next(new Error("Socket authentication failed"));
  }
});

io.on("connection", (socket) => {
  socket.join(`user:${socket.userId}`);
});

app.set("io", io);

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function publicUser(user) {
  if (!user) return null;
  const { password, ...safe } = user;
  return safe;
}

function requiredString(value) {
  return String(value || "").trim();
}

function normalizeEmail(email) {
  return requiredString(email).toLowerCase();
}

function makeEstimate(pickupAddress, dropoffAddress) {
  const p = pseudoCoordsFromString(pickupAddress, 1);
  const d = pseudoCoordsFromString(dropoffAddress, 2);
  const distanceKm = Math.max(1, haversineKm(p.lat, p.lng, d.lat, d.lng));
  const durationMin = Math.max(5, Math.round((distanceKm / 28) * 60));
  const surgeMultiplier = surgeMultiplierAt();
  const pricing = fareBreakdown(distanceKm, durationMin, surgeMultiplier, arguments[2], arguments[3]);

  return {
    pickupLat: p.lat,
    pickupLng: p.lng,
    dropLat: d.lat,
    dropLng: d.lng,
    distanceKm: Math.round(distanceKm * 100) / 100,
    durationMin,
    surgeMultiplier,
    ...pricing,
  };
}

function createMemoryStore() {
  return {
    users: [],
    drivers: [],
    rides: [],
    seq: 1,
    id(prefix) {
      const id = `${prefix}_${String(this.seq).padStart(5, "0")}`;
      this.seq += 1;
      return id;
    },
  };
}

const store = createMemoryStore();

async function seedMemoryStore() {
  const userPassword = await bcrypt.hash("password123", 10);
  const driverPassword = await bcrypt.hash("driver123", 10);

  store.users.push(
    {
      _id: store.id("usr"),
      fullName: "Demo Rider",
      email: "rider@example.com",
      password: userPassword,
      role: "user",
      phone: "9999999999",
      isOtpVerified: true,
      walletBalance: 500,
      walletTransactions: [],
      notifications: [],
      blocked: false,
      createdAt: new Date().toISOString(),
    },
    {
      _id: store.id("adm"),
      fullName: "Demo Admin",
      email: "admin@example.com",
      password: userPassword,
      role: "admin",
      phone: "9999999998",
      isOtpVerified: true,
      walletBalance: 0,
      walletTransactions: [],
      notifications: [],
      blocked: false,
      createdAt: new Date().toISOString(),
    }
  );

  [
    ["Aarav Sharma", "KA 05 MC 1422", "Hyundai Aura", "White"],
    ["Maya Rao", "KA 03 DC 8821", "Tata Nexon EV", "Blue"],
    ["Kabir Khan", "KA 01 CM 7710", "Maruti Dzire", "Silver"],
  ].forEach(([fullName, vehicleNumber, vehicleModel, vehicleColor], index) => {
    const coords = pseudoCoordsFromString(vehicleNumber, 20 + index);
    store.drivers.push({
      _id: store.id("drv"),
      fullName,
      email: `driver${index + 1}@example.com`,
      password: driverPassword,
      phone: `98765432${10 + index}`,
      vehicleNumber,
      vehicleModel,
      vehicleColor,
      vehicleType: index === 0 ? "mini" : index === 1 ? "suv" : "sedan",
      licenseNumber: `DL-DEMO-${index + 1}`,
      documents: { drivingLicense: "demo-license.pdf", vehicleRc: "demo-rc.pdf", insurance: "demo-insurance.pdf" },
      documentStatus: "approved",
      currentLocation: { type: "Point", coordinates: [coords.lng, coords.lat] },
      status: "available",
      rating: 4.7 + index * 0.1,
      totalRides: 18 + index * 7,
      earnings: 3200 + index * 1250,
      notifications: [],
      blocked: false,
      createdAt: new Date().toISOString(),
    });
  });
}

function authRequired(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Please log in first" });
    }
    const decoded = verifyTokenString(header.slice(7));
    const id = decoded.sub || decoded.id;
    if (decoded.type === "driver") {
      const driver = store.drivers.find((d) => d._id === id);
      if (!driver) return res.status(401).json({ message: "Driver not found" });
      req.driver = driver;
      req.userType = "driver";
    } else {
      const user = store.users.find((u) => u._id === id);
      if (!user) return res.status(401).json({ message: "User not found" });
      req.user = user;
      req.userType = "user";
    }
    req.auth = decoded;
    next();
  } catch {
    res.status(401).json({ message: "Invalid or expired login" });
  }
}

function riderOnly(req, res, next) {
  if (req.userType !== "user") {
    return res.status(403).json({ message: "Passenger account required" });
  }
  next();
}

function driverOnly(req, res, next) {
  if (req.userType !== "driver") {
    return res.status(403).json({ message: "Driver account required" });
  }
  next();
}

function adminOnly(req, res, next) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ message: "Admin access only" });
  }
  next();
}

function activeRideForUser(userId) {
  return store.rides.find(
    (ride) =>
      ride.userId === userId &&
      ["scheduled", "searching", "pending", "accepted", "confirmed", "arrived", "in_progress"].includes(ride.status)
  );
}

function assignDriverToRide(ride) {
  const driver =
    store.drivers.find((d) => d.status === "available") || store.drivers[0];
  if (!driver || !["searching", "pending"].includes(ride.status)) return;

  driver.status = "busy";
  driver.currentLocation = ride.pickupLocation.coordinates;
  ride.status = "confirmed";
  ride.driverId = driver._id;
  ride.driver = publicUser(driver);
  ride.simulatedDriverName = driver.fullName;
  ride.confirmedAt = new Date().toISOString();
  const user = store.users.find((item) => item._id === ride.userId);
  if (user) user.notifications.unshift({ title: "Driver assigned", body: `${driver.fullName} is on the way. ETA ${ride.etaMin || 4} min.`, read: false, createdAt: new Date().toISOString() });
  io.to(`user:${ride.userId}`).emit("rideUpdate", ride);

  setTimeout(() => {
    if (ride.status !== "confirmed") return;
    ride.status = "completed";
    ride.completedAt = new Date().toISOString();
    driver.status = "available";
    driver.currentLocation = ride.dropoffLocation.coordinates;
    driver.totalRides += 1;
    driver.earnings = Math.round((driver.earnings + ride.fare) * 100) / 100;
    io.to(`user:${ride.userId}`).emit("rideUpdate", ride);
  }, Number(process.env.RIDE_COMPLETE_MS || 15000));
}

function mountMemoryApi() {
  app.get("/", (req, res) => {
    res.json({
      message: "Drive-Me-Crazy API",
      version: "3.0.0",
      mode: "local-demo",
      demoAccounts: {
        rider: "rider@example.com / password123",
        driver: "driver1@example.com / driver123",
        admin: "admin@example.com / password123",
      },
    });
  });

  app.post(
    "/api/auth/signup",
    asyncHandler(async (req, res) => {
      const fullName = requiredString(req.body.fullName);
      const email = normalizeEmail(req.body.email);
      const password = String(req.body.password || "");

      if (fullName.length < 2) {
        return res.status(400).json({ message: "Full name is required" });
      }
      if (!/^\S+@\S+\.\S+$/.test(email)) {
        return res.status(400).json({ message: "Valid email is required" });
      }
      if (password.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters" });
      }
      if (store.users.some((u) => u.email === email)) {
        return res.status(400).json({ message: "Email already registered" });
      }

      const user = {
        _id: store.id("usr"),
        fullName,
        email,
        password: await bcrypt.hash(password, 10),
        role: "user",
        phone: requiredString(req.body.phone),
        isOtpVerified: false,
        otpCode: "123456",
        otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        walletBalance: 500,
        walletTransactions: [],
        notifications: [{ title: "Welcome", body: "Your Drive Me Crazy account is ready.", read: false, createdAt: new Date().toISOString() }],
        blocked: false,
        createdAt: new Date().toISOString(),
      };
      store.users.push(user);
      const token = signToken({ sub: user._id, role: user.role, type: "user" });
      res.status(201).json({ message: "Registered successfully", token, otpCode: user.otpCode, user: publicUser(user) });
    })
  );

  app.post("/api/auth/otp/send", (req, res) => {
    const email = normalizeEmail(req.body.email);
    const user = store.users.find((u) => u.email === email);
    if (!user) return res.status(404).json({ message: "Account not found" });
    user.otpCode = "123456";
    user.otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    res.json({ message: "OTP sent", otpCode: user.otpCode });
  });

  app.post("/api/auth/otp/verify", (req, res) => {
    const email = normalizeEmail(req.body.email);
    const code = requiredString(req.body.code);
    const user = store.users.find((u) => u.email === email);
    if (!user || user.otpCode !== code || new Date(user.otpExpiresAt) < new Date()) {
      return res.status(400).json({ message: "Invalid or expired OTP" });
    }
    user.isOtpVerified = true;
    user.otpCode = "";
    res.json({ message: "OTP verified", user: publicUser(user) });
  });

  app.post("/api/auth/forgot-password", (req, res) => {
    const email = normalizeEmail(req.body.email);
    const user = store.users.find((u) => u.email === email);
    if (!user) return res.status(404).json({ message: "Account not found" });
    user.resetCode = "654321";
    user.resetExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    res.json({ message: "Password reset code sent", resetCode: user.resetCode });
  });

  app.post(
    "/api/auth/reset-password",
    asyncHandler(async (req, res) => {
      const email = normalizeEmail(req.body.email);
      const code = requiredString(req.body.code);
      const password = String(req.body.password || "");
      const user = store.users.find((u) => u.email === email);
      if (!user || user.resetCode !== code || new Date(user.resetExpiresAt) < new Date()) {
        return res.status(400).json({ message: "Invalid or expired reset code" });
      }
      if (password.length < 6) return res.status(400).json({ message: "Password must be at least 6 characters" });
      user.password = await bcrypt.hash(password, 10);
      user.resetCode = "";
      res.json({ message: "Password updated" });
    })
  );

  app.post(
    "/api/auth/social-login",
    asyncHandler(async (req, res) => {
      const provider = ["google", "facebook"].includes(req.body.provider) ? req.body.provider : "google";
      const email = normalizeEmail(req.body.email);
      if (!email) return res.status(400).json({ message: "Email is required" });
      let user = store.users.find((u) => u.email === email);
      if (!user) {
        user = {
          _id: store.id("usr"),
          fullName: requiredString(req.body.fullName) || `${provider} User`,
          email,
          password: await bcrypt.hash(`social-${Date.now()}`, 10),
          role: "user",
          socialProvider: provider,
          isOtpVerified: true,
          walletBalance: 500,
          walletTransactions: [],
          notifications: [],
          blocked: false,
          createdAt: new Date().toISOString(),
        };
        store.users.push(user);
      }
      const token = signToken({ sub: user._id, role: user.role, type: "user" });
      res.json({ message: `${provider} login successful`, token, user: publicUser(user) });
    })
  );

  app.post(
    "/api/auth/login",
    asyncHandler(async (req, res) => {
      const email = normalizeEmail(req.body.email);
      const password = String(req.body.password || "");
      const userType = req.body.userType === "driver" ? "driver" : "user";
      const list = userType === "driver" ? store.drivers : store.users;
      const account = list.find((item) => item.email === email);

      if (!account || !(await bcrypt.compare(password, account.password))) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      const token = signToken({
        sub: account._id,
        role: account.role,
        type: userType,
      });
      res.json({
        message: "Login successful",
        token,
        user: userType === "user" ? publicUser(account) : undefined,
        driver: userType === "driver" ? publicUser(account) : undefined,
      });
    })
  );

  app.get("/api/auth/me", authRequired, (req, res) => {
    res.json(publicUser(req.user || req.driver));
  });

  app.patch("/api/auth/profile", authRequired, (req, res) => {
    const account = req.user || req.driver;
    ["fullName", "phone", "avatarUrl"].forEach((field) => {
      if (req.body[field] !== undefined) account[field] = requiredString(req.body[field]);
    });
    res.json({ message: "Profile updated", profile: publicUser(account) });
  });

  app.get("/api/auth/notifications", authRequired, (req, res) => {
    res.json((req.user || req.driver).notifications || []);
  });

  app.post("/api/rides/estimate", (req, res) => {
    const pickup = requiredString(req.body.pickupAddress);
    const dropoff = requiredString(req.body.dropoffAddress);
    if (pickup.length < 2 || dropoff.length < 2) {
      return res.status(400).json({ message: "Pickup and destination are required" });
    }
    res.json(makeEstimate(pickup, dropoff, req.body.rideType, req.body.couponCode));
  });

  app.post("/api/rides", authRequired, riderOnly, (req, res) => {
    const existing = activeRideForUser(req.user._id);
    if (existing) {
      return res.status(409).json({ message: "You already have an active ride", ride: existing });
    }

    const pickupAddress = requiredString(req.body.pickupAddress);
    const dropoffAddress = requiredString(req.body.dropoffAddress);
    if (pickupAddress.length < 2 || dropoffAddress.length < 2) {
      return res.status(400).json({ message: "Pickup and destination are required" });
    }

    const estimate = makeEstimate(pickupAddress, dropoffAddress, req.body.rideType, req.body.couponCode);
    const scheduledFor = req.body.scheduledFor ? new Date(req.body.scheduledFor) : null;
    const isScheduled = scheduledFor && scheduledFor > new Date(Date.now() + 5 * 60 * 1000);
    const ride = {
      _id: store.id("ride"),
      userId: req.user._id,
      pickupLocation: {
        address: pickupAddress,
        coordinates: { type: "Point", coordinates: [estimate.pickupLng, estimate.pickupLat] },
      },
      dropoffLocation: {
        address: dropoffAddress,
        coordinates: { type: "Point", coordinates: [estimate.dropLng, estimate.dropLat] },
      },
      distanceKm: estimate.distanceKm,
      durationMin: estimate.durationMin,
      fare: estimate.fare,
      subtotal: estimate.subtotal,
      discount: estimate.discount,
      couponCode: estimate.couponCode,
      surgeMultiplier: estimate.surgeMultiplier,
      paymentMethod: req.body.paymentMethod || "cash",
      paymentStatus: req.body.paymentMethod && req.body.paymentMethod !== "cash" ? "paid" : "pending",
      paymentId: req.body.paymentMethod && req.body.paymentMethod !== "cash" ? `pay_${Date.now()}` : "",
      rideType: estimate.rideType || req.body.rideType || "mini",
      scheduledFor: isScheduled ? scheduledFor.toISOString() : undefined,
      etaMin: Math.max(3, Math.round(estimate.durationMin * 0.25)),
      route: [
        { lat: estimate.pickupLat, lng: estimate.pickupLng },
        { lat: (estimate.pickupLat + estimate.dropLat) / 2, lng: (estimate.pickupLng + estimate.dropLng) / 2 },
        { lat: estimate.dropLat, lng: estimate.dropLng },
      ],
      ratings: {},
      status: isScheduled ? "scheduled" : "searching",
      createdAt: new Date().toISOString(),
    };
    store.rides.unshift(ride);
    req.user.notifications.unshift({ title: "Ride confirmation", body: isScheduled ? "Your ride has been scheduled." : "Waiting for a driver to accept your request.", read: false, createdAt: new Date().toISOString() });
    io.to(`user:${req.user._id}`).emit("rideUpdate", ride);
    if (!isScheduled && process.env.AUTO_ASSIGN_RIDES === "true") {
      setTimeout(() => assignDriverToRide(ride), Number(process.env.DRIVER_ASSIGN_MIN_MS || 2500));
    }
    res.status(201).json({ message: "Ride booked successfully", ride });
  });

  app.get("/api/rides/current", authRequired, riderOnly, (req, res) => {
    res.json(activeRideForUser(req.user._id) || null);
  });

  app.get("/api/rides/history", authRequired, riderOnly, (req, res) => {
    res.json(store.rides.filter((ride) => ride.userId === req.user._id));
  });

  app.patch("/api/rides/:id/cancel", authRequired, riderOnly, (req, res) => {
    const ride = store.rides.find((item) => item._id === req.params.id);
    if (!ride || ride.userId !== req.user._id) {
      return res.status(404).json({ message: "Ride not found" });
    }
    if (!["searching", "pending", "confirmed"].includes(ride.status)) {
      return res.status(400).json({ message: "This ride cannot be cancelled" });
    }
    ride.status = "cancelled";
    ride.cancelledAt = new Date().toISOString();
    const driver = store.drivers.find((item) => item._id === ride.driverId);
    if (driver) driver.status = "available";
    io.to(`user:${req.user._id}`).emit("rideUpdate", ride);
    res.json({ message: "Ride cancelled", ride });
  });

  app.get("/api/drivers/requests", authRequired, driverOnly, (req, res) => {
    const rides = store.rides.filter((ride) => ["searching", "pending"].includes(ride.status));
    res.json(rides);
  });

  app.patch("/api/drivers/:id/decision", authRequired, driverOnly, (req, res) => {
    const ride = store.rides.find((item) => item._id === req.params.id);
    if (!ride) return res.status(404).json({ message: "Ride not found" });
    if (!["searching", "pending"].includes(ride.status)) return res.status(400).json({ message: "Ride is no longer available" });
    if (req.body.decision === "reject") {
      ride.status = "rejected";
      return res.json({ message: "Ride rejected", ride });
    }
    if (req.driver.status === "busy" || req.driver.blocked || req.driver.documentStatus === "rejected") {
      return res.status(400).json({ message: "Driver cannot accept rides right now" });
    }
    const offeredFare = Number(req.body.fare);
    if (Number.isFinite(offeredFare) && offeredFare > 0) {
      ride.fare = Math.round(offeredFare * 100) / 100;
      ride.subtotal = Math.max(ride.subtotal || 0, ride.fare + (ride.discount || 0));
    }
    req.driver.status = "busy";
    ride.status = "confirmed";
    ride.driverId = req.driver._id;
    ride.driver = publicUser(req.driver);
    ride.simulatedDriverName = req.driver.fullName;
    ride.confirmedAt = new Date().toISOString();
    io.to(`user:${ride.userId}`).emit("rideUpdate", ride);
    setTimeout(() => {
      if (ride.status !== "confirmed") return;
      ride.status = "completed";
      ride.completedAt = new Date().toISOString();
      req.driver.status = "available";
      req.driver.currentLocation = ride.dropoffLocation.coordinates;
      req.driver.totalRides += 1;
      req.driver.earnings = Math.round((req.driver.earnings + ride.fare) * 100) / 100;
      io.to(`user:${ride.userId}`).emit("rideUpdate", ride);
    }, Number(process.env.RIDE_COMPLETE_MS || 15000));
    res.json({ message: "Ride accepted", ride });
  });

  app.post("/api/drivers/documents", authRequired, driverOnly, (req, res) => {
    req.driver.documents = {
      drivingLicense: requiredString(req.body.drivingLicense || req.driver.documents?.drivingLicense),
      vehicleRc: requiredString(req.body.vehicleRc || req.driver.documents?.vehicleRc),
      insurance: requiredString(req.body.insurance || req.driver.documents?.insurance),
    };
    req.driver.documentStatus = "pending";
    res.json({ message: "Documents uploaded for review", driver: publicUser(req.driver) });
  });

  app.post("/api/rides/:id/pay", authRequired, riderOnly, (req, res) => {
    const ride = store.rides.find((item) => item._id === req.params.id && item.userId === req.user._id);
    if (!ride) return res.status(404).json({ message: "Ride not found" });
    const method = req.body.paymentMethod || ride.paymentMethod;
    if (!["cash", "upi", "card", "wallet"].includes(method)) return res.status(400).json({ message: "Invalid payment method" });
    if (method === "wallet") {
      if ((req.user.walletBalance || 0) < ride.fare) return res.status(400).json({ message: "Insufficient wallet balance" });
      req.user.walletBalance = Math.round((req.user.walletBalance - ride.fare) * 100) / 100;
      req.user.walletTransactions.unshift({ type: "debit", amount: ride.fare, description: `Ride ${ride._id}`, createdAt: new Date().toISOString() });
    }
    ride.paymentMethod = method;
    ride.paymentStatus = method === "cash" ? "pending" : "paid";
    ride.paymentId = method === "cash" ? "" : `pay_${Date.now()}`;
    req.user.notifications.unshift({ title: "Payment successful", body: `${method.toUpperCase()} payment updated.`, read: false, createdAt: new Date().toISOString() });
    res.json({ message: "Payment updated", ride, walletBalance: req.user.walletBalance });
  });

  app.get("/api/rides/wallet/summary", authRequired, riderOnly, (req, res) => {
    res.json({ balance: req.user.walletBalance || 0, transactions: req.user.walletTransactions || [] });
  });

  app.post("/api/rides/wallet/add-money", authRequired, riderOnly, (req, res) => {
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ message: "Enter a valid amount" });
    req.user.walletBalance = Math.round(((req.user.walletBalance || 0) + amount) * 100) / 100;
    req.user.walletTransactions.unshift({ type: "credit", amount, description: "Wallet top-up", createdAt: new Date().toISOString() });
    res.json({ message: "Wallet updated", balance: req.user.walletBalance, transactions: req.user.walletTransactions });
  });

  app.post("/api/rides/:id/rate", authRequired, (req, res) => {
    const ride = store.rides.find((item) => item._id === req.params.id);
    if (!ride) return res.status(404).json({ message: "Ride not found" });
    const rating = Number(req.body.rating);
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) return res.status(400).json({ message: "Rating must be 1 to 5" });
    const feedback = requiredString(req.body.feedback);
    ride.ratings = ride.ratings || {};
    if (req.userType === "driver") {
      if (ride.driverId !== req.driver._id) return res.status(403).json({ message: "Not your ride" });
      ride.ratings.driverToUser = { rating, feedback, createdAt: new Date().toISOString() };
    } else {
      if (ride.userId !== req.user._id) return res.status(403).json({ message: "Not your ride" });
      ride.ratings.userToDriver = { rating, feedback, createdAt: new Date().toISOString() };
      const driver = store.drivers.find((d) => d._id === ride.driverId);
      if (driver) driver.rating = Math.round(((driver.rating || 5) * 0.8 + rating * 0.2) * 10) / 10;
    }
    res.json({ message: "Rating saved", ride });
  });

  app.get("/api/rides/:id/invoice", authRequired, riderOnly, (req, res) => {
    const ride = store.rides.find((item) => item._id === req.params.id && item.userId === req.user._id);
    if (!ride) return res.status(404).json({ message: "Ride not found" });
    res.json({
      invoiceNo: `DMC-${ride._id.slice(-8).toUpperCase()}`,
      date: ride.createdAt,
      passenger: publicUser(req.user),
      driver: ride.driver || null,
      pickup: ride.pickupLocation.address,
      dropoff: ride.dropoffLocation.address,
      distanceKm: ride.distanceKm,
      subtotal: ride.subtotal || ride.fare + (ride.discount || 0),
      discount: ride.discount || 0,
      fare: ride.fare,
      paymentMethod: ride.paymentMethod,
      paymentStatus: ride.paymentStatus,
    });
  });

  app.post(
    "/api/drivers/register",
    asyncHandler(async (req, res) => {
      const fullName = requiredString(req.body.fullName);
      const email = normalizeEmail(req.body.email);
      const password = String(req.body.password || "");
      const phone = requiredString(req.body.phone);
      const vehicleNumber = requiredString(req.body.vehicleNumber).toUpperCase();
      const vehicleModel = requiredString(req.body.vehicleModel);
      const vehicleColor = requiredString(req.body.vehicleColor);
      const licenseNumber = requiredString(req.body.licenseNumber).toUpperCase();

      if (!fullName || !email || password.length < 6 || !phone || !vehicleNumber || !vehicleModel || !vehicleColor || !licenseNumber) {
        return res.status(400).json({ message: "Please complete all driver details" });
      }
      if (store.drivers.some((d) => d.email === email || d.phone === phone || d.vehicleNumber === vehicleNumber)) {
        return res.status(400).json({ message: "Driver already exists" });
      }

      const coords = pseudoCoordsFromString(vehicleNumber, 50);
      const driver = {
        _id: store.id("drv"),
        fullName,
        email,
        password: await bcrypt.hash(password, 10),
        phone,
        vehicleNumber,
        vehicleModel,
        vehicleColor,
        licenseNumber,
        currentLocation: { type: "Point", coordinates: [coords.lng, coords.lat] },
        status: "available",
        rating: 5,
        totalRides: 0,
        earnings: 0,
        createdAt: new Date().toISOString(),
      };
      store.drivers.push(driver);
      res.status(201).json({ message: "Driver registered successfully", driver: publicUser(driver) });
    })
  );

  app.get("/api/drivers/nearby", (req, res) => {
    const drivers = store.drivers
      .filter((driver) => driver.status === "available")
      .map(publicUser)
      .slice(0, 8);
    res.json({ drivers });
  });

  app.get("/api/drivers", authRequired, adminOnly, (req, res) => {
    const { status } = req.query;
    const drivers = status
      ? store.drivers.filter((driver) => driver.status === status)
      : store.drivers;
    res.json(drivers.map(publicUser));
  });

  app.delete("/api/drivers/:id", authRequired, adminOnly, (req, res) => {
    const driver = store.drivers.find((item) => item._id === req.params.id);
    if (!driver) return res.status(404).json({ message: "Driver not found" });
    if (driver.status === "busy") return res.status(400).json({ message: "Cannot remove a busy driver" });
    const index = store.drivers.findIndex((item) => item._id === req.params.id);
    store.drivers.splice(index, 1);
    res.json({ message: "Driver removed" });
  });

  app.get("/api/drivers/profile", authRequired, driverOnly, (req, res) => {
    res.json(publicUser(req.driver));
  });

  app.patch("/api/drivers/availability", authRequired, driverOnly, (req, res) => {
    const status = requiredString(req.body.status);
    if (!["available", "busy", "offline"].includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }
    req.driver.status = status;
    res.json({ message: "Availability updated", driver: publicUser(req.driver) });
  });

  app.get("/api/drivers/earnings", authRequired, driverOnly, (req, res) => {
    const recentRides = store.rides.filter((ride) => ride.driverId === req.driver._id);
    res.json({
      totalEarnings: req.driver.earnings,
      todayEarnings: recentRides
        .filter((ride) => ride.completedAt && new Date(ride.completedAt).toDateString() === new Date().toDateString())
        .reduce((sum, ride) => sum + ride.fare, 0),
      totalRides: req.driver.totalRides,
      rating: req.driver.rating,
      recentRides,
    });
  });

  app.get("/api/admin/drivers", authRequired, adminOnly, (req, res) => {
    res.json(store.drivers.map(publicUser));
  });

  app.get("/api/admin/users", authRequired, adminOnly, (req, res) => {
    res.json(store.users.map(publicUser));
  });

  app.get("/api/admin/rides", authRequired, adminOnly, (req, res) => {
    res.json(store.rides);
  });

  app.get("/api/admin/analytics", authRequired, adminOnly, (req, res) => {
    const completed = store.rides.filter((ride) => ride.status === "completed");
    res.json({
      totalRides: store.rides.length,
      activeRides: store.rides.filter((ride) => ["scheduled", "searching", "pending", "accepted", "confirmed", "arrived", "in_progress"].includes(ride.status)).length,
      revenue: Math.round(completed.reduce((sum, ride) => sum + (ride.fare || 0), 0) * 100) / 100,
      usersCount: store.users.filter((user) => user.role === "user").length,
      driversCount: store.drivers.length,
      pendingDocuments: store.drivers.filter((driver) => driver.documentStatus === "pending").length,
    });
  });

  app.put("/api/admin/rides/:id/status", authRequired, adminOnly, (req, res) => {
    const allowed = ["scheduled", "searching", "pending", "accepted", "confirmed", "arrived", "in_progress", "completed", "cancelled"];
    const ride = store.rides.find((item) => item._id === req.params.id);
    if (!ride) return res.status(404).json({ message: "Ride not found" });
    if (!allowed.includes(req.body.status)) return res.status(400).json({ message: "Invalid status" });
    ride.status = req.body.status;
    if (ride.status === "completed") ride.completedAt = new Date().toISOString();
    if (ride.status === "cancelled") ride.cancelledAt = new Date().toISOString();
    const driver = store.drivers.find((item) => item._id === ride.driverId);
    if (driver && ["completed", "cancelled"].includes(ride.status)) driver.status = "available";
    io.to(`user:${ride.userId}`).emit("rideUpdate", ride);
    res.json({ message: "Ride updated", ride });
  });

  app.patch("/api/admin/drivers/:id/documents", authRequired, adminOnly, (req, res) => {
    const driver = store.drivers.find((item) => item._id === req.params.id);
    if (!driver) return res.status(404).json({ message: "Driver not found" });
    const status = ["approved", "rejected", "pending"].includes(req.body.status) ? req.body.status : "approved";
    driver.documentStatus = status;
    driver.notifications.unshift({ title: "Document review updated", body: `Your documents are ${status}.`, read: false, createdAt: new Date().toISOString() });
    res.json({ message: "Driver document status updated", driver: publicUser(driver) });
  });

  app.patch("/api/admin/accounts/:id/block", authRequired, adminOnly, (req, res) => {
    const list = req.body.type === "driver" ? store.drivers : store.users;
    const account = list.find((item) => item._id === req.params.id);
    if (!account) return res.status(404).json({ message: "Account not found" });
    account.blocked = Boolean(req.body.blocked);
    account.reports = account.reports || [];
    if (req.body.reason) account.reports.unshift({ reason: requiredString(req.body.reason), createdAt: new Date().toISOString() });
    res.json({ message: `${req.body.type === "driver" ? "driver" : "user"} ${account.blocked ? "blocked" : "unblocked"}`, account: publicUser(account) });
  });
}

function mountMongoApi() {
  const User = require("./models/User");
  const Driver = require("./models/Driver");
  const authRoutes = require("./routes/authRoutes");
  const rideRoutes = require("./routes/rideRoutes");
  const adminRoutes = require("./routes/adminRoutes");
  const driverRoutes = require("./routes/driverRoutes");

  app.use("/api/auth", authRoutes);
  app.use("/api/rides", rideRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/drivers", driverRoutes);

  app.get("/", (req, res) => {
    res.json({ message: "Drive-Me-Crazy API", version: "3.0.0", mode: "mongodb" });
  });

  async function seedAdmin() {
    const email = process.env.ADMIN_EMAIL?.toLowerCase()?.trim();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) return;
    const exists = await User.findOne({ email });
    if (exists) return;
    await User.create({
      fullName: "Administrator",
      email,
      password: await bcrypt.hash(password, 12),
      role: "admin",
    });
  }

  async function seedDemoData() {
    const riderEmail = "rider@example.com";
    const adminEmail = "admin@example.com";
    const riderPassword = await bcrypt.hash("password123", 12);
    const driverPassword = await bcrypt.hash("driver123", 12);

    if (!(await User.findOne({ email: riderEmail }))) {
      await User.create({
        fullName: "Demo Rider",
        email: riderEmail,
        password: riderPassword,
        role: "user",
      });
    }

    if (!(await User.findOne({ email: adminEmail }))) {
      await User.create({
        fullName: "Demo Admin",
        email: adminEmail,
        password: riderPassword,
        role: "admin",
      });
    }

    const demoDrivers = [
      ["Aarav Sharma", "driver1@example.com", "9876543210", "KA 05 MC 1422", "Hyundai Aura", "White", "DL-DEMO-1"],
      ["Maya Rao", "driver2@example.com", "9876543211", "KA 03 DC 8821", "Tata Nexon EV", "Blue", "DL-DEMO-2"],
      ["Kabir Khan", "driver3@example.com", "9876543212", "KA 01 CM 7710", "Maruti Dzire", "Silver", "DL-DEMO-3"],
    ];

    for (const [fullName, email, phone, vehicleNumber, vehicleModel, vehicleColor, licenseNumber] of demoDrivers) {
      if (await Driver.findOne({ email })) continue;
      const coords = pseudoCoordsFromString(vehicleNumber, 20);
      await Driver.create({
        fullName,
        email,
        password: driverPassword,
        phone,
        vehicleNumber,
        vehicleModel,
        vehicleColor,
        licenseNumber,
        currentLocation: { type: "Point", coordinates: [coords.lng, coords.lat] },
        status: "available",
        rating: 4.8,
        totalRides: 24,
        earnings: 4200,
      });
    }
  }

  return async function connectDB() {
    await mongoose.connect(process.env.MONGO_URI);
    await seedAdmin();
    await seedDemoData();
  };
}

app.use((req, res, next) => {
  console.log(`${req.method} ${req.url}`);
  next();
});

let boot;
if (useMemoryStore) {
  mountMemoryApi();
  boot = seedMemoryStore;
} else {
  boot = mountMongoApi();
}

app.use((req, res) => {
  res.status(404).json({ message: `Not found: ${req.method} ${req.path}` });
});

app.use((err, req, res, next) => {
  const status = err.statusCode || err.status || 500;
  res.status(status).json({
    message: err.message || "Something went wrong",
  });
});

function listen(port) {
  httpServer.listen(port, () => {
    console.log(`Drive-Me-Crazy API running at http://localhost:${port}`);
    console.log(`Mode: ${useMemoryStore ? "local demo" : "MongoDB"}`);
  });
}

boot()
  .then(() => {
    listen(PORT);
  })
  .catch((err) => {
    console.error("Startup failed:", err.message);
    process.exit(1);
  });
