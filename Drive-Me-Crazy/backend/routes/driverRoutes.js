const express = require("express");
const { body, query } = require("express-validator");
const driverController = require("../controllers/driverController");
const { verifyToken, requireDriver, requireAdmin } = require("../middleware/auth");
const validateRequest = require("../middleware/validateRequest");

const router = express.Router();

// Driver registration (public)
router.post(
  "/register",
  [
    body("fullName").trim().isLength({ min: 2, max: 50 }).withMessage("Full name must be 2-50 characters"),
    body("email").isEmail().normalizeEmail().withMessage("Valid email required"),
    body("password").isLength({ min: 6 }).withMessage("Password must be at least 6 characters"),
    body("phone").trim().isLength({ min: 10, max: 15 }).withMessage("Valid phone number required"),
    body("vehicleNumber").trim().isLength({ min: 3 }).withMessage("Vehicle number required"),
    body("vehicleModel").trim().isLength({ min: 2 }).withMessage("Vehicle model required"),
    body("vehicleColor").trim().isLength({ min: 2 }).withMessage("Vehicle color required"),
    body("vehicleType").optional().isIn(["bike", "mini", "sedan", "suv"]).withMessage("Invalid vehicle type"),
    body("licenseNumber").trim().isLength({ min: 5 }).withMessage("License number required"),
  ],
  validateRequest,
  driverController.register
);

// List all drivers (admin only)
router.get(
  "/",
  [
    query("status").optional().isIn(["available", "busy", "offline"]).withMessage("Invalid status")
  ],
  verifyToken,
  requireAdmin,
  validateRequest,
  driverController.listDrivers
);

// Driver profile (protected)
router.get("/profile", verifyToken, requireDriver, driverController.getProfile);

// Update availability (protected)
router.patch(
  "/availability",
  [body("status").isIn(["available", "busy", "offline"]).withMessage("Invalid status")],
  verifyToken,
  requireDriver,
  validateRequest,
  driverController.updateAvailability
);

// Update location (protected)
router.patch(
  "/location",
  [
    body("coordinates").isArray({ min: 2, max: 2 }).withMessage("Coordinates must be [lng, lat]"),
    body("coordinates.*").isNumeric().withMessage("Coordinates must be numbers")
  ],
  verifyToken,
  requireDriver,
  validateRequest,
  driverController.updateLocation
);

// Get earnings (protected)
router.get("/earnings", verifyToken, requireDriver, driverController.getEarnings);
router.get("/requests", verifyToken, requireDriver, driverController.rideRequests);
router.patch("/:id/decision", verifyToken, requireDriver, driverController.decideRide);
router.post("/documents", verifyToken, requireDriver, driverController.uploadDocuments);

// Find nearby drivers (public)
router.get(
  "/nearby",
  [
    query("coordinates").notEmpty().withMessage("Coordinates required"),
    query("maxDistance").optional().isNumeric().withMessage("Max distance must be numeric")
  ],
  validateRequest,
  driverController.findNearbyDrivers
);

router.delete("/:id", verifyToken, requireAdmin, driverController.removeDriver);

module.exports = router;
