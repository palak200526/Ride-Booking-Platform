const express = require("express");
const { body } = require("express-validator");
const authController = require("../controllers/authController");
const { verifyToken } = require("../middleware/auth");
const validateRequest = require("../middleware/validateRequest");

const router = express.Router();

router.post(
  "/signup",
  [
    body("fullName").trim().notEmpty().withMessage("Name is required"),
    body("email").trim().isEmail(),
    body("password").isLength({ min: 6 }).withMessage("Password must be at least 6 characters"),
  ],
  validateRequest,
  authController.register
);

router.post(
  "/login",
  [
    body("email").trim().isEmail(),
    body("password").notEmpty(),
  ],
  validateRequest,
  authController.login
);

router.get("/me", verifyToken, authController.me);
router.patch("/profile", verifyToken, authController.updateProfile);
router.post("/otp/send", [body("email").trim().isEmail()], validateRequest, authController.sendOtp);
router.post("/otp/verify", [body("email").trim().isEmail(), body("code").notEmpty()], validateRequest, authController.verifyOtp);
router.post("/forgot-password", [body("email").trim().isEmail()], validateRequest, authController.forgotPassword);
router.post(
  "/reset-password",
  [body("email").trim().isEmail(), body("code").notEmpty(), body("password").isLength({ min: 6 })],
  validateRequest,
  authController.resetPassword
);
router.post("/social-login", [body("email").trim().isEmail()], validateRequest, authController.socialLogin);
router.get("/notifications", verifyToken, authController.notifications);

module.exports = router;
