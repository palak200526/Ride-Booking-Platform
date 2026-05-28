const express = require("express");
const { body } = require("express-validator");
const adminController = require("../controllers/adminController");
const { verifyToken, requireAdmin } = require("../middleware/auth");
const validateRequest = require("../middleware/validateRequest");

const router = express.Router();

router.use(verifyToken, requireAdmin);

router.get("/users", adminController.listUsers);
router.get("/drivers", adminController.listDrivers);
router.get("/rides", adminController.listRides);
router.get("/analytics", adminController.analytics);
router.patch("/drivers/:id/documents", adminController.approveDriverDocuments);
router.patch("/accounts/:id/block", adminController.blockAccount);

router.put(
  "/rides/:id/status",
  [body("status").isIn(["searching", "pending", "confirmed", "completed", "cancelled"])],
  validateRequest,
  adminController.updateRideStatus
);

module.exports = router;
