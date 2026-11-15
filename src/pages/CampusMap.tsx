import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  User,
  MapPin,
  Navigation,
  Maximize2,
  Minimize2,
  RotateCcw,
  ChevronRight,
  Compass,
  Home,
  ArrowRight,
  ArrowUpDown,
  X,
  Keyboard,
  Info,
  Footprints,
  Building,
  Crosshair,
  Radio,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import Fuse from 'fuse.js';
import { useTheme } from '../context/ThemeContext';
import Layout from '../components/Layout';
import { fetchFacultyFromSupabase, getCachedFacultyData } from '../utils/facultyStore';
import {
  gpsToCampusCoords,
  campusCoordsToGps,
  findNearestLandmark,
  isWithinCampus,
  projectToCampus,
  calculateDistanceMeters,
  GPSPositionFilter,
  CAMPUS_GPS_CENTER,
  GPSPosition,
  parseCoordinates,
} from '../utils/gpsUtils';

import { PlaceItem, standardPlaces } from '../data/campusPlaces';
export type { PlaceItem };

// ─── Types ──────────────────────────────────────────────
interface FacultyMember {
  id: string;
  name: string;
  department: string;
  cabin: string;
  block: string;
  floor: number;
}

// ─── Utility functions ──────────────────────────────────
function deriveBlock(cabin: string): string {
  if (!cabin) return 'M';
  const upper = cabin.toUpperCase();
  if (upper.startsWith('ADM') || upper.includes('ADMIN') || upper.includes('PRINCIPAL')) return 'ADM';
  if (upper.includes('CANTEEN')) return 'CANTEEN';
  const match = upper.match(/^([A-Z]+)/);
  return match ? match[1] : 'M';
}

function deriveFloor(cabin: string): number {
  if (!cabin) return 0;
  const digits = cabin.replace(/^[A-Za-z]+/, '');
  if (digits.length >= 1) {
    const firstDigit = parseInt(digits[0], 10);
    if (!isNaN(firstDigit)) return firstDigit;
  }
  return 0;
}

function parseBlockParam(blockStr: string | null, roomStr: string | null): string {
  if (blockStr) {
    const upper = blockStr.toUpperCase().trim();
    if (upper.includes('ADM') || upper.includes('ADMIN') || upper.includes('PRINCIPAL')) return 'ADM';
    if (upper.includes('CANTEEN')) return 'CANTEEN';
    if (upper.startsWith('BLOCK ')) return upper.replace('BLOCK ', '').trim();
    if (upper.startsWith('BLOCK-')) return upper.replace('BLOCK-', '').trim();
    return upper;
  }
  return deriveBlock(roomStr || '');
}

function parseFloorParam(floorStr: string | null, roomStr: string | null): number {
  if (floorStr) {
    const lower = floorStr.toLowerCase().trim();
    if (lower.includes('ground') || lower === '0' || lower === 'g') return 0;
    if (lower.includes('1') || lower.includes('first')) return 1;
    if (lower.includes('2') || lower.includes('second')) return 2;
    if (lower.includes('3') || lower.includes('third')) return 3;
  }
  return deriveFloor(roomStr || '');
}

function toFacultyMember(raw: any, index: number): FacultyMember | null {
  const name = (raw['Faculty Name'] || raw.name || '').trim();
  if (!name || name.toLowerCase() === '(blank)' || name.toLowerCase() === 'blank' || name.toLowerCase() === 'n/a') {
    return null;
  }
  const department = (raw['Department'] || raw.department || 'General').trim();
  const rawCabin = (raw['Cabin No.'] || raw.cabin || '').trim();
  const cabin = rawCabin.toLowerCase() === '(blank)' ? '' : rawCabin;
  return {
    id: String(raw.id ?? index),
    name,
    department,
    cabin,
    block: deriveBlock(cabin),
    floor: deriveFloor(cabin),
  };
}

/**
 * Parse an arbitrary room code like "m001", "M213", "f105", "e202", "Room F005" into a PlaceItem.
 */
function parseRoomCode(input: string): PlaceItem | null {
  let trimmed = input.trim().toUpperCase().replace(/\s+/g, '');
  trimmed = trimmed.replace(/^(ROOM|CABIN|RM|NO|BLOCK)-?/i, '');
  if (trimmed.includes('-')) {
    trimmed = trimmed.split('-')[0];
  }
  const match = trimmed.match(/^([A-Z]+)(\d{2,4}[A-Z0-9]*)$/);
  if (!match) return null;
  const blockLetter = match[1];
  const roomNum = match[2];
  const floor = parseInt(roomNum[0], 10);
  const floorLabel = floorLabels[floor] || `${floor}th Floor`;
  const blockKey = blockLetter === 'ADM' ? 'ADM' : blockLetter;
  const blockData = blockInfo[blockKey];
  if (!blockData) return null;
  const roomId = `${blockLetter}${roomNum}`;
  return {
    id: `room-${roomId}`,
    name: `Room ${roomId}`,
    type: 'classroom',
    block: blockKey,
    floor: isNaN(floor) ? 0 : floor,
    floorLabel,
    cabin: roomId,
    icon: '🎓',
    subtitle: `${blockData.shortLabel} · ${floorLabel}`,
  };
}

// ─── Constants ──────────────────────────────────────────
const blockInfo: Record<string, { label: string; shortLabel: string; color: string; gradient: string; icon: string }> = {
  M: { label: 'Block M – CSE / AIML / DS / IT', shortLabel: 'Block M', color: '#84cc16', gradient: 'from-lime-500 to-emerald-600', icon: '💻' },
  F: { label: 'Block F – First Year', shortLabel: 'Block F', color: '#16a34a', gradient: 'from-green-500 to-green-700', icon: '🎓' },
  ADM: { label: 'Admin Block – Principal Office', shortLabel: 'Admin', color: '#eab308', gradient: 'from-amber-400 to-yellow-600', icon: '🏛️' },
  E: { label: 'Block E – ETC / MBA / BCA / MCA', shortLabel: 'Block E', color: '#3b82f6', gradient: 'from-blue-500 to-blue-700', icon: '📡' },
  B: { label: 'Block B – Mechanical / Electrical', shortLabel: 'Block B', color: '#f97316', gradient: 'from-orange-500 to-orange-700', icon: '⚙️' },
  CANTEEN: { label: 'Campus Canteen & Snacks', shortLabel: 'Canteen', color: '#ef4444', gradient: 'from-red-500 to-rose-600', icon: '🍽️' },
};

const floorLabels = ['Ground Floor', '1st Floor', '2nd Floor', '3rd Floor'];

const QR_FROM_MAP: Record<string, string> = {
  "cse-notice": "cse-notice",
  "block-m": "BLOCK_M",
  "block-f": "ENTRANCE_F",
  "block-e": "BLOCK_E",
  "block-b": "BLOCK_B",
  "admin": "ADM",
  "library": "library",
  "canteen": "CANTEEN",
  "main-gate": "MAIN_GATE",
  "auditorium": "auditorium",
};


// ─── Main Component ─────────────────────────────────────
const CampusMap: React.FC = () => {
  const { isDark } = useTheme();
  const [searchParams] = useSearchParams();
  const fromId = (searchParams.get("from") || searchParams.get("start") || "").toLowerCase().trim();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);

  // ── BOTH start null — user must manually pick From AND Where ──
  const [fromPlace, setFromPlace] = useState<PlaceItem | null>(null);
  const [toPlace, setToPlace] = useState<PlaceItem | null>(null);

  const [fromQuery, setFromQuery] = useState('');
  const [toQuery, setToQuery] = useState('');
  const [isFromDropdownOpen, setIsFromDropdownOpen] = useState(false);
  const [isToDropdownOpen, setIsToDropdownOpen] = useState(false);
  const [fromCategoryFilter, setFromCategoryFilter] = useState<'all' | 'academic' | 'faculty' | 'amenities' | 'gates'>('all');
  const [toCategoryFilter, setToCategoryFilter] = useState<'all' | 'academic' | 'faculty' | 'amenities' | 'gates'>('all');

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [facultyList, setFacultyList] = useState<FacultyMember[]>([]);
  const [showShortcuts, setShowShortcuts] = useState(false);

  // Whether we are actively navigating (both From and Where selected)
  const isNavigating = fromPlace !== null && toPlace !== null;

  // Route metrics from 3D Engine
  const [routeStats, setRouteStats] = useState<{
    distanceMeters: number;
    estimatedMinutes: number;
    steps: string[];
  } | null>(null);

  // ─── Live GPS State ─────────────────────────────────────
  const [gpsPosition, setGpsPosition] = useState<GPSPosition | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'acquiring' | 'active' | 'denied' | 'error' | 'simulated'>('idle');
  const [gpsErrorMessage, setGpsErrorMessage] = useState<string | null>(null);
  const [isFollowingUser, setIsFollowingUser] = useState(true);
  const [showGoogleMapPip, setShowGoogleMapPip] = useState(false);
  const [isGpsModalOpen, setIsGpsModalOpen] = useState(false);
  const [customCoordsInput, setCustomCoordsInput] = useState('');
  const [customCoordsError, setCustomCoordsError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const simTimerRef = useRef<any>(null);
  const latestGpsPositionRef = useRef<GPSPosition | null>(null);
  const gpsFilterRef = useRef(new GPSPositionFilter(0.45));

  // Send GPS Position to 3D Iframe with smoothing & projection
  const sendGpsToIframe = useCallback((pos: GPSPosition) => {
    const projection = projectToCampus(pos.lat, pos.lng);
    try {
      iframeRef.current?.contentWindow?.postMessage({
        type: 'UPDATE_GPS_POSITION',
        lat: pos.lat,
        lng: pos.lng,
        accuracy: pos.accuracy,
        x: projection.x,
        z: projection.z,
        heading: pos.heading,
        speed: pos.speed
      }, '*');
    } catch (_) { }
  }, []);

  // Update From location when GPS updates (avoiding route rebuilds on every coordinate tick)
  const updateFromPlaceWithGps = useCallback((pos: GPSPosition, isSimulated = false, forceUpdate = false) => {
    const projection = projectToCampus(pos.lat, pos.lng);
    const nearest = findNearestLandmark(pos.lat, pos.lng);
    const isWithin = isWithinCampus(pos.lat, pos.lng);

    setFromPlace((prev) => {
      // If user manually chose a specific non-GPS room/place and this isn't an explicit GPS activation, keep user's choice
      if (!forceUpdate && prev && prev.id !== 'LIVE_GPS' && prev.id !== 'MAIN_GATE') return prev;
      // If already LIVE_GPS and not forced, keep reference so route doesn't re-render/flash on each tick
      if (!forceUpdate && prev && prev.id === 'LIVE_GPS') return prev;

      return {
        id: 'LIVE_GPS',
        key: nearest.landmark.id,
        name: isSimulated ? '🔵 Simulated Walking' : '📍 My Live Location (Google Maps)',
        type: 'gate',
        block: nearest.landmark.block,
        floor: nearest.landmark.floor,
        floorLabel: 'Ground Floor',
        icon: '📍',
        subtitle: isWithin
          ? `${pos.lat.toFixed(5)}°N, ${pos.lng.toFixed(5)}°E · Near ${nearest.landmark.name}`
          : `Main Gate Entry (${(projection.distanceToCampus / 1000).toFixed(1)} km to campus)`
      };
    });

    sendGpsToIframe(pos);
  }, [sendGpsToIframe]);

  // Start Real Browser Geolocation Watch Position with filtering
  const startGpsTracking = useCallback(() => {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }

    if (!('geolocation' in navigator)) {
      setGpsStatus('error');
      setGpsErrorMessage('Geolocation is not supported by your browser.');
      return;
    }

    setGpsStatus('acquiring');
    setGpsErrorMessage(null);
    gpsFilterRef.current.reset();

    // 1. Initial quick fix to locate user immediately
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const rawPos: GPSPosition = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 8),
          altitude: pos.coords.altitude,
          heading: pos.coords.heading,
          speed: pos.coords.speed,
          timestamp: pos.timestamp || Date.now()
        };
        const smoothedPos = gpsFilterRef.current.filter(rawPos);
        latestGpsPositionRef.current = smoothedPos;
        setGpsPosition(smoothedPos);
        setGpsStatus('active');
        updateFromPlaceWithGps(smoothedPos, false, true); // Force update starting place to Live Location
        try {
          iframeRef.current?.contentWindow?.postMessage({ type: 'RECENTER_USER' }, '*');
        } catch (_) { }
      },
      (err) => {
        console.warn('Initial GPS check:', err.message);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          setGpsErrorMessage('Location permission denied. Please allow location access in your browser.');
        } else {
          setGpsStatus('error');
          setGpsErrorMessage(err.message || 'Unable to retrieve GPS location.');
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0
      }
    );

    // 2. Real-time watch position tracking user movement continuously
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const rawPos: GPSPosition = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 8),
          altitude: pos.coords.altitude,
          heading: pos.coords.heading,
          speed: pos.coords.speed,
          timestamp: pos.timestamp || Date.now()
        };
        const smoothedPos = gpsFilterRef.current.filter(rawPos);
        latestGpsPositionRef.current = smoothedPos;
        setGpsPosition(smoothedPos);
        setGpsStatus('active');
        updateFromPlaceWithGps(smoothedPos, false, false);
      },
      (err) => {
        console.warn('GPS Error:', err.message);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          setGpsErrorMessage('Location permission denied. Please allow location access.');
        } else {
          setGpsStatus('error');
          setGpsErrorMessage(err.message || 'GPS tracking error.');
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0
      }
    );

    watchIdRef.current = id;
  }, [updateFromPlaceWithGps]);

  // Stop GPS Tracking
  const stopGpsTracking = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setGpsStatus('idle');
    setGpsPosition(null);
    latestGpsPositionRef.current = null;
    gpsFilterRef.current.reset();
  }, []);

  // Recenter Camera on User GPS
  const handleRecenterUser = useCallback(() => {
    setIsFollowingUser(true);
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: 'RECENTER_USER' }, '*');
    } catch (_) { }
  }, []);

  // Toggle Camera Follow Mode
  const toggleFollowUser = useCallback(() => {
    setIsFollowingUser((prev) => {
      const next = !prev;
      try {
        iframeRef.current?.contentWindow?.postMessage({ type: 'SET_FOLLOW_USER', enabled: next }, '*');
      } catch (_) { }
      return next;
    });
  }, []);

  // Google Maps Pinpoint Presets for SBJITMR Campus
  const GOOGLE_MAPS_PRESETS = useMemo(() => [
    { label: 'S.B. Jain Main Gate', lat: 21.212380, lng: 78.973194, icon: '🏛️', desc: 'Main Campus Entrance' },
    { label: 'Central Lawn & Courtyard', lat: 21.212922, lng: 78.973213, icon: '🌿', desc: 'Heart of SBJITMR Campus' },
    { label: 'Block F (First Year Wing)', lat: 21.212960, lng: 78.972712, icon: '🎓', desc: 'F004-F005 Ground Entry' },
    { label: 'Admin Block & Principal Office', lat: 21.213139, lng: 78.973155, icon: '🏛️', desc: 'Administration & Admissions' },
    { label: 'Block M (CSE / AIML Dept)', lat: 21.212767, lng: 78.973598, icon: '💻', desc: 'Computer Science & AI Wing' },
    { label: 'Block B (Mechanical / Stage)', lat: 21.212731, lng: 78.973290, icon: '⚙️', desc: 'Mechanical Engineering & Stage' },
    { label: 'Block E (ETC / MBA)', lat: 21.212747, lng: 78.972693, icon: '📡', desc: 'Electronics & MBA Wing' },
    { label: 'Campus Canteen & Cafeteria', lat: 21.213789, lng: 78.972403, icon: '🍽️', desc: 'Food Court & Refreshments' },
    { label: 'Parking Area A', lat: 21.212669, lng: 78.973194, icon: '🅿️', desc: 'Main Vehicle Parking' },
  ], []);

  // Apply custom Google Maps GPS location
  const applyCustomGps = useCallback((lat: number, lng: number, label: string) => {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    if (watchIdRef.current !== null) {
      navigator.geolocation?.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    gpsFilterRef.current.reset();

    const pos: GPSPosition = {
      lat,
      lng,
      accuracy: 2, // High Google Maps Pinpoint accuracy
      altitude: 0,
      heading: null,
      speed: 0,
      timestamp: Date.now()
    };
    latestGpsPositionRef.current = pos;
    setGpsPosition(pos);
    setGpsStatus('active');
    setGpsErrorMessage(null);
    setIsGpsModalOpen(false);

    const nearest = findNearestLandmark(lat, lng);
    setFromPlace({
      id: 'LIVE_GPS',
      key: nearest.landmark.id,
      name: `📍 Google Maps: ${label}`,
      type: 'gate',
      block: nearest.landmark.block,
      floor: nearest.landmark.floor,
      floorLabel: 'Ground Floor',
      icon: '📍',
      subtitle: `${lat.toFixed(5)}°N, ${lng.toFixed(5)}°E · Google Maps Pin`
    });

    sendGpsToIframe(pos);
    handleRecenterUser();
  }, [sendGpsToIframe, handleRecenterUser]);

  const handleApplyCustomCoords = useCallback(() => {
    const parsed = parseCoordinates(customCoordsInput);
    if (!parsed) {
      setCustomCoordsError('Invalid coordinates. Please enter format like "21.212922, 78.973213" or a Google Maps link.');
      return;
    }
    setCustomCoordsError(null);
    applyCustomGps(parsed.lat, parsed.lng, `Pin (${parsed.lat.toFixed(4)}, ${parsed.lng.toFixed(4)})`);
  }, [customCoordsInput, applyCustomGps]);

  // Device orientation / compass heading for mobile devices
  useEffect(() => {
    if (gpsStatus !== 'active') return;

    const handleOrientation = (e: DeviceOrientationEvent) => {
      let heading: number | null = null;
      if ((e as any).webkitCompassHeading !== undefined && (e as any).webkitCompassHeading !== null) {
        heading = (e as any).webkitCompassHeading;
      } else if (e.alpha !== null && !isNaN(e.alpha)) {
        heading = (360 - e.alpha) % 360;
      }

      if (heading !== null && !isNaN(heading)) {
        try {
          iframeRef.current?.contentWindow?.postMessage({
            type: 'UPDATE_COMPASS_HEADING',
            heading: Math.round(heading)
          }, '*');
        } catch (_) { }
      }
    };

    window.addEventListener('deviceorientationabsolute', handleOrientation as any, true);
    window.addEventListener('deviceorientation', handleOrientation, true);

    return () => {
      window.removeEventListener('deviceorientationabsolute', handleOrientation as any, true);
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [gpsStatus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
      if (simTimerRef.current) clearInterval(simTimerRef.current);
    };
  }, []);

  // Attempt to use Live GPS location by default on load; fall back to entrance point if unavailable
  useEffect(() => {
    if (fromId) return; // QR already set start
    startGpsTracking();
  }, [startGpsTracking, fromId]);

  // Smooth Simulated GPS Walk across actual campus paths & corridors for testing
  const startSimulatedWalk = useCallback(() => {
    stopGpsTracking();
    setGpsStatus('simulated');
    setGpsErrorMessage(null);
    gpsFilterRef.current.reset();

    // High-fidelity pathway nodes through SB Jain campus
    const waypoints = [
      { name: 'S.B. Jain Main Gate', x: -2, z: 60 },
      { name: 'Parking Area A', x: -2, z: 28 },
      { name: 'Courtyard Spine', x: -2, z: 17.2 },
      { name: 'Central Open Lawn', x: -4, z: -6 },
      { name: 'Entrance F', x: -52, z: -4.2 },
      { name: 'Admin Entrance', x: -6, z: -24 },
      { name: 'Courtyard Spine', x: -2, z: 17.2 },
      { name: 'Block B Entrance', x: 8, z: 21.2 },
      { name: 'Block M Entrance', x: 40, z: 16 },
      { name: 'Parking Area A', x: -2, z: 28 },
      { name: 'Block E Entrance', x: -54, z: 19.4 },
      { name: 'Return to Main Gate', x: -2, z: 60 },
    ];

    let currentWpIdx = 0;
    let progress = 0;
    const stepSize = 0.07; // Smooth progress along each segment

    const updateSimStep = () => {
      const p1 = waypoints[currentWpIdx];
      const nextIdx = (currentWpIdx + 1) % waypoints.length;
      const p2 = waypoints[nextIdx];

      progress += stepSize;
      if (progress >= 1.0) {
        progress = 0;
        currentWpIdx = nextIdx;
      }

      const currX = p1.x + (p2.x - p1.x) * progress;
      const currZ = p1.z + (p2.z - p1.z) * progress;
      const gps = campusCoordsToGps(currX, currZ);

      // Direction of travel (heading)
      const dx = p2.x - p1.x;
      const dz = p2.z - p1.z;
      const headingDeg = Math.round(((Math.atan2(dx, dz) * 180 / Math.PI) + 360) % 360);

      const simPos: GPSPosition = {
        lat: gps.lat,
        lng: gps.lng,
        accuracy: 3,
        heading: headingDeg,
        speed: 1.25,
        timestamp: Date.now()
      };

      latestGpsPositionRef.current = simPos;
      setGpsPosition(simPos);
      updateFromPlaceWithGps(simPos, true);
    };

    updateSimStep();
    simTimerRef.current = setInterval(updateSimStep, 350);
  }, [stopGpsTracking, updateFromPlaceWithGps]);

  // ─── Data loading ───────────────────────────────────
  useEffect(() => {
    async function loadFaculty() {
      const data = await fetchFacultyFromSupabase();
      if (data && data.length > 0) {
        const parsed = data.map(toFacultyMember).filter((f): f is FacultyMember => f !== null);
        setFacultyList(parsed);
      }
    }
    const cached = getCachedFacultyData();
    if (cached && cached.length > 0) {
      const parsed = cached.map(toFacultyMember).filter((f): f is FacultyMember => f !== null);
      setFacultyList(parsed);
    }
    loadFaculty();
  }, []);

  // ─── Combine Places & Faculty for Search Autocomplete ─
  const allPlaces = useMemo(() => {
    const facultyAsPlaces: PlaceItem[] = facultyList.map((f) => ({
      id: `fac-${f.id}`,
      name: f.name,
      type: 'faculty' as const,
      block: f.block,
      floor: f.floor,
      floorLabel: floorLabels[f.floor] || `${f.floor}th Floor`,
      cabin: f.cabin,
      icon: '👤',
      subtitle: `${f.department} · Cabin ${f.cabin}`
    }));
    return [...standardPlaces, ...facultyAsPlaces];
  }, [facultyList]);

  // ─── Filtered lists for dropdowns (both identical — user can pick any place for From or Where) ─
  function filterPlaces(query: string, categoryFilter: string) {
    let list = allPlaces;
    if (categoryFilter === 'academic') list = list.filter(p => ['classroom', 'lab', 'block'].includes(p.type));
    else if (categoryFilter === 'faculty') list = list.filter(p => p.type === 'faculty');
    else if (categoryFilter === 'amenities') list = list.filter(p => p.type === 'amenity');
    else if (categoryFilter === 'gates') list = list.filter(p => p.type === 'entrance' || p.type === 'gate');

    const cleanQuery = query.trim();
    if (!cleanQuery) {
      // In "All" and all category tabs, show the entire list so every room is visible and scrollable
      return list;
    }

    // Coordinate input detection: e.g. "21.212922, 78.973213" or Google Maps link
    const parsedCoords = parseCoordinates(cleanQuery);
    if (parsedCoords) {
      const nearest = findNearestLandmark(parsedCoords.lat, parsedCoords.lng);
      return [{
        id: 'LIVE_GPS_CUSTOM',
        key: nearest.landmark.id,
        name: `📍 Google Maps Pin (${parsedCoords.lat.toFixed(5)}, ${parsedCoords.lng.toFixed(5)})`,
        type: 'gate',
        block: nearest.landmark.block,
        floor: 0,
        floorLabel: 'Ground Floor',
        icon: '📍',
        subtitle: `Coordinates: ${parsedCoords.lat.toFixed(6)}, ${parsedCoords.lng.toFixed(6)} · Near ${nearest.landmark.name}`,
        cabin: 'LIVE_GPS'
      }];
    }

    const normQuery = cleanQuery.toUpperCase().replace(/\s+/g, '');
    const cleanRoomCode = normQuery.replace(/^(ROOM|CABIN|RM|NO|BLOCK)-?/i, '');

    // 1. Exact matches on room/cabin code or exact place name (Highest Priority)
    const exactMatches: PlaceItem[] = [];
    const seenIds = new Set<string>();

    list.forEach(p => {
      const pCabin = (p.cabin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const pId = (p.id || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const pName = (p.name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

      if (
        (cleanRoomCode && pCabin === cleanRoomCode) ||
        (cleanRoomCode && pId === `ROOM${cleanRoomCode}`) ||
        pCabin === normQuery ||
        pId === normQuery ||
        pName === normQuery
      ) {
        exactMatches.push(p);
        seenIds.add(p.id);
      }
    });

    // 2. Prefix or substring matches on room code or name (e.g. typing "F00", "M10", "101", "Lab")
    const prefixMatches: PlaceItem[] = [];
    list.forEach(p => {
      if (seenIds.has(p.id)) return;
      const pCabin = (p.cabin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const pId = (p.id || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const pName = (p.name || '').toUpperCase();
      const pSub = (p.subtitle || '').toUpperCase();

      if (
        (cleanRoomCode && pCabin.startsWith(cleanRoomCode)) ||
        (cleanRoomCode && pCabin.includes(cleanRoomCode)) ||
        (cleanRoomCode && pId.includes(cleanRoomCode)) ||
        pName.includes(cleanQuery.toUpperCase()) ||
        pSub.includes(cleanQuery.toUpperCase())
      ) {
        prefixMatches.push(p);
        seenIds.add(p.id);
      }
    });

    // 3. Fuzzy search with Fuse.js for broader queries & typos
    const fuse = new Fuse(list, {
      keys: [
        { name: 'name', weight: 0.4 },
        { name: 'cabin', weight: 0.3 },
        { name: 'subtitle', weight: 0.15 },
        { name: 'block', weight: 0.1 },
        { name: 'id', weight: 0.05 },
      ],
      threshold: 0.4,
      ignoreLocation: true,
    });

    const fuseMatches = fuse.search(cleanQuery)
      .map(result => result.item)
      .filter(item => !seenIds.has(item.id));

    const combined = [...exactMatches, ...prefixMatches, ...fuseMatches];

    // 4. If user typed an arbitrary room code not already matched, auto-generate it
    if (combined.length === 0 || !exactMatches.length) {
      const parsed = parseRoomCode(cleanQuery);
      if (parsed && !combined.some(p => (p.cabin || '').toUpperCase() === (parsed.cabin || '').toUpperCase())) {
        combined.unshift(parsed);
      }
    }

    return combined.slice(0, 60);
  }

  const filteredFromOptions = useMemo(() => filterPlaces(fromQuery, fromCategoryFilter), [fromQuery, fromCategoryFilter, allPlaces]);
  const filteredToOptions = useMemo(() => filterPlaces(toQuery, toCategoryFilter), [toQuery, toCategoryFilter, allPlaces]);

  // Arrival alert state
  const [isArrived, setIsArrived] = useState(false);
  const [arrivedDestination, setArrivedDestination] = useState<string | null>(null);

  // ─── Listen for 3D iframe route stats & arrival events ─────
  useEffect(() => {
    const handleMsg = (e: MessageEvent) => {
      if (e.data?.type === 'ROUTE_CALCULATED') {
        setRouteStats({
          distanceMeters: e.data.distanceMeters || 0,
          estimatedMinutes: e.data.estimatedMinutes || 1,
          steps: e.data.steps && e.data.steps.length > 0 ? e.data.steps : [
            `Walk from ${fromPlace?.name || 'Start'}`,
            `Follow the glowing blue corridor pathway`,
            `Arrive at destination: ${toPlace?.name || 'Destination'}`
          ]
        });
      } else if (e.data?.type === 'ROUTE_PROGRESS') {
        setRouteStats(prev => prev ? {
          ...prev,
          distanceMeters: e.data.remainingDistanceMeters,
          estimatedMinutes: e.data.estimatedMinutes
        } : null);
      } else if (e.data?.type === 'DESTINATION_ARRIVED') {
        setIsArrived(true);
        setArrivedDestination(e.data.destination || toPlace?.name || 'Destination');
      }
    };
    window.addEventListener('message', handleMsg);
    return () => window.removeEventListener('message', handleMsg);
  }, [fromPlace, toPlace]);

  // ─── Sync Theme to 3D Map iframe ───────────────────
  useEffect(() => {
    try {
      iframeRef.current?.contentWindow?.postMessage({
        type: 'SET_THEME',
        isDark: isDark,
        theme: isDark ? 'dark' : 'light'
      }, '*');
    } catch (_) { }
  }, [isDark]);

  // ─── Send Navigation Route to 3D Iframe ────────────
  const sendRouteToIframe = useCallback((from: PlaceItem, to: PlaceItem) => {
    try {
      const isLiveGps = from.id === 'LIVE_GPS';
      const livePos = latestGpsPositionRef.current;
      const liveCoords = (isLiveGps && livePos) ? projectToCampus(livePos.lat, livePos.lng) : null;

      iframeRef.current?.contentWindow?.postMessage({
        type: 'NAVIGATE_ROUTE',
        useLiveGps: isLiveGps,
        coords: liveCoords ? { x: liveCoords.x, z: liveCoords.z } : undefined,
        from: {
          id: from.id,
          key: from.key || from.id,
          name: from.name,
          block: from.block,
          floor: from.floor,
          x: liveCoords?.x,
          z: liveCoords?.z
        },
        to: {
          id: to.id,
          name: to.name,
          cabin: to.cabin || to.id,
          block: to.block,
          floor: to.floor
        },
        block: to.block,
        floor: to.floor,
        startLocation: from.key || from.cabin || from.id,
        sourceBlock: from.block
      }, '*');
    } catch (_) { }
  }, []);

  // ─── Send RESET_VIEW to show full campus (no route) ─
  const sendResetToIframe = useCallback(() => {
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: 'RESET_VIEW' }, '*');
    } catch (_) { }
  }, []);

  // ─── Trigger navigation ONLY when both From and Where are set ─
  useEffect(() => {
    if (!iframeLoaded) return;
    if (fromPlace && toPlace) {
      sendRouteToIframe(fromPlace, toPlace);
    } else if (toPlace && !fromPlace) {
      try {
        iframeRef.current?.contentWindow?.postMessage({
          type: 'FOCUS_PLACE',
          place: {
            id: toPlace.id,
            name: toPlace.name,
            cabin: toPlace.cabin || toPlace.id,
            block: toPlace.block,
            floor: toPlace.floor
          }
        }, '*');
      } catch (_) { }
    } else {
      // One or both are null (or only fromPlace) → show the full campus
      sendResetToIframe();
    }
  }, [fromPlace, toPlace, iframeLoaded, sendRouteToIframe, sendResetToIframe]);

  // ─── Handle URL query params ───────────────────────
  // ─── Handle URL query params (QR from=  /  room= ) ───
  useEffect(() => {
    const roomParam = searchParams.get('room');
    const cabinParam = searchParams.get('cabin');
    const blockParam = searchParams.get('block');
    const floorParam = searchParams.get('floor');
    const nameParam = searchParams.get('name');
    const targetRoomName = roomParam || cabinParam;

    // 1) QR scan: /campus-map?from=cse-notice
    if (fromId) {
      const mappedId = QR_FROM_MAP[fromId] || fromId;
      const spot =
        standardPlaces.find((p) => p.id.toLowerCase() === mappedId.toLowerCase()) ||
        standardPlaces.find((p) => (p.key || '').toLowerCase() === mappedId.toLowerCase());
      if (spot) setFromPlace(spot);
    }

    if (targetRoomName) {
      const block = parseBlockParam(blockParam, targetRoomName);
      const floor = parseFloorParam(floorParam, targetRoomName);
      const displayName = nameParam || `Room ${targetRoomName}`;
      const floorName = floorLabels[floor] || 'Ground Floor';

      setToPlace({
        id: targetRoomName,
        name: displayName,
        type: 'classroom',
        block: block,
        floor: floor,
        floorLabel: floorName,
        cabin: targetRoomName,
        icon: '📍',
        subtitle: `${blockInfo[block]?.shortLabel || 'Block ' + block} · ${floorName}`,
      });

      // Default Entrance F ONLY if this is not a QR scan
      if (!fromId) {
        setFromPlace(standardPlaces.find((p) => p.id === 'ENTRANCE_F') || standardPlaces[0]);
      }
    }
  }, [searchParams, fromId]);

  // ─── Keyboard shortcuts ────────────────────────────
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape' && isFullscreen) { setIsFullscreen(false); e.preventDefault(); }
      if (e.key === 'f' || e.key === 'F') { setIsFullscreen(prev => !prev); e.preventDefault(); }
      if (e.key === '?' || (e.key === '/' && e.shiftKey)) { setShowShortcuts(prev => !prev); e.preventDefault(); }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isFullscreen]);

  // ─── Handle "Enter" on From/Where input to auto-parse room code ─
  const handleFromInputSubmit = () => {
    if (!fromQuery.trim()) return;
    const q = fromQuery.trim().toLowerCase();
    const found =
      allPlaces.find(p => p.name.toLowerCase() === q || (p.cabin && p.cabin.toLowerCase() === q)) ||
      filteredFromOptions[0];
    if (found) {
      setFromPlace(found);
    } else {
      const parsed = parseRoomCode(fromQuery);
      if (parsed) setFromPlace(parsed);
    }
    setFromQuery('');
    setIsFromDropdownOpen(false);
  };

  const handleToInputSubmit = () => {
    if (!toQuery.trim()) return;
    const q = toQuery.trim().toLowerCase();
    const found =
      allPlaces.find(p => p.name.toLowerCase() === q || (p.cabin && p.cabin.toLowerCase() === q)) ||
      filteredToOptions[0];
    if (found) {
      setToPlace(found);
    } else {
      const parsed = parseRoomCode(toQuery);
      if (parsed) setToPlace(parsed);
    }
    setToQuery('');
    setIsToDropdownOpen(false);
  };

  // ─── Swap Origin and Destination ────────────────────
  const handleSwapFromTo = () => {
    const temp = fromPlace;
    setFromPlace(toPlace);
    setToPlace(temp);
  };

  // ─── Reset View — clear both, show full campus ──────
  const handleReset = () => {
    setFromPlace(null);
    setToPlace(null);
    setFromQuery('');
    setToQuery('');
    setRouteStats(null);
    setIsArrived(false);
    setArrivedDestination(null);
    sendResetToIframe();
  };

  const toggleFullscreen = () => setIsFullscreen(f => !f);

  const activeDestInfo = toPlace ? (blockInfo[toPlace.block] || blockInfo.M) : null;

  // ─── Render dropdown (shared for From and Where) ────
  function renderDropdown(
    items: PlaceItem[],
    onSelect: (item: PlaceItem) => void,
    onClose: () => void,
    _label: string,
    categoryFilter: string,
    setCategoryFilter: (cat: any) => void,
    isDarkTheme: boolean
  ) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 6 }}
        className={`absolute left-0 right-0 top-full mt-1.5 rounded-2xl border shadow-2xl z-50 max-h-80 overflow-hidden backdrop-blur-2xl ${isDarkTheme ? 'bg-gray-900/95 border-gray-700' : 'bg-white/95 border-gray-200'
          }`}
      >
        {/* Category filter pills */}
        <div className={`p-2 border-b flex items-center gap-1.5 overflow-x-auto scrollbar-thin ${isDarkTheme ? 'bg-gray-800/80 border-gray-800' : 'bg-gray-50 border-gray-100'}`}>
          {(['all', 'academic', 'faculty', 'amenities', 'gates'] as const).map((cat) => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold capitalize transition whitespace-nowrap ${categoryFilter === cat
                ? 'bg-emerald-500 text-white shadow-sm'
                : isDarkTheme ? 'text-gray-400 hover:bg-gray-700' : 'text-gray-600 hover:bg-gray-200/70'
                }`}
            >
              {cat === 'all' ? '✨ All' : cat === 'academic' ? '🎓 Academic' : cat === 'faculty' ? '👤 Faculty' : cat === 'amenities' ? '🍽️ Amenities' : '🚪 Gates/Parking'}
            </button>
          ))}
          <button onClick={onClose} className={`ml-auto px-2 py-1 rounded-lg text-[10px] font-bold ${isDarkTheme ? 'text-gray-500 hover:text-gray-300' : 'text-gray-400 hover:text-gray-700'}`}>✕ Close</button>
        </div>

        <div className="max-h-64 overflow-y-auto scrollbar-thin">
          {items.length === 0 ? (
            <div className="p-4 text-center text-xs text-gray-400">No results. Try typing a room number like <strong>M001</strong> or <strong>F105</strong> and press Enter.</div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                onClick={() => onSelect(item)}
                className={`w-full p-3 text-left flex items-center justify-between border-b last:border-0 transition-colors ${isDarkTheme ? 'hover:bg-gray-800/80 border-gray-800 text-white' : 'hover:bg-emerald-50/60 border-gray-100 text-gray-800'
                  }`}
              >
                <div className="flex items-center gap-3">
                  <span className="text-base">{item.icon || '📍'}</span>
                  <div>
                    <p className="text-xs font-bold">{item.name}</p>
                    <p className={`text-[10px] ${isDarkTheme ? 'text-gray-400' : 'text-gray-500'}`}>{item.subtitle || `${blockInfo[item.block]?.shortLabel || item.block} · ${item.floorLabel}`}</p>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold text-white flex items-center gap-1 shadow-sm"
                  style={{ backgroundColor: blockInfo[item.block]?.color || '#10b981' }}>
                  <Navigation size={9} /> {item.floorLabel}
                </span>
              </button>
            ))
          )}
        </div>
      </motion.div>
    );
  }

  return (
    <Layout>
      <style>{`
        @keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
        .scrollbar-thin::-webkit-scrollbar { width: 4px; }
        .scrollbar-thin::-webkit-scrollbar-track { background: transparent; }
        .scrollbar-thin::-webkit-scrollbar-thumb { background: rgba(120,120,120,0.3); border-radius: 10px; }
      `}</style>

      <div className="max-w-7xl mx-auto px-4 py-5">

        {/* ═══ Top Breadcrumb ═══ */}
        <motion.nav
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          className="flex items-center justify-between text-xs mb-4"
        >
          <div className="flex items-center gap-1.5">
            <Link to="/dashboard" className={`flex items-center gap-1 hover:text-emerald-500 transition ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
              <Home size={12} /> Dashboard
            </Link>
            <ChevronRight size={11} className={isDark ? 'text-gray-600' : 'text-gray-300'} />
            <span className={`font-semibold ${isDark ? 'text-gray-200' : 'text-gray-800'}`}>Smart Campus Map</span>
          </div>
          <button
            onClick={() => setShowShortcuts(prev => !prev)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${isDark ? 'bg-gray-800 text-gray-400 hover:text-white border border-gray-700' : 'bg-gray-100 text-gray-600 hover:text-gray-900 border border-gray-200'}`}
          >
            <Keyboard size={12} /> Shortcuts <kbd className="font-mono text-[9px] px-1 bg-black/10 rounded">?</kbd>
          </button>
        </motion.nav>

        {/* ══════════════════════════════════════════════════════════
            NAVIGATION SEARCH HEADER — Manual From & Where
        ══════════════════════════════════════════════════════════ */}
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className={`p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border mb-4 sm:mb-5 shadow-xl backdrop-blur-xl relative z-30 transition-all ${isDark
            ? 'bg-gray-800/90 border-gray-700/80 shadow-black/40'
            : 'bg-white/95 border-gray-200 shadow-slate-200/60'
            }`}
        >
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">

            {/* Input Dual Column with Vertical Connector Line */}
            <div className="flex-1 relative flex flex-col gap-2.5">

              {/* Connector dots line */}
              <div className="absolute left-[21px] top-[26px] bottom-[26px] w-[2px] border-l-2 border-dashed border-emerald-500/40 pointer-events-none z-10" />

              {/* ─── FROM INPUT ─── */}
              <div className="relative">
                <div className="flex items-center">
                  <div className="absolute left-3.5 z-20 flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-500">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-500/20" />
                  </div>
                  <input
                    type="text"
                    placeholder="From: Starting room/block (e.g. M001, Block F...)"
                    value={fromQuery || (fromPlace ? fromPlace.name : '')}
                    onFocus={(e) => { e.currentTarget.select(); setIsFromDropdownOpen(true); setIsToDropdownOpen(false); }}
                    onChange={(e) => { setFromQuery(e.target.value); setIsFromDropdownOpen(true); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleFromInputSubmit(); } }}
                    className={`w-full pl-11 pr-32 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl text-xs sm:text-sm font-semibold border outline-none transition-all ${isDark
                      ? 'bg-gray-900/90 border-gray-700 text-white placeholder-gray-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20'
                      : 'bg-gray-50/90 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20'
                      }`}
                  />
                  <div className="absolute right-2.5 flex items-center gap-1.5 z-20">
                    <button
                      onClick={startGpsTracking}
                      title="Use live GPS location from your device"
                      className="px-2.5 py-1 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-400 font-bold text-[11px] flex items-center gap-1 transition active:scale-95 border border-blue-500/30"
                    >
                      <Crosshair size={12} className={gpsStatus === 'acquiring' ? 'animate-spin' : ''} />
                      <span className="hidden sm:inline">Use GPS</span>
                    </button>
                    <button
                      onClick={() => setIsGpsModalOpen(true)}
                      title="Calibrate GPS with Google Maps"
                      className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 font-bold text-[11px] flex items-center gap-1 transition active:scale-95 border border-emerald-500/30"
                    >
                      <MapPin size={11} />
                      <span className="hidden sm:inline">Maps Pin</span>
                    </button>
                    {fromPlace && (
                      <button
                        onClick={() => { setFromPlace(null); setFromQuery(''); stopGpsTracking(); }}
                        className="text-gray-400 hover:text-red-500 p-1 transition"
                        title="Clear starting point"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {/* From Autocomplete Dropdown */}
                <AnimatePresence>
                  {isFromDropdownOpen && renderDropdown(
                    filteredFromOptions,
                    (item) => {
                      if (item.id === 'LIVE_GPS_CUSTOM') {
                        const parsed = parseCoordinates(item.subtitle || item.name);
                        if (parsed) {
                          applyCustomGps(parsed.lat, parsed.lng, `Pin (${parsed.lat.toFixed(4)}, ${parsed.lng.toFixed(4)})`);
                          setFromQuery('');
                          setIsFromDropdownOpen(false);
                          return;
                        }
                      }
                      setFromPlace(item);
                      setFromQuery('');
                      setIsFromDropdownOpen(false);
                    },
                    () => setIsFromDropdownOpen(false),
                    'Select Starting Room / Block',
                    fromCategoryFilter,
                    setFromCategoryFilter,
                    isDark
                  )}
                </AnimatePresence>
              </div>

              {/* ─── WHERE TO (DESTINATION) INPUT ─── */}
              <div className="relative">
                <div className="flex items-center">
                  <div className="absolute left-3.5 z-20 flex items-center justify-center w-5 h-5 rounded-full bg-rose-500/20 text-rose-500">
                    <MapPin size={13} className="text-rose-500 fill-rose-500" />
                  </div>
                  <input
                    type="text"
                    placeholder="Where: Destination room (e.g. M213, Library...)"
                    value={toQuery || (toPlace ? toPlace.name : '')}
                    onFocus={(e) => { e.currentTarget.select(); setIsToDropdownOpen(true); setIsFromDropdownOpen(false); }}
                    onChange={(e) => { setToQuery(e.target.value); setIsToDropdownOpen(true); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleToInputSubmit(); } }}
                    className={`w-full pl-11 pr-10 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl text-xs sm:text-sm font-semibold border outline-none transition-all ${isDark
                      ? 'bg-gray-900/90 border-gray-700 text-white placeholder-gray-500 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                      : 'bg-gray-50/90 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                      }`}
                  />
                  {toPlace && (
                    <button
                      onClick={() => { setToPlace(null); setToQuery(''); setIsArrived(false); }}
                      className="absolute right-3 text-gray-400 hover:text-red-500 p-1.5 transition"
                      title="Clear destination"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* Where To Autocomplete Dropdown */}
                <AnimatePresence>
                  {isToDropdownOpen && renderDropdown(
                    filteredToOptions,
                    (item) => {
                      setToPlace(item);
                      setToQuery('');
                      setIsToDropdownOpen(false);
                      setIsArrived(false);
                      // Auto enable live GPS starting point if no start place chosen
                      if (!fromPlace) {
                        startGpsTracking();
                      }
                    },
                    () => setIsToDropdownOpen(false),
                    'Select Destination Room / Block',
                    toCategoryFilter,
                    setToCategoryFilter,
                    isDark
                  )}
                </AnimatePresence>
              </div>

            </div>

            {/* Mobile & Desktop Action Toolbar (Live GPS, Google Maps GPS, Recenter, Swap & Reset) */}
            <div className="flex items-center justify-between lg:justify-start gap-2 pt-1 lg:pt-0 flex-wrap">
              <button
                onClick={gpsStatus === 'active' || gpsStatus === 'simulated' ? stopGpsTracking : startGpsTracking}
                title="Toggle device hardware live GPS"
                className={`flex-1 lg:flex-none px-3.5 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl border shadow-sm transition-all active:scale-95 flex items-center justify-center gap-1.5 text-xs font-bold ${gpsStatus === 'active' || gpsStatus === 'simulated'
                  ? 'bg-blue-600 border-blue-500 text-white shadow-blue-500/30'
                  : isDark ? 'bg-gray-800 border-gray-700 text-blue-400 hover:bg-gray-700' : 'bg-white border-gray-200 text-blue-600 hover:bg-gray-50'
                  }`}
              >
                <Radio size={15} className={gpsStatus === 'active' ? 'animate-pulse text-cyan-300' : ''} />
                <span>{gpsStatus === 'active' ? 'GPS Active' : gpsStatus === 'simulated' ? 'Sim Walk' : 'Live GPS'}</span>
              </button>

              <button
                onClick={() => setIsGpsModalOpen(true)}
                title="Calibrate GPS location with Google Maps"
                className={`flex-1 lg:flex-none px-3.5 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl border shadow-sm transition-all active:scale-95 flex items-center justify-center gap-1.5 text-xs font-bold ${isDark
                  ? 'bg-gray-800 border-gray-700 text-emerald-400 hover:bg-gray-700'
                  : 'bg-white border-gray-200 text-emerald-600 hover:bg-gray-50'
                  }`}
              >
                <MapPin size={15} />
                <span>Google Maps GPS</span>
              </button>

              <button
                onClick={handleRecenterUser}
                title="Recenter camera on your GPS location"
                className={`px-3 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl border shadow-sm transition-all active:scale-95 flex items-center justify-center gap-1.5 text-xs font-bold ${isDark
                  ? 'bg-gray-800 border-gray-700 text-cyan-400 hover:bg-gray-700'
                  : 'bg-white border-gray-200 text-cyan-600 hover:bg-gray-50'
                  }`}
              >
                <Navigation size={14} className="rotate-45" />
                <span className="hidden sm:inline">Recenter</span>
              </button>

              <button
                onClick={handleSwapFromTo}
                title="Swap From ↔ Where"
                disabled={!fromPlace && !toPlace}
                className={`flex-1 lg:flex-none px-3.5 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl border shadow-sm transition-all active:scale-95 flex items-center justify-center gap-1.5 text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed ${isDark
                  ? 'bg-gray-800 border-gray-700 text-gray-300 hover:bg-gray-700'
                  : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
              >
                <ArrowUpDown size={15} /> <span>Swap</span>
              </button>

              <button
                onClick={() => { stopGpsTracking(); handleReset(); }}
                title="Clear both & show full campus"
                className={`flex-1 lg:flex-none px-4 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl border text-xs font-bold transition-all active:scale-95 flex items-center justify-center gap-1.5 ${isDark ? 'bg-gray-800 border-gray-700 text-gray-400 hover:bg-gray-700' : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'
                  }`}
              >
                <RotateCcw size={14} /> <span>Reset Map</span>
              </button>
            </div>

          </div>

          {/* ─── PERMISSION CALL-TO-ACTION BANNER WHEN GPS NOT ACTIVE ─── */}
          {(gpsStatus === 'idle' || gpsStatus === 'denied') && (
            <div className={`mt-3 p-3 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              isDark ? 'bg-blue-950/30 border-blue-500/30 text-blue-200' : 'bg-blue-50/80 border-blue-200 text-blue-900'
            }`}>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-500 text-white flex items-center justify-center shrink-0 shadow-md">
                  <Navigation size={16} className="rotate-45" />
                </div>
                <div>
                  <p className="font-bold text-xs sm:text-sm flex items-center gap-1.5">
                    <span>Use Google Maps Live Location</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30 font-semibold">Real-time</span>
                  </p>
                  <p className="text-[11px] opacity-75">
                    {gpsStatus === 'denied'
                      ? 'Location was denied. Please allow location access in your browser to navigate in real time.'
                      : 'Grant location permission to fetch your live position and show the walking route.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={startGpsTracking}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-500/20 transition active:scale-95 flex items-center gap-1.5"
                >
                  <Crosshair size={13} />
                  <span>Allow & Fetch My Live Location</span>
                </button>
              </div>
            </div>
          )}

          {/* ─── LIVE GPS TELEMETRY & STATUS BANNER ─── */}
          <AnimatePresence>
            {gpsStatus !== 'idle' && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className={`mt-3 pt-3 border-t flex flex-wrap items-center justify-between gap-2.5 text-xs ${isDark ? 'border-gray-700/80' : 'border-gray-200/80'
                  }`}
              >
                {/* Status Indicator */}
                <div className="flex items-center gap-2 flex-wrap">
                  {gpsStatus === 'acquiring' && (
                    <div className="flex items-center gap-2 text-amber-500 font-bold">
                      <RefreshCw size={14} className="animate-spin" />
                      <span>Acquiring high-precision GPS satellite signal…</span>
                    </div>
                  )}
                  {gpsStatus === 'active' && gpsPosition && (() => {
                    const isWithin = isWithinCampus(gpsPosition.lat, gpsPosition.lng);
                    const distFromCenter = calculateDistanceMeters(gpsPosition.lat, gpsPosition.lng, CAMPUS_GPS_CENTER.lat, CAMPUS_GPS_CENTER.lng);
                    const nearest = findNearestLandmark(gpsPosition.lat, gpsPosition.lng);
                    return (
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
                        <CheckCircle2 size={14} className="text-cyan-400" />
                        <span className="text-cyan-400 font-bold">
                          {isWithin ? 'Live GPS Connected · On Campus' : `Outside Campus (${(distFromCenter / 1000).toFixed(1)} km away)`}
                        </span>
                        <span className={`font-mono text-[11px] px-2 py-0.5 rounded-md border ${isDark ? 'bg-gray-900 border-gray-700 text-cyan-300' : 'bg-slate-100 border-gray-300 text-cyan-700'}`}>
                          {gpsPosition.lat.toFixed(5)}° N, {gpsPosition.lng.toFixed(5)}° E
                        </span>
                        <span className="text-[11px] text-gray-400">
                          (±{gpsPosition.accuracy}m Accuracy · Near {nearest.landmark.name})
                        </span>
                        {!isWithin && (
                          <span className="text-[11px] text-amber-400 font-medium">
                            Placed at Main Gate · Walk or try "Simulate GPS"
                          </span>
                        )}
                      </div>
                    );
                  })()}
                  {gpsStatus === 'simulated' && gpsPosition && (() => {
                    const nearest = findNearestLandmark(gpsPosition.lat, gpsPosition.lng);
                    return (
                      <div className="flex items-center gap-2 flex-wrap text-emerald-400 font-bold">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                        <span>Simulated GPS Active — Walking Real-time</span>
                        <span className={`font-mono text-[11px] px-2 py-0.5 rounded-md border ${isDark ? 'bg-gray-900 border-gray-700 text-emerald-300' : 'bg-slate-100 border-gray-300 text-emerald-700'}`}>
                          {gpsPosition.lat.toFixed(5)}° N, {gpsPosition.lng.toFixed(5)}° E
                        </span>
                        <span className="text-[11px] text-gray-400 font-normal">
                          (Near {nearest.landmark.name})
                        </span>
                      </div>
                    );
                  })()}
                  {gpsStatus === 'denied' && (
                    <div className="flex items-center gap-2 text-rose-500 font-bold">
                      <AlertTriangle size={14} />
                      <span>{gpsErrorMessage || 'Location permission denied in browser.'}</span>
                    </div>
                  )}
                  {gpsStatus === 'error' && (
                    <div className="flex items-center gap-2 text-amber-500 font-bold">
                      <AlertTriangle size={14} />
                      <span>{gpsErrorMessage || 'GPS unavailable.'}</span>
                    </div>
                  )}
                </div>

                {/* Telemetry Controls */}
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    onClick={startSimulatedWalk}
                    title="Simulate GPS walking across campus paths in real-time"
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${gpsStatus === 'simulated'
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                      : isDark ? 'bg-gray-800 text-gray-400 hover:text-white border-gray-700' : 'bg-gray-100 text-gray-600 hover:text-gray-900 border-gray-200'
                      }`}
                  >
                    🔵 Simulate GPS
                  </button>
                  <button
                    onClick={stopGpsTracking}
                    className="px-2 py-1 rounded-lg text-[11px] font-bold bg-rose-500/20 text-rose-400 hover:bg-rose-500/30 border border-rose-500/30 transition"
                  >
                    Stop GPS
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Status hint below inputs */}
          <div className={`mt-2.5 sm:mt-3 pt-2.5 sm:pt-3 border-t text-[11px] font-medium flex items-center gap-2 ${isDark ? 'border-gray-700/60 text-gray-500' : 'border-gray-200/60 text-gray-400'}`}>
            {isNavigating ? (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <span>Route active: <strong className={isDark ? 'text-emerald-400' : 'text-emerald-600'}>{fromPlace!.name}</strong>
                  <ArrowRight size={10} className="inline mx-1" />
                  <strong className={isDark ? 'text-rose-400' : 'text-rose-600'}>{toPlace!.name}</strong>
                  <span className="ml-2 text-cyan-400 font-bold">✨ Path behind user vanishes as you move!</span>
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 flex-wrap">
                <Compass size={12} className="text-emerald-500 shrink-0" />
                <span>Enter <strong>From</strong> and <strong>Where</strong> or tap quick buttons below to navigate.</span>
              </div>
            )}
          </div>
        </motion.div>

        {/* ══════════════════════════════════════════════════════════
            MAIN GRID: 3D MAP VIEWPORT & SIDEBAR
        ══════════════════════════════════════════════════════════ */}
        <div className={`grid gap-4 sm:gap-5 ${isFullscreen ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-4'}`}>

          {/* ─── 3D MAP CANVAS VIEWPORT ─── */}
          <div className={isFullscreen ? 'col-span-1' : 'lg:col-span-3'} ref={mapContainerRef}>
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.15 }}
              className={`relative rounded-2xl sm:rounded-3xl overflow-hidden border shadow-2xl transition-all h-[360px] sm:h-[460px] md:h-[540px] lg:h-[600px] xl:h-[640px] w-full ${isFullscreen ? '!h-[85vh]' : ''} ${isDark ? 'border-gray-700 bg-gray-900' : 'border-gray-200 bg-gray-100'}`}
            >
              {/* Loading skeleton */}
              <AnimatePresence>
                {!iframeLoaded && (
                  <motion.div
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.5 }}
                    className={`absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 ${isDark ? 'bg-gray-900' : 'bg-gray-100'}`}
                  >
                    <Compass size={44} className="text-emerald-500 animate-spin" style={{ animationDuration: '3s' }} />
                    <p className={`text-sm font-bold ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>Rendering 3D Campus Model…</p>
                  </motion.div>
                )}
              </AnimatePresence>

              <iframe
                ref={iframeRef}
                src={`/map3d/campus-3d.html?theme=${isDark ? "dark" : "light"}${fromId ? `&from=${encodeURIComponent(fromId)}` : ""}`}
                title="3D Campus Map"
                className="w-full h-full border-0"
                allow="geolocation; fullscreen"
                onLoad={() => {
                  setIframeLoaded(true);
                  if (fromId) {
                    iframeRef.current?.contentWindow?.postMessage(
                      { type: "SET_START", preset: fromId, from: fromId, start: fromId },
                      "*"
                    );
                  }
                }}
              />

              {/* Viewport Floating Controls */}
              <div className="absolute right-3 top-3 sm:right-4 sm:top-4 z-20 flex flex-col gap-2">
                <button
                  onClick={toggleFullscreen}
                  className={`p-2 sm:p-2.5 rounded-xl shadow-lg transition-all backdrop-blur-md active:scale-95 ${isDark ? 'bg-gray-800/90 text-white hover:bg-gray-700' : 'bg-white/90 text-gray-700 hover:bg-white'}`}
                  title={`${isFullscreen ? 'Exit fullscreen' : 'Fullscreen'} (F)`}
                >
                  {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>

                <button
                  onClick={handleRecenterUser}
                  className={`p-2 sm:p-2.5 rounded-xl shadow-lg transition-all backdrop-blur-md active:scale-95 ${isFollowingUser && (gpsStatus === 'active' || gpsStatus === 'simulated')
                    ? 'bg-blue-600 text-white shadow-blue-500/40 border border-blue-400'
                    : isDark
                      ? 'bg-gray-800/90 text-blue-400 hover:bg-gray-700'
                      : 'bg-white/90 text-blue-600 hover:bg-white'
                    }`}
                  title="Recenter camera on your GPS location"
                >
                  <Navigation size={16} className="rotate-45" />
                </button>

                <button
                  onClick={() => setShowGoogleMapPip(prev => !prev)}
                  className={`p-2 sm:p-2.5 rounded-xl shadow-lg transition-all backdrop-blur-md active:scale-95 ${
                    showGoogleMapPip
                      ? 'bg-rose-600 text-white shadow-rose-500/40 border border-rose-400'
                      : isDark
                      ? 'bg-gray-800/90 text-rose-400 hover:bg-gray-700'
                      : 'bg-white/90 text-rose-600 hover:bg-white'
                  }`}
                  title={showGoogleMapPip ? 'Hide Google Maps satellite preview' : 'View live Google Map satellite sync'}
                >
                  <MapPin size={16} />
                </button>

                <button
                  onClick={() => setIsGpsModalOpen(true)}
                  className={`p-2 sm:p-2.5 rounded-xl shadow-lg transition-all backdrop-blur-md active:scale-95 ${isDark ? 'bg-gray-800/90 text-emerald-400 hover:bg-gray-700' : 'bg-white/90 text-emerald-600 hover:bg-white'
                    }`}
                  title="Calibrate GPS Location with Google Maps"
                >
                  <Compass size={16} />
                </button>
              </div>

              {/* Floating Google Map Live Picture-in-Picture (PIP) Window */}
              <AnimatePresence>
                {showGoogleMapPip && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.9, y: 15 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.9, y: 15 }}
                    className="absolute right-3 bottom-12 sm:right-4 sm:bottom-14 z-30 w-72 sm:w-80 h-52 sm:h-56 rounded-2xl shadow-2xl border border-white/20 overflow-hidden bg-slate-900 flex flex-col"
                  >
                    {/* Header */}
                    <div className="px-3 py-2 bg-slate-800/95 backdrop-blur-md border-b border-white/10 flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                        <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                        <span>Google Maps Live Sync</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <a
                          href={`https://www.google.com/maps?q=${gpsPosition ? gpsPosition.lat : CAMPUS_GPS_CENTER.lat},${gpsPosition ? gpsPosition.lng : CAMPUS_GPS_CENTER.lng}&z=19`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open full Google Maps in new tab"
                          className="p-1 hover:bg-slate-700 text-gray-300 rounded-lg transition"
                        >
                          <ExternalLink size={13} />
                        </a>
                        <button
                          onClick={() => setShowGoogleMapPip(false)}
                          className="p-1 hover:bg-slate-700 text-gray-300 rounded-lg transition"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Google Map Embedded Iframe */}
                    <div className="relative flex-1 w-full bg-slate-950">
                      <iframe
                        title="Google Maps Satellite"
                        src={`https://maps.google.com/maps?q=${gpsPosition ? gpsPosition.lat : CAMPUS_GPS_CENTER.lat},${gpsPosition ? gpsPosition.lng : CAMPUS_GPS_CENTER.lng}&z=18&t=k&output=embed`}
                        className="w-full h-full border-0"
                        loading="lazy"
                      />
                      <div className="absolute left-2 bottom-2 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-sm text-[9px] text-white font-mono pointer-events-none">
                        📍 {gpsPosition ? `${gpsPosition.lat.toFixed(5)}°N, ${gpsPosition.lng.toFixed(5)}°E` : 'SBJITMR Campus'}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Floating Active Route Badge on Map — only when navigating */}
              {isNavigating && (
                <div className="absolute left-3 bottom-3 sm:left-4 sm:bottom-4 z-20 flex items-center gap-2 pointer-events-none max-w-[calc(100%-5rem)]">
                  <div className="px-2.5 py-1.5 sm:px-3 rounded-xl bg-slate-900/90 text-white text-[10px] sm:text-xs font-bold backdrop-blur-md border border-white/10 shadow-lg flex items-center gap-1.5 truncate">
                    <span className="w-2 h-2 rounded-full bg-cyan-400 shrink-0 animate-ping" />
                    <span className="truncate">{fromPlace!.name}</span>
                    <ArrowRight size={10} className="text-emerald-400 shrink-0" />
                    <span className="text-emerald-400 truncate">{toPlace!.name}</span>
                  </div>
                </div>
              )}

              {/* "Full Campus View" badge when not navigating */}
              {!isNavigating && iframeLoaded && (
                <div className="absolute left-3 bottom-3 sm:left-4 sm:bottom-4 z-20 pointer-events-none max-w-[calc(100%-5rem)]">
                  <div className={`px-2.5 py-1.5 sm:px-3 rounded-xl text-[10px] sm:text-xs font-bold backdrop-blur-md border shadow-lg flex items-center gap-1.5 truncate ${isDark ? 'bg-slate-900/80 text-gray-300 border-white/10' : 'bg-white/80 text-gray-600 border-gray-200'
                    }`}>
                    <Building size={12} className="text-emerald-500 shrink-0" />
                    <span className="truncate">All Blocks Active</span>
                  </div>
                </div>
              )}
            </motion.div>

            {/* Navigation hint — responsive for mobile & desktop */}
            <div className={`flex items-center justify-between mt-2 text-[10px] sm:text-[11px] px-1 ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
              <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                <span className="sm:hidden">👆 Drag to Rotate • ✌️ Pinch to Zoom</span>
                <span className="hidden sm:inline">🖱 Drag to Orbit</span>
                <span className="hidden sm:inline">•</span>
                <span className="hidden sm:inline">🔍 Scroll to Zoom</span>
                <span className="hidden sm:inline">•</span>
                <span className="hidden sm:inline">🏢 Click Badges to Fly-In</span>
              </div>
              <div className="hidden md:flex items-center gap-2">
                {isNavigating ? (
                  <>
                    <span>🟢 Path Vanishes as Covered</span>
                    <span>•</span>
                    <span>📍 Dynamic Live Location</span>
                  </>
                ) : (
                  <span>Select From & Where above to navigate</span>
                )}
              </div>
            </div>
          </div>

          {/* ─── RIGHT SIDEBAR ─── */}
          {!isFullscreen && (
            <motion.div
              initial={{ opacity: 0, x: 15 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 }}
              className="space-y-4"
            >
              {/* Turn-by-turn Route Card — shown when both From and Where are selected */}
              {isNavigating ? (
                <div className={`p-4 rounded-3xl border shadow-lg ${isDark ? 'bg-gray-800/80 border-gray-700' : 'bg-white border-gray-200'}`}>

                  {/* Header Metrics */}
                  <div className="flex items-start justify-between pb-3 border-b border-gray-200 dark:border-gray-700">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-500">
                        <Footprints size={14} /> Shortest Walking Route
                      </div>
                      <div className="flex items-baseline gap-2 mt-1">
                        <span className={`text-2xl font-black ${isDark ? 'text-white' : 'text-gray-900'}`}>
                          ~{routeStats?.estimatedMinutes || Math.max(1, Math.abs((toPlace.floor || 0) - (fromPlace.floor || 0)) + 2)} min
                        </span>
                        <span className={`text-xs font-semibold ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                          ({routeStats?.distanceMeters || 0}m remaining)
                        </span>
                      </div>
                    </div>
                    {activeDestInfo && (
                      <span
                        className="px-3 py-1 rounded-xl text-xs font-bold text-white shadow-sm"
                        style={{ backgroundColor: activeDestInfo.color }}
                      >
                        {activeDestInfo.shortLabel}
                      </span>
                    )}
                  </div>

                  {/* Route details */}
                  <div className="mt-3 space-y-2">
                    <div className={`flex items-center gap-2 text-xs ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-500 shrink-0 shadow-sm" />
                      <span className="font-semibold">{fromPlace.name}</span>
                      <span className={`text-[10px] ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>({fromPlace.floorLabel})</span>
                    </div>
                    <div className={`ml-[5px] border-l-2 border-dashed pl-4 py-1 text-[11px] ${isDark ? 'border-gray-700 text-gray-400' : 'border-gray-200 text-gray-500'}`}>
                      Walk along route (covered path erases behind live)
                    </div>
                    <div className={`flex items-center gap-2 text-xs ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>
                      <MapPin size={11} className="text-rose-500 fill-rose-500 shrink-0" />
                      <span className="font-semibold">{toPlace.name}</span>
                      <span className={`text-[10px] ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>({toPlace.floorLabel})</span>
                    </div>
                  </div>

                  {/* ── Live GPS Cursor Status ── */}
                  <div className={`mt-3 p-3 rounded-2xl border ${isDark ? 'bg-gray-900/80 border-gray-700/80' : 'bg-slate-50 border-gray-200'}`}>
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${gpsStatus === 'active' ? 'bg-cyan-400 animate-ping' : gpsStatus === 'simulated' ? 'bg-emerald-400 animate-pulse' : 'bg-gray-500'}`} />
                      <span className="text-[11px] font-bold flex items-center gap-1.5 text-blue-400">
                        <Navigation size={12} className="text-blue-500" />
                        Live GPS Cursor
                      </span>
                      {routeStats && (
                        <span className={`ml-auto text-[10px] font-semibold ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                          ~{routeStats.estimatedMinutes}min · {routeStats.distanceMeters}m left
                        </span>
                      )}
                    </div>
                    <p className={`mt-2 text-[10px] font-medium ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
                      🔵 Cursor follows your real GPS location. Path behind you erases automatically.
                    </p>
                  </div>

                  {/* Steps */}
                  <div className="mt-3.5 pt-3 border-t border-gray-200 dark:border-gray-700 space-y-2">
                    <p className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>Directions:</p>
                    {(routeStats?.steps && routeStats.steps.length > 0 ? routeStats.steps : [
                      `Start at ${fromPlace.name} (${fromPlace.floorLabel})`,
                      `Follow the glowing green corridor pathway`,
                      `Arrive at destination: ${toPlace.name} (${toPlace.floorLabel})`
                    ]).map((step, idx, arr) => (
                      <div key={idx} className="flex items-start gap-2 text-xs">
                        <div className={`w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0 text-[9px] font-bold mt-0.5 ${idx === 0
                          ? 'bg-cyan-500/20 text-cyan-500'
                          : idx === arr.length - 1
                            ? 'bg-rose-500/20 text-rose-500'
                            : isDark ? 'bg-gray-700 text-gray-300' : 'bg-gray-100 text-gray-600'
                          }`}>
                          {idx + 1}
                        </div>
                        <p className={`leading-relaxed ${idx === arr.length - 1
                          ? isDark ? 'text-emerald-400 font-bold' : 'text-emerald-600 font-bold'
                          : isDark ? 'text-gray-300' : 'text-gray-700'
                          }`}>
                          {step}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : fromPlace ? (
                /* Prompt to select destination */
                <div className={`p-5 rounded-3xl border text-center ${isDark ? 'bg-gray-800/60 border-gray-700' : 'bg-white border-gray-200 shadow-sm'}`}>
                  <div className="w-10 h-10 mx-auto mb-2.5 rounded-full bg-rose-500/10 flex items-center justify-center text-rose-500">
                    <MapPin size={20} className="animate-bounce" />
                  </div>
                  <p className={`text-sm font-bold mb-1 ${isDark ? 'text-gray-200' : 'text-gray-800'}`}>Select Destination</p>
                  <p className={`text-xs leading-relaxed ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                    Starting from <strong>{fromPlace.name}</strong>. Enter or select your destination in the <strong>Where</strong> box above.
                  </p>
                </div>
              ) : toPlace ? (
                /* Prompt to select start */
                <div className={`p-5 rounded-3xl border text-center ${isDark ? 'bg-gray-800/60 border-gray-700' : 'bg-white border-gray-200 shadow-sm'}`}>
                  <div className="w-10 h-10 mx-auto mb-2.5 rounded-full bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                    <Compass size={20} />
                  </div>
                  <p className={`text-sm font-bold mb-1 ${isDark ? 'text-gray-200' : 'text-gray-800'}`}>Select Starting Location</p>
                  <p className={`text-xs leading-relaxed ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                    Going to <strong>{toPlace.name}</strong>. Enter your current room or block in the <strong>From</strong> box above.
                  </p>
                </div>
              ) : (
                /* Empty state — prompt user to select both locations */
                <div className={`p-5 rounded-3xl border text-center ${isDark ? 'bg-gray-800/60 border-gray-700' : 'bg-white border-gray-200 shadow-sm'}`}>
                  <Compass size={36} className={`mx-auto mb-3 ${isDark ? 'text-gray-600' : 'text-gray-300'}`} />
                  <p className={`text-sm font-bold mb-1.5 ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>No Route Selected</p>
                  <p className={`text-xs leading-relaxed ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>
                    Enter both <strong>From</strong> (starting room) and <strong>Where</strong> (destination) above to see walking directions.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 mt-3">
                    <button
                      onClick={() => {
                        const m001 = allPlaces.find(p => p.cabin === 'M001' || p.id === 'room-M001');
                        const m213 = allPlaces.find(p => p.cabin === 'M213' || p.id === 'room-M213');
                        if (m001) setFromPlace(m001);
                        if (m213) setToPlace(m213);
                      }}
                      className="px-2 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 rounded-lg text-[11px] font-medium transition"
                    >
                      Try M001 → M213
                    </button>
                    <button
                      onClick={() => {
                        const e001 = allPlaces.find(p => p.cabin === 'E001' || p.id === 'room-E001');
                        const m213 = allPlaces.find(p => p.cabin === 'M213' || p.id === 'room-M213');
                        if (e001) setFromPlace(e001);
                        if (m213) setToPlace(m213);
                      }}
                      className="px-2 py-1 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-500 rounded-lg text-[11px] font-medium transition"
                    >
                      Try E001 → M213
                    </button>
                  </div>
                </div>
              )}

              {/* Faculty Directory Quick Pick */}
              <div className={`rounded-3xl border overflow-hidden ${isDark ? 'bg-gray-800/80 border-gray-700' : 'bg-white border-gray-200 shadow-sm'}`}>
                <div className={`px-4 py-3 border-b flex items-center justify-between ${isDark ? 'border-gray-700 bg-gray-800/50' : 'border-gray-100 bg-gray-50'}`}>
                  <span className="text-xs font-bold flex items-center gap-2">
                    <User size={13} className="text-emerald-500" />
                    Faculty Cabins ({facultyList.length})
                  </span>
                </div>
                <div className="max-h-56 overflow-y-auto scrollbar-thin p-2">
                  {facultyList.slice(0, 20).map((f) => (
                    <button
                      key={f.id}
                      onClick={() => {
                        const target: PlaceItem = {
                          id: `fac-${f.id}`,
                          name: f.name,
                          type: 'faculty',
                          block: f.block,
                          floor: f.floor,
                          floorLabel: floorLabels[f.floor] || `${f.floor}th Floor`,
                          cabin: f.cabin,
                          icon: '👤',
                          subtitle: `${f.department} · Cabin ${f.cabin}`
                        };
                        setToPlace(target);
                        if (!fromPlace) {
                          startGpsTracking();
                        }
                      }}
                      className={`w-full p-2 rounded-xl text-left text-xs transition flex items-center justify-between mb-1 ${toPlace?.name === f.name
                        ? isDark ? 'bg-emerald-900/40 text-emerald-400' : 'bg-emerald-50 text-emerald-700 font-bold'
                        : isDark ? 'hover:bg-gray-700/60 text-gray-300' : 'hover:bg-gray-50 text-gray-700'
                        }`}
                    >
                      <div>
                        <p className="font-semibold text-[11px]">{f.name}</p>
                        <p className={`text-[9px] ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{f.department}</p>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg text-[9px] font-bold text-white" style={{ backgroundColor: blockInfo[f.block]?.color || '#10b981' }}>
                        {f.cabin}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Map legend info */}
              <div className={`flex items-start gap-2 p-3 rounded-2xl text-[11px] ${isDark ? 'bg-gray-800/40 text-gray-500' : 'bg-gray-50 text-gray-400'}`}>
                <Info size={13} className="shrink-0 mt-0.5" />
                <span>3D map with live GPS tracking. As you walk towards your destination, covered path segments vanish in real-time.</span>
              </div>
            </motion.div>
          )}

        </div>
      </div>

      {/* ═══ Google Maps GPS Calibration Modal ═══ */}
      <AnimatePresence>
        {isGpsModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
            onClick={() => setIsGpsModalOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-lg rounded-3xl p-5 sm:p-6 shadow-2xl border ${isDark ? 'bg-gray-900 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900'
                }`}
            >
              {/* Header */}
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-200 dark:border-gray-800">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-500/20 text-blue-500 flex items-center justify-center">
                    <MapPin size={20} />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold">Google Maps Accurate GPS</h3>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">
                      S.B. Jain Institute of Technology, Management & Research
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setIsGpsModalOpen(false)}
                  className={`p-1.5 rounded-xl transition ${isDark ? 'hover:bg-gray-800 text-gray-400' : 'hover:bg-gray-100 text-gray-500'}`}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Mode 1: Quick Verified Google Maps Campus Spots */}
              <div className="mb-4">
                <label className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2 block">
                  Select Your Current Campus Spot (Google Maps Verified):
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1">
                  {GOOGLE_MAPS_PRESETS.map((preset, idx) => (
                    <button
                      key={idx}
                      onClick={() => applyCustomGps(preset.lat, preset.lng, preset.label)}
                      className={`p-2.5 rounded-xl border text-left transition flex items-start gap-2.5 active:scale-98 ${isDark
                        ? 'bg-gray-800/60 hover:bg-gray-800 border-gray-700 text-gray-200 hover:border-blue-500/50'
                        : 'bg-gray-50 hover:bg-blue-50/50 border-gray-200 text-gray-800 hover:border-blue-300'
                        }`}
                    >
                      <span className="text-lg mt-0.5">{preset.icon}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold truncate">{preset.label}</p>
                        <p className="text-[10px] text-gray-500 dark:text-gray-400 truncate">{preset.desc}</p>
                        <p className="text-[9px] font-mono text-blue-400 mt-0.5">
                          {preset.lat.toFixed(5)}°N, {preset.lng.toFixed(5)}°E
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Mode 2: Custom Google Maps Coordinates Input */}
              <div className="mb-4 pt-3 border-t border-gray-200 dark:border-gray-800">
                <label className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1.5 block">
                  Or Paste Google Maps Coordinates / Link:
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={customCoordsInput}
                    onChange={(e) => { setCustomCoordsInput(e.target.value); setCustomCoordsError(null); }}
                    placeholder="e.g. 21.212922, 78.973213 or Google Maps URL"
                    className={`flex-1 px-3 py-2 text-xs rounded-xl border outline-none font-mono ${isDark
                      ? 'bg-gray-800 border-gray-700 text-white placeholder-gray-500 focus:border-blue-500'
                      : 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-blue-500'
                      }`}
                  />
                  <button
                    onClick={handleApplyCustomCoords}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition active:scale-95"
                  >
                    Apply
                  </button>
                </div>
                {customCoordsError && (
                  <p className="text-[11px] text-rose-500 mt-1 font-medium">{customCoordsError}</p>
                )}
              </div>

              {/* Mode 3: Hardware GPS / Mobile Sensor Trigger */}
              <div className="pt-3 border-t border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-2">
                <button
                  onClick={() => {
                    setIsGpsModalOpen(false);
                    startGpsTracking();
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition active:scale-95"
                >
                  <Crosshair size={14} />
                  <span>Use Device Hardware GPS (Live Walk)</span>
                </button>

                <a
                  href="https://www.google.com/maps/search/?api=1&query=S.B.+Jain+Institute+of+Technology,+Management+&+Research,+Nagpur"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] text-blue-400 hover:underline flex items-center gap-1 font-medium"
                >
                  <span>Open SB Jain on Google Maps</span>
                  <ArrowRight size={10} />
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ═══ Destination Arrival Modal Alert ═══ */}
      <AnimatePresence>
        {isArrived && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className={`w-full max-w-sm rounded-3xl p-6 text-center shadow-2xl border ${isDark ? 'bg-gray-900 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900'
                }`}
            >
              <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center text-3xl shadow-lg ring-8 ring-emerald-500/10">
                🎉
              </div>
              <h3 className="text-xl font-black mb-1 text-emerald-400">Arrived at Destination!</h3>
              <p className="text-sm font-semibold mb-4 text-gray-300">
                You have reached <strong>{arrivedDestination || toPlace?.name}</strong>.
              </p>
              <button
                onClick={() => setIsArrived(false)}
                className="w-full py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-sm shadow-lg shadow-emerald-500/30 transition active:scale-95"
              >
                Got It, Thank You!
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ═══ Keyboard Shortcuts Modal ═══ */}
      <AnimatePresence>
        {showShortcuts && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setShowShortcuts(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm mx-4 rounded-3xl p-6 shadow-2xl ${isDark ? 'bg-gray-800 border border-gray-700' : 'bg-white border border-gray-200'}`}
            >
              <div className="flex items-center justify-between mb-5">
                <h3 className={`text-lg font-bold flex items-center gap-2 ${isDark ? 'text-white' : 'text-gray-900'}`}>
                  <Keyboard size={18} className="text-emerald-500" /> Keyboard Shortcuts
                </h3>
                <button onClick={() => setShowShortcuts(false)} className={`p-1.5 rounded-xl transition ${isDark ? 'hover:bg-gray-700 text-gray-400' : 'hover:bg-gray-100 text-gray-500'}`}>
                  <X size={16} />
                </button>
              </div>
              <div className="space-y-3">
                {[
                  { key: 'F', desc: 'Toggle Fullscreen 3D Map' },
                  { key: 'Esc', desc: 'Exit Fullscreen Mode' },
                  { key: '?', desc: 'Show / Hide Keyboard Shortcuts' },
                ].map(({ key, desc }) => (
                  <div key={key} className="flex items-center justify-between text-xs">
                    <span className={isDark ? 'text-gray-300' : 'text-gray-700'}>{desc}</span>
                    <kbd className={`px-2.5 py-1 rounded-lg font-mono font-bold ${isDark ? 'bg-gray-700 text-gray-200' : 'bg-gray-100 text-gray-600 shadow-sm'}`}>{key}</kbd>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Layout>
  );
};

export default CampusMap;