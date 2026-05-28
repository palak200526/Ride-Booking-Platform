/**
 * If GOOGLE_MAPS_API_KEY is set, geocode an address to { lat, lng }.
 * Otherwise returns null (caller uses pseudoCoordsFromString).
 */
async function geocodeAddress(address) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key || !address || !String(address).trim()) return null;

  const q = encodeURIComponent(String(address).trim());
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${q}&key=${key}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(url, { signal: controller.signal });
    const j = await res.json();
    const loc = j.results?.[0]?.geometry?.location;
    if (loc && typeof loc.lat === "number" && typeof loc.lng === "number") {
      return { lat: loc.lat, lng: loc.lng };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { geocodeAddress };
