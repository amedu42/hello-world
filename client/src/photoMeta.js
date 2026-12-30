// Owner monitoring: where and when each site photo was taken, so Proj4D can check it against the site.
// Two sources, both read before the photo is resized (resizing drops what the camera stored):
// the time and place the camera stored in the photo, and where the phone is when the photo is added.

let exifr = null;
const loadExifr = () => (exifr ||= import('exifr').then((m) => m.default || m));

const pad = (n) => String(n).padStart(2, '0');
/** A camera time like 2026:12:30 09:14:00 (local, no zone) as "2026-12-30T09:14". */
function isoLocal(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
  // exifr gives a Date read as the browser's local time; write it back the same way so the clock time is kept.
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** { taken_at, photo_lat, photo_lng } from the photo file, as far as it has them. */
export async function readPhotoMeta(file) {
  try {
    const lib = await loadExifr();
    const tags = await lib.parse(file, { pick: ['DateTimeOriginal', 'CreateDate', 'latitude', 'longitude', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'], gps: true });
    if (!tags) return {};
    const taken = tags.DateTimeOriginal || tags.CreateDate;
    return {
      taken_at: isoLocal(taken instanceof Date ? taken : null),
      photo_lat: Number.isFinite(tags.latitude) ? tags.latitude : null,
      photo_lng: Number.isFinite(tags.longitude) ? tags.longitude : null,
    };
  } catch {
    return {};
  }
}

let lastFix = null;
/** Where the phone is now, or null (refused, not available, or no fix in 15 seconds). A fix up to 2 minutes old is reused. */
export function deviceLocation() {
  if (lastFix && Date.now() - lastFix.at < 120000) return Promise.resolve(lastFix.loc);
  if (!navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { device_lat: pos.coords.latitude, device_lng: pos.coords.longitude, device_acc: Math.round(pos.coords.accuracy || 0) };
        lastFix = { at: Date.now(), loc };
        resolve(loc);
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  });
}

/** Photos taken with the camera button have no stored time on some phones; the moment it was added is close enough. */
export const nowLocal = () => isoLocal(new Date());
