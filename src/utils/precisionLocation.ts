/**
 * Multi-Provider Precision Location Engine for Campus Connect
 *
 * Orchestrates every available high-accuracy positioning source in priority order:
 *  1. Native Mobile Bridges (when hosted inside Android/iOS/Capacitor WebViews):
 *     - Capacitor Geolocation Plugin (FusedLocationProvider / CoreLocation)
 *     - Android WebView FusedLocationProviderApi Bridge (PRIORITY_HIGH_ACCURACY)
 *     - iOS WKWebView CoreLocation Bridge (kCLLocationAccuracyBestForNavigation)
 *  2. HTML5 High-Accuracy Geolocation API (`navigator.geolocation`)
 *     - Delegates to Android FusedLocationProvider / iOS CoreLocation on mobile browsers
 *     - Dual-stream acquisition: parallel burst `getCurrentPosition` + `watchPosition`
 *       with `enableHighAccuracy: true, maximumAge: 0`
 *     - Accuracy-gated best-fix locking (coarse Wi-Fi/Cell fixes never poison GNSS)
 *  3. Device IMU Sensor Fusion (Compass/Magnetometer + Step Dead Reckoning)
 *     - `AbsoluteOrientationSensor` / `deviceorientationabsolute` / `webkitCompassHeading`
 *     - `DeviceMotionEvent` step impulse detector bridges indoor GNSS gaps
 *  4. Google Maps Geolocation API / Network Fallback
 *     - Optional `VITE_GOOGLE_MAPS_API_KEY` network/Wi-Fi triangulation when hardware GNSS fails
 */

import {
  GPSPosition,
  GPSPositionFilter,
  LocationProviderSource,
  classifyAccuracy,
} from './gpsUtils';

export interface LocationDiagnostics {
  isSecureContext: boolean;
  permissionState: 'granted' | 'prompt' | 'denied' | 'unsupported';
  detectedCapabilities: string[];
  activeProvider: string;
  samplesReceived: number;
  bestAccuracyMeters: number | null;
  headingDegrees: number | null;
  stepCount: number;
  environmentHint: string | null;
}

export interface PrecisionLocationCallbacks {
  onPosition: (pos: GPSPosition, diagnostics: LocationDiagnostics) => void;
  onStatusChange: (
    status: 'idle' | 'acquiring' | 'active' | 'denied' | 'error',
    errorMessage?: string | null
  ) => void;
  onHeading?: (headingDeg: number) => void;
  onDiagnostics?: (diagnostics: LocationDiagnostics) => void;
}

declare global {
  interface Window {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
      Plugins?: {
        Geolocation?: {
          checkPermissions?: () => Promise<{ location?: string; coarseLocation?: string }>;
          requestPermissions?: () => Promise<{ location?: string; coarseLocation?: string }>;
          watchPosition: (
            options: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
            callback: (position: any, err?: any) => void
          ) => Promise<string>;
          clearWatch: (options: { id: string }) => Promise<void>;
          getCurrentPosition?: (options: {
            enableHighAccuracy?: boolean;
            timeout?: number;
            maximumAge?: number;
          }) => Promise<any>;
        };
      };
    };
    AndroidLocationBridge?: {
      startFusedLocation?: (priority: number, intervalMs: number, minDistanceMeters: number) => void;
      stopFusedLocation?: () => void;
      getLastKnownLocation?: () => string | null;
    };
    AndroidFusedLocation?: {
      requestHighAccuracyUpdates?: (intervalMs: number) => void;
      stopUpdates?: () => void;
    };
    webkit?: {
      messageHandlers?: {
        coreLocation?: { postMessage: (msg: any) => void };
        locationHandler?: { postMessage: (msg: any) => void };
      };
    };
    __onNativeLocationUpdate?: (payload: any) => void;
    __onCoreLocationUpdate?: (payload: any) => void;
    AbsoluteOrientationSensor?: any;
  }
}

function detectEnvironmentCapabilities(): string[] {
  const caps: string[] = [];
  if (typeof window === 'undefined') return caps;

  if (window.Capacitor?.Plugins?.Geolocation) {
    caps.push(`Capacitor (${window.Capacitor.getPlatform?.() || 'native'})`);
  }
  if (window.AndroidLocationBridge || window.AndroidFusedLocation) {
    caps.push('Android FusedLocationProvider (PRIORITY_HIGH_ACCURACY)');
  }
  if (window.webkit?.messageHandlers?.coreLocation || window.webkit?.messageHandlers?.locationHandler) {
    caps.push('iOS CoreLocation (kCLLocationAccuracyBestForNavigation)');
  }
  if ('geolocation' in navigator) {
    caps.push('HTML5 Geolocation API (High Accuracy GNSS)');
  }
  if ('AbsoluteOrientationSensor' in window || 'DeviceOrientationEvent' in window) {
    caps.push('Compass / Orientation Sensor');
  }
  if ('DeviceMotionEvent' in window) {
    caps.push('Accelerometer Step Dead-Reckoning');
  }
  if (getGoogleGeolocationApiKey()) {
    caps.push('Google Geolocation API (Wi-Fi/Cell)');
  }
  return caps;
}

function getGoogleGeolocationApiKey(): string | null {
  try {
    const envKey = (import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY;
    if (envKey && typeof envKey === 'string' && envKey.trim().length > 10) {
      return envKey.trim();
    }
    const storedKey = window.localStorage?.getItem('campus_google_geolocation_key');
    if (storedKey && storedKey.trim().length > 10) {
      return storedKey.trim();
    }
  } catch {
    // ignore storage access issues
  }
  return null;
}

function isLikelyMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
}

function inferHtml5ProviderLabel(accuracyMeters: number): {
  source: LocationProviderSource;
  label: string;
} {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);

  if (accuracyMeters <= 18) {
    if (isAndroid) {
      return { source: 'html5-gnss', label: 'Android Fused GNSS (High Accuracy)' };
    }
    if (isIOS) {
      return { source: 'html5-gnss', label: 'iOS CoreLocation GNSS (Best)' };
    }
    return { source: 'html5-gnss', label: 'Hardware GNSS Satellite Lock' };
  }

  if (accuracyMeters <= 80) {
    return { source: 'html5-network', label: 'Wi-Fi / Hybrid Positioning' };
  }

  return { source: 'html5-network', label: 'Coarse Network / IP Location' };
}

export class PrecisionLocationEngine {
  private filter = new GPSPositionFilter(0.5);
  private watchId: number | null = null;
  private capacitorWatchId: string | null = null;
  private burstTimers: number[] = [];
  private orientationListener: ((e: DeviceOrientationEvent) => void) | null = null;
  private motionListener: ((e: DeviceMotionEvent) => void) | null = null;
  private nativeEventListener: ((e: Event) => void) | null = null;
  private absSensor: any = null;
  private running = false;

  private samplesReceived = 0;
  private bestRawPos: GPSPosition | null = null;
  private bestAccuracySeen: number | null = null;
  private lastGnssTimestamp = 0;
  private lastStepTimestamp = 0;
  private deadReckoningDriftMeters = 0;
  private currentHeading: number | null = null;
  private stepCount = 0;
  private activeProvider = 'Initializing…';
  private permissionState: LocationDiagnostics['permissionState'] = 'prompt';
  private callbacks: PrecisionLocationCallbacks;

  constructor(callbacks: PrecisionLocationCallbacks) {
    this.callbacks = callbacks;
  }

  /**
   * Call directly inside a user-click event handler so iOS 13+ grants
   * CoreLocation compass + DeviceMotion accelerometer sensor permissions.
   */
  async requestSensorPermissions(): Promise<void> {
    try {
      const DOME = (window as any).DeviceMotionEvent;
      if (DOME && typeof DOME.requestPermission === 'function') {
        await DOME.requestPermission().catch(() => null);
      }
      const DOE = (window as any).DeviceOrientationEvent;
      if (DOE && typeof DOE.requestPermission === 'function') {
        await DOE.requestPermission().catch(() => null);
      }
    } catch {
      // Sensor permission unavailable or non-iOS browser
    }
  }

  getDiagnostics(): LocationDiagnostics {
    const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
    const isMobile = isLikelyMobileDevice();

    let environmentHint: string | null = null;
    if (!isSecure) {
      environmentHint =
        'Page is not running over HTTPS. Browsers restrict precise hardware GPS to HTTPS or localhost.';
    } else if (this.bestAccuracySeen !== null && this.bestAccuracySeen > 80) {
      environmentHint = isMobile
        ? 'Getting coarse network fix. Enable Precise Location & GPS/High Accuracy in phone settings and step near an open sky/window.'
        : 'Desktop/laptop browsers lack a hardware GNSS chip and estimate location via Wi-Fi/IP (~50–2000m). Open on a mobile phone for ±3–8m satellite GPS.';
    }

    return {
      isSecureContext: isSecure,
      permissionState: this.permissionState,
      detectedCapabilities: detectEnvironmentCapabilities(),
      activeProvider: this.activeProvider,
      samplesReceived: this.samplesReceived,
      bestAccuracyMeters: this.bestAccuracySeen !== null ? Number(this.bestAccuracySeen.toFixed(1)) : null,
      headingDegrees: this.currentHeading,
      stepCount: this.stepCount,
      environmentHint,
    };
  }

  private emitDiagnostics() {
    this.callbacks.onDiagnostics?.(this.getDiagnostics());
  }

  async start(): Promise<void> {
    this.stop();
    this.running = true;
    this.filter.reset();
    this.samplesReceived = 0;
    this.bestRawPos = null;
    this.bestAccuracySeen = null;
    this.lastGnssTimestamp = 0;
    this.deadReckoningDriftMeters = 0;
    this.stepCount = 0;
    this.activeProvider = 'Probing High-Accuracy Providers…';

    this.callbacks.onStatusChange('acquiring', null);

    // Pre-check Permissions API
    if (typeof navigator !== 'undefined' && 'permissions' in navigator) {
      try {
        const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        this.permissionState = status.state as LocationDiagnostics['permissionState'];
        if (status.state === 'denied') {
          this.activeProvider = 'Permission Denied';
          this.emitDiagnostics();
          this.callbacks.onStatusChange(
            'denied',
            'Location permission is blocked in your browser. Click the lock/location icon in the address bar and allow Precise Location.'
          );
          return;
        }
      } catch {
        // Ignore on browsers that don't support geolocation permission query
      }
    }

    this.emitDiagnostics();

    // Start IMU compass + accelerometer step dead-reckoning
    this.startSensorFusion();

    // 1. Try Native Bridges first (Capacitor / Android FusedLocationProvider / iOS CoreLocation)
    const nativeStarted = await this.tryStartNativeBridges();

    // 2. Always start HTML5 High-Accuracy Multi-Fix GNSS + Watch unless Capacitor native watch succeeded
    if (!nativeStarted && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      this.startHtml5PrecisionStream();
    } else if (!nativeStarted) {
      // 3. Fallback to Google Geolocation REST API if browser has no Geolocation API
      const fallback = await this.queryGoogleGeolocationApi();
      if (fallback) {
        this.handleIncomingFix(fallback);
      } else {
        this.callbacks.onStatusChange('error', 'No supported geolocation provider found on this device.');
      }
    }
  }

  stop(): void {
    this.running = false;
    if (this.watchId !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    if (this.capacitorWatchId && window.Capacitor?.Plugins?.Geolocation) {
      window.Capacitor.Plugins.Geolocation.clearWatch({ id: this.capacitorWatchId }).catch(() => null);
      this.capacitorWatchId = null;
    }
    this.burstTimers.forEach((id) => window.clearTimeout(id));
    this.burstTimers = [];

    if (this.orientationListener) {
      window.removeEventListener('deviceorientationabsolute', this.orientationListener as any, true);
      window.removeEventListener('deviceorientation', this.orientationListener, true);
      this.orientationListener = null;
    }
    if (this.motionListener) {
      window.removeEventListener('devicemotion', this.motionListener, true);
      this.motionListener = null;
    }
    if (this.absSensor) {
      try {
        this.absSensor.stop();
      } catch {
        // ignore
      }
      this.absSensor = null;
    }
    if (this.nativeEventListener) {
      window.removeEventListener('native-location-update', this.nativeEventListener);
      window.removeEventListener('corelocation-update', this.nativeEventListener);
      this.nativeEventListener = null;
    }
    try {
      window.AndroidLocationBridge?.stopFusedLocation?.();
      window.AndroidFusedLocation?.stopUpdates?.();
      window.webkit?.messageHandlers?.coreLocation?.postMessage({ action: 'stopTracking' });
      window.webkit?.messageHandlers?.locationHandler?.postMessage({ action: 'stopTracking' });
    } catch {
      // ignore
    }
  }

  private handleIncomingFix(raw: GPSPosition) {
    if (!this.running) return;
    this.samplesReceived += 1;

    const acc = Math.max(1.5, raw.accuracy || 20);
    if (this.bestAccuracySeen === null || acc < this.bestAccuracySeen) {
      this.bestAccuracySeen = acc;
      this.bestRawPos = raw;
    }

    // If a coarse fix arrives (> 80m) and we already have a much better fix (< 25m)
    // within the last 20 seconds, keep using the precise position instead of jumping backwards.
    if (
      this.bestRawPos &&
      this.bestRawPos.accuracy <= 25 &&
      acc > 80 &&
      Date.now() - this.lastGnssTimestamp < 20000
    ) {
      this.emitDiagnostics();
      return;
    }

    if (acc <= 25) {
      this.lastGnssTimestamp = Date.now();
      this.deadReckoningDriftMeters = 0;
    }

    const smoothed = this.filter.filter({
      ...raw,
      accuracy: acc,
      heading: raw.heading ?? this.currentHeading,
      quality: classifyAccuracy(acc),
    });

    this.activeProvider = smoothed.providerLabel || raw.providerLabel || 'High-Accuracy GPS';
    this.permissionState = 'granted';

    const diag = this.getDiagnostics();
    this.callbacks.onStatusChange('active', null);
    this.callbacks.onPosition(smoothed, diag);
  }

  private async tryStartNativeBridges(): Promise<boolean> {
    let anyBridgeActive = false;

    // 1A. Listen for native WebView callbacks (Android FusedLocationProvider / iOS CoreLocation)
    const onNativePayload = (payload: any, defaultSource: LocationProviderSource, defaultLabel: string) => {
      if (!payload) return;
      const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
      const lat = Number(data.lat ?? data.latitude ?? data.coords?.latitude);
      const lng = Number(data.lng ?? data.lon ?? data.longitude ?? data.coords?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      const accuracy = Number(data.accuracy ?? data.horizontalAccuracy ?? data.coords?.accuracy ?? 5);
      this.handleIncomingFix({
        lat,
        lng,
        accuracy,
        altitude: data.altitude ?? data.coords?.altitude ?? null,
        altitudeAccuracy: data.verticalAccuracy ?? data.coords?.altitudeAccuracy ?? null,
        heading: data.heading ?? data.bearing ?? data.course ?? data.coords?.heading ?? null,
        speed: data.speed ?? data.coords?.speed ?? null,
        timestamp: Number(data.timestamp || Date.now()),
        source: (data.source as LocationProviderSource) || defaultSource,
        providerLabel: data.providerLabel || defaultLabel,
        satellites: data.satellites ?? null,
      });
    };

    window.__onNativeLocationUpdate = (p) =>
      onNativePayload(p, 'fused-native', 'Android FusedLocationProvider (High Accuracy)');
    window.__onCoreLocationUpdate = (p) =>
      onNativePayload(p, 'core-location', 'iOS CoreLocation (BestForNavigation)');

    this.nativeEventListener = (e: Event) => {
      const ce = e as CustomEvent;
      if (e.type === 'corelocation-update') {
        onNativePayload(ce.detail, 'core-location', 'iOS CoreLocation (BestForNavigation)');
      } else {
        onNativePayload(ce.detail, 'fused-native', 'Android FusedLocationProvider (High Accuracy)');
      }
    };
    window.addEventListener('native-location-update', this.nativeEventListener);
    window.addEventListener('corelocation-update', this.nativeEventListener);

    // Invoke Android native bridge if present (PRIORITY_HIGH_ACCURACY = 100)
    if (window.AndroidLocationBridge?.startFusedLocation) {
      try {
        window.AndroidLocationBridge.startFusedLocation(100, 1000, 0.5);
        anyBridgeActive = true;
      } catch {
        // fallback to browser geolocation
      }
    } else if (window.AndroidFusedLocation?.requestHighAccuracyUpdates) {
      try {
        window.AndroidFusedLocation.requestHighAccuracyUpdates(1000);
        anyBridgeActive = true;
      } catch {
        // fallback
      }
    }

    // Invoke iOS WKWebView CoreLocation bridge if present
    if (window.webkit?.messageHandlers?.coreLocation) {
      try {
        window.webkit.messageHandlers.coreLocation.postMessage({
          action: 'startTracking',
          desiredAccuracy: 'kCLLocationAccuracyBestForNavigation',
          distanceFilter: 0.5,
          headingFilter: 1,
        });
        anyBridgeActive = true;
      } catch {
        // fallback
      }
    } else if (window.webkit?.messageHandlers?.locationHandler) {
      try {
        window.webkit.messageHandlers.locationHandler.postMessage({
          action: 'startTracking',
          desiredAccuracy: 'bestForNavigation',
        });
        anyBridgeActive = true;
      } catch {
        // fallback
      }
    }

    // 1B. Capacitor Geolocation Plugin (if wrapped in Capacitor)
    const capGeo = window.Capacitor?.Plugins?.Geolocation;
    if (capGeo) {
      try {
        await capGeo.requestPermissions?.().catch(() => null);
        const watchToken = await capGeo.watchPosition(
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
          (position, err) => {
            if (err) {
              console.warn('Capacitor Geolocation error:', err);
              return;
            }
            if (position?.coords) {
              const platform = window.Capacitor?.getPlatform?.();
              onNativePayload(
                position,
                'capacitor-gps',
                platform === 'ios'
                  ? 'Capacitor CoreLocation (Best)'
                  : 'Capacitor FusedLocationProvider (High Accuracy)'
              );
            }
          }
        );
        this.capacitorWatchId = watchToken;
        return true;
      } catch (err) {
        console.warn('Capacitor watchPosition unavailable, falling back:', err);
      }
    }

    // Keep HTML5 running in parallel unless Capacitor took over cleanly
    void anyBridgeActive;
    return false;
  }

  private startHtml5PrecisionStream() {
    const parseGeoPosition = (pos: GeolocationPosition): GPSPosition => {
      const acc = Math.max(1.5, pos.coords.accuracy || 15);
      const inferred = inferHtml5ProviderLabel(acc);
      return {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Number(acc.toFixed(1)),
        altitude: pos.coords.altitude,
        altitudeAccuracy: pos.coords.altitudeAccuracy,
        heading: pos.coords.heading,
        speed: pos.coords.speed,
        timestamp: pos.timestamp || Date.now(),
        source: inferred.source,
        providerLabel: inferred.label,
        quality: classifyAccuracy(acc),
      };
    };

    const handleGeoError = async (err: GeolocationPositionError) => {
      if (!this.running) return;
      if (err.code === err.PERMISSION_DENIED) {
        this.permissionState = 'denied';
        this.activeProvider = 'Permission Denied';
        this.emitDiagnostics();
        this.callbacks.onStatusChange(
          'denied',
          'Location permission denied. Please allow Precise Location access in your browser settings.'
        );
        return;
      }

      // If hardware GNSS/browser timed out or was unavailable AND we have no fix yet, try Google Geolocation API
      if (this.samplesReceived === 0) {
        const apiFallback = await this.queryGoogleGeolocationApi();
        if (apiFallback) {
          this.handleIncomingFix(apiFallback);
          return;
        }
        this.callbacks.onStatusChange(
          'error',
          err.message || 'Unable to acquire GPS signal. Move near an open window or outdoors.'
        );
      }
    };

    // Burst pings to flush stale cached cell/Wi-Fi fixes and warm up satellite GNSS receiver
    const burstDelays = [0, 1200, 3000];
    burstDelays.forEach((delay) => {
      const timerId = window.setTimeout(() => {
        if (!this.running) return;
        navigator.geolocation.getCurrentPosition(
          (pos) => this.handleIncomingFix(parseGeoPosition(pos)),
          (err) => {
            if (delay === 0 && this.samplesReceived === 0) {
              handleGeoError(err);
            }
          },
          {
            enableHighAccuracy: true,
            timeout: 12000,
            maximumAge: 0,
          }
        );
      }, delay);
      this.burstTimers.push(timerId);
    });

    // Continuous high-frequency hardware watch
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => this.handleIncomingFix(parseGeoPosition(pos)),
      (err) => {
        console.warn('High-Accuracy Watch Error:', err.message);
        handleGeoError(err);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }

  private async queryGoogleGeolocationApi(): Promise<GPSPosition | null> {
    const apiKey = getGoogleGeolocationApiKey();
    if (!apiKey) return null;

    try {
      const res = await fetch(
        `https://www.googleapis.com/geolocation/v1/geolocate?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ considerIp: true }),
        }
      );
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data?.location?.lat === 'number' && typeof data?.location?.lng === 'number') {
        const acc = Math.max(15, Number(data.accuracy || 150));
        return {
          lat: data.location.lat,
          lng: data.location.lng,
          accuracy: acc,
          timestamp: Date.now(),
          source: 'google-geolocation-api',
          providerLabel: 'Google Geolocation API (Network)',
          quality: classifyAccuracy(acc),
        };
      }
    } catch {
      // ignore network error
    }
    return null;
  }

  private startSensorFusion() {
    // 1. AbsoluteOrientationSensor (W3C Generic Sensor API — highest precision mobile compass)
    if (typeof window !== 'undefined' && window.AbsoluteOrientationSensor) {
      try {
        const sensor = new window.AbsoluteOrientationSensor({ frequency: 15 });
        sensor.addEventListener('reading', () => {
          if (!this.running || !sensor.quaternion) return;
          const [x, y, z, w] = sensor.quaternion as number[];
          // Yaw from quaternion
          const sinyCosp = 2 * (w * z + x * y);
          const cosyCosp = 1 - 2 * (y * y + z * z);
          const yawRad = Math.atan2(sinyCosp, cosyCosp);
          const compassDeg = (360 - ((yawRad * 180) / Math.PI)) % 360;
          const normalized = (compassDeg + 360) % 360;
          this.currentHeading = Math.round(normalized);
          this.callbacks.onHeading?.(this.currentHeading);
        });
        sensor.addEventListener('error', () => {
          // Fallback to DeviceOrientationEvent below
        });
        sensor.start();
        this.absSensor = sensor;
      } catch {
        // Fallback below
      }
    }

    // 2. DeviceOrientationEvent (iOS webkitCompassHeading + Android deviceorientationabsolute)
    this.orientationListener = (e: DeviceOrientationEvent) => {
      if (!this.running || this.absSensor) return;
      let heading: number | null = null;
      if ((e as any).webkitCompassHeading !== undefined && (e as any).webkitCompassHeading !== null) {
        heading = Number((e as any).webkitCompassHeading);
      } else if (e.alpha !== null && !isNaN(e.alpha)) {
        heading = (360 - e.alpha) % 360;
      }
      if (heading !== null && !isNaN(heading)) {
        this.currentHeading = Math.round((heading + 360) % 360);
        this.callbacks.onHeading?.(this.currentHeading);
      }
    };

    window.addEventListener('deviceorientationabsolute', this.orientationListener as any, true);
    window.addEventListener('deviceorientation', this.orientationListener, true);

    // 3. Accelerometer Step-Impulse Dead Reckoning (bridges GPS gaps inside campus buildings)
    let baselineMag = 9.81;
    let wasPeak = false;
    this.motionListener = (e: DeviceMotionEvent) => {
      if (!this.running) return;
      const acc = e.accelerationIncludingGravity;
      if (!acc || acc.x === null || acc.y === null || acc.z === null) return;

      const mag = Math.hypot(acc.x, acc.y, acc.z);
      baselineMag = baselineMag * 0.92 + mag * 0.08;
      const delta = mag - baselineMag;
      const now = Date.now();

      // Detect footstep crest (~0.70m stride with 360ms cadence debounce)
      if (delta > 1.85 && !wasPeak && now - this.lastStepTimestamp > 360) {
        wasPeak = true;
        this.lastStepTimestamp = now;
        this.stepCount += 1;

        // Only dead-reckon between GPS fixes if we already have an accurate lock (<= 25m),
        // GPS hasn't updated for > 1.4s, compass heading is known, and drift < 10m
        if (
          this.bestAccuracySeen !== null &&
          this.bestAccuracySeen <= 25 &&
          this.currentHeading !== null &&
          now - this.lastGnssTimestamp > 1400 &&
          this.deadReckoningDriftMeters < 10
        ) {
          const strideMeters = 0.72;
          const rad = (this.currentHeading * Math.PI) / 180;
          // Three.js: +X = East (sin), -Z = North (cos) -> dz = -cos
          const dx = Math.sin(rad) * strideMeters;
          const dz = -Math.cos(rad) * strideMeters;
          this.deadReckoningDriftMeters += strideMeters;

          const fused = this.filter.applyDeadReckoning(dx, dz, this.currentHeading, now);
          if (fused) {
            this.activeProvider = 'IMU + GNSS Sensor Fusion';
            this.callbacks.onPosition(fused, this.getDiagnostics());
          }
        }
      } else if (delta < 0.7) {
        wasPeak = false;
      }
    };

    window.addEventListener('devicemotion', this.motionListener, true);
  }
}
