function errorHandler(err, req, res, next) {
  const status =
    typeof err.statusCode === "number" ? err.statusCode : 500;
  const message =
    status === 500 && process.env.NODE_ENV === "production"
      ? "Internal server error"
      : err.message || "Server error";

  if (status >= 500) {
    console.error("🔥", err);
  }

  res.status(status).json({
    message,
    ...(err.errors && { errors: err.errors }),
  });
}

module.exports = errorHandler;
