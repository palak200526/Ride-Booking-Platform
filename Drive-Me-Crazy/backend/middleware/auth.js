const User = require("../models/User");
const Driver = require("../models/Driver");
const { verifyTokenString } = require("../utils/jwt");

const verifyToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      return res.status(401).json({ message: "No token provided" });
    }
    const token = authHeader.split(" ")[1];
    const decoded = verifyTokenString(token);
    const id = decoded.sub || decoded.id;
    const userType = decoded.type || 'user';
    
    if (!id) {
      return res.status(401).json({ message: "Invalid token payload" });
    }

    // Try to find user first, then driver
    let user = null;
    let driver = null;
    
    if (userType === 'driver') {
      driver = await Driver.findById(id);
      if (!driver) {
        return res.status(401).json({ message: "Driver not found" });
      }
      req.driver = driver;
      req.userType = 'driver';
    } else {
      user = await User.findById(id);
      if (!user) {
        return res.status(401).json({ message: "User not found" });
      }
      req.user = user;
      req.userType = 'user';
    }
    
    req.auth = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ message: "Admin access only" });
  }
  next();
};

const requireUser = (req, res, next) => {
  if (req.userType !== 'user' || !req.user) {
    return res.status(403).json({ message: "This action requires a passenger account" });
  }
  next();
};

const requireDriver = (req, res, next) => {
  if (req.userType !== 'driver' || !req.driver) {
    return res.status(403).json({ message: "This action requires a driver account" });
  }
  next();
};

module.exports = { verifyToken, requireAdmin, requireUser, requireDriver };
