const User = require("../models/User");
const Ride = require("../models/Ride");
const Driver = require("../models/Driver");
const AppError = require("../utils/AppError");

async function listUsers(req, res, next) {
  try {
    const users = await User.find().select("fullName email role createdAt").sort({ createdAt: -1 });
    res.json(users);
  } catch (e) {
    next(e);
  }
}

async function listRides(req, res, next) {
  try {
    const rides = await Ride.find()
      .populate("userId", "fullName email")
      .populate("driverId", "fullName phone vehicleNumber status")
      .sort({ createdAt: -1 });
    res.json(rides);
  } catch (e) {
    next(e);
  }
}

async function listDrivers(req, res, next) {
  try {
    const drivers = await Driver.find()
      .select("fullName email phone vehicleNumber vehicleModel vehicleType documentStatus status rating totalRides earnings blocked documents createdAt")
      .sort({ createdAt: -1 });
    res.json(drivers);
  } catch (e) {
    next(e);
  }
}

const ALLOWED = ["scheduled", "searching", "pending", "accepted", "confirmed", "arrived", "in_progress", "completed", "cancelled"];

async function updateRideStatus(req, res, next) {
  try {
    const { status } = req.body;
    if (!ALLOWED.includes(status)) {
      throw new AppError(`Status must be one of: ${ALLOWED.join(", ")}`, 400);
    }
    const ride = await Ride.findById(req.params.id);
    if (!ride) throw new AppError("Ride not found", 404);

    ride.status = status;
    if (status === "confirmed" && !ride.confirmedAt) ride.confirmedAt = new Date();
    if (status === "completed") ride.completedAt = new Date();
    if (status === "cancelled") ride.cancelledAt = new Date();
    await ride.save();

    if (ride.driverId && ["completed", "cancelled"].includes(status)) {
      await Driver.findByIdAndUpdate(ride.driverId, { status: "available" });
    }

    const io = req.app.get("io");
    if (io && ride.userId) {
      io.to(`user:${ride.userId.toString()}`).emit("rideUpdate", ride.toJSON());
    }

    res.json({ message: "Ride updated", ride: ride.toJSON() });
  } catch (e) {
    next(e);
  }
}

async function analytics(req, res, next) {
  try {
    const totalRides = await Ride.countDocuments();
    const activeRides = await Ride.countDocuments({
      status: { $in: ["scheduled", "searching", "pending", "accepted", "confirmed", "arrived", "in_progress"] },
    });
    const completed = await Ride.find({ status: "completed" });
    const revenue = completed.reduce((acc, r) => acc + (r.fare || 0), 0);
    const usersCount = await User.countDocuments({ role: "user" });
    const driversCount = await Driver.countDocuments();
    const pendingDocuments = await Driver.countDocuments({ documentStatus: "pending" });
    res.json({
      totalRides,
      activeRides,
      revenue: Math.round(revenue * 100) / 100,
      usersCount,
      driversCount,
      pendingDocuments,
    });
  } catch (e) {
    next(e);
  }
}

async function approveDriverDocuments(req, res, next) {
  try {
    const { status = "approved" } = req.body;
    if (!["approved", "rejected", "pending"].includes(status)) {
      throw new AppError("Invalid document status", 400);
    }
    const driver = await Driver.findById(req.params.id);
    if (!driver) throw new AppError("Driver not found", 404);
    driver.documentStatus = status;
    driver.notifications.unshift({
      title: "Document review updated",
      body: `Your documents are ${status}.`,
    });
    await driver.save();
    res.json({ message: "Driver document status updated", driver: driver.toJSON() });
  } catch (e) {
    next(e);
  }
}

async function blockAccount(req, res, next) {
  try {
    const { type = "user", blocked = true, reason = "" } = req.body;
    const model = type === "driver" ? Driver : User;
    const account = await model.findById(req.params.id);
    if (!account) throw new AppError("Account not found", 404);
    account.blocked = Boolean(blocked);
    if (reason) account.reports.unshift({ reason });
    await account.save();
    res.json({ message: `${type} ${account.blocked ? "blocked" : "unblocked"}`, account });
  } catch (e) {
    next(e);
  }
}

module.exports = {
  listUsers,
  listDrivers,
  listRides,
  updateRideStatus,
  analytics,
  approveDriverDocuments,
  blockAccount,
};
