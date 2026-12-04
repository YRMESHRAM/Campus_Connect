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

export type LocationProviderSource =
  | 'fused-native'
  | 'core-location'
  | 'capacitor-gps'
  | 'html5-gnss'
  | 'html5-network'
  | 'imu-fusion'
  | 'google-geolocation-api'
  | 'manual-pin'
  | 'simulated';

export type LocationQuality = 'high' | 'medium' | 'coarse';

export interface GPSPosition {
  lat: number;
  lng: number;
  accuracy: number; // in meters
  altitude?: number | null;
  altitudeAccuracy?: number | null;
  heading?: number | null; // in degrees (0 = North, 90 = East)
  speed?: number | null; // in m/s
  timestamp: number;
  source?: LocationProviderSource;
  providerLabel?: string;
  quality?: LocationQuality;
  satellites?: number | null;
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
 * Classify horizontal accuracy into precision tiers.
 */
export function classifyAccuracy(accuracyMeters: number): LocationQuality {
  if (accuracyMeters <= 15) return 'high';
  if (accuracyMeters <= 60) return 'medium';
  return 'coarse';
}

/**
 * 2D Kalman Filter + Accuracy-Upgrade Snap & Stationary Drift Suppression
 * operating in local Euclidean campus meters (x = East, z = South) so that
 * high-precision GNSS fixes (3-10m) immediately override coarse initial
 * Wi-Fi/Cell/IP fixes (50-2000m) without getting rejected as outliers.
 */
export class GPSPositionFilter {
  private lastPos: GPSPosition | null = null;
  // Kalman state in campus meters: position (x, z) and velocity (vx, vz)
  private x = 0;
  private z = 0;
  private vx = 0;
  private vz = 0;
  // Position variance (m^2) and velocity variance ((m/s)^2)
  private pPos = 10000;
  private pVel = 4;
  private lastValidTimestamp = 0;
  private bestAccuracySeen = Infinity;
  private readonly processNoiseAccel: number;

  constructor(defaultAlpha = 0.45) {
    // Map legacy alpha parameter sensibly into process acceleration noise (m/s^2)
    this.processNoiseAccel = Math.max(0.35, Math.min(2.5, defaultAlpha * 2.2));
  }

  /**
   * Nudge state by IMU dead-reckoning delta (in meters) between sparse GPS fixes.
   */
  applyDeadReckoning(dxMeters: number, dzMeters: number, headingDeg: number | null, timestamp: number): GPSPosition | null {
    if (!this.lastPos) return null;
    this.x += dxMeters;
    this.z += dzMeters;
    // Grow uncertainty slightly during dead reckoning
    this.pPos = Math.min(400, this.pPos + 0.35);

    const coords = campusCoordsToGps(this.x, this.z);
    const updated: GPSPosition = {
      ...this.lastPos,
      lat: Number(coords.lat.toFixed(7)),
      lng: Number(coords.lng.toFixed(7)),
      accuracy: Math.max(this.lastPos.accuracy, Math.round(Math.sqrt(this.pPos))),
      heading: headingDeg !== null ? Number(headingDeg.toFixed(1)) : this.lastPos.heading,
      speed: 1.15,
      timestamp,
      source: 'imu-fusion',
      providerLabel: 'IMU + GNSS Sensor Fusion',
      quality: classifyAccuracy(Math.max(this.lastPos.accuracy, Math.round(Math.sqrt(this.pPos)))),
    };
    this.lastPos = updated;
    return updated;
  }

  filter(pos: GPSPosition): GPSPosition {
    const measAcc = Math.max(1.5, pos.accuracy || 15);
    const campusPt = gpsToCampusCoords(pos.lat, pos.lng);
    const quality = pos.quality ?? classifyAccuracy(measAcc);

    // 1. First fix initialization
    if (!this.lastPos) {
      this.x = campusPt.x;
      this.z = campusPt.z;
      this.vx = 0;
      this.vz = 0;
      this.pPos = measAcc * measAcc;
      this.pVel = 2.0;
      this.lastValidTimestamp = pos.timestamp;
      this.bestAccuracySeen = measAcc;

      const initPos: GPSPosition = { ...pos, accuracy: measAcc, quality };
      this.lastPos = initPos;
      return initPos;
    }

    const dt = Math.max(0.1, Math.min(30, (pos.timestamp - this.lastValidTimestamp) / 1000));
    const dxRaw = campusPt.x - this.x;
    const dzRaw = campusPt.z - this.z;
    const distMeters = Math.hypot(dxRaw, dzRaw);
    const impliedSpeed = distMeters / dt;
    const currentUncertainty = Math.sqrt(Math.max(1, this.pPos));

    // 2. Ignore degraded coarse fixes when we already have a recent accurate GNSS lock
    const timeSinceLast = (pos.timestamp - this.lastValidTimestamp) / 1000;
    if (
      this.bestAccuracySeen <= 15 &&
      measAcc > 55 &&
      timeSinceLast < 20
    ) {
      return this.lastPos;
    }

    // 3. CRITICAL FIX: If the previous state was coarse/noisy and a significantly
    //    more accurate GNSS fix just arrived, SNAP directly to the accurate fix!
    const isMajorAccuracyUpgrade =
      (currentUncertainty > 30 && measAcc <= 22) ||
      (measAcc <= 15 && measAcc < currentUncertainty * 0.45 && distMeters > 8);

    if (isMajorAccuracyUpgrade) {
      this.x = campusPt.x;
      this.z = campusPt.z;
      this.vx = 0;
      this.vz = 0;
      this.pPos = measAcc * measAcc;
      this.pVel = 1.5;
      this.lastValidTimestamp = pos.timestamp;
      this.bestAccuracySeen = Math.min(this.bestAccuracySeen, measAcc);

      const snapped: GPSPosition = {
        ...pos,
        lat: Number(pos.lat.toFixed(7)),
        lng: Number(pos.lng.toFixed(7)),
        accuracy: Number(measAcc.toFixed(1)),
        quality,
      };
      this.lastPos = snapped;
      return snapped;
    }

    // 4. Reject impossible multipath jumps ONLY when current lock is already tight
    if (currentUncertainty <= 15 && impliedSpeed > 18 && distMeters > 35 && measAcc > 10) {
      // Heavily inflate measurement variance instead of hard-dropping
      const rReject = measAcc * measAcc * 25;
      const kReject = this.pPos / (this.pPos + rReject);
      this.x += kReject * dxRaw;
      this.z += kReject * dzRaw;
      return this.lastPos;
    }

    // 5. Stationary drift suppression (eliminates random 2-5m GPS wander when standing still)
    const reportedSpeed = pos.speed ?? null;
    const isLikelyStationary =
      (reportedSpeed !== null && reportedSpeed < 0.35) &&
      distMeters < Math.max(2.2, measAcc * 0.45) &&
      dt < 8;

    // 6. Kalman Predict Step
    if (!isLikelyStationary) {
      // Dampen velocity slowly so stopping doesn't overshoot
      const velDecay = Math.exp(-dt * 0.7);
      this.x += this.vx * dt * velDecay;
      this.z += this.vz * dt * velDecay;
      this.vx *= velDecay;
      this.vz *= velDecay;
    }

    const qPos = Math.pow(this.processNoiseAccel * dt, 2) + (isLikelyStationary ? 0.05 : 0.4 * dt);
    this.pPos += this.pVel * dt * dt + qPos;
    this.pVel = Math.min(9, this.pVel + 0.25 * dt);

    // 7. Kalman Update Step weighted by inverse variance (1 / accuracy^2)
    const rMeas = isLikelyStationary ? measAcc * measAcc * 2.5 : measAcc * measAcc;
    const kalmanGain = this.pPos / (this.pPos + rMeas);

    const innovX = campusPt.x - this.x;
    const innovZ = campusPt.z - this.z;

    this.x += kalmanGain * innovX;
    this.z += kalmanGain * innovZ;
    this.pPos = Math.max(2.25, (1 - kalmanGain) * this.pPos);

    if (!isLikelyStationary && dt >= 0.25) {
      const instVx = innovX / dt;
      const instVz = innovZ / dt;
      const vGain = Math.min(0.45, kalmanGain * 0.6);
      this.vx = Math.max(-6, Math.min(6, this.vx + vGain * (instVx - this.vx)));
      this.vz = Math.max(-6, Math.min(6, this.vz + vGain * (instVz - this.vz)));
    }

    this.lastValidTimestamp = pos.timestamp;
    this.bestAccuracySeen = Math.min(this.bestAccuracySeen, measAcc);

    const filteredLatLng = campusCoordsToGps(this.x, this.z);
    const filteredAccuracy = Number(Math.min(measAcc, Math.max(1.5, Math.sqrt(this.pPos))).toFixed(1));

    // Compute heading from movement vector if device/compass didn't supply one
    let heading = pos.heading;
    const speedOut = Math.hypot(this.vx, this.vz);
    if ((heading === null || heading === undefined || isNaN(heading)) && distMeters > 0.8) {
      // North is -Z, East is +X
      const angleRad = Math.atan2(dxRaw, -dzRaw);
      heading = (angleRad * (180 / Math.PI) + 360) % 360;
    }

    const smoothed: GPSPosition = {
      ...pos,
      lat: Number(filteredLatLng.lat.toFixed(7)),
      lng: Number(filteredLatLng.lng.toFixed(7)),
      accuracy: filteredAccuracy,
      heading: heading !== null && heading !== undefined ? Number(heading.toFixed(1)) : null,
      speed: Number((reportedSpeed !== null ? reportedSpeed : speedOut).toFixed(2)),
      timestamp: pos.timestamp,
      quality: classifyAccuracy(filteredAccuracy),
    };

    this.lastPos = smoothed;
    return smoothed;
  }

  getBestAccuracy(): number {
    return this.bestAccuracySeen;
  }

  reset() {
    this.lastPos = null;
    this.x = 0;
    this.z = 0;
    this.vx = 0;
    this.vz = 0;
    this.pPos = 10000;
    this.pVel = 4;
    this.lastValidTimestamp = 0;
    this.bestAccuracySeen = Infinity;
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
