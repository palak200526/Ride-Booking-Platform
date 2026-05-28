const Driver = require("../models/Driver");
const Ride = require("../models/Ride");
const bcrypt = require("bcryptjs");
const AppError = require("../utils/AppError");
const { pseudoCoordsFromString } = require("../utils/fare");

// Register new driver
async function register(req, res, next) {
  try {
    const {
      fullName,
      email,
      password,
      phone,
      vehicleNumber,
      vehicleModel,
      vehicleColor,
      vehicleType = "mini",
      licenseNumber,
      documents = {},
    } = req.body;

    // Check if driver already exists
    const existingDriver = await Driver.findOne({
      $or: [{ email }, { phone }, { vehicleNumber }, { licenseNumber }],
    });
    if (existingDriver) {
      throw new AppError(
        "Driver with this email, phone, vehicle number, or license already exists",
        400
      );
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Create driver with random initial location
    const coords = pseudoCoordsFromString(vehicleNumber, 100);

    const driver = await Driver.create({
      fullName,
      email,
      password: hashedPassword,
      phone,
      vehicleNumber,
      vehicleModel,
      vehicleColor,
      vehicleType,
      licenseNumber,
      documents,
      currentLocation: {
        type: "Point",
        coordinates: [coords.lng, coords.lat],
      },
      status: "offline",
      documentStatus: "pending",
    });

    res.status(201).json({
      message: "Driver registered successfully",
      driver: driver.toJSON(),
    });
  } catch (e) {
    next(e);
  }
}

// List all drivers (admin only)
async function listDrivers(req, res, next) {
  try {
    const { status } = req.query;
    const filter = status ? { status } : {};

    const drivers = await Driver.find(filter)
      .select("fullName email phone vehicleNumber vehicleModel vehicleColor status rating totalRides earnings createdAt")
      .sort({ createdAt: -1 });
    res.json(drivers);
  } catch (e) {
    next(e);
  }
}

// Get driver profile
async function getProfile(req, res, next) {
  try {
    const driver = await Driver.findById(req.driver._id);
    if (!driver) throw new AppError("Driver not found", 404);
    res.json(driver);
  } catch (e) {
    next(e);
  }
}

// Update driver availability
async function updateAvailability(req, res, next) {
  try {
    const { status } = req.body;
    if (!["available", "busy", "offline"].includes(status)) {
      throw new AppError("Invalid status. Must be available, busy, or offline", 400);
    }

    const driver = await Driver.findById(req.driver._id);
    if (!driver) throw new AppError("Driver not found", 404);

    driver.status = status;
    await driver.save();

    res.json({ message: "Availability updated", driver });
  } catch (e) {
    next(e);
  }
}

// Update driver location
async function updateLocation(req, res, next) {
  try {
    const { coordinates } = req.body;
    if (!Array.isArray(coordinates) || coordinates.length !== 2) {
      throw new AppError("Coordinates must be [longitude, latitude]", 400);
    }

    const [lng, lat] = coordinates;
    if (typeof lng !== "number" || typeof lat !== "number") {
      throw new AppError("Invalid coordinates", 400);
    }

    const driver = await Driver.findById(req.driver._id);
    if (!driver) throw new AppError("Driver not found", 404);

    driver.currentLocation = {
      type: "Point",
      coordinates: [lng, lat],
    };
    await driver.save();

    res.json({ message: "Location updated", driver });
  } catch (e) {
    next(e);
  }
}

// Get driver earnings
async function getEarnings(req, res, next) {
  try {
    const driver = await Driver.findById(req.driver._id);
    if (!driver) throw new AppError("Driver not found", 404);

    // Get completed rides for this driver
    const completedRides = await Ride.find({
      driverId: driver._id,
      status: "completed"
    }).sort({ createdAt: -1 });

    // Calculate earnings
    const totalEarnings = completedRides.reduce((sum, ride) => sum + (ride.fare || 0), 0);
    const todayEarnings = completedRides
      .filter(ride => {
        const rideDate = new Date(ride.completedAt);
        const today = new Date();
        return rideDate.toDateString() === today.toDateString();
      })
      .reduce((sum, ride) => sum + (ride.fare || 0), 0);

    res.json({
      totalEarnings: driver.earnings,
      todayEarnings,
      totalRides: driver.totalRides,
      rating: driver.rating,
      recentRides: completedRides.slice(0, 10)
    });
  } catch (e) {
    next(e);
  }
}

async function rideRequests(req, res, next) {
  try {
    const driver = await Driver.findById(req.driver._id);
    if (!driver) throw new AppError("Driver not found", 404);
    const rides = await Ride.find({
      status: { $in: ["searching", "pending"] },
      rideType: { $in: [driver.vehicleType, "standard", "premium", "shared"] },
    })
      .populate("userId", "fullName email")
      .sort({ createdAt: -1 })
      .limit(20);
    res.json(rides);
  } catch (e) {
    next(e);
  }
}

async function decideRide(req, res, next) {
  try {
    const ride = await Ride.findById(req.params.id);
    if (!ride) throw new AppError("Ride not found", 404);
    const decision = req.body.decision === "reject" ? "reject" : "accept";
    if (!["searching", "pending"].includes(ride.status)) {
      throw new AppError("Ride is no longer available", 400);
    }
    if (decision === "reject") {
      ride.status = "rejected";
      await ride.save();
      return res.json({ message: "Ride rejected", ride: ride.toJSON() });
    }
    const driver = await Driver.findById(req.driver._id);
    if (!driver || driver.status === "busy" || driver.blocked || driver.documentStatus === "rejected") {
      throw new AppError("Driver cannot accept rides right now", 400);
    }
    const offeredFare = Number(req.body.fare);
    if (Number.isFinite(offeredFare) && offeredFare > 0) {
      ride.fare = Math.round(offeredFare * 100) / 100;
      ride.subtotal = Math.max(ride.subtotal || 0, ride.fare + (ride.discount || 0));
    }
    ride.driverId = driver._id;
    ride.simulatedDriverName = driver.fullName;
    ride.status = "confirmed";
    ride.confirmedAt = new Date();
    driver.status = "busy";
    await driver.save();
    await ride.save();
    const io = req.app.get("io");
    if (io) io.to(`user:${ride.userId.toString()}`).emit("rideUpdate", ride.toJSON());
    setTimeout(async () => {
      const currentRide = await Ride.findById(ride._id);
      if (!currentRide || currentRide.status !== "confirmed") return;
      currentRide.status = "completed";
      currentRide.completedAt = new Date();
      currentRide.paymentStatus = currentRide.paymentMethod === "cash" ? "pending" : "paid";
      await currentRide.save();

      const currentDriver = await Driver.findById(driver._id);
      if (currentDriver) {
        currentDriver.status = "available";
        currentDriver.currentLocation = currentRide.dropoffLocation.coordinates;
        currentDriver.totalRides += 1;
        currentDriver.earnings += currentRide.fare || 0;
        await currentDriver.save();
      }

      if (io) io.to(`user:${currentRide.userId.toString()}`).emit("rideUpdate", currentRide.toJSON());
    }, Number(process.env.RIDE_COMPLETE_MS || 15000));
    res.json({ message: "Ride accepted", ride: ride.toJSON() });
  } catch (e) {
    next(e);
  }
}

async function uploadDocuments(req, res, next) {
  try {
    const driver = await Driver.findById(req.driver._id);
    if (!driver) throw new AppError("Driver not found", 404);
    driver.documents = {
      drivingLicense: String(req.body.drivingLicense || driver.documents?.drivingLicense || "").trim(),
      vehicleRc: String(req.body.vehicleRc || driver.documents?.vehicleRc || "").trim(),
      insurance: String(req.body.insurance || driver.documents?.insurance || "").trim(),
    };
    driver.documentStatus = "pending";
    await driver.save();
    res.json({ message: "Documents uploaded for review", driver: driver.toJSON() });
  } catch (e) {
    next(e);
  }
}

// Find available drivers near a location
async function findNearbyDrivers(req, res, next) {
  try {
    const { coordinates, maxDistance = 10000 } = req.query; // maxDistance in meters
    
    if (!coordinates) {
      throw new AppError("Coordinates are required", 400);
    }

    const [lng, lat] = coordinates.split(',').map(Number);
    if (isNaN(lng) || isNaN(lat)) {
      throw new AppError("Invalid coordinates format", 400);
    }

    const drivers = await Driver.find({
      status: "available",
      currentLocation: {
        $near: {
          $geometry: {
            type: "Point",
            coordinates: [lng, lat]
          },
          $maxDistance: maxDistance
        }
      }
    }).select("fullName phone vehicleNumber vehicleModel vehicleColor rating currentLocation");

    res.json({ drivers });
  } catch (e) {
    next(e);
  }
}

// Remove driver
async function removeDriver(req, res, next) {
  try {
    const driver = await Driver.findById(req.params.id);
    if (!driver) throw new AppError("Driver not found", 404);
    if (driver.status === "busy") {
      throw new AppError("Cannot remove a busy driver", 400);
    }
    await driver.deleteOne();
    res.json({ message: "Driver removed" });
  } catch (e) {
    next(e);
  }
}

module.exports = {
  register,
  listDrivers,
  getProfile,
  updateAvailability,
  updateLocation,
  getEarnings,
  findNearbyDrivers,
  rideRequests,
  decideRide,
  uploadDocuments,
  removeDriver,
};
