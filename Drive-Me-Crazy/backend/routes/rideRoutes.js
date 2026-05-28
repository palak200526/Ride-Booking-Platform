const express = require("express");
const { body } = require("express-validator");
const rideController = require("../controllers/rideController");
const { verifyToken, requireUser } = require("../middleware/auth");
const validateRequest = require("../middleware/validateRequest");

const router = express.Router();

router.post(
  "/estimate",
  [
    body("pickupAddress").trim().notEmpty(),
    body("dropoffAddress").trim().notEmpty(),
  ],
  validateRequest,
  rideController.estimate
);

router.post("/", verifyToken, requireUser, rideController.createRide);

router.get("/current", verifyToken, requireUser, rideController.currentRide);

router.get("/history", verifyToken, requireUser, rideController.history);

router.patch("/:id/cancel", verifyToken, requireUser, rideController.cancelRide);
router.post("/:id/pay", verifyToken, requireUser, rideController.payRide);
router.post("/:id/rate", verifyToken, rideController.rateRide);
router.get("/:id/invoice", verifyToken, rideController.invoice);
router.get("/wallet/summary", verifyToken, requireUser, rideController.wallet);
router.post("/wallet/add-money", verifyToken, requireUser, rideController.addWalletMoney);

module.exports = router;
