/**
 * GPS Utilities for Campus Connect 3D Map
 * Maps geographic coordinates (Latitude, Longitude) to 3D Scene Coordinates (X, Z)
 * 
 * Verified reference coordinates for S.B. Jain Institute of Technology,
 * Management & Research (Yerla, Katol Road, Nagpur, Maharashtra)
 */

// S.B. Jain Institute Reference Center (Campus Courtyard / Central Lawn origin 0,0,0)
export const CAMPUS_GPS_CENTER = {
  lat: 21.212922,
  lng: 78.973213,
  elevation: 0,
};

// Earth metric factors at 21.21° Latitude:
// 1 deg Lat ≈ 110,740 m (1m North ≈ +0.000009030 deg Lat)
// 1 deg Lng ≈ 111,320 * cos(21.212922°) ≈ 103,778 m (1m East ≈ +0.000009636 deg Lng)
export const METERS_PER_DEG_LAT = 110740;
export const METERS_PER_DEG_LNG = 103778;
export const LAT_PER_METER = 1 / METERS_PER_DEG_LAT;
export const LNG_PER_METER = 1 / METERS_PER_DEG_LNG;

// Campus boundary radius in meters (entire campus footprint is ~400m x 400m)
export const CAMPUS_RADIUS_METERS = 500;

export interface GPSPosition {
  lat: number;
  lng: number;
  accuracy: number; // in meters
  altitude?: number | null;
  heading?: number | null; // in degrees (0 = North, 90 = East)
  speed?: number | null; // in m/s
  timestamp: number;
}

export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

/**
 * Converts GPS Latitude and Longitude to 3D Map Coordinates (X, Z).
 * Three.js coordinate system: +X is East, -Z is North.
 * World origin (0, 0, 0) corresponds to CAMPUS_GPS_CENTER.
 */
export function gpsToCampusCoords(lat: number, lng: number): Vector3D {
  const dLat = lat - CAMPUS_GPS_CENTER.lat;
  const dLng = lng - CAMPUS_GPS_CENTER.lng;

  // Convert delta degrees to meters
  const metersNorth = dLat * METERS_PER_DEG_LAT;
  const metersEast = dLng * METERS_PER_DEG_LNG;

  // Three.js axes: +X is East, -Z is North
  const x = metersEast;
  const z = -metersNorth;

  return { x, y: 0.55, z };
}

/**
 * Converts 3D Map Coordinates (X, Z) back to GPS Latitude and Longitude.
 * Exact mathematical inverse of gpsToCampusCoords.
 */
export function campusCoordsToGps(x: number, z: number): { lat: number; lng: number } {
  const metersEast = x;
  const metersNorth = -z;

  const dLat = metersNorth * LAT_PER_METER;
  const dLng = metersEast * LNG_PER_METER;

  return {
    lat: Number((CAMPUS_GPS_CENTER.lat + dLat).toFixed(6)),
    lng: Number((CAMPUS_GPS_CENTER.lng + dLng).toFixed(6)),
  };
}

/**
 * Calculates straight-line distance in meters between two GPS coordinates using the Haversine formula
 */
export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000; // Earth radius in meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLng / 2) *
    Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Checks if a given GPS coordinate is within the campus radius
 */
export function isWithinCampus(lat: number, lng: number): boolean {
  const distance = calculateDistanceMeters(
    lat,
    lng,
    CAMPUS_GPS_CENTER.lat,
    CAMPUS_GPS_CENTER.lng
  );
  return distance <= CAMPUS_RADIUS_METERS;
}

/**
 * Key campus landmarks precisely aligned with 3D scene nodes in campus-3d.html
 */
export const CAMPUS_LANDMARKS = [
  { id: 'MAIN_GATE', name: 'S.B. Jain Main Gate', lat: 21.212380, lng: 78.973194, block: 'GROUND', floor: 0, x: -2, z: 60 },
  { id: 'PARKING', name: 'Parking Area A', lat: 21.212669, lng: 78.973194, block: 'GROUND', floor: 0, x: -2, z: 28 },
  { id: 'ENTRANCE_F', name: 'Entrance (F004-F005)', lat: 21.212960, lng: 78.972712, block: 'F', floor: 0, x: -52, z: -4.2 },
  { id: 'ADM', name: 'Admin Block Entrance', lat: 21.213139, lng: 78.973155, block: 'ADM', floor: 0, x: -6, z: -24 },
  { id: 'BLOCK_M', name: 'Block M Entrance', lat: 21.212767, lng: 78.973598, block: 'M', floor: 0, x: 40, z: 16 },
  { id: 'BLOCK_B', name: 'Block B Entrance', lat: 21.212731, lng: 78.973290, block: 'B', floor: 0, x: 8, z: 21.2 },
  { id: 'BLOCK_E', name: 'Block E Entrance', lat: 21.212747, lng: 78.972693, block: 'E', floor: 0, x: -54, z: 19.4 },
  { id: 'CANTEEN', name: 'Campus Canteen', lat: 21.213789, lng: 78.972403, block: 'CANTEEN', floor: 0, x: -84, z: -96 },
];

/**
 * Finds the nearest campus landmark for a given GPS location
 */
export function findNearestLandmark(lat: number, lng: number) {
  let nearest = CAMPUS_LANDMARKS[0];
  let minDistance = Infinity;

  for (const lm of CAMPUS_LANDMARKS) {
    const dist = calculateDistanceMeters(lat, lng, lm.lat, lm.lng);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = lm;
    }
  }

  return { landmark: nearest, distanceMeters: minDistance };
}

/**
 * Clamps or projects an off-campus coordinate to the nearest campus gateway/node.
 * Ensures off-campus testing cleanly positions the cursor on the campus entry.
 */
export function projectToCampus(lat: number, lng: number): { lat: number; lng: number; x: number; z: number; isClamped: boolean; distanceToCampus: number } {
  const dist = calculateDistanceMeters(lat, lng, CAMPUS_GPS_CENTER.lat, CAMPUS_GPS_CENTER.lng);
  if (dist <= CAMPUS_RADIUS_METERS) {
    const coords = gpsToCampusCoords(lat, lng);
    return {
      lat,
      lng,
      x: coords.x,
      z: coords.z,
      isClamped: false,
      distanceToCampus: 0,
    };
  }

  // Off campus: project to Main Gate
  const mainGate = CAMPUS_LANDMARKS[0];
  return {
    lat: mainGate.lat,
    lng: mainGate.lng,
    x: mainGate.x,
    z: mainGate.z,
    isClamped: true,
    distanceToCampus: dist,
  };
}

/**
 * Exponential Moving Average (EMA) and outlier rejection filter for real-time GPS fixes.
 * Smooths high-frequency GPS jitter while maintaining responsiveness to real movement.
 */
export class GPSPositionFilter {
  private lastPos: GPSPosition | null = null;
  private readonly defaultAlpha: number;

  constructor(defaultAlpha = 0.45) {
    this.defaultAlpha = defaultAlpha;
  }

  filter(pos: GPSPosition): GPSPosition {
    if (!this.lastPos) {
      this.lastPos = { ...pos };
      return pos;
    }

    const dt = Math.max(0.1, (pos.timestamp - this.lastPos.timestamp) / 1000);
    const dist = calculateDistanceMeters(this.lastPos.lat, this.lastPos.lng, pos.lat, pos.lng);
    const speed = dist / dt;

    // Adapt smoothing factor based on GPS accuracy:
    // If accuracy is high (< 5m), trust fix more (alpha higher)
    // If accuracy is poor (> 20m), smooth more aggressively (alpha lower)
    let alpha = this.defaultAlpha;
    if (pos.accuracy <= 5) {
      alpha = 0.70;
    } else if (pos.accuracy > 25) {
      alpha = 0.20;
    }

    // Outlier rejection: if walking speed > 15 m/s (~54 km/h) and jump > 30m, dampen spike
    if (speed > 15 && dist > 30) {
      alpha = 0.08;
    }

    const smoothedLat = this.lastPos.lat + alpha * (pos.lat - this.lastPos.lat);
    const smoothedLng = this.lastPos.lng + alpha * (pos.lng - this.lastPos.lng);

    // Compute heading from movement vector if device didn't report one
    let heading = pos.heading;
    if ((heading === null || heading === undefined || isNaN(heading)) && dist > 0.6) {
      const dLat = (pos.lat - this.lastPos.lat) * METERS_PER_DEG_LAT;
      const dLng = (pos.lng - this.lastPos.lng) * METERS_PER_DEG_LNG;
      const angleRad = Math.atan2(dLng, dLat); // angle from North (0 rad) clockwise
      heading = (angleRad * (180 / Math.PI) + 360) % 360;
    }

    const smoothed: GPSPosition = {
      ...pos,
      lat: Number(smoothedLat.toFixed(7)),
      lng: Number(smoothedLng.toFixed(7)),
      heading: heading !== null && heading !== undefined ? Number(heading.toFixed(1)) : null,
      speed: Number(speed.toFixed(2)),
      timestamp: pos.timestamp,
    };

    this.lastPos = smoothed;
    return smoothed;
  }

  reset() {
    this.lastPos = null;
  }
}

/**
 * Parses coordinates from text strings, decimal lat/lng, or Google Maps links/strings.
 * e.g. "21.212922, 78.973213" or "@21.212922,78.973213" or "21.2129° N, 78.9732° E"
 */
export function parseCoordinates(input: string): { lat: number; lng: number } | null {
  if (!input) return null;
  const decMatch = input.match(/@?(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (decMatch) {
    const lat = parseFloat(decMatch[1]);
    const lng = parseFloat(decMatch[2]);
    if (!isNaN(lat) && !isNaN(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }
  const degMatch = input.match(/(\d+\.?\d*)\s*°?\s*([NS])\s*,\s*(\d+\.?\d*)\s*°?\s*([EW])/i);
  if (degMatch) {
    let lat = parseFloat(degMatch[1]);
    if (degMatch[2].toUpperCase() === 'S') lat = -lat;
    let lng = parseFloat(degMatch[3]);
    if (degMatch[4].toUpperCase() === 'W') lng = -lng;
    return { lat, lng };
  }
  return null;
}
