const Ride = require("../models/Ride");
const Driver = require("../models/Driver");
const AppError = require("../utils/AppError");
const {
  haversineKm,
  pseudoCoordsFromString,
  surgeMultiplierAt,
  computeFare,
  fareBreakdown,
} = require("../utils/fare");
const { geocodeAddress } = require("../utils/geocode");

function parseLocationBody(loc, fallbackPrefix) {
  if (!loc || typeof loc !== "object") return null;
  const address = (loc.address || "").trim() || `${fallbackPrefix} location`;
  let lng;
  let lat;
  const c = loc.coordinates?.coordinates;
  if (Array.isArray(c) && c.length === 2) {
    [lng, lat] = c;
  }
  if (typeof lng !== "number" || typeof lat !== "number") {
    return null;
  }
  return {
    address,
    coordinates: {
      type: "Point",
      coordinates: [lng, lat],
    },
  };
}

async function resolveCoords(address, salt) {
  const trimmed = String(address || "").trim();
  const geo = await geocodeAddress(trimmed);
  if (geo) return geo;
  return pseudoCoordsFromString(trimmed || "default", salt);
}

/**
 * POST /api/rides/estimate — fare preview (no DB write).
 */
async function estimate(req, res, next) {
  try {
    const { pickupAddress, dropoffAddress, rideType = "mini", couponCode = "" } = req.body;
    if (!pickupAddress?.trim() || !dropoffAddress?.trim()) {
      throw new AppError("Pickup and drop-off addresses are required", 400);
    }
    const p = await resolveCoords(pickupAddress, 1);
    const d = await resolveCoords(dropoffAddress, 2);
    const distanceKm = haversineKm(p.lat, p.lng, d.lat, d.lng);
    const durationMin = Math.max(5, Math.round((distanceKm / 30) * 60));
    const surge = surgeMultiplierAt();
    const pricing = fareBreakdown(distanceKm, durationMin, surge, rideType, couponCode);
    res.json({
      pickupLat: p.lat,
      pickupLng: p.lng,
      dropLat: d.lat,
      dropLng: d.lng,
      distanceKm: Math.round(distanceKm * 100) / 100,
      durationMin,
      surgeMultiplier: surge,
      ...pricing,
    });
  } catch (e) {
    next(e);
  }
}

function distanceBetweenPointsKm(fromLng, fromLat, toLng, toLat) {
  return haversineKm(fromLat, fromLng, toLat, toLng);
}

function makeRoute(pLoc, dLoc) {
  const [plng, plat] = pLoc.coordinates.coordinates;
  const [dlng, dlat] = dLoc.coordinates.coordinates;
  return [
    { lat: plat, lng: plng },
    { lat: (plat + dlat) / 2, lng: (plng + dlng) / 2 },
    { lat: dlat, lng: dlng },
  ];
}

function pushNotification(account, title, body) {
  if (!account) return;
  account.notifications = account.notifications || [];
  account.notifications.unshift({ title, body, createdAt: new Date() });
}

async function assignNearestDriver(pickupCoordinates) {
  try {
    // Use MongoDB geospatial query for better performance
    const [pickupLng, pickupLat] = pickupCoordinates;
    
    // Find nearest available driver within 10km radius
    const nearbyDrivers = await Driver.find({
      status: "available",
      currentLocation: {
        $near: {
          $geometry: {
            type: "Point",
            coordinates: [pickupLng, pickupLat]
          },
          $maxDistance: 10000 // 10km in meters
        }
      }
    }).limit(5); // Get top 5 nearest drivers

    if (!nearbyDrivers.length) {
      // Fallback to any available driver if none nearby
      const anyAvailable = await Driver.findOne({ status: "available" });
      return anyAvailable;
    }

    // Return the nearest driver (first in the sorted results)
    return nearbyDrivers[0];
  } catch (error) {
    console.error("Error assigning driver:", error);
    return null;
  }
}

function scheduleSimulation(io, rideId) {
  const min = Number(process.env.DRIVER_ASSIGN_MIN_MS || 2000);
  const max = Number(process.env.DRIVER_ASSIGN_MAX_MS || 5000);
  const delay = min + Math.random() * (max - min);

  setTimeout(async () => {
    try {
      const ride = await Ride.findById(rideId);
      if (!ride || !["searching", "pending"].includes(ride.status)) return;

      const nearestDriver = await assignNearestDriver(
        ride.pickupLocation.coordinates.coordinates
      );
      if (!nearestDriver) return;

      ride.status = "confirmed";
      ride.driverId = nearestDriver._id;
      ride.simulatedDriverName = nearestDriver.fullName;
      ride.confirmedAt = new Date();
      await ride.save();

      // Update driver status and location
      nearestDriver.status = "busy";
      nearestDriver.currentLocation = ride.pickupLocation.coordinates;
      await nearestDriver.save();

      const populated = await Ride.findById(ride._id)
        .populate("userId", "fullName email")
        .populate("driverId", "fullName phone vehicleNumber status");
      if (io) {
        io.to(`user:${ride.userId.toString()}`).emit("rideUpdate", populated.toJSON());
      }

      const completeDelay = Number(process.env.RIDE_COMPLETE_MS || 12000);
      setTimeout(async () => {
        const currentRide = await Ride.findById(ride._id);
        if (!currentRide || currentRide.status !== "confirmed") return;
        currentRide.status = "completed";
        currentRide.completedAt = new Date();
        currentRide.paymentStatus = currentRide.paymentMethod === "cash" ? "pending" : "paid";
        await currentRide.save();

        // Update driver statistics and status
        const driver = await Driver.findById(currentRide.driverId);
        if (driver) {
          driver.status = "available";
          driver.currentLocation = currentRide.dropoffLocation.coordinates;
          driver.totalRides += 1;
          driver.earnings += currentRide.fare || 0;
          await driver.save();
        }

        const completedRide = await Ride.findById(currentRide._id)
          .populate("userId", "fullName email")
          .populate("driverId", "fullName phone vehicleNumber status");
        if (io) {
          io.to(`user:${currentRide.userId.toString()}`).emit(
            "rideUpdate",
            completedRide.toJSON()
          );
        }
      }, completeDelay);
    } catch (err) {
      console.error("Driver simulation error:", err.message);
    }
  }, delay);
}

/**
 * POST /api/rides — book ride.
 */
async function createRide(req, res, next) {
  try {
    const {
      pickupLocation,
      dropoffLocation,
      pickupAddress,
      dropoffAddress,
      rideType = "mini",
      paymentMethod = "cash",
      couponCode = "",
      scheduledFor,
    } = req.body;

    let pLoc = parseLocationBody(pickupLocation, "Pickup");
    let dLoc = parseLocationBody(dropoffLocation, "Drop");

    if (!pLoc || !dLoc) {
      if (pickupAddress && dropoffAddress) {
        const p = await resolveCoords(pickupAddress, 1);
        const d = await resolveCoords(dropoffAddress, 2);
        pLoc = {
          address: pickupAddress.trim(),
          coordinates: { type: "Point", coordinates: [p.lng, p.lat] },
        };
        dLoc = {
          address: dropoffAddress.trim(),
          coordinates: { type: "Point", coordinates: [d.lng, d.lat] },
        };
      } else {
        throw new AppError(
          "Provide pickupLocation/dropoffLocation with coordinates, or pickupAddress/dropoffAddress strings",
          400
        );
      }
    }

    const [plng, plat] = pLoc.coordinates.coordinates;
    const [dlng, dlat] = dLoc.coordinates.coordinates;
    const distanceKm = haversineKm(plat, plng, dlat, dlng);
    const durationMin = Math.max(5, Math.round((distanceKm / 30) * 60));
    const surge = surgeMultiplierAt();
    const pricing = fareBreakdown(distanceKm, durationMin, surge, rideType, couponCode);
    const scheduledDate = scheduledFor ? new Date(scheduledFor) : null;
    const isScheduled = scheduledDate && scheduledDate > new Date(Date.now() + 5 * 60 * 1000);

    const ride = await Ride.create({
      userId: req.user._id,
      pickupLocation: pLoc,
      dropoffLocation: dLoc,
      distanceKm: Math.round(distanceKm * 1000) / 1000,
      durationMin,
      fare: pricing.fare,
      subtotal: pricing.subtotal,
      discount: pricing.discount,
      couponCode: pricing.couponCode,
      surgeMultiplier: surge,
      rideType: pricing.rideType,
      paymentMethod,
      paymentStatus: paymentMethod === "cash" ? "pending" : "paid",
      paymentId: paymentMethod === "cash" ? "" : `pay_${Date.now()}`,
      scheduledFor: isScheduled ? scheduledDate : undefined,
      etaMin: Math.max(3, Math.round(durationMin * 0.25)),
      route: makeRoute(pLoc, dLoc),
      status: isScheduled ? "scheduled" : "searching",
    });

    const io = req.app.get("io");
    pushNotification(req.user, "Ride confirmed", isScheduled ? "Your ride has been scheduled." : "Waiting for a driver to accept your request.");
    await req.user.save();
    if (!isScheduled && process.env.AUTO_ASSIGN_RIDES === "true") {
      scheduleSimulation(io, ride._id);
    }
    if (io) {
      io.to(`user:${req.user._id.toString()}`).emit("rideUpdate", ride.toJSON());
    }

    res.status(201).json({
      message: "Ride booked successfully",
      ride: ride.toJSON(),
    });
  } catch (e) {
    next(e);
  }
}

async function currentRide(req, res, next) {
  try {
    const ride = await Ride.findOne({
      userId: req.user._id,
      status: { $in: ["scheduled", "searching", "pending", "accepted", "confirmed", "arrived", "in_progress"] },
    })
      .populate("driverId", "fullName phone vehicleNumber status")
      .sort({ createdAt: -1 });

    res.json(ride);
  } catch (e) {
    next(e);
  }
}

async function history(req, res, next) {
  try {
    const rides = await Ride.find({ userId: req.user._id })
      .populate("driverId", "fullName phone vehicleNumber")
      .sort({ createdAt: -1 })
      .limit(100);
    res.json(rides);
  } catch (e) {
    next(e);
  }
}

async function cancelRide(req, res, next) {
  try {
    const ride = await Ride.findById(req.params.id);
    if (!ride) throw new AppError("Ride not found", 404);
    if (!ride.userId.equals(req.user._id)) {
      throw new AppError("Not your ride", 403);
    }
    if (!["scheduled", "searching", "pending", "accepted", "confirmed", "arrived"].includes(ride.status)) {
      throw new AppError("This ride cannot be cancelled", 400);
    }
    ride.status = "cancelled";
    ride.cancelledAt = new Date();
    await ride.save();

    if (ride.driverId) {
      const driver = await Driver.findById(ride.driverId);
      if (driver) {
        driver.status = "available";
        await driver.save();
      }
    }

    const io = req.app.get("io");
    if (io) {
      io.to(`user:${req.user._id.toString()}`).emit("rideUpdate", ride.toJSON());
    }

    res.json({ message: "Ride cancelled", ride: ride.toJSON() });
  } catch (e) {
    next(e);
  }
}

async function payRide(req, res, next) {
  try {
    const ride = await Ride.findById(req.params.id);
    if (!ride) throw new AppError("Ride not found", 404);
    if (!ride.userId.equals(req.user._id)) throw new AppError("Not your ride", 403);
    const method = req.body.paymentMethod || ride.paymentMethod;
    if (!["cash", "upi", "card", "wallet"].includes(method)) throw new AppError("Invalid payment method", 400);
    if (method === "wallet") {
      if ((req.user.walletBalance || 0) < ride.fare) throw new AppError("Insufficient wallet balance", 400);
      req.user.walletBalance = Math.round((req.user.walletBalance - ride.fare) * 100) / 100;
      req.user.walletTransactions.unshift({ type: "debit", amount: ride.fare, description: `Ride ${ride._id}` });
      pushNotification(req.user, "Payment successful", `Wallet payment of Rs ${ride.fare} completed.`);
      await req.user.save();
    }
    ride.paymentMethod = method;
    ride.paymentStatus = method === "cash" ? "pending" : "paid";
    ride.paymentId = method === "cash" ? "" : `pay_${Date.now()}`;
    await ride.save();
    res.json({ message: "Payment updated", ride: ride.toJSON(), walletBalance: req.user.walletBalance });
  } catch (e) {
    next(e);
  }
}

async function wallet(req, res, next) {
  try {
    res.json({
      balance: req.user.walletBalance || 0,
      transactions: req.user.walletTransactions || [],
    });
  } catch (e) {
    next(e);
  }
}

async function addWalletMoney(req, res, next) {
  try {
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new AppError("Enter a valid amount", 400);
    req.user.walletBalance = Math.round(((req.user.walletBalance || 0) + amount) * 100) / 100;
    req.user.walletTransactions.unshift({ type: "credit", amount, description: "Wallet top-up" });
    await req.user.save();
    res.json({ message: "Wallet updated", balance: req.user.walletBalance, transactions: req.user.walletTransactions });
  } catch (e) {
    next(e);
  }
}

async function rateRide(req, res, next) {
  try {
    const ride = await Ride.findById(req.params.id);
    if (!ride) throw new AppError("Ride not found", 404);
    const rating = Number(req.body.rating);
    const feedback = String(req.body.feedback || "").trim();
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) throw new AppError("Rating must be 1 to 5", 400);
    if (req.userType === "driver") {
      if (!ride.driverId?.equals(req.driver._id)) throw new AppError("Not your ride", 403);
      ride.ratings.driverToUser = { rating, feedback, createdAt: new Date() };
    } else {
      if (!ride.userId.equals(req.user._id)) throw new AppError("Not your ride", 403);
      ride.ratings.userToDriver = { rating, feedback, createdAt: new Date() };
      if (ride.driverId) {
        const driver = await Driver.findById(ride.driverId);
        if (driver) {
          driver.rating = Math.round(((driver.rating || 5) * 0.8 + rating * 0.2) * 10) / 10;
          await driver.save();
        }
      }
    }
    await ride.save();
    res.json({ message: "Rating saved", ride: ride.toJSON() });
  } catch (e) {
    next(e);
  }
}

async function invoice(req, res, next) {
  try {
    const ride = await Ride.findById(req.params.id)
      .populate("userId", "fullName email")
      .populate("driverId", "fullName phone vehicleNumber");
    if (!ride) throw new AppError("Ride not found", 404);
    const isOwner = req.userType === "user" && (ride.userId._id || ride.userId).equals(req.user._id);
    if (!isOwner && req.user?.role !== "admin") throw new AppError("Not allowed", 403);
    res.json({
      invoiceNo: `DMC-${ride._id.toString().slice(-8).toUpperCase()}`,
      date: ride.createdAt,
      passenger: ride.userId,
      driver: ride.driverId,
      pickup: ride.pickupLocation.address,
      dropoff: ride.dropoffLocation.address,
      distanceKm: ride.distanceKm,
      fare: ride.fare,
      subtotal: ride.subtotal || ride.fare + (ride.discount || 0),
      discount: ride.discount || 0,
      paymentMethod: ride.paymentMethod,
      paymentStatus: ride.paymentStatus,
    });
  } catch (e) {
    next(e);
  }
}

module.exports = {
  estimate,
  createRide,
  currentRide,
  history,
  cancelRide,
  payRide,
  wallet,
  addWalletMoney,
  rateRide,
  invoice,
};
