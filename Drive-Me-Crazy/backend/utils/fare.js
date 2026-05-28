/**
 * Haversine distance in kilometers.
 */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Deterministic pseudo-coordinates from a string (demo when no geocoder).
 * Keeps points in a plausible band so distances vary by address text.
 */
function pseudoCoordsFromString(s, salt = 0) {
  let h = salt;
  const str = String(s || "");
  for (let i = 0; i < str.length; i++) {
    h = (h << 5) - h + str.charCodeAt(i);
    h |= 0;
  }
  const lat = 12.92 + (Math.abs(h) % 8000) / 100000;
  const lng = 77.58 + (Math.abs(h >> 3) % 12000) / 100000;
  return { lat, lng };
}

/**
 * Peak-hour surge: 7–10 and 17–21 local server time.
 */
function surgeMultiplierAt(date = new Date()) {
  const h = date.getHours();
  const peak =
    (h >= 7 && h < 10) || (h >= 17 && h < 21);
  return peak ? Number(process.env.SURGE_PEAK || 1.35) : 1;
}

/**
 * INR-style fare: base + per km + per minute (tweak via env).
 */
const RIDE_TYPES = {
  bike: { label: "Bike", base: 25, perKm: 8, perMin: 1.2, capacity: 1 },
  mini: { label: "Mini", base: 40, perKm: 12, perMin: 2, capacity: 4 },
  sedan: { label: "Sedan", base: 60, perKm: 15, perMin: 2.5, capacity: 4 },
  suv: { label: "SUV", base: 85, perKm: 20, perMin: 3, capacity: 6 },
  standard: { label: "Mini", base: 40, perKm: 12, perMin: 2, capacity: 4 },
  premium: { label: "Sedan", base: 70, perKm: 17, perMin: 2.8, capacity: 4 },
  shared: { label: "Shared", base: 30, perKm: 9, perMin: 1.5, capacity: 2 },
};

const COUPONS = {
  WELCOME20: { type: "percent", value: 20, maxDiscount: 120 },
  FLAT50: { type: "flat", value: 50, maxDiscount: 50 },
  DMC100: { type: "flat", value: 100, maxDiscount: 100 },
};

function normalizeRideType(rideType = "mini") {
  const key = String(rideType || "mini").toLowerCase();
  return RIDE_TYPES[key] ? key : "mini";
}

function discountForCoupon(code, subtotal) {
  const normalized = String(code || "").trim().toUpperCase();
  const coupon = COUPONS[normalized];
  if (!coupon) return { code: "", discount: 0, message: normalized ? "Coupon not valid" : "" };
  const raw = coupon.type === "percent" ? subtotal * (coupon.value / 100) : coupon.value;
  return {
    code: normalized,
    discount: Math.min(coupon.maxDiscount, Math.round(raw * 100) / 100),
    message: `${normalized} applied`,
  };
}

function computeFare(distanceKm, durationMin, surge = 1, rideType = "mini", couponCode = "") {
  const type = RIDE_TYPES[normalizeRideType(rideType)];
  const base = Number(process.env.FARE_BASE || type.base);
  const perKm = Number(process.env.FARE_PER_KM || type.perKm);
  const perMin = Number(process.env.FARE_PER_MIN || type.perMin);
  const raw = base + distanceKm * perKm + durationMin * perMin;
  const subtotal = Math.max(Math.round(raw * surge * 100) / 100, base);
  const coupon = discountForCoupon(couponCode, subtotal);
  const fare = Math.max(Math.round((subtotal - coupon.discount) * 100) / 100, base);
  return fare;
}

function fareBreakdown(distanceKm, durationMin, surge = 1, rideType = "mini", couponCode = "") {
  const typeKey = normalizeRideType(rideType);
  const type = RIDE_TYPES[typeKey];
  const raw = type.base + distanceKm * type.perKm + durationMin * type.perMin;
  const subtotal = Math.max(Math.round(raw * surge * 100) / 100, type.base);
  const coupon = discountForCoupon(couponCode, subtotal);
  const fare = Math.max(Math.round((subtotal - coupon.discount) * 100) / 100, type.base);
  return {
    rideType: typeKey,
    rideTypeLabel: type.label,
    baseFare: type.base,
    perKm: type.perKm,
    perMin: type.perMin,
    subtotal,
    couponCode: coupon.code,
    couponMessage: coupon.message,
    discount: coupon.discount,
    fare,
  };
}

module.exports = {
  haversineKm,
  pseudoCoordsFromString,
  surgeMultiplierAt,
  computeFare,
  fareBreakdown,
  RIDE_TYPES,
  COUPONS,
  normalizeRideType,
};
