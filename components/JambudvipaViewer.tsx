"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  CAMERA_PRESETS,
  CAMERA_PRESET_GROUPS,
  ECLIPSE_CYCLE_TITHIS,
  GRAHA_DATA,
  KETU_INIT_LEAD_RAD,
  KETU_TRUE_R,
  MINOR_GRAHA_GAGANA_SPEED,
  MOON_TO_SUN_RATIO,
  MOON_TRUE_R,
  MOON_VITHI_COUNT,
  MOON_Y,
  NAKSHATRA_DATA,
  NAKSHATRA_GAGANA_SPEED,
  PARVA_RAHU_INIT_LEAD_RAD,
  RAHU_KETU_LIST,
  RAHU_KETU_MAP,
  RAHU_TRUE_R,
  REALTIME_SPEED,
  SIDEREAL_MONTH_DAYS,
  SPEED_OPTIONS,
  STAR_GAGANA_SPEED,
  SUN_AUTO_MIN_R,
  SUN_GAGANA_SPEED,
  SUN_TRUE_R,
  SUN_Y,
  TITHIS_PER_SOLAR_DAY,
} from "./jambudvipa/constants";
import {
  computeEclipseState,
  computeLunarKinematics,
  computeLunarPhaseInfo,
  computeSolarKinematics,
  computeSunAutoScale,
  dayToLunarVithi,
  formatBharataClock,
  formatBharataMoon,
  getNakshatraForBody,
  getYearSeasonInfo,
  lunarVithiToRadius,
  solarVithiToRadius,
  tithiToDisplayNumber,
  tithiToSeparationDeg,
  vithiToMuhurtas,
  wrapAngle2Pi,
  wrapAngleSigned,
  yearDayToSolarVithi,
} from "./jambudvipa/simulationClock";
import { createLightingSystem } from "./jambudvipa/lightingSystem";
import { createSkyDomeSystem } from "./jambudvipa/skyDomeSystem";
import { createSolarSystem } from "./jambudvipa/solarSystem";
import { createLunarSystem } from "./jambudvipa/lunarSystem";
import { createStarSystem } from "./jambudvipa/starSystem";
import { createNakshatraSystem } from "./jambudvipa/nakshatraSystem";
import { createGrahaSystem } from "./jambudvipa/grahaSystem";
import { createRahuKetuSystem } from "./jambudvipa/rahuKetuSystem";
import { loadJambudvipaWorld } from "./jambudvipa/worldLoader";
import {
  POV_DEFAULT_FOV,
  createCameraController,
  getZenithGroundY,
  type CameraController,
  type PovGazeTarget,
  type PovZenithBody,
} from "./jambudvipa/cameraController";
import type {
  CameraPreset,
  EclipseState,
  LunarKinematics,
  MoonPair,
  NakshatraTier,
  RahuKetuKind,
  SimState,
  SolarKinematics,
  TrackAngle,
  TrackTarget,
} from "./jambudvipa/types";

type DrawerTab = "layers" | "inspect" | "eclipses";
type TimelineMode = "2day" | "year";
type MoonSeqMode = "locked" | "manual";
type EclipsePovKind = "solar" | "lunar";

type MoonPhaseSeqState = {
  active: boolean;
  mode: MoonSeqMode;
  activeMoon: 0 | 1; // 0 = Moon 1, 1 = Moon 2
  animActive: boolean;
  animElapsed: number;
  animDuration: number;
  animStartTithi: number;
  animTargetTithi: number;
  animLastTithi: number;
};

type MoonPhaseUiState = {
  active: boolean;
  mode: MoonSeqMode;
  activeMoon: 0 | 1;
};

type EclipseClockSnapshot = {
  simHour48: number;
  yearDay: number;
  vithi: number;
  unwrappedTithi: number;
  lunarDayProg: number;
  lunarVithi: number;
  starLeadRad: number;
  nakLeadRad: number;
  grahaLeadRads: number[];
  minorGrahaLeadRad: number;
  parvaRahuLeadRad: number;
  ketuLeadRad: number;
};

type EclipsePovState = {
  active: boolean;
  kind: EclipsePovKind;
  mode: MoonSeqMode;
  activeTwin: 0 | 1;
  peak: EclipseClockSnapshot | null;
  autoPausedByDrag: boolean;
};

type EclipsePovUiState = {
  active: boolean;
  kind: EclipsePovKind;
  mode: MoonSeqMode;
  activeTwin: 0 | 1;
};

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: string) => Promise<void>;
};

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type WebkitElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

const TIER_META: Record<NakshatraTier, { label: string; dot: string; border: string }> = {
  A: { label: "Abhijit · Shortest", dot: "bg-fuchsia-400", border: "border-fuchsia-400/45" },
  J: { label: "Jaghanya · Short", dot: "bg-blue-300", border: "border-blue-300/45" },
  M: { label: "Madhyama · Medium", dot: "bg-teal-300", border: "border-teal-300/45" },
  U: { label: "Utkṛṣṭa · Long", dot: "bg-[#e5be73]", border: "border-[#e5be73]/45" },
};

const TRACK_ANGLE_OPTIONS: Array<{ id: TrackAngle; label: string; title: string }> = [
  { id: "default", label: "Side", title: "Default side profile view" },
  { id: "top", label: "Top", title: "Look down at the upper terrace deck" },
  { id: "under", label: "Under", title: "Look up from beneath (ideal for Rāhu/Ketu)" },
  { id: "ahead", label: "Ahead", title: "Ride behind looking down the Vīthi orbit" },
  { id: "meru", label: "Meru", title: "Look past the body toward Mount Meru" },
];

const EVENT_POV_IDS = new Set([
  "pov_bharata_moon_phases",
  "pov_bharata_solar_eclipse",
  "pov_bharata_lunar_eclipse",
]);

// Ground-level 0 deg zenith-lock constants (camera stays ~798 Y below Sun / ~878 Y below Moon)
const BHARATA_ANGLE = Math.PI * 0.5;
const MOON_PHASE_GROUND_Y = 0.002; // 2 Yojanas above Citra-Prthvi
const MOON_ZENITH_FOV_AUTO = 4.0; // Frames Auto Sun/Moon (~0.53-0.61 deg) cleanly in viewport
const MOON_ZENITH_FOV_TRUE = 0.4; // Frames True 1:1 Sun/Moon (~0.056-0.06 deg) cleanly in viewport
const MOON_PHASE_PLAY_SPEED = 3.0; // ~5 real seconds per Tithi when Play is pressed
const ECLIPSE_SPEED_AUTO = 0.02; // ~1.7s lead-in, ~14s full transit in Auto mode
const ECLIPSE_SPEED_TRUE = 0.002; // ~1.8s lead-in, ~14.8s full transit, ~1.5s totality in True 1:1
const ECLIPSE_LEAD_MULT = 1.25; // Start 25% outside first contact so ingress is clearly visible

const RITU_TICKS = ["Varṣā", "Śarad", "Hemanta", "Śiśira", "Vasanta", "Grīṣma"] as const;
const ECLIPSE_LEAD_PER_TITHI = Math.PI / ECLIPSE_CYCLE_TITHIS;

function formatSpeed(sp: number): string {
  return sp === REALTIME_SPEED ? "Real" : `${sp}×`;
}

function formatGazeLabel(gaze: PovGazeTarget): string {
  if (gaze === "sun1") return "☀1";
  if (gaze === "sun2") return "☀2";
  if (gaze === "moon1") return "☽1";
  if (gaze === "moon2") return "☽2";
  return "";
}

function formatZenithLabel(body: PovZenithBody): string {
  if (body === "sun1") return "☀1";
  if (body === "sun2") return "☀2";
  if (body === "moon1") return "☽1";
  if (body === "moon2") return "☽2";
  return "";
}

function formatFov(fov: number): string {
  if (fov < 1) return `${fov.toFixed(2)}°`;
  if (fov < 10) return `${fov.toFixed(1)}°`;
  return `${Math.round(fov)}°`;
}

function stripDiacritics(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function formatPakshaLabel(displayTithi: number): string {
  const t = Math.max(1, Math.min(30, Math.round(displayTithi)));
  if (t === 15) return "Pūrṇimā";
  if (t === 30) return "Amāvasyā";
  if (t < 15) return `Śukla ${t}`;
  return `Kṛṣṇa ${t - 15}`;
}

function captureClockSnapshot(s: SimState): EclipseClockSnapshot {
  return {
    simHour48: s.simHour48,
    yearDay: s.yearDay,
    vithi: s.vithi,
    unwrappedTithi: s.unwrappedTithi,
    lunarDayProg: s.lunarDayProg,
    lunarVithi: s.lunarVithi,
    starLeadRad: s.starLeadRad,
    nakLeadRad: s.nakLeadRad,
    grahaLeadRads: [...s.grahaLeadRads],
    minorGrahaLeadRad: s.minorGrahaLeadRad,
    parvaRahuLeadRad: s.parvaRahuLeadRad,
    ketuLeadRad: s.ketuLeadRad,
  };
}

function restoreClockSnapshot(s: SimState, snap: EclipseClockSnapshot) {
  s.simHour48 = snap.simHour48;
  s.yearDay = snap.yearDay;
  s.vithi = snap.vithi;
  s.unwrappedTithi = snap.unwrappedTithi;
  s.lunarDayProg = snap.lunarDayProg;
  s.lunarVithi = snap.lunarVithi;
  s.starLeadRad = snap.starLeadRad;
  s.nakLeadRad = snap.nakLeadRad;
  s.grahaLeadRads = [...snap.grahaLeadRads];
  s.minorGrahaLeadRad = snap.minorGrahaLeadRad;
  s.parvaRahuLeadRad = snap.parvaRahuLeadRad;
  s.ketuLeadRad = snap.ketuLeadRad;
}

function createDefaultSimState(): SimState {
  return {
    simHour48: 12.0, // Midday over Bharata Ksetra so the continent opens sunlit
    yearDay: 1.0, // Day 1 of Daksinayana / Varsa (Sravana Krsna 1, Solar Vithi #1)
    vithi: 1,
    unwrappedTithi: 16.0, // Canonical Sravana Krsna Pratipada (Tithi 16/30, 15/16 kalas lit)
    lunarDayProg: 0.0,
    lunarVithi: 1,
    starLeadRad: 0.0,
    // With lunarLag = (16/30)pi, (14/30)pi places Moon 1 at khanda 0 (Abhijit); tiny offset avoids mod-pi wrap
    nakLeadRad: (14 / 30) * Math.PI + 0.0005,
    grahaLeadRads: [0, 0, 0, 0, 0],
    minorGrahaLeadRad: 0.0,
    parvaRahuLeadRad: PARVA_RAHU_INIT_LEAD_RAD,
    ketuLeadRad: KETU_INIT_LEAD_RAD,
    playing: true,
    speed: 1.0,
    yearSim: false,
    showSuns: true,
    showOrbits: true,
    showMoons: true,
    showLunarOrbits: true,
    showStars: true,
    showStarBounds: false,
    showNakshatras: true,
    showNakshatraRing: true,
    showNakshatraLabels: false,
    showGrahas: true,
    showGrahaOrbits: false,
    showMinorGrahas: false,
    showRahuKetu: true,
    fullBright: false,
    trueDiscScale: false,
    trackTarget: "none",
  };
}

// Advance (or rewind) every coupled orbital cycle by an exact number of solar days (zero clock overrides)
function advanceClockBySolarDays(s: SimState, dSolarDays: number) {
  if (Math.abs(dSolarDays) < 1e-12) return;
  const dTithis = dSolarDays * TITHIS_PER_SOLAR_DAY;

  s.simHour48 = (((s.simHour48 + dSolarDays * 24) % 48) + 48) % 48;
  s.unwrappedTithi = (((s.unwrappedTithi + dTithis) % 60) + 60) % 60;
  s.parvaRahuLeadRad = wrapAngle2Pi(s.parvaRahuLeadRad + dTithis * ECLIPSE_LEAD_PER_TITHI);
  s.ketuLeadRad = wrapAngle2Pi(s.ketuLeadRad - dTithis * ECLIPSE_LEAD_PER_TITHI);

  const starLeadPerDay = ((STAR_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
  s.starLeadRad = wrapAngle2Pi(s.starLeadRad + dSolarDays * starLeadPerDay);

  const nakLeadPerDay =
    ((NAKSHATRA_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
  s.nakLeadRad = wrapAngle2Pi(s.nakLeadRad + dSolarDays * nakLeadPerDay);

  for (let i = 0; i < GRAHA_DATA.length; i++) {
    const gLeadPerDay =
      ((GRAHA_DATA[i].gaganaSpeed - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
    s.grahaLeadRads[i] = wrapAngle2Pi(s.grahaLeadRads[i] + dSolarDays * gLeadPerDay);
  }
  const mLeadPerDay =
    ((MINOR_GRAHA_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
  s.minorGrahaLeadRad = wrapAngle2Pi(s.minorGrahaLeadRad + dSolarDays * mLeadPerDay);

  s.lunarDayProg =
    (((s.lunarDayProg + dSolarDays) % SIDEREAL_MONTH_DAYS) + SIDEREAL_MONTH_DAYS) %
    SIDEREAL_MONTH_DAYS;
  s.lunarVithi = Math.round(dayToLunarVithi(s.lunarDayProg));
  s.yearDay = ((((s.yearDay - 1 + dSolarDays) % 366) + 366) % 366) + 1;
  s.vithi = yearDayToSolarVithi(s.yearDay);
}

function getMoon1Angle(s: SimState): number {
  const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
  return sun1Angle - (s.unwrappedTithi / 30) * Math.PI;
}

function computeInitialHud(s: SimState) {
  const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
  const moon1Angle = sun1Angle - (s.unwrappedTithi / 30) * Math.PI;
  const nakBaseAngle = sun1Angle + s.nakLeadRad;
  const mNak = getNakshatraForBody(nakBaseAngle, moon1Angle);
  const sNak = getNakshatraForBody(nakBaseAngle, sun1Angle);
  const phase = computeLunarPhaseInfo(s.unwrappedTithi);
  return {
    tithi: phase.displayTithi,
    kalas: phase.displayVisibleKalas,
    sepDeg: tithiToSeparationDeg(s.unwrappedTithi),
    overheadMoon: formatBharataMoon(sun1Angle, s.unwrappedTithi, s.showMoons),
    nakHud: `☽ ${mNak.name} · ☀ ${sNak.name}`,
    nakIdx: { moon: mNak.index, sun: sNak.index },
    eclipse: computeEclipseState(
      s.parvaRahuLeadRad,
      s.ketuLeadRad,
      lunarVithiToRadius(s.lunarVithi),
      solarVithiToRadius(s.vithi),
      s.trueDiscScale
    ),
  };
}

function normalizeYearDay(day: number): number {
  return ((((Math.floor(day) - 1) % 366) + 366) % 366) + 1;
}

function isSameTrack(a: TrackTarget, b: TrackTarget): boolean {
  if (a === b) return true;
  if (typeof a === "object" && typeof b === "object") {
    if (a.kind !== b.kind || a.pair !== b.pair) return false;
    if (a.kind === "rahuKetu" && b.kind === "rahuKetu") return a.rk === b.rk;
    if (a.kind === "nak" && b.kind === "nak") return a.index === b.index;
    if (a.kind === "graha" && b.kind === "graha") return a.index === b.index;
  }
  return false;
}

function IconPlay({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M8 5.14v14l11-7-11-7z" />
    </svg>
  );
}

function IconPause({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <rect x="6" y="5" width="4.2" height="14" rx="1" />
      <rect x="13.8" y="5" width="4.2" height="14" rx="1" />
    </svg>
  );
}

function IconFullscreen({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
      <path d="M3 16v3a2 2 0 0 0 2 2h3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

function IconExitFullscreen({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 3v3a2 2 0 0 1-2 2H3" />
      <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
      <path d="M3 16h3a2 2 0 0 1 2 2v3" />
      <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
    </svg>
  );
}

function IconEye({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IconEyeOff({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}

function IconCamera({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2" />
    </svg>
  );
}

function IconLayers({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  );
}

function IconOrbit({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      <ellipse cx="12" cy="12" rx="9" ry="4.5" transform="rotate(-24 12 12)" />
      <circle cx="19.2" cy="8.8" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconSun({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function IconContrast({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18V3z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconReset({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function IconChevron({
  className = "w-3 h-3",
  up = false,
}: {
  className?: string;
  up?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${className} transition-transform duration-150 ${up ? "rotate-180" : ""}`}
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function IconChevronLeft({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function IconChevronRight({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function IconCrosshair({ className = "w-3 h-3" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}

function IconRotatePhone({ className = "w-10 h-10" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="6" y="3" width="8" height="14" rx="1.8" />
      <line x1="9.5" y1="14" x2="10.5" y2="14" />
      <path d="M17 11a4 4 0 0 1 2 7h-2" />
      <polyline points="19 16 17 18 19 20" />
    </svg>
  );
}

function IconSliders({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="4" y1="6" x2="20" y2="6" />
      <circle cx="9" cy="6" r="2" fill="currentColor" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <circle cx="15" cy="12" r="2" fill="currentColor" />
      <line x1="4" y1="18" x2="20" y2="18" />
      <circle cx="11" cy="18" r="2" fill="currentColor" />
    </svg>
  );
}

const SLIDER_CLASS =
  "w-full h-1 rounded-full appearance-none cursor-pointer bg-white/15 accent-[#e5be73] " +
  "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 " +
  "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#e5be73] " +
  "[&::-webkit-slider-thumb]:shadow-[0_0_8px_rgba(229,190,115,0.65)] " +
  "[&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[#070b14] " +
  "[&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:rounded-full " +
  "[&::-moz-range-thumb]:bg-[#e5be73] [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[#070b14]";

export default function JambudvipaViewer() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const camCtrlRef = useRef<CameraController | null>(null);
  const simRef = useRef<SimState>(createDefaultSimState());
  const lockedOrientationRef = useRef(false);

  // Synced refs read inside the requestAnimationFrame loop without re-subscribing
  const povActiveRef = useRef(false);
  const povRealSkyRef = useRef(true);
  const povZenithLockRef = useRef<PovZenithBody>("none");
  const showRahuRealSkyRef = useRef(false); // Real-life default: Rahu/Ketu blend into the live sky color
  const activePresetRef = useRef("orbital");
  const moonPhaseSeqRef = useRef<MoonPhaseSeqState>({
    active: false,
    mode: "locked",
    activeMoon: 0,
    animActive: false,
    animElapsed: 0,
    animDuration: 0.4,
    animStartTithi: 16.0,
    animTargetTithi: 16.0,
    animLastTithi: 16.0,
  });
  const eclipsePovRef = useRef<EclipsePovState>({
    active: false,
    kind: "solar",
    mode: "locked",
    activeTwin: 0,
    peak: null,
    autoPausedByDrag: false,
  });

  const initialHud = useMemo(() => computeInitialHud(createDefaultSimState()), []);

  const [loadPct, setLoadPct] = useState(0);
  const [loaded, setLoaded] = useState(false);

  // Observatory UI state
  const [hudHidden, setHudHidden] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsSupported, setFsSupported] = useState(true);
  const [isSmallPortrait, setIsSmallPortrait] = useState(false);
  const [portraitDismissed, setPortraitDismissed] = useState(false);

  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("layers");
  const [timelineMode, setTimelineMode] = useState<TimelineMode>("2day");
  const [nakSearch, setNakSearch] = useState("");
  const [activePreset, setActivePresetState] = useState("orbital");
  const [trackAngle, setTrackAngleState] = useState<TrackAngle | null>("default");
  const [povActive, setPovActive] = useState(false);
  const [povRealSky, setPovRealSkyState] = useState(true);
  const [povZenithLock, setPovZenithLockState] = useState<PovZenithBody>("none");
  const [showRahuRealSky, setShowRahuRealSkyState] = useState(false);
  const [povFov, setPovFovState] = useState(POV_DEFAULT_FOV);
  const [povGaze, setPovGazeState] = useState<PovGazeTarget>("none");
  const [autoRotate, setAutoRotateState] = useState(false);
  const [moonPhaseUi, setMoonPhaseUi] = useState<MoonPhaseUiState>({
    active: false,
    mode: "locked",
    activeMoon: 0,
  });
  const [eclipsePovUi, setEclipsePovUi] = useState<EclipsePovUiState>({
    active: false,
    kind: "solar",
    mode: "locked",
    activeTwin: 0,
  });
  const [zenithBelowYUI, setZenithBelowYUI] = useState(878);

  // Throttled simulation telemetry state
  const [simHourUI, setSimHourUI] = useState(12.0);
  const [unwrappedTithiUI, setUnwrappedTithiUI] = useState(16.0);
  const [yearDayUI, setYearDayUI] = useState(1);
  const [vithiUI, setVithiUI] = useState(1);
  const [tithiUI, setTithiUI] = useState(initialHud.tithi);
  const [phaseKalasUI, setPhaseKalasUI] = useState(initialHud.kalas);
  const [eclipseUI, setEclipseUI] = useState<EclipseState>(initialHud.eclipse);
  const [lunarVithiUI, setLunarVithiUI] = useState(1);
  const [sepDegUI, setSepDegUI] = useState(initialHud.sepDeg);
  const [overheadMoonUI, setOverheadMoonUI] = useState(initialHud.overheadMoon);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1.0);
  const [yearSim, setYearSim] = useState(false);
  const [showSuns, setShowSuns] = useState(true);
  const [showOrbits, setShowOrbits] = useState(true);
  const [showMoons, setShowMoons] = useState(true);
  const [showLunarOrbits, setShowLunarOrbits] = useState(true);
  const [showStars, setShowStars] = useState(true);
  const [showStarBounds, setShowStarBounds] = useState(false);
  const [showNakshatras, setShowNakshatras] = useState(true);
  const [showNakshatraRing, setShowNakshatraRing] = useState(true);
  const [showNakshatraLabels, setShowNakshatraLabels] = useState(false);
  const [showGrahas, setShowGrahas] = useState(true);
  const [showGrahaOrbits, setShowGrahaOrbits] = useState(false);
  const [showMinorGrahas, setShowMinorGrahas] = useState(false);
  const [showRahuKetu, setShowRahuKetu] = useState(true);
  const [nakHudUI, setNakHudUI] = useState(initialHud.nakHud);
  const [activeNakHudIdx, setActiveNakHudIdx] = useState(initialHud.nakIdx);
  const [trackedGrahaNakUI, setTrackedGrahaNakUI] = useState("");
  const [fullBright, setFullBright] = useState(false);
  const [trueDiscScale, setTrueDiscScale] = useState(false);
  const [trackTarget, setTrackTarget] = useState<TrackTarget>("none");

  const setActivePreset = (id: string) => {
    activePresetRef.current = id;
    setActivePresetState(id);
  };

  const setPovRealSky = (next: boolean) => {
    povRealSkyRef.current = next;
    setPovRealSkyState(next);
  };

  const setShowRahuRealSky = (next: boolean) => {
    showRahuRealSkyRef.current = next;
    setShowRahuRealSkyState(next);
  };

  const stopMoonPhaseSeq = (releaseZenith = true) => {
    const seq = moonPhaseSeqRef.current;
    seq.animActive = false;
    if (seq.active) {
      seq.active = false;
      setMoonPhaseUi((prev) => (prev.active ? { ...prev, active: false } : prev));
    }
    if (releaseZenith && povZenithLockRef.current !== "none") {
      camCtrlRef.current?.setPovZenithLock("none");
    }
  };

  const stopEclipsePov = (releaseZenith = true) => {
    const ec = eclipsePovRef.current;
    ec.autoPausedByDrag = false;
    if (ec.active) {
      ec.active = false;
      ec.peak = null;
      setEclipsePovUi((prev) => (prev.active ? { ...prev, active: false } : prev));
    }
    if (releaseZenith && povZenithLockRef.current !== "none") {
      camCtrlRef.current?.setPovZenithLock("none");
    }
  };

  const filteredNakshatras = useMemo(() => {
    const q = stripDiacritics(nakSearch.trim());
    if (!q) return NAKSHATRA_DATA;
    return NAKSHATRA_DATA.filter(
      (n) =>
        stripDiacritics(n.name).includes(q) ||
        String(n.index + 1) === q ||
        `v${n.lunarVithi}` === q
    );
  }, [nakSearch]);

  const groupedPresets = useMemo(
    () =>
      CAMERA_PRESET_GROUPS.map((group) => ({
        ...group,
        items: CAMERA_PRESETS.filter((p) => p.category === group.id),
      })).filter((g) => g.items.length > 0),
    []
  );

  const closeAllPopovers = () => {
    setCameraMenuOpen(false);
    setSpeedMenuOpen(false);
    setCalendarOpen(false);
  };

  const toggleFullscreen = async (lockLandscape = false) => {
    const doc = document as WebkitDocument;
    const el = rootRef.current as WebkitElement | null;
    if (!el) return;

    const currentlyFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    try {
      if (!currentlyFs) {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
        if (lockLandscape) {
          const orient = screen.orientation as LockableOrientation | undefined;
          if (orient?.lock) {
            await orient.lock("landscape").catch(() => {});
            lockedOrientationRef.current = true;
          }
        }
      } else {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      }
    } catch {
      // Gracefully ignore blocked fullscreen/orientation calls (e.g., iOS Safari)
    }
  };

  const enterLandscapeFullscreen = async () => {
    await toggleFullscreen(true);
    setPortraitDismissed(true);
  };

  const syncMoonHud = () => {
    const s = simRef.current;
    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const moon1Angle = sun1Angle - (s.unwrappedTithi / 30) * Math.PI;
    const nakBaseAngle = sun1Angle + s.nakLeadRad;
    const mNak = getNakshatraForBody(nakBaseAngle, moon1Angle);
    const sNak = getNakshatraForBody(nakBaseAngle, sun1Angle);
    const lunarR = lunarVithiToRadius(s.lunarVithi);
    const solarR = solarVithiToRadius(s.vithi);

    let sunHostROverride: number | undefined;
    let moonHostROverride: number | undefined;
    const camPos = camCtrlRef.current?.controls.object.position;
    if (
      camPos &&
      povActiveRef.current &&
      povRealSkyRef.current &&
      !s.fullBright &&
      camPos.y < 1.5 &&
      !s.trueDiscScale
    ) {
      const s1x = solarR * Math.cos(sun1Angle);
      const s1z = solarR * Math.sin(sun1Angle);
      const sunDist = Math.min(
        Math.hypot(camPos.x - s1x, camPos.y - SUN_Y, camPos.z - s1z),
        Math.hypot(camPos.x + s1x, camPos.y - SUN_Y, camPos.z + s1z)
      );
      sunHostROverride = computeSunAutoScale(sunDist, true);

      const m1x = lunarR * Math.cos(moon1Angle);
      const m1z = lunarR * Math.sin(moon1Angle);
      const moonDist = Math.min(
        Math.hypot(camPos.x - m1x, camPos.y - MOON_Y, camPos.z - m1z),
        Math.hypot(camPos.x + m1x, camPos.y - MOON_Y, camPos.z + m1z)
      );
      moonHostROverride = computeSunAutoScale(moonDist, true) * MOON_TO_SUN_RATIO;
    }

    setSepDegUI(tithiToSeparationDeg(s.unwrappedTithi));
    setOverheadMoonUI(formatBharataMoon(sun1Angle, s.unwrappedTithi, s.showMoons));
    setPhaseKalasUI(computeLunarPhaseInfo(s.unwrappedTithi).displayVisibleKalas);
    setEclipseUI(
      computeEclipseState(
        s.parvaRahuLeadRad,
        s.ketuLeadRad,
        lunarR,
        solarR,
        s.trueDiscScale,
        sunHostROverride,
        moonHostROverride
      )
    );
    setNakHudUI(`☽ ${mNak.name} · ☀ ${sNak.name}`);
    setActiveNakHudIdx((prev) =>
      prev.moon === mNak.index && prev.sun === sNak.index
        ? prev
        : { moon: mNak.index, sun: sNak.index }
    );
    if (typeof s.trackTarget === "object" && s.trackTarget.kind === "graha") {
      const g = GRAHA_DATA[s.trackTarget.index];
      const gAngle = sun1Angle + (s.grahaLeadRads[g.index] ?? 0) + g.initOffsetRad;
      setTrackedGrahaNakUI(getNakshatraForBody(nakBaseAngle, gAngle).name);
    }
  };

  const syncClockUiFromRef = () => {
    const s = simRef.current;
    setSimHourUI(s.simHour48);
    setUnwrappedTithiUI(s.unwrappedTithi);
    setYearDayUI(normalizeYearDay(s.yearDay));
    setVithiUI(Math.max(1, Math.min(184, Math.round(s.vithi))));
    setTithiUI(tithiToDisplayNumber(s.unwrappedTithi));
    setLunarVithiUI(Math.max(1, Math.min(MOON_VITHI_COUNT, Math.round(s.lunarVithi))));
    syncMoonHud();
  };

  // Dedicated Moon Phases POV: strictly vertical 0 deg view from ground level (2 Y) directly below the Moon.
  // Rigid 3D ardha-golakara hemispheres project as exact circles with zero tilt, zero stickers, and zero parallax.
  const enterBharataMoonPhasesPov = () => {
    stopEclipsePov(false);
    const s = simRef.current;
    // Snap to exact nearest integer Tithi so 15.0 = spotless Purnima and 30.0 = exact 1/16 Amavasya
    const snapped = Math.round(s.unwrappedTithi);
    const dTithis = snapped - s.unwrappedTithi;
    if (Math.abs(dTithis) > 1e-9) {
      advanceClockBySolarDays(s, dTithis / TITHIS_PER_SOLAR_DAY);
    }
    s.unwrappedTithi = ((snapped % 60) + 60) % 60;

    const m1 = getMoon1Angle(s);
    const activeMoon: 0 | 1 =
      Math.abs(wrapAngleSigned(m1 - BHARATA_ANGLE)) <= Math.PI * 0.5 ? 0 : 1;
    // Set diurnal clock so the active Moon culminates strictly over Bharata's meridian (+Z)
    s.simHour48 = (((12 + s.unwrappedTithi * 0.8 - activeMoon * 24) % 48) + 48) % 48;
    const mAngle = BHARATA_ANGLE;
    const lunarR = lunarVithiToRadius(s.lunarVithi);
    const mx = 0;
    const mz = lunarR;

    s.showMoons = true;
    s.showRahuKetu = true;
    s.fullBright = false;
    s.yearSim = false;
    s.speed = MOON_PHASE_PLAY_SPEED;
    s.playing = false; // Start paused on exact integer Tithi; step with arrows or press Play
    s.trackTarget = "none";

    moonPhaseSeqRef.current = {
      active: true,
      mode: "locked",
      activeMoon,
      animActive: false,
      animElapsed: 0,
      animDuration: 0.4,
      animStartTithi: s.unwrappedTithi,
      animTargetTithi: s.unwrappedTithi,
      animLastTithi: s.unwrappedTithi,
    };

    setMoonPhaseUi({ active: true, mode: "locked", activeMoon });
    setShowMoons(true);
    setShowRahuKetu(true);
    setFullBright(false);
    setYearSim(false);
    setTimelineMode("2day");
    setSpeed(MOON_PHASE_PLAY_SPEED);
    setPlaying(false);
    setTrackTarget("none");
    setPanelOpen(false);
    closeAllPopovers();
    setPovRealSky(true);
    setActivePreset("pov_bharata_moon_phases");

    const zenithBody: PovZenithBody = activeMoon === 0 ? "moon1" : "moon2";
    const defaultFov = s.trueDiscScale ? MOON_ZENITH_FOV_TRUE : MOON_ZENITH_FOV_AUTO;
    camCtrlRef.current?.enterPovAt(
      [mx, MOON_PHASE_GROUND_Y, mz],
      [mx + Math.cos(mAngle) * 0.002, MOON_Y, mz + Math.sin(mAngle) * 0.002],
      { fov: defaultFov, zenithLock: zenithBody, instant: true }
    );
    const eyeY = getZenithGroundY(mx, mz, MOON_PHASE_GROUND_Y);
    setZenithBelowYUI(Math.max(0, Math.round((MOON_Y - eyeY) * 1000)));
    syncClockUiFromRef();
  };

  // Step smoothly to the previous (-1) or next (+1) exact integer Tithi, alternating Moon 1 <-> Moon 2
  const stepMoonPhase = (dir: -1 | 1) => {
    const seq = moonPhaseSeqRef.current;
    if (!seq.active) return;
    const s = simRef.current;

    const base = seq.animActive ? seq.animTargetTithi : s.unwrappedTithi;
    const target = dir === 1 ? Math.floor(base + 0.05) + 1 : Math.ceil(base - 0.05) - 1;
    const startTithi = s.unwrappedTithi;
    const signedDelta = ((((target - startTithi + 90) % 60) + 60) % 60) - 30;
    const animTarget = startTithi + signedDelta;

    const minT = Math.min(startTithi, animTarget);
    const maxT = Math.max(startTithi, animTarget);
    let crossesFlip = false;
    for (let k = Math.floor(minT / 30) - 1; k <= Math.ceil(maxT / 30) + 1; k++) {
      const purnimaMid = k * 30 + 14.5;
      const amavasyaMid = k * 30 + 0.5;
      if (
        (purnimaMid >= minT && purnimaMid <= maxT) ||
        (amavasyaMid >= minT && amavasyaMid <= maxT)
      ) {
        crossesFlip = true;
        break;
      }
    }
    const steps = Math.max(1, Math.abs(signedDelta));
    const duration = crossesFlip
      ? Math.max(0.9, steps * 0.45)
      : Math.min(0.85, Math.max(0.35, steps * 0.4));

    const targetMoon: 0 | 1 = seq.activeMoon === 0 ? 1 : 0;
    // Rotate diurnal clock to the alternating Moon's culmination over Bharata (+Z)
    s.simHour48 = (((12 + s.unwrappedTithi * 0.8 - targetMoon * 24) % 48) + 48) % 48;
    s.playing = false;
    s.yearSim = false;
    s.showMoons = true;
    s.showRahuKetu = true;

    seq.mode = "locked";
    seq.activeMoon = targetMoon;
    seq.animActive = true;
    seq.animElapsed = 0;
    seq.animDuration = duration;
    seq.animStartTithi = startTithi;
    seq.animTargetTithi = animTarget;
    seq.animLastTithi = startTithi;

    setMoonPhaseUi({ active: true, mode: "locked", activeMoon: targetMoon });
    setPlaying(false);
    setShowMoons(true);
    setShowRahuKetu(true);
    setYearSim(false);
    syncClockUiFromRef();

    // Preserve user's current telescope FOV while snapping straight under the opposite Moon
    camCtrlRef.current?.setPovZenithLock(targetMoon === 0 ? "moon1" : "moon2");
  };

  const switchMoonPhaseTwin = () => {
    const seq = moonPhaseSeqRef.current;
    if (!seq.active) return;
    const targetMoon: 0 | 1 = seq.activeMoon === 0 ? 1 : 0;
    seq.activeMoon = targetMoon;
    seq.mode = "locked";
    setMoonPhaseUi({ active: true, mode: "locked", activeMoon: targetMoon });
    camCtrlRef.current?.setPovZenithLock(targetMoon === 0 ? "moon1" : "moon2");
  };

  const resumeMoonPhaseLock = () => {
    const seq = moonPhaseSeqRef.current;
    if (!seq.active) return;
    seq.mode = "locked";
    setMoonPhaseUi({ active: true, mode: "locked", activeMoon: seq.activeMoon });
    camCtrlRef.current?.setPovZenithLock(seq.activeMoon === 0 ? "moon1" : "moon2");
  };

  // Restore a saved exact-peak eclipse snapshot and rewind 1.25x the live real-sky contact radius
  const positionEclipseFromPeak = (
    which: EclipsePovKind,
    twin: 0 | 1,
    peak: EclipseClockSnapshot,
    autoPlay: boolean,
    resetFov: boolean
  ) => {
    const s = simRef.current;
    const isLunar = which === "lunar";
    restoreClockSnapshot(s, peak);

    const peakSun1 = (s.simHour48 / 48) * Math.PI * 2;
    const peakMoon1 = peakSun1 - (s.unwrappedTithi / 30) * Math.PI;
    const peakAngle = (isLunar ? peakMoon1 : peakSun1) + twin * Math.PI;
    const orbitR = isLunar ? lunarVithiToRadius(s.lunarVithi) : solarVithiToRadius(s.vithi);
    const hostAlt = isLunar ? MOON_Y : SUN_Y;
    const px = orbitR * Math.cos(peakAngle);
    const pz = orbitR * Math.sin(peakAngle);
    const peakEyeY = getZenithGroundY(px, pz, MOON_PHASE_GROUND_Y);
    const overheadDist = Math.max(0.05, hostAlt - peakEyeY);

    const hostR = s.trueDiscScale
      ? isLunar
        ? MOON_TRUE_R
        : SUN_TRUE_R
      : isLunar
      ? computeSunAutoScale(overheadDist, true) * MOON_TO_SUN_RATIO
      : computeSunAutoScale(overheadDist, true);
    const occR = isLunar
      ? hostR * (RAHU_TRUE_R / MOON_TRUE_R)
      : hostR * (KETU_TRUE_R / SUN_TRUE_R);
    const contactTithis = ((hostR + occR) / orbitR) / ECLIPSE_LEAD_PER_TITHI;
    const leadBefore = contactTithis * ECLIPSE_LEAD_MULT;

    advanceClockBySolarDays(s, -leadBefore / TITHIS_PER_SOLAR_DAY);

    if (isLunar) {
      s.showMoons = true;
      setShowMoons(true);
    } else {
      s.showSuns = true;
      setShowSuns(true);
    }
    const targetSpeed = s.trueDiscScale ? ECLIPSE_SPEED_TRUE : ECLIPSE_SPEED_AUTO;
    s.showRahuKetu = true;
    s.fullBright = false;
    s.yearSim = false;
    s.speed = targetSpeed;
    s.playing = autoPlay;
    s.trackTarget = "none";

    const curSun1 = (s.simHour48 / 48) * Math.PI * 2;
    const curMoon1 = curSun1 - (s.unwrappedTithi / 30) * Math.PI;
    const curAngle = (isLunar ? curMoon1 : curSun1) + twin * Math.PI;
    const curR = isLunar ? lunarVithiToRadius(s.lunarVithi) : solarVithiToRadius(s.vithi);
    const bx = curR * Math.cos(curAngle);
    const bz = curR * Math.sin(curAngle);
    const zenithBody: PovZenithBody = isLunar
      ? twin === 0
        ? "moon1"
        : "moon2"
      : twin === 0
      ? "sun1"
      : "sun2";

    eclipsePovRef.current = {
      active: true,
      kind: which,
      mode: "locked",
      activeTwin: twin,
      peak,
      autoPausedByDrag: false,
    };

    setEclipsePovUi({ active: true, kind: which, mode: "locked", activeTwin: twin });
    setShowRahuKetu(true);
    setFullBright(false);
    setYearSim(false);
    setTimelineMode("2day");
    setSpeed(targetSpeed);
    setPlaying(autoPlay);
    setTrackTarget("none");
    setPanelOpen(false);
    closeAllPopovers();
    setPovRealSky(true);
    setActivePreset(isLunar ? "pov_bharata_lunar_eclipse" : "pov_bharata_solar_eclipse");

    const defaultFov = s.trueDiscScale ? MOON_ZENITH_FOV_TRUE : MOON_ZENITH_FOV_AUTO;
    if (resetFov) {
      camCtrlRef.current?.enterPovAt(
        [bx, MOON_PHASE_GROUND_Y, bz],
        [bx + Math.cos(curAngle) * 0.002, hostAlt, bz + Math.sin(curAngle) * 0.002],
        { fov: defaultFov, zenithLock: zenithBody, instant: true }
      );
    } else {
      camCtrlRef.current?.setPovZenithLock(zenithBody);
    }
    const eyeY = getZenithGroundY(bx, bz, MOON_PHASE_GROUND_Y);
    setZenithBelowYUI(Math.max(0, Math.round((hostAlt - eyeY) * 1000)));
    syncClockUiFromRef();
  };

  // Dedicated Bharata Ksetra POV: search natural 6-month cycles for the next eclipse culminating over Bharata,
  // then zenith-lock 0 deg straight underneath so Auto-mode distance stays constant across the full transit.
  const enterBharataEclipsePov = (which: EclipsePovKind) => {
    stopMoonPhaseSeq(false);
    const s = simRef.current;
    const isLunar = which === "lunar";

    const remRad = isLunar
      ? (Math.PI - (((s.parvaRahuLeadRad % Math.PI) + Math.PI) % Math.PI)) % Math.PI
      : ((s.ketuLeadRad % Math.PI) + Math.PI) % Math.PI;
    const baseRemTithis = remRad / ECLIPSE_LEAD_PER_TITHI;
    const minLeadTithis = 0.05;

    let bestCenterTithis = baseRemTithis + ECLIPSE_CYCLE_TITHIS;
    let bestErr = Infinity;
    let bestTwin: 0 | 1 = 0;

    for (let k = 0; k <= 32; k++) {
      const candTithis = baseRemTithis + k * ECLIPSE_CYCLE_TITHIS;
      if (candTithis < minLeadTithis) continue;
      const candDays = candTithis / TITHIS_PER_SOLAR_DAY;
      const candH48 = (((s.simHour48 + candDays * 24) % 48) + 48) % 48;
      const candSun1 = (candH48 / 48) * Math.PI * 2;
      const candTithiUnwrapped = (((s.unwrappedTithi + candTithis) % 60) + 60) % 60;
      const a0 = isLunar ? candSun1 - (candTithiUnwrapped / 30) * Math.PI : candSun1;
      const a1 = a0 + Math.PI;
      const e0 = Math.abs(wrapAngleSigned(a0 - BHARATA_ANGLE));
      const e1 = Math.abs(wrapAngleSigned(a1 - BHARATA_ANGLE));
      const err = Math.min(e0, e1);
      if (err < bestErr) {
        bestErr = err;
        bestCenterTithis = candTithis;
        bestTwin = e0 <= e1 ? 0 : 1;
        if (err <= 0.055) break;
      }
    }

    advanceClockBySolarDays(s, bestCenterTithis / TITHIS_PER_SOLAR_DAY);
    const peak = captureClockSnapshot(s);
    positionEclipseFromPeak(which, bestTwin, peak, !s.trueDiscScale, true);
  };

  const replayEclipse = () => {
    const ec = eclipsePovRef.current;
    if (!ec.active || !ec.peak) return;
    positionEclipseFromPeak(ec.kind, ec.activeTwin, ec.peak, true, true);
  };

  const switchEclipseTwin = () => {
    const ec = eclipsePovRef.current;
    if (!ec.active) return;
    const nextTwin: 0 | 1 = ec.activeTwin === 0 ? 1 : 0;
    ec.activeTwin = nextTwin;
    ec.mode = "locked";
    if (ec.autoPausedByDrag) {
      ec.autoPausedByDrag = false;
      simRef.current.playing = true;
      setPlaying(true);
    }
    setEclipsePovUi({ active: true, kind: ec.kind, mode: "locked", activeTwin: nextTwin });
    const zenithBody: PovZenithBody =
      ec.kind === "lunar"
        ? nextTwin === 0
          ? "moon1"
          : "moon2"
        : nextTwin === 0
        ? "sun1"
        : "sun2";
    camCtrlRef.current?.setPovZenithLock(zenithBody);
  };

  const resumeEclipseLock = () => {
    const ec = eclipsePovRef.current;
    if (!ec.active) return;
    ec.mode = "locked";
    if (ec.autoPausedByDrag) {
      ec.autoPausedByDrag = false;
      simRef.current.playing = true;
      setPlaying(true);
    }
    setEclipsePovUi({ active: true, kind: ec.kind, mode: "locked", activeTwin: ec.activeTwin });
    const zenithBody: PovZenithBody =
      ec.kind === "lunar"
        ? ec.activeTwin === 0
          ? "moon1"
          : "moon2"
        : ec.activeTwin === 0
        ? "sun1"
        : "sun2";
    camCtrlRef.current?.setPovZenithLock(zenithBody);
  };

  const goToPreset = (preset: CameraPreset) => {
    if (preset.id === "pov_bharata_moon_phases") {
      enterBharataMoonPhasesPov();
      return;
    }
    if (preset.id === "pov_bharata_solar_eclipse") {
      enterBharataEclipsePov("solar");
      return;
    }
    if (preset.id === "pov_bharata_lunar_eclipse") {
      enterBharataEclipsePov("lunar");
      return;
    }

    stopMoonPhaseSeq();
    stopEclipsePov();
    simRef.current.trackTarget = "none";
    setTrackTarget("none");
    setActivePreset(preset.id);
    if (preset.mode === "pov") {
      setPovRealSky(true);
    }
    closeAllPopovers();
    camCtrlRef.current?.goToPreset(preset);
  };

  const exitPovMode = () => {
    stopMoonPhaseSeq();
    stopEclipsePov();
    camCtrlRef.current?.exitPov();
    setActivePreset("none");
  };

  const selectTrackAngle = (angle: TrackAngle) => {
    camCtrlRef.current?.setTrackAngle(angle);
  };

  const toggleAutoRotate = () => {
    if (povActive) return;
    camCtrlRef.current?.setAutoRotate(!autoRotate);
  };

  const resetSimulation = () => {
    stopMoonPhaseSeq();
    stopEclipsePov();
    const fresh = createDefaultSimState();
    const hud = computeInitialHud(fresh);
    simRef.current = fresh;

    setSimHourUI(fresh.simHour48);
    setUnwrappedTithiUI(fresh.unwrappedTithi);
    setYearDayUI(1);
    setVithiUI(fresh.vithi);
    setTithiUI(hud.tithi);
    setPhaseKalasUI(hud.kalas);
    setEclipseUI(hud.eclipse);
    setLunarVithiUI(fresh.lunarVithi);
    setSepDegUI(hud.sepDeg);
    setOverheadMoonUI(hud.overheadMoon);
    setNakHudUI(hud.nakHud);
    setActiveNakHudIdx(hud.nakIdx);
    setTrackedGrahaNakUI("");
    setNakSearch("");

    setPlaying(fresh.playing);
    setSpeed(fresh.speed);
    setYearSim(fresh.yearSim);
    setTimelineMode("2day");
    setShowSuns(fresh.showSuns);
    setShowOrbits(fresh.showOrbits);
    setShowMoons(fresh.showMoons);
    setShowLunarOrbits(fresh.showLunarOrbits);
    setShowStars(fresh.showStars);
    setShowStarBounds(fresh.showStarBounds);
    setShowNakshatras(fresh.showNakshatras);
    setShowNakshatraRing(fresh.showNakshatraRing);
    setShowNakshatraLabels(fresh.showNakshatraLabels);
    setShowGrahas(fresh.showGrahas);
    setShowGrahaOrbits(fresh.showGrahaOrbits);
    setShowMinorGrahas(fresh.showMinorGrahas);
    setShowRahuKetu(fresh.showRahuKetu);
    setFullBright(fresh.fullBright);
    setTrueDiscScale(fresh.trueDiscScale);
    setTrackTarget("none");
    setTrackAngleState("default");
    povActiveRef.current = false;
    setPovActive(false);
    povZenithLockRef.current = "none";
    setPovZenithLockState("none");
    setPovRealSky(true);
    setShowRahuRealSky(false);
    setPovFovState(POV_DEFAULT_FOV);
    setPovGazeState("none");
    setAutoRotateState(false);
    setActivePreset("orbital");
    closeAllPopovers();
    setHudHidden(false);

    camCtrlRef.current?.setAutoRotate(false);
    camCtrlRef.current?.goToPreset(CAMERA_PRESETS[0]);
  };

  const togglePlay = () => {
    const next = !simRef.current.playing;
    eclipsePovRef.current.autoPausedByDrag = false;
    if (next) {
      moonPhaseSeqRef.current.animActive = false;
    }
    simRef.current.playing = next;
    setPlaying(next);
  };

  const selectSpeed = (sp: number) => {
    simRef.current.speed = sp;
    setSpeed(sp);
    setSpeedMenuOpen(false);
  };

  const scrubHour = (val: number) => {
    moonPhaseSeqRef.current.animActive = false;
    simRef.current.simHour48 = val;
    setSimHourUI(val);
    syncMoonHud();
  };

  const toggleYearSim = () => {
    const next = !simRef.current.yearSim;
    simRef.current.yearSim = next;
    setYearSim(next);
    if (next) {
      setTimelineMode("year");
      if (simRef.current.speed < 3) {
        simRef.current.speed = 10;
        setSpeed(10);
      }
    } else {
      const snapped = Math.max(1, Math.min(MOON_VITHI_COUNT, Math.round(simRef.current.lunarVithi)));
      simRef.current.lunarVithi = snapped;
      setLunarVithiUI(snapped);
    }
  };

  const scrubYearDay = (val: number) => {
    const d = normalizeYearDay(val);
    simRef.current.yearDay = d;
    const v = Math.max(1, Math.min(184, Math.round(yearDayToSolarVithi(d))));
    simRef.current.vithi = v;
    setYearDayUI(d);
    setVithiUI(v);
  };

  const scrubVithi = (val: number) => {
    const v = Math.max(1, Math.min(184, val));
    const inUttarayana = simRef.current.yearDay >= 184;
    const mappedDay = inUttarayana ? normalizeYearDay(368 - v) : v;
    simRef.current.yearSim = false;
    simRef.current.vithi = v;
    simRef.current.yearDay = mappedDay;
    setYearSim(false);
    setVithiUI(v);
    setYearDayUI(mappedDay);
  };

  const scrubTithi = (val: number) => {
    moonPhaseSeqRef.current.animActive = false;
    const t = Math.max(1, Math.min(30, Math.round(val)));
    const cur = simRef.current.unwrappedTithi;
    const c1 = t % 30;
    const c2 = c1 + 30;
    const d1 = ((c1 - cur + 90) % 60) - 30;
    const d2 = ((c2 - cur + 90) % 60) - 30;
    const pickC1 = Math.abs(d1) === Math.abs(d2) ? d1 >= 0 : Math.abs(d1) < Math.abs(d2);
    const nextUnwrapped = pickC1 ? c1 : c2;
    const delta = pickC1 ? d1 : d2;

    simRef.current.unwrappedTithi = nextUnwrapped;
    simRef.current.parvaRahuLeadRad = wrapAngle2Pi(
      simRef.current.parvaRahuLeadRad + delta * ECLIPSE_LEAD_PER_TITHI
    );
    simRef.current.ketuLeadRad = wrapAngle2Pi(
      simRef.current.ketuLeadRad - delta * ECLIPSE_LEAD_PER_TITHI
    );

    setUnwrappedTithiUI(nextUnwrapped);
    setTithiUI(t);
    syncMoonHud();
  };

  const scrubLunarVithi = (val: number) => {
    const v = Math.max(1, Math.min(MOON_VITHI_COUNT, Math.round(val)));
    const frac = (v - 1) / (MOON_VITHI_COUNT - 1);
    const curPhase =
      (((simRef.current.lunarDayProg % SIDEREAL_MONTH_DAYS) + SIDEREAL_MONTH_DAYS) %
        SIDEREAL_MONTH_DAYS) /
      SIDEREAL_MONTH_DAYS;
    const movingInward = curPhase >= 0.5;
    simRef.current.lunarDayProg = (movingInward ? 1 - frac * 0.5 : frac * 0.5) * SIDEREAL_MONTH_DAYS;
    simRef.current.lunarVithi = v;
    setLunarVithiUI(v);
  };

  const toggleShowSuns = () => {
    const next = !simRef.current.showSuns;
    simRef.current.showSuns = next;
    setShowSuns(next);
    const cur = simRef.current.trackTarget;
    if (!next && (cur === "sun1" || cur === "sun2")) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowMoons = () => {
    const next = !simRef.current.showMoons;
    simRef.current.showMoons = next;
    setShowMoons(next);
    syncMoonHud();
    const cur = simRef.current.trackTarget;
    if (
      !next &&
      (cur === "moon1" ||
        cur === "moon2" ||
        (typeof cur === "object" && cur.kind === "rahuKetu" && cur.rk === "dinaRahu"))
    ) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowOrbits = () => {
    const next = !simRef.current.showOrbits;
    simRef.current.showOrbits = next;
    setShowOrbits(next);
  };

  const toggleShowLunarOrbits = () => {
    const next = !simRef.current.showLunarOrbits;
    simRef.current.showLunarOrbits = next;
    setShowLunarOrbits(next);
  };

  const toggleShowStars = () => {
    const next = !simRef.current.showStars;
    simRef.current.showStars = next;
    setShowStars(next);
  };

  const toggleShowStarBounds = () => {
    const next = !simRef.current.showStarBounds;
    simRef.current.showStarBounds = next;
    setShowStarBounds(next);
  };

  const toggleShowNakshatras = () => {
    const next = !simRef.current.showNakshatras;
    simRef.current.showNakshatras = next;
    setShowNakshatras(next);
    if (
      !next &&
      typeof simRef.current.trackTarget === "object" &&
      simRef.current.trackTarget.kind === "nak"
    ) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowNakshatraRing = () => {
    const next = !simRef.current.showNakshatraRing;
    simRef.current.showNakshatraRing = next;
    setShowNakshatraRing(next);
  };

  const toggleShowNakshatraLabels = () => {
    const next = !simRef.current.showNakshatraLabels;
    simRef.current.showNakshatraLabels = next;
    setShowNakshatraLabels(next);
  };

  const toggleShowGrahas = () => {
    const next = !simRef.current.showGrahas;
    simRef.current.showGrahas = next;
    setShowGrahas(next);
    if (
      !next &&
      typeof simRef.current.trackTarget === "object" &&
      simRef.current.trackTarget.kind === "graha"
    ) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleShowGrahaOrbits = () => {
    const next = !simRef.current.showGrahaOrbits;
    simRef.current.showGrahaOrbits = next;
    setShowGrahaOrbits(next);
  };

  const toggleShowMinorGrahas = () => {
    const next = !simRef.current.showMinorGrahas;
    simRef.current.showMinorGrahas = next;
    setShowMinorGrahas(next);
  };

  const toggleShowRahuKetu = () => {
    const next = !simRef.current.showRahuKetu;
    simRef.current.showRahuKetu = next;
    setShowRahuKetu(next);
    if (
      !next &&
      typeof simRef.current.trackTarget === "object" &&
      simRef.current.trackTarget.kind === "rahuKetu"
    ) {
      simRef.current.trackTarget = "none";
      setTrackTarget("none");
    }
  };

  const toggleFullBright = () => {
    const next = !simRef.current.fullBright;
    simRef.current.fullBright = next;
    setFullBright(next);
  };

  const toggleTrueDisc = () => {
    const next = !simRef.current.trueDiscScale;
    simRef.current.trueDiscScale = next;
    setTrueDiscScale(next);
    // Keep the Sun/Moon framed consistently when switching Auto <-> 1:1, whether locked or unlocked
    if (
      povZenithLockRef.current !== "none" ||
      moonPhaseSeqRef.current.active ||
      eclipsePovRef.current.active
    ) {
      camCtrlRef.current?.setPovFov(next ? MOON_ZENITH_FOV_TRUE : MOON_ZENITH_FOV_AUTO);
    }
    if (eclipsePovRef.current.active) {
      const nextSpeed = next ? ECLIPSE_SPEED_TRUE : ECLIPSE_SPEED_AUTO;
      simRef.current.speed = nextSpeed;
      setSpeed(nextSpeed);
    }
    syncMoonHud();
  };

  const resolvePair = (kind: "nak" | "graha", index: number, explicit?: MoonPair): MoonPair => {
    if (explicit !== undefined) return explicit;
    const s = simRef.current;
    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const nakBaseAngle = sun1Angle + s.nakLeadRad;
    return (
      camCtrlRef.current?.getNearestPair(kind, index, sun1Angle, nakBaseAngle, s.grahaLeadRads) ?? 0
    );
  };

  const toggleTrackBody = (which: Exclude<TrackTarget, "none">) => {
    const next: TrackTarget = isSameTrack(simRef.current.trackTarget, which) ? "none" : which;
    if (next === "sun1" || next === "sun2") {
      simRef.current.showSuns = true;
      setShowSuns(true);
    } else if (next === "moon1" || next === "moon2") {
      simRef.current.showMoons = true;
      setShowMoons(true);
    } else if (typeof next === "object" && next.kind === "nak") {
      simRef.current.showNakshatras = true;
      setShowNakshatras(true);
    } else if (typeof next === "object" && next.kind === "graha") {
      simRef.current.showGrahas = true;
      setShowGrahas(true);
    } else if (typeof next === "object" && next.kind === "rahuKetu") {
      simRef.current.showRahuKetu = true;
      setShowRahuKetu(true);
      if (next.rk === "dinaRahu") {
        simRef.current.showMoons = true;
        setShowMoons(true);
      }
    }
    if (next !== "none") {
      stopMoonPhaseSeq();
      stopEclipsePov();
      setActivePreset(
        typeof next === "object"
          ? next.kind === "rahuKetu"
            ? `track_rk_${next.rk}_${next.pair}`
            : `track_${next.kind}_${next.index}_${next.pair}`
          : `track_${next}`
      );
      setCalendarOpen(false);
      if (window.innerWidth < 768) setPanelOpen(false);
    }
    simRef.current.trackTarget = next;
    setTrackTarget(next);
  };

  const inspectNakshatra = (index: number, explicitPair?: MoonPair) => {
    stopMoonPhaseSeq();
    stopEclipsePov();
    if (!simRef.current.showNakshatras) {
      simRef.current.showNakshatras = true;
      setShowNakshatras(true);
    }
    const pair = resolvePair("nak", index, explicitPair);
    const target: TrackTarget = { kind: "nak", index, pair };
    simRef.current.trackTarget = target;
    setTrackTarget(target);
    setActivePreset(`track_nak_${index}_${pair}`);
    setCalendarOpen(false);
    if (window.innerWidth < 768) setPanelOpen(false);
  };

  const inspectGraha = (index: number, explicitPair?: MoonPair) => {
    stopMoonPhaseSeq();
    stopEclipsePov();
    if (!simRef.current.showGrahas) {
      simRef.current.showGrahas = true;
      setShowGrahas(true);
    }
    const pair = resolvePair("graha", index, explicitPair);
    const target: TrackTarget = { kind: "graha", index, pair };
    simRef.current.trackTarget = target;
    setTrackTarget(target);
    setActivePreset(`track_graha_${index}_${pair}`);
    setCalendarOpen(false);
    if (window.innerWidth < 768) setPanelOpen(false);

    const s = simRef.current;
    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const g = GRAHA_DATA[index];
    const gAngle = sun1Angle + (s.grahaLeadRads[index] ?? 0) + g.initOffsetRad;
    setTrackedGrahaNakUI(getNakshatraForBody(sun1Angle + s.nakLeadRad, gAngle).name);
  };

  const inspectRahuKetu = (rk: RahuKetuKind, explicitPair?: MoonPair) => {
    stopMoonPhaseSeq();
    stopEclipsePov();
    if (!simRef.current.showRahuKetu) {
      simRef.current.showRahuKetu = true;
      setShowRahuKetu(true);
    }
    if (rk === "dinaRahu" && !simRef.current.showMoons) {
      simRef.current.showMoons = true;
      setShowMoons(true);
    }
    const s = simRef.current;
    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const pair: MoonPair =
      explicitPair ??
      camCtrlRef.current?.getNearestRahuKetuPair(
        rk,
        sun1Angle,
        s.unwrappedTithi,
        s.parvaRahuLeadRad,
        s.ketuLeadRad
      ) ??
      0;
    const target: TrackTarget = { kind: "rahuKetu", rk, pair };
    simRef.current.trackTarget = target;
    setTrackTarget(target);
    setActivePreset(`track_rk_${rk}_${pair}`);
    setCalendarOpen(false);
    if (window.innerWidth < 768) setPanelOpen(false);
  };

  const jumpToEclipse = (which: "lunar" | "solar") => {
    stopMoonPhaseSeq();
    stopEclipsePov();
    const s = simRef.current;
    const isLunar = which === "lunar";

    const orbitR = isLunar ? lunarVithiToRadius(s.lunarVithi) : solarVithiToRadius(s.vithi);
    const hostR = s.trueDiscScale
      ? isLunar
        ? MOON_TRUE_R
        : SUN_TRUE_R
      : isLunar
      ? SUN_AUTO_MIN_R * MOON_TO_SUN_RATIO
      : SUN_AUTO_MIN_R;
    const occR = isLunar
      ? hostR * (RAHU_TRUE_R / MOON_TRUE_R)
      : hostR * (KETU_TRUE_R / SUN_TRUE_R);
    const contactTithis = ((hostR + occR) / orbitR) / ECLIPSE_LEAD_PER_TITHI;

    const remRad = isLunar
      ? (Math.PI - (((s.parvaRahuLeadRad % Math.PI) + Math.PI) % Math.PI)) % Math.PI
      : ((s.ketuLeadRad % Math.PI) + Math.PI) % Math.PI;
    let remTithis = remRad / ECLIPSE_LEAD_PER_TITHI;
    if (remTithis < contactTithis * 2 + 0.5) {
      remTithis += ECLIPSE_CYCLE_TITHIS;
    }

    const leadBefore = s.trueDiscScale ? contactTithis * 0.35 : contactTithis * 1.15;
    const dTithis = Math.max(0, remTithis - leadBefore);
    advanceClockBySolarDays(s, dTithis / TITHIS_PER_SOLAR_DAY);

    s.yearSim = false;
    s.speed = 0.05;
    s.playing = !s.trueDiscScale;

    if (isLunar && !s.showMoons) {
      s.showMoons = true;
      setShowMoons(true);
    } else if (!isLunar && !s.showSuns) {
      s.showSuns = true;
      setShowSuns(true);
    }

    const sun1Angle = (s.simHour48 / 48) * Math.PI * 2;
    const moon1Angle = sun1Angle - (s.unwrappedTithi / 30) * Math.PI;
    const a0 = isLunar ? moon1Angle + s.parvaRahuLeadRad : sun1Angle + s.ketuLeadRad;
    const a1 = a0 + Math.PI;
    const bestPair: MoonPair =
      Math.abs(wrapAngleSigned(a0 - BHARATA_ANGLE)) <= Math.abs(wrapAngleSigned(a1 - BHARATA_ANGLE))
        ? 0
        : 1;

    setYearSim(false);
    setTimelineMode("2day");
    setSpeed(0.05);
    setPlaying(s.playing);
    syncClockUiFromRef();

    inspectRahuKetu(isLunar ? "parvaRahu" : "ketu", bestPair);
  };

  const switchTrackedTwin = () => {
    const cur = simRef.current.trackTarget;
    if (cur === "sun1") toggleTrackBody("sun2");
    else if (cur === "sun2") toggleTrackBody("sun1");
    else if (cur === "moon1") toggleTrackBody("moon2");
    else if (cur === "moon2") toggleTrackBody("moon1");
    else if (typeof cur === "object") {
      const otherPair: MoonPair = cur.pair === 0 ? 1 : 0;
      if (cur.kind === "nak") inspectNakshatra(cur.index, otherPair);
      else if (cur.kind === "graha") inspectGraha(cur.index, otherPair);
      else inspectRahuKetu(cur.rk, otherPair);
    }
  };

  const openPanelTab = (tab: DrawerTab) => {
    closeAllPopovers();
    setDrawerTab(tab);
    setPanelOpen(true);
  };

  // Detect fullscreen support, fullscreen changes, and small-portrait orientation
  useEffect(() => {
    const el = rootRef.current as WebkitElement | null;
    setFsSupported(Boolean(el?.requestFullscreen || el?.webkitRequestFullscreen));

    const checkViewport = () => {
      const portrait = window.innerWidth < 768 && window.innerHeight > window.innerWidth;
      setIsSmallPortrait(portrait);
      if (!portrait) setPortraitDismissed(false);
    };
    checkViewport();

    const onFsChange = () => {
      const doc = document as WebkitDocument;
      const active = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      setIsFullscreen(active);
      if (!active && lockedOrientationRef.current) {
        lockedOrientationRef.current = false;
        try {
          screen.orientation?.unlock?.();
        } catch {
          // Ignore unlock errors
        }
      }
    };

    window.addEventListener("resize", checkViewport);
    window.addEventListener("orientationchange", checkViewport);
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("resize", checkViewport);
      window.removeEventListener("orientationchange", checkViewport);
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
    };
  }, []);

  // Global keyboard shortcuts: Space, H (HUD), F (Fullscreen), Esc, and Left/Right arrows in Moon Phases POV
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft" && moonPhaseSeqRef.current.active) {
        e.preventDefault();
        stepMoonPhase(-1);
      } else if (e.key === "ArrowRight" && moonPhaseSeqRef.current.active) {
        e.preventDefault();
        stepMoonPhase(1);
      } else if (e.key === "h" || e.key === "H") {
        setHudHidden((h) => !h);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen(false);
      } else if (e.key === "Escape") {
        closeAllPopovers();
        setPanelOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Three.js scene lifecycle + ResizeObserver
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x020510);

    const initW = Math.max(container.clientWidth, 1);
    const initH = Math.max(container.clientHeight, 1);

    const camera = new THREE.PerspectiveCamera(40, initW / initH, 0.08, 4500);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setSize(initW, initH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    container.appendChild(renderer.domElement);

    const skyDome = createSkyDomeSystem(scene);
    const lighting = createLightingSystem(scene);
    const solar = createSolarSystem(scene);
    const lunar = createLunarSystem(scene);
    const stars = createStarSystem(scene);
    const nakshatras = createNakshatraSystem(scene);
    const grahas = createGrahaSystem(scene);
    const rahuKetu = createRahuKetuSystem(scene, skyDome.sampleSkyColor);
    const camCtrl = createCameraController(
      camera,
      renderer.domElement,
      () => {
        if (simRef.current.trackTarget !== "none") {
          simRef.current.trackTarget = "none";
          setTrackTarget("none");
        }
      },
      {
        onTrackAngleChange: (angle) => setTrackAngleState(angle),
        onPovChange: (active) => {
          povActiveRef.current = active;
          setPovActive(active);
        },
        onPovFovChange: (fov) =>
          setPovFovState(
            fov < 1
              ? Math.round(fov * 100) / 100
              : fov < 10
              ? Math.round(fov * 10) / 10
              : Math.round(fov)
          ),
        onPovGazeChange: (gaze) => setPovGazeState(gaze),
        onPovZenithLockChange: (body) => {
          povZenithLockRef.current = body;
          setPovZenithLockState(body);
        },
        onPovUserDrag: () => {
          const seq = moonPhaseSeqRef.current;
          if (seq.active && seq.mode !== "manual") {
            seq.mode = "manual";
            setMoonPhaseUi({ active: true, mode: "manual", activeMoon: seq.activeMoon });
          }
          const ec = eclipsePovRef.current;
          if (ec.active && ec.mode !== "manual") {
            ec.mode = "manual";
            // Auto-pause on drag inside Ground POV eclipses so the Sun/Moon stays framed
            if (simRef.current.playing) {
              simRef.current.playing = false;
              setPlaying(false);
              ec.autoPausedByDrag = true;
            }
            setEclipsePovUi({
              active: true,
              kind: ec.kind,
              mode: "manual",
              activeTwin: ec.activeTwin,
            });
          }
        },
        onAutoRotateChange: (active) => setAutoRotateState(active),
      }
    );
    camCtrlRef.current = camCtrl;

    const world = loadJambudvipaWorld(
      scene,
      lighting.applyWorldShader,
      setLoadPct,
      () => setLoaded(true)
    );

    const kin: SolarKinematics = {
      sun1Angle: 0,
      sun2Angle: Math.PI,
      solarR: 49.82,
      atapaR: 45.4,
      sun1Pos: new THREE.Vector3(),
      sun2Pos: new THREE.Vector3(),
    };

    const lunarKin: LunarKinematics = {
      moon1Angle: 0,
      moon2Angle: Math.PI,
      lunarLag: (16 / 30) * Math.PI,
      lunarR: 49.82,
      moon1Pos: new THREE.Vector3(),
      moon2Pos: new THREE.Vector3(),
    };

    const startHud = computeInitialHud(simRef.current);
    let rafId = 0;
    let lastUiSync = 0;
    let lastUiHour = simRef.current.simHour48;
    let lastUiUnwrappedTithi = simRef.current.unwrappedTithi;
    let lastUiYearDay = 1;
    let lastUiVithi = 1;
    let lastUiTithi = startHud.tithi;
    let lastUiKalas = startHud.kalas;
    let lastUiEclipseKey = "";
    let lastUiLunarVithi = 1;
    let lastUiSepDeg = startHud.sepDeg;
    let lastUiOverheadMoon = startHud.overheadMoon;
    let lastUiNakHud = startHud.nakHud;
    let lastUiGrahaNak = "";
    let lastUiZenithBelowY = 878;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const s = simRef.current;
      const seq = moonPhaseSeqRef.current;

      if (seq.active && seq.animActive) {
        seq.animElapsed += dt;
        const u = Math.min(1, seq.animElapsed / Math.max(0.05, seq.animDuration));
        const ease = u * u * (3 - 2 * u);
        const nextTithi =
          u >= 1
            ? seq.animTargetTithi
            : seq.animStartTithi + (seq.animTargetTithi - seq.animStartTithi) * ease;
        const dTithi = nextTithi - seq.animLastTithi;
        seq.animLastTithi = nextTithi;

        if (Math.abs(dTithi) > 1e-12) {
          advanceClockBySolarDays(s, dTithi / TITHIS_PER_SOLAR_DAY);
        }
        if (u >= 1) {
          s.unwrappedTithi = ((seq.animTargetTithi % 60) + 60) % 60;
          seq.animActive = false;
          lastUiSync = 0;
        }
        s.simHour48 = (((12 + s.unwrappedTithi * 0.8 - seq.activeMoon * 24) % 48) + 48) % 48;
      } else if (s.playing) {
        const dHours = dt * 1.6 * s.speed;
        const prevDaySlot = Math.floor(s.simHour48 / 24);
        const rawNextHour = s.simHour48 + dHours;
        const daysCrossed = Math.floor(rawNextHour / 24) - prevDaySlot;
        s.simHour48 = rawNextHour % 48;

        const dSolarDays = s.yearSim ? (dHours / 24) * 3.5 : dHours / 24;
        const dTithis = dSolarDays * TITHIS_PER_SOLAR_DAY;

        s.unwrappedTithi = (((s.unwrappedTithi + dTithis) % 60) + 60) % 60;
        s.parvaRahuLeadRad = wrapAngle2Pi(s.parvaRahuLeadRad + dTithis * ECLIPSE_LEAD_PER_TITHI);
        s.ketuLeadRad = wrapAngle2Pi(s.ketuLeadRad - dTithis * ECLIPSE_LEAD_PER_TITHI);

        const starLeadPerDay = ((STAR_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
        s.starLeadRad = wrapAngle2Pi(s.starLeadRad + dSolarDays * starLeadPerDay);

        const nakLeadPerDay =
          ((NAKSHATRA_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
        s.nakLeadRad = wrapAngle2Pi(s.nakLeadRad + dSolarDays * nakLeadPerDay);

        for (let i = 0; i < GRAHA_DATA.length; i++) {
          const gLeadPerDay =
            ((GRAHA_DATA[i].gaganaSpeed - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
          s.grahaLeadRads[i] = wrapAngle2Pi(s.grahaLeadRads[i] + dSolarDays * gLeadPerDay);
        }
        const mLeadPerDay =
          ((MINOR_GRAHA_GAGANA_SPEED - SUN_GAGANA_SPEED) / SUN_GAGANA_SPEED) * Math.PI;
        s.minorGrahaLeadRad = wrapAngle2Pi(s.minorGrahaLeadRad + dSolarDays * mLeadPerDay);

        s.lunarDayProg = (s.lunarDayProg + dSolarDays) % SIDEREAL_MONTH_DAYS;
        if (s.yearSim) {
          s.lunarVithi = dayToLunarVithi(s.lunarDayProg);
          s.yearDay = ((s.yearDay - 1 + dSolarDays) % 366) + 1;
          s.vithi = yearDayToSolarVithi(s.yearDay);
        } else {
          s.lunarVithi = Math.round(dayToLunarVithi(s.lunarDayProg));
          if (daysCrossed > 0) {
            s.yearDay = ((Math.floor(s.yearDay) - 1 + daysCrossed) % 366) + 1;
            s.vithi = yearDayToSolarVithi(s.yearDay);
          }
        }
      }

      computeSolarKinematics(s.simHour48, s.vithi, kin);
      computeLunarKinematics(kin.sun1Angle, s.unwrappedTithi, s.lunarVithi, lunarKin);

      const nakBaseAngle = kin.sun1Angle + s.nakLeadRad;
      const useRealSky = povActiveRef.current && povRealSkyRef.current;
      const groundRealSky = useRealSky && !s.fullBright && camera.position.y < 1.5;

      const camDist = camCtrl.update(
        kin,
        lunarKin,
        s.trackTarget,
        s.trueDiscScale,
        nakBaseAngle,
        dt,
        s.grahaLeadRads,
        s.unwrappedTithi,
        s.parvaRahuLeadRad,
        s.ketuLeadRad,
        groundRealSky
      );

      // Re-evaluate altitude after camera update and match eclipse coverage to rendered disc radii
      const finalGroundRealSky = useRealSky && !s.fullBright && camera.position.y < 1.5;
      let sunHostROverride: number | undefined;
      let moonHostROverride: number | undefined;
      if (finalGroundRealSky && !s.trueDiscScale) {
        const sunDist = Math.min(
          camera.position.distanceTo(kin.sun1Pos),
          camera.position.distanceTo(kin.sun2Pos)
        );
        sunHostROverride = computeSunAutoScale(sunDist, true);
        const moonDist = Math.min(
          camera.position.distanceTo(lunarKin.moon1Pos),
          camera.position.distanceTo(lunarKin.moon2Pos)
        );
        moonHostROverride = computeSunAutoScale(moonDist, true) * MOON_TO_SUN_RATIO;
      }

      const phase = computeLunarPhaseInfo(s.unwrappedTithi);
      const eclipse = computeEclipseState(
        s.parvaRahuLeadRad,
        s.ketuLeadRad,
        lunarKin.lunarR,
        kin.solarR,
        s.trueDiscScale,
        sunHostROverride,
        moonHostROverride
      );
      const moonVisMul = s.showRahuKetu ? (phase.visibleKalas / 16) * (1 - eclipse.lunarCover) : 1.0;
      const sunVisMul = s.showRahuKetu ? 1 - eclipse.solarCover : 1.0;
      const moonMul = s.showMoons ? moonVisMul : 0.0;

      const sky = skyDome.update(
        kin,
        camera.position,
        s.showSuns,
        sunVisMul,
        moonMul,
        useRealSky,
        s.fullBright
      );
      const hideDaytimeFaint = finalGroundRealSky && sky.dayFactor > 0.42 && sky.atmoStrength > 0.5;
      const hideDaytimeStars = finalGroundRealSky && sky.dayFactor > 0.62 && sky.atmoStrength > 0.65;
      // Hide inflated Nakshatra/Graha bowls while locked straight under a Sun or Moon in Real Sky mode
      const hideZenithClutter = povZenithLockRef.current !== "none" && finalGroundRealSky;
      const rahuSkyCamo = finalGroundRealSky && !showRahuRealSkyRef.current;

      solar.update(
        kin,
        camera.position,
        dt,
        s.showSuns,
        s.showOrbits && !finalGroundRealSky,
        s.trueDiscScale,
        sunVisMul,
        finalGroundRealSky
      );
      // Real 3D Rahu/Ketu bowls keep the exact same shellMat & renderOrder = 4 in both modes:
      // - Hidden mode (default): skyCamoMode = true (blends output color to live sky sample)
      // - Visible mode: renders the dark 3D arista-mani bowl
      rahuKetu.update(
        kin,
        lunarKin,
        s.unwrappedTithi,
        s.parvaRahuLeadRad,
        s.ketuLeadRad,
        camera.position,
        s.showRahuKetu,
        s.showMoons,
        s.showSuns,
        s.trueDiscScale,
        finalGroundRealSky,
        rahuSkyCamo
      );
      lunar.update(
        lunarKin,
        camera.position,
        dt,
        s.showMoons,
        s.showLunarOrbits && !finalGroundRealSky,
        s.trueDiscScale,
        moonVisMul,
        finalGroundRealSky,
        sky.dayFactor,
        s.showRahuKetu && showRahuRealSkyRef.current
      );
      stars.update(
        kin,
        kin.sun1Angle + s.starLeadRad,
        camera,
        renderer.domElement.height,
        renderer.getPixelRatio(),
        dt,
        s.showStars && !hideDaytimeStars,
        s.showStarBounds && !finalGroundRealSky,
        s.showSuns,
        s.fullBright,
        s.trueDiscScale
      );
      const activeMoonNak = getNakshatraForBody(nakBaseAngle, lunarKin.moon1Angle);
      const activeSunNak = getNakshatraForBody(nakBaseAngle, kin.sun1Angle);
      nakshatras.update(
        nakBaseAngle,
        activeMoonNak,
        activeSunNak,
        camera.position,
        dt,
        s.showNakshatras && !hideDaytimeFaint && !hideZenithClutter,
        s.showNakshatraRing && !finalGroundRealSky,
        s.showNakshatraLabels && !finalGroundRealSky,
        s.showMoons,
        s.showSuns,
        s.trueDiscScale
      );
      grahas.update(
        kin.sun1Angle,
        s.grahaLeadRads,
        s.minorGrahaLeadRad,
        camera,
        renderer.domElement.height,
        renderer.getPixelRatio(),
        s.showGrahas && !hideDaytimeFaint && !hideZenithClutter,
        s.showGrahaOrbits && !finalGroundRealSky,
        s.showMinorGrahas && !hideDaytimeFaint && !hideZenithClutter,
        s.trueDiscScale
      );

      lighting.update(
        kin,
        lunarKin,
        s.showSuns,
        moonMul,
        moonMul,
        s.fullBright,
        sunVisMul,
        camera.position,
        sky.hazeColor,
        sky.hazeDensity
      );
      world.update(dt, camera.position, camDist);

      renderer.render(scene, camera);

      const now = performance.now();
      const syncIntervalMs =
        eclipse.lunarActive || eclipse.solarActive || eclipsePovRef.current.active ? 60 : 200;
      if (now - lastUiSync > syncIntervalMs) {
        lastUiSync = now;
        if (Math.abs(s.simHour48 - lastUiHour) > 0.008) {
          lastUiHour = s.simHour48;
          setSimHourUI(s.simHour48);
        }
        if (Math.abs(s.unwrappedTithi - lastUiUnwrappedTithi) > 0.004) {
          lastUiUnwrappedTithi = s.unwrappedTithi;
          setUnwrappedTithiUI(s.unwrappedTithi);
        }
        if (povZenithLockRef.current !== "none") {
          const isSunLock =
            povZenithLockRef.current === "sun1" || povZenithLockRef.current === "sun2";
          const targetAlt = isSunLock ? SUN_Y : MOON_Y;
          const nextBelowY = Math.max(0, Math.round((targetAlt - camera.position.y) * 1000));
          if (Math.abs(nextBelowY - lastUiZenithBelowY) >= 2) {
            lastUiZenithBelowY = nextBelowY;
            setZenithBelowYUI(nextBelowY);
          }
        }

        const nextDay = normalizeYearDay(s.yearDay);
        const nextVithi = Math.max(1, Math.min(184, Math.round(s.vithi)));
        const nextTithi = phase.displayTithi;
        const nextKalas = phase.displayVisibleKalas;
        const nextLunarVithi = Math.max(
          1,
          Math.min(MOON_VITHI_COUNT, Math.round(s.lunarVithi))
        );

        if (nextDay !== lastUiYearDay) {
          lastUiYearDay = nextDay;
          setYearDayUI(nextDay);
        }
        if (nextVithi !== lastUiVithi) {
          lastUiVithi = nextVithi;
          setVithiUI(nextVithi);
        }
        if (nextTithi !== lastUiTithi) {
          lastUiTithi = nextTithi;
          setTithiUI(nextTithi);
        }
        if (nextKalas !== lastUiKalas) {
          lastUiKalas = nextKalas;
          setPhaseKalasUI(nextKalas);
        }
        if (nextLunarVithi !== lastUiLunarVithi) {
          lastUiLunarVithi = nextLunarVithi;
          setLunarVithiUI(nextLunarVithi);
        }

        const eclipseKey = `${eclipse.lunarActive ? 1 : 0}_${eclipse.solarActive ? 1 : 0}_${Math.round(
          eclipse.lunarCover * 100
        )}_${Math.round(eclipse.solarCover * 100)}_${Math.round(
          eclipse.lunarDaysUntil
        )}_${Math.round(eclipse.solarDaysUntil)}`;
        if (eclipseKey !== lastUiEclipseKey) {
          lastUiEclipseKey = eclipseKey;
          setEclipseUI(eclipse);
        }

        const nextSepDeg = tithiToSeparationDeg(s.unwrappedTithi);
        if (Math.abs(nextSepDeg - lastUiSepDeg) >= 0.05) {
          lastUiSepDeg = nextSepDeg;
          setSepDegUI(nextSepDeg);
        }

        const nextOverheadMoon = formatBharataMoon(kin.sun1Angle, s.unwrappedTithi, s.showMoons);
        if (nextOverheadMoon !== lastUiOverheadMoon) {
          lastUiOverheadMoon = nextOverheadMoon;
          setOverheadMoonUI(nextOverheadMoon);
        }

        const nextNakHud = `☽ ${activeMoonNak.name} · ☀ ${activeSunNak.name}`;
        if (nextNakHud !== lastUiNakHud) {
          lastUiNakHud = nextNakHud;
          setNakHudUI(nextNakHud);
          setActiveNakHudIdx({ moon: activeMoonNak.index, sun: activeSunNak.index });
        }

        if (typeof s.trackTarget === "object" && s.trackTarget.kind === "graha") {
          const g = GRAHA_DATA[s.trackTarget.index];
          const gAngle = kin.sun1Angle + (s.grahaLeadRads[g.index] ?? 0) + g.initOffsetRad;
          const gNak = getNakshatraForBody(nakBaseAngle, gAngle).name;
          if (gNak !== lastUiGrahaNak) {
            lastUiGrahaNak = gNak;
            setTrackedGrahaNakUI(gNak);
          }
        }
      }
    };
    animate();

    const syncSize = () => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const ro = new ResizeObserver(syncSize);
    ro.observe(container);
    window.addEventListener("resize", syncSize);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", syncSize);
      camCtrlRef.current = null;
      camCtrl.dispose();
      world.dispose();
      rahuKetu.dispose();
      grahas.dispose();
      nakshatras.dispose();
      stars.dispose();
      lunar.dispose();
      solar.dispose();
      lighting.dispose();
      skyDome.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const bharataClock = formatBharataClock(simHourUI, vithiUI);
  const isZenithLocked = povZenithLock !== "none";
  const isSunZenithLocked = povZenithLock === "sun1" || povZenithLock === "sun2";
  const zenithLocalHour48 = isSunZenithLocked
    ? povZenithLock === "sun2"
      ? 36.0
      : 12.0
    : (((12 + unwrappedTithiUI * 0.8 - (povZenithLock === "moon2" ? 24 : 0)) % 48) + 48) % 48;
  const zenithClock = formatBharataClock(zenithLocalHour48, vithiUI);
  const headerClock = isZenithLocked ? zenithClock : bharataClock;

  const vithiStats = vithiToMuhurtas(vithiUI);
  const seasonInfo = getYearSeasonInfo(yearDayUI);
  const pakshaDay = formatPakshaLabel(tithiUI);
  const activePresetObj = CAMERA_PRESETS.find((p) => p.id === activePreset);
  const isMeruSummitPov = activePreset === "pov_meru_summit";

  const defaultPovFov =
    povZenithLock !== "none" || moonPhaseUi.active || eclipsePovUi.active
      ? trueDiscScale
        ? MOON_ZENITH_FOV_TRUE
        : MOON_ZENITH_FOV_AUTO
      : POV_DEFAULT_FOV;
  const fovDiffersFromDefault =
    Math.abs(povFov - defaultPovFov) >= (defaultPovFov < 1 ? 0.02 : 0.25);

  const trackedNak =
    typeof trackTarget === "object" && trackTarget.kind === "nak"
      ? NAKSHATRA_DATA[trackTarget.index]
      : null;
  const trackedNakMeta = trackedNak ? TIER_META[trackedNak.tier] : null;
  const trackedHasMoon = trackedNak !== null && activeNakHudIdx.moon === trackedNak.index;
  const trackedHasSun = trackedNak !== null && activeNakHudIdx.sun === trackedNak.index;

  const trackedGraha =
    typeof trackTarget === "object" && trackTarget.kind === "graha"
      ? GRAHA_DATA[trackTarget.index]
      : null;

  const trackedRk =
    typeof trackTarget === "object" && trackTarget.kind === "rahuKetu"
      ? RAHU_KETU_MAP[trackTarget.rk]
      : null;

  const trackedPair: MoonPair | null =
    typeof trackTarget === "object" ? trackTarget.pair : null;

  const switchTwinLabel =
    trackTarget === "sun1"
      ? "⇄ ☀2"
      : trackTarget === "sun2"
      ? "⇄ ☀1"
      : trackTarget === "moon1"
      ? "⇄ ☽2"
      : trackTarget === "moon2"
      ? "⇄ ☽1"
      : trackedRk && trackedPair !== null
      ? `⇄ ${trackedRk.pairPrefix}${trackedPair === 0 ? 2 : 1}`
      : trackedPair !== null
      ? trackedPair === 0
        ? "⇄ ☽2"
        : "⇄ ☽1"
      : null;

  const lunarEclipsePct = Math.round(eclipseUI.lunarCover * 100);
  const solarEclipsePct = Math.round(eclipseUI.solarCover * 100);
  const hasActiveEclipse = showRahuKetu && (eclipseUI.lunarActive || eclipseUI.solarActive);

  const isSolarEcPov = eclipsePovUi.kind === "solar";
  const ecPovPct = isSolarEcPov ? solarEclipsePct : lunarEclipsePct;
  const ecPovActiveNow = showRahuKetu && (isSolarEcPov ? eclipseUI.solarActive : eclipseUI.lunarActive);
  const ecPovDaysUntil = isSolarEcPov ? eclipseUI.solarDaysUntil : eclipseUI.lunarDaysUntil;
  const ecPovStatusLabel = !showRahuKetu
    ? `${isSolarEcPov ? "Ketu" : "Rāhu"} layer off`
    : ecPovActiveNow
    ? ecPovPct >= 100
      ? "Totality · 100%"
      : `${ecPovPct}% covered`
    : ecPovDaysUntil > 100
    ? "Complete"
    : "Approaching";
  const ecPovIcon = isSolarEcPov ? "☀" : "☽";

  const layerItems = [
    {
      id: "suns",
      label: "Suns",
      active: showSuns,
      onClick: toggleShowSuns,
      dot: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]",
      ring: "border-amber-400/40 bg-amber-400/10 text-[#f2ede4]",
    },
    {
      id: "moons",
      label: "Moons",
      active: showMoons,
      onClick: toggleShowMoons,
      dot: "bg-sky-300 shadow-[0_0_8px_rgba(125,211,252,0.85)]",
      ring: "border-sky-300/40 bg-sky-400/10 text-[#f2ede4]",
    },
    {
      id: "stars",
      label: "Stars",
      active: showStars,
      onClick: toggleShowStars,
      dot: "bg-indigo-300 shadow-[0_0_8px_rgba(165,180,252,0.85)]",
      ring: "border-indigo-300/40 bg-indigo-400/10 text-[#f2ede4]",
    },
    {
      id: "nakshatras",
      label: "Nakṣatras",
      active: showNakshatras,
      onClick: toggleShowNakshatras,
      dot: "bg-teal-300 shadow-[0_0_8px_rgba(94,234,212,0.85)]",
      ring: "border-teal-300/40 bg-teal-400/10 text-[#f2ede4]",
    },
    {
      id: "grahas",
      label: "Grahas",
      active: showGrahas,
      onClick: toggleShowGrahas,
      dot: "bg-orange-300 shadow-[0_0_8px_rgba(253,186,116,0.85)]",
      ring: "border-orange-300/40 bg-orange-400/10 text-[#f2ede4]",
    },
    {
      id: "rahuketu",
      label: "Rāhu / Ketu",
      active: showRahuKetu,
      onClick: toggleShowRahuKetu,
      dot: "bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.85)]",
      ring: "border-violet-400/40 bg-violet-400/10 text-[#f2ede4]",
    },
  ];

  return (
    <div
      ref={rootRef}
      className="relative w-full h-full bg-[#020510] overflow-hidden select-none text-[#f2ede4]"
    >
      {/* 3D Canvas Mount */}
      <div
        ref={mountRef}
        onPointerDown={closeAllPopovers}
        className="w-full h-full touch-none"
      />

      {/* Loading Overlay */}
      {!loaded && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#04070f]/95 text-[#f2ede4] z-50 px-6 text-center">
          <div className="w-8 h-8 rounded-full border-2 border-[#e5be73]/25 border-t-[#e5be73] animate-spin mb-3" />
          <p className="text-base sm:text-lg font-medium tracking-wide">
            Loading Jambūdvīpa (Strict Digambar 1:1)
          </p>
          <p className="text-xs sm:text-sm text-[#e5be73]/80 mt-1 tabular-nums">{loadPct}%</p>
        </div>
      )}

      {/* Mobile Portrait Landscape-Fullscreen Prompt */}
      {loaded && isSmallPortrait && !portraitDismissed && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-[#04070f]/92 backdrop-blur-md px-6 text-center">
          <div className="max-w-xs w-full bg-[#070b14]/95 border border-[#e5be73]/25 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-[#e5be73]/10 border border-[#e5be73]/25 flex items-center justify-center text-[#e5be73]">
              <IconRotatePhone className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold tracking-wide text-[#f2ede4]">
                Best Viewed in Landscape
              </h2>
              <p className="text-xs text-[#f2ede4]/65 leading-relaxed">
                {fsSupported
                  ? "Open in landscape fullscreen for an unobstructed view of Jambūdvīpa and its Jyotiṣa Paṭala."
                  : "Rotate your device sideways for an unobstructed view of Jambūdvīpa and its Jyotiṣa Paṭala."}
              </p>
            </div>
            <div className="space-y-2 pt-1">
              {fsSupported && (
                <button
                  onClick={enterLandscapeFullscreen}
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-[#e5be73] text-[#070b14] hover:bg-[#efd193] transition shadow-lg shadow-[#e5be73]/15"
                >
                  Enter Landscape Fullscreen
                </button>
              )}
              <button
                onClick={() => setPortraitDismissed(true)}
                className="w-full py-2 px-4 rounded-xl text-[11px] font-medium text-[#f2ede4]/65 hover:text-[#f2ede4] hover:bg-white/5 transition"
              >
                Continue in Portrait
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean-Capture Restore Pill */}
      {hudHidden && (
        <button
          onClick={() => setHudHidden(false)}
          className="absolute bottom-3 right-3 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10.5px] font-medium bg-[#070b14]/75 border border-[#e5be73]/30 text-[#f2ede4]/80 opacity-45 hover:opacity-100 backdrop-blur-md transition"
        >
          <IconEye className="w-3.5 h-3.5" />
          <span>Show HUD (H)</span>
        </button>
      )}

      {!hudHidden && (
        <>
          {/* Top-Left Collapsible Telemetry (switches to local solar clock while zenith-locked) */}
          <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-20 pointer-events-none max-w-[min(320px,calc(100vw-180px))]">
            <div className="pointer-events-auto bg-[#070b14]/82 backdrop-blur-xl border border-[#e5be73]/22 rounded-2xl px-3 py-2 shadow-[0_12px_36px_rgba(0,0,0,0.55)]">
              <button
                onClick={() => setTelemetryOpen((o) => !o)}
                className="w-full text-left flex items-center justify-between gap-2.5 group"
                title={telemetryOpen ? "Collapse telemetry" : "Expand telemetry"}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-xs sm:text-sm font-semibold text-[#e5be73] tabular-nums shrink-0">
                    {headerClock.clockStr}
                  </span>
                  <span className="text-[10px] uppercase tracking-wider text-[#f2ede4]/80 font-medium truncate">
                    {isZenithLocked
                      ? `Under ${formatZenithLabel(povZenithLock)}`
                      : `Bharata · Day ${bharataClock.dayNum}`}
                  </span>
                  <span className="hidden sm:inline text-[10px] text-[#f2ede4]/55 truncate">
                    {headerClock.phase.split(" ")[0]}
                  </span>
                </div>
                <IconChevron
                  up={telemetryOpen}
                  className="w-3 h-3 text-[#e5be73]/60 group-hover:text-[#e5be73] shrink-0"
                />
              </button>

              <div className="mt-0.5 flex items-center gap-1.5 text-[9.5px] sm:text-[10px] text-[#f2ede4]/65 whitespace-nowrap tabular-nums">
                <span className="text-emerald-300/90">{seasonInfo.season.split(" ")[0]}</span>
                <span className="text-white/20">·</span>
                <span>Day {yearDayUI}/366</span>
                <span className="text-white/20">·</span>
                <span className="text-sky-200/90 truncate">
                  {pakshaDay} ({phaseKalasUI}/16)
                </span>
              </div>

              {hasActiveEclipse && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {eclipseUI.lunarActive && (
                    <button
                      onClick={() => openPanelTab("eclipses")}
                      className="px-2 py-0.5 rounded-full text-[9.5px] font-medium bg-violet-500/20 border border-violet-400/50 text-violet-200 hover:bg-violet-500/30 transition tabular-nums"
                    >
                      Candragrahaṇa · {lunarEclipsePct}%
                    </button>
                  )}
                  {eclipseUI.solarActive && (
                    <button
                      onClick={() => openPanelTab("eclipses")}
                      className="px-2 py-0.5 rounded-full text-[9.5px] font-medium bg-amber-500/20 border border-amber-400/55 text-amber-200 hover:bg-amber-500/30 transition tabular-nums"
                    >
                      Sūryagrahaṇa · {solarEclipsePct}%
                    </button>
                  )}
                </div>
              )}

              {telemetryOpen && (
                <div className="mt-2 pt-2 border-t border-white/10 space-y-1 text-[10px] sm:text-[10.5px] tabular-nums">
                  {isZenithLocked && (
                    <p className="text-[#e5be73]/90">
                      Bharata: {bharataClock.clockStr} · Day {bharataClock.dayNum} ·{" "}
                      {bharataClock.phase.split(" ")[0]}
                    </p>
                  )}
                  <p className="text-[#f2ede4]/85">
                    {showSuns ? bharataClock.overheadSun : "Suns hidden"}
                  </p>
                  <p className="text-sky-300/85">{overheadMoonUI}</p>
                  <div className="flex items-center justify-between gap-3 text-[#e5be73]/85 whitespace-nowrap pt-0.5">
                    <span>Solar Vīthi #{vithiUI} / 184</span>
                    <span>
                      {vithiStats.day.toFixed(1)}M · {vithiStats.night.toFixed(1)}M
                    </span>
                  </div>
                  <p className="text-emerald-300/90 font-medium">
                    {seasonInfo.season} · {seasonInfo.ayana}
                  </p>
                  <div className="flex items-center justify-between gap-3 text-sky-200/85 whitespace-nowrap">
                    <span>
                      Lunar Vīthi #{lunarVithiUI} / {MOON_VITHI_COUNT}
                    </span>
                    <span>
                      Tithi {tithiUI}/30 · {sepDegUI.toFixed(0)}°
                    </span>
                  </div>
                  <p
                    className={`font-medium truncate ${
                      showSuns || showMoons ? "text-teal-300/90" : "text-teal-300/40"
                    }`}
                  >
                    {nakHudUI}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Top-Center Free-Look POV Bar (Real Sky | Observatory, FOV zoom, Gaze / Zenith lock) */}
          {povActive && trackTarget === "none" && (
            <div className="absolute top-[60px] lg:top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none max-w-[calc(100vw-16px)]">
              <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 bg-[#070b14]/88 backdrop-blur-xl border border-[#e5be73]/35 rounded-2xl sm:rounded-full px-2.5 py-1.5 sm:py-1 shadow-[0_12px_36px_rgba(0,0,0,0.6)]">
                {!isMeruSummitPov && (
                  <div className="flex items-center rounded-full bg-white/5 border border-white/12 p-0.5 text-[9.5px]">
                    <button
                      onClick={() => setPovRealSky(true)}
                      title="Atmospheric daytime sky, real-life 3D angular scale & hidden upper crowns"
                      className={`px-2 py-0.5 rounded-full transition ${
                        povRealSky
                          ? "bg-[#e5be73]/22 text-[#e5be73] font-semibold"
                          : "text-[#f2ede4]/60 hover:text-[#f2ede4]"
                      }`}
                    >
                      Real Sky
                    </button>
                    <button
                      onClick={() => setPovRealSky(false)}
                      title="Cosmic black space with full Vimāna crowns, visible Rāhu/Ketu & orbit wires"
                      className={`px-2 py-0.5 rounded-full transition ${
                        !povRealSky
                          ? "bg-[#e5be73]/22 text-[#e5be73] font-semibold"
                          : "text-[#f2ede4]/60 hover:text-[#f2ede4]"
                      }`}
                    >
                      Observatory
                    </button>
                  </div>
                )}

                {povZenithLock !== "none" ? (
                  <button
                    onClick={() => {
                      camCtrlRef.current?.setPovZenithLock("none");
                      if (moonPhaseSeqRef.current.active) {
                        moonPhaseSeqRef.current.mode = "manual";
                        setMoonPhaseUi((prev) => ({ ...prev, mode: "manual" }));
                      }
                      if (eclipsePovRef.current.active) {
                        eclipsePovRef.current.mode = "manual";
                        setEclipsePovUi((prev) => ({ ...prev, mode: "manual" }));
                      }
                    }}
                    title="Release 0° straight-up lock and look freely (or drag ≥ 8px)"
                    className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-medium border transition ${
                      isSunZenithLocked
                        ? "bg-amber-400/15 border-amber-300/35 text-amber-200 hover:bg-amber-400/25"
                        : "bg-sky-400/15 border-sky-300/35 text-sky-200 hover:bg-sky-400/25"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                        isSunZenithLocked ? "bg-amber-300" : "bg-sky-300"
                      }`}
                    />
                    <span>0° Under {formatZenithLabel(povZenithLock)}</span>
                  </button>
                ) : povGaze !== "none" ? (
                  <button
                    onClick={() => camCtrlRef.current?.setPovGaze("none")}
                    title="Stop head-tracking and look freely (or drag ≥ 8px)"
                    className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-medium bg-sky-400/15 border border-sky-300/35 text-sky-200 hover:bg-sky-400/25 transition"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-pulse" />
                    <span>Following {formatGazeLabel(povGaze)}</span>
                  </button>
                ) : (
                  <span className="text-[10px] font-medium text-[#f2ede4]/75 whitespace-nowrap px-0.5">
                    <span className="hidden sm:inline">Drag to look 360° · Scroll to zoom</span>
                    <span className="sm:hidden">POV 360°</span>
                  </span>
                )}

                {fovDiffersFromDefault && (
                  <button
                    onClick={() => camCtrlRef.current?.setPovFov(defaultPovFov)}
                    title={`Reset zoom to ${formatFov(defaultPovFov)}`}
                    className="px-2 py-0.5 rounded-full text-[9.5px] font-mono tabular-nums bg-white/8 border border-white/15 text-[#e5be73] hover:bg-white/15 transition"
                  >
                    {formatFov(povFov)}
                  </button>
                )}

                <button
                  onClick={exitPovMode}
                  title="Exit POV into free orbit (climb above 880 Y to see the flat upper terrace)"
                  className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/18 border border-rose-400/40 text-rose-200 hover:bg-rose-500/30 hover:text-rose-50 transition"
                >
                  Exit
                </button>
              </div>
            </div>
          )}

          {/* Top-Center Active Tracking Card (drops below top bar on narrow screens) */}
          {trackTarget !== "none" && (
            <div className="absolute top-[60px] lg:top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none max-w-[calc(100vw-16px)]">
              <div
                className={`pointer-events-auto bg-[#070b14]/88 backdrop-blur-xl border ${
                  trackedNakMeta
                    ? trackedNakMeta.border
                    : trackedGraha
                    ? trackedGraha.borderClass
                    : trackedRk
                    ? trackedRk.borderClass
                    : trackTarget === "sun1" || trackTarget === "sun2"
                    ? "border-[#e5be73]/45"
                    : "border-sky-400/45"
                } rounded-2xl px-3.5 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.65)] min-w-[270px] sm:min-w-[300px]`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    {trackedNak && trackedNakMeta ? (
                      <>
                        <span className={`w-2 h-2 rounded-full ${trackedNakMeta.dot} shrink-0`} />
                        <span className="text-[10px] font-mono text-teal-200/70 tabular-nums shrink-0">
                          #{trackedNak.index + 1}
                        </span>
                        <h2 className="text-sm font-semibold tracking-wide text-[#f2ede4] truncate">
                          {trackedNak.name}
                        </h2>
                        {trackedPair !== null && (
                          <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-medium bg-sky-400/15 border border-sky-300/35 text-sky-200 shrink-0">
                            ☽{trackedPair + 1}
                          </span>
                        )}
                      </>
                    ) : trackedGraha ? (
                      <>
                        <span
                          className={`w-2 h-2 rounded-full ${trackedGraha.dotClass} shrink-0`}
                        />
                        <h2 className="text-sm font-semibold tracking-wide text-[#f2ede4] truncate">
                          {trackedGraha.name}{" "}
                          <span className="text-[11px] font-normal text-[#f2ede4]/55">
                            ({trackedGraha.englishName})
                          </span>
                        </h2>
                        {trackedPair !== null && (
                          <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-medium bg-sky-400/15 border border-sky-300/35 text-sky-200 shrink-0">
                            ☽{trackedPair + 1}
                          </span>
                        )}
                      </>
                    ) : trackedRk ? (
                      <>
                        <span className={`w-2 h-2 rounded-full ${trackedRk.dotClass} shrink-0`} />
                        <h2 className="text-sm font-semibold tracking-wide text-[#f2ede4] truncate">
                          {trackedRk.name}
                        </h2>
                        {trackedPair !== null && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-medium border shrink-0 ${
                              trackedRk.rk === "ketu"
                                ? "bg-amber-400/15 border-amber-300/35 text-amber-200"
                                : trackedRk.rk === "parvaRahu"
                                ? "bg-violet-400/15 border-violet-300/35 text-violet-200"
                                : "bg-sky-400/15 border-sky-300/35 text-sky-200"
                            }`}
                          >
                            {trackedRk.pairPrefix}
                            {trackedPair + 1}
                          </span>
                        )}
                      </>
                    ) : trackTarget === "sun1" || trackTarget === "sun2" ? (
                      <>
                        <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                        <h2 className="text-sm font-semibold tracking-wide text-[#f2ede4]">
                          {trackTarget === "sun1" ? "Sun 1" : "Sun 2"}
                        </h2>
                      </>
                    ) : (
                      <>
                        <span className="w-2 h-2 rounded-full bg-sky-300 shrink-0" />
                        <h2 className="text-sm font-semibold tracking-wide text-[#f2ede4]">
                          {trackTarget === "moon1" ? "Moon 1" : "Moon 2"}
                        </h2>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {switchTwinLabel && (
                      <button
                        onClick={switchTrackedTwin}
                        title="Switch to 180° opposite twin"
                        className="px-2 py-0.5 rounded-lg text-[10px] font-medium bg-white/8 border border-white/15 text-[#f2ede4]/85 hover:bg-white/15 hover:text-[#f2ede4] transition"
                      >
                        {switchTwinLabel}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        simRef.current.trackTarget = "none";
                        setTrackTarget("none");
                        setActivePreset("none");
                      }}
                      className="px-2 py-0.5 rounded-lg text-[10px] font-medium bg-rose-500/15 border border-rose-400/40 text-rose-200 hover:bg-rose-500/30 hover:text-rose-50 transition"
                    >
                      End Tracking
                    </button>
                  </div>
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[#f2ede4]/70 tabular-nums">
                  {trackedNak && trackedNakMeta ? (
                    <>
                      <span className="text-teal-200/85">Vīthi #{trackedNak.lunarVithi}</span>
                      <span className="text-white/20">·</span>
                      <span>
                        {trackedNak.muhurtasLabel} ({trackedNak.khandas.toLocaleString()} khaṇḍas)
                      </span>
                      <span className="text-white/20">·</span>
                      <span>{trackedNakMeta.label}</span>
                    </>
                  ) : trackedGraha ? (
                    <>
                      <span>{trackedGraha.altY} Y</span>
                      <span className="text-white/20">·</span>
                      <span>{trackedGraha.diaLabel}</span>
                      <span className="text-white/20">·</span>
                      <span>{trackedGraha.material}</span>
                    </>
                  ) : trackedRk ? (
                    <>
                      <span>{trackedRk.clearanceLabel}</span>
                      <span className="text-white/20">·</span>
                      <span>{trackedRk.diaLabel}</span>
                      <span className="text-white/20">·</span>
                      <span>{trackedRk.thicknessLabel}</span>
                    </>
                  ) : trackTarget === "sun1" || trackTarget === "sun2" ? (
                    <>
                      <span>Vīthi #{vithiUI}/184</span>
                      <span className="text-white/20">·</span>
                      <span>800 Y</span>
                      <span className="text-white/20">·</span>
                      <span>48/61 Y dia.</span>
                      {showRahuKetu && eclipseUI.solarActive && (
                        <>
                          <span className="text-white/20">·</span>
                          <span className="text-amber-300 font-medium">
                            Eclipsed {solarEclipsePct}%
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <span>
                        Vīthi #{lunarVithiUI}/{MOON_VITHI_COUNT}
                      </span>
                      <span className="text-white/20">·</span>
                      <span>880 Y</span>
                      <span className="text-white/20">·</span>
                      <span>
                        {pakshaDay} · {phaseKalasUI}/16 kalās
                      </span>
                    </>
                  )}
                </div>

                {trackedGraha && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[9.5px] text-orange-200/70">
                    <span>{trackedGraha.raysLabel}</span>
                    <span className="text-white/20">·</span>
                    <span>Āyu: {trackedGraha.maxAyu}</span>
                    {trackedGrahaNakUI && (
                      <>
                        <span className="text-white/20">·</span>
                        <span className="text-teal-200/90">In {trackedGrahaNakUI}</span>
                      </>
                    )}
                  </div>
                )}

                {trackedRk && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[9.5px] text-[#f2ede4]/60 tabular-nums">
                    <span>{trackedRk.speedLabel}</span>
                    <span className="text-white/20">·</span>
                    {trackedRk.rk === "dinaRahu" ? (
                      <span className="text-sky-200/90">
                        {16 - phaseKalasUI}/16 covered ({phaseKalasUI}/16 lit)
                      </span>
                    ) : trackedRk.rk === "parvaRahu" ? (
                      <span className="text-violet-200/90">
                        {eclipseUI.lunarActive
                          ? `Candragrahaṇa · ${lunarEclipsePct}%`
                          : `Next alignment ~${Math.round(eclipseUI.lunarDaysUntil)}d`}
                      </span>
                    ) : (
                      <span className="text-amber-200/90">
                        {eclipseUI.solarActive
                          ? `Sūryagrahaṇa · ${solarEclipsePct}%`
                          : `Next alignment ~${Math.round(eclipseUI.solarDaysUntil)}d`}
                      </span>
                    )}
                  </div>
                )}

                {trackedNak && (trackedHasMoon || trackedHasSun) && (
                  <div className="mt-1 flex items-center gap-1.5 text-[9.5px]">
                    {trackedHasMoon && (
                      <span className="px-1.5 py-0.5 rounded-full bg-sky-400/15 border border-sky-300/35 text-sky-200">
                        Moon aligned
                      </span>
                    )}
                    {trackedHasSun && (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/35 text-amber-200">
                        Sun aligned
                      </span>
                    )}
                  </div>
                )}

                {/* Quick Tracking Angle Chips */}
                <div className="mt-1.5 pt-1.5 border-t border-white/10 flex items-center justify-between gap-1">
                  <span className="text-[9px] uppercase tracking-wider text-[#f2ede4]/40 mr-1 hidden sm:inline">
                    Angle
                  </span>
                  <div className="flex items-center gap-1 flex-wrap flex-1 sm:justify-end">
                    {TRACK_ANGLE_OPTIONS.map((opt) => {
                      const active = trackAngle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          onClick={() => selectTrackAngle(opt.id)}
                          title={opt.title}
                          className={`px-2 py-0.5 rounded-md text-[9.5px] font-medium border transition ${
                            active
                              ? "bg-[#e5be73]/20 text-[#e5be73] border-[#e5be73]/45 font-semibold"
                              : "bg-white/[0.04] border-white/10 text-[#f2ede4]/65 hover:bg-white/10 hover:text-[#f2ede4]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Top-Right Compact Action Bar + Grouped Presets Popover & Tabbed Sky Drawer */}
          <div className="absolute top-2.5 bottom-24 sm:top-3 sm:bottom-28 right-2.5 sm:right-3 z-30 flex flex-col items-end gap-2 pointer-events-none">
            <div className="pointer-events-auto shrink-0 flex items-center gap-0.5 sm:gap-1 bg-[#070b14]/82 backdrop-blur-xl border border-[#e5be73]/22 rounded-full p-1 shadow-[0_12px_36px_rgba(0,0,0,0.55)]">
              {/* Grouped Camera Preset Dropdown (mutually exclusive with Sky Panel) */}
              <div className="relative">
                <button
                  onClick={() => {
                    const next = !cameraMenuOpen;
                    closeAllPopovers();
                    if (next) setPanelOpen(false);
                    setCameraMenuOpen(next);
                  }}
                  title="Camera presets & POVs"
                  className={`px-2 sm:px-2.5 py-1 rounded-full text-[11px] font-medium transition flex items-center gap-1.5 ${
                    cameraMenuOpen
                      ? "bg-[#e5be73] text-[#070b14] font-semibold"
                      : "text-[#f2ede4]/85 hover:bg-white/10 hover:text-[#f2ede4]"
                  }`}
                >
                  <IconCamera className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline truncate max-w-[165px]">
                    {activePresetObj ? activePresetObj.label : "Camera"}
                  </span>
                  <IconChevron up={cameraMenuOpen} className="w-2.5 h-2.5 opacity-75 shrink-0" />
                </button>

                {cameraMenuOpen && (
                  <div className="absolute right-0 mt-2.5 z-40 w-64 max-h-[min(70vh,calc(100dvh-160px))] overflow-y-auto bg-[#070b14]/95 backdrop-blur-xl border border-[#e5be73]/28 rounded-2xl p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.75)] space-y-2">
                    {groupedPresets.map((group, gi) => (
                      <div
                        key={group.id}
                        className={
                          gi > 0 ? "pt-1.5 border-t border-white/10 space-y-0.5" : "space-y-0.5"
                        }
                      >
                        <p className="px-2.5 py-0.5 text-[9px] uppercase tracking-wider text-[#e5be73]/70 font-semibold">
                          {group.label}
                        </p>
                        {group.items.map((p) => {
                          const isActive = activePreset === p.id;
                          const isEventPov = EVENT_POV_IDS.has(p.id);
                          return (
                            <button
                              key={p.id}
                              onClick={() => goToPreset(p)}
                              className={`w-full text-left px-2.5 py-1.5 rounded-xl text-[11px] transition flex items-center justify-between gap-2 ${
                                isActive
                                  ? "bg-[#e5be73]/18 text-[#e5be73] border border-[#e5be73]/40 font-medium"
                                  : "text-[#f2ede4]/80 hover:bg-white/8 hover:text-[#f2ede4] border border-transparent"
                              }`}
                            >
                              <span className="truncate">{p.label}</span>
                              <span className="flex items-center gap-1.5 shrink-0">
                                {isEventPov ? (
                                  <span className="px-1.5 py-0.2 rounded text-[8.5px] font-medium bg-[#e5be73]/12 border border-[#e5be73]/35 text-[#e5be73]">
                                    Event
                                  </span>
                                ) : p.mode === "pov" ? (
                                  <span className="px-1.5 py-0.2 rounded text-[8.5px] font-medium bg-white/8 border border-white/12 text-[#f2ede4]/65">
                                    360°
                                  </span>
                                ) : null}
                                {isActive && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#e5be73]" />
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sky Panel Toggle */}
              <button
                onClick={() => {
                  const next = !panelOpen;
                  closeAllPopovers();
                  setPanelOpen(next);
                }}
                title="Open Jyotiṣa Paṭala panel"
                className={`px-2 sm:px-2.5 py-1 rounded-full text-[11px] font-medium transition flex items-center gap-1.5 border ${
                  panelOpen
                    ? "bg-[#e5be73]/18 text-[#e5be73] border-[#e5be73]/45"
                    : "text-[#f2ede4]/85 hover:bg-white/10 hover:text-[#f2ede4] border-transparent"
                }`}
              >
                <IconLayers className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Sky Panel</span>
                <IconChevron up={panelOpen} className="w-2.5 h-2.5 opacity-75 shrink-0" />
              </button>

              <div className="w-px h-4 bg-white/15 mx-0.5" />

              {/* Gentle Auto-Orbit Toggle */}
              <button
                onClick={toggleAutoRotate}
                disabled={povActive}
                title={
                  povActive
                    ? "Auto-Orbit disabled in Free-Look POV"
                    : autoRotate
                    ? "Stop Auto-Orbit"
                    : "Gentle Auto-Orbit"
                }
                className={`p-1.5 rounded-full transition ${
                  povActive
                    ? "text-[#f2ede4]/25 cursor-not-allowed"
                    : autoRotate
                    ? "bg-[#e5be73]/22 text-[#e5be73]"
                    : "text-[#f2ede4]/80 hover:bg-white/10 hover:text-[#f2ede4]"
                }`}
              >
                <IconOrbit />
              </button>

              {/* Day/Night vs Full-Bright */}
              <button
                onClick={toggleFullBright}
                title={fullBright ? "Switch to Day/Night lighting" : "Switch to Full-Bright"}
                className={`p-1.5 rounded-full transition ${
                  fullBright
                    ? "bg-[#e5be73] text-[#070b14]"
                    : "text-[#f2ede4]/80 hover:bg-white/10 hover:text-[#f2ede4]"
                }`}
              >
                {fullBright ? <IconSun /> : <IconContrast />}
              </button>

              {/* Reset Simulation */}
              <button
                onClick={resetSimulation}
                title="Reset simulation & camera to Day 1 (Śrāvaṇa Kṛṣṇa 1)"
                className="p-1.5 rounded-full text-rose-200/80 hover:bg-rose-500/20 hover:text-rose-100 transition"
              >
                <IconReset />
              </button>

              {/* Hide HUD (H) */}
              <button
                onClick={() => setHudHidden(true)}
                title="Hide all HUD for clean screenshots (H)"
                className="p-1.5 rounded-full text-[#f2ede4]/75 hover:bg-white/10 hover:text-[#f2ede4] transition"
              >
                <IconEyeOff />
              </button>

              {/* True Fullscreen (F) */}
              {fsSupported && (
                <button
                  onClick={() => void toggleFullscreen(false)}
                  title={isFullscreen ? "Exit fullscreen (F)" : "Enter fullscreen (F)"}
                  className={`p-1.5 rounded-full transition ${
                    isFullscreen
                      ? "bg-[#e5be73]/20 text-[#e5be73]"
                      : "text-[#f2ede4]/75 hover:bg-white/10 hover:text-[#f2ede4]"
                  }`}
                >
                  {isFullscreen ? <IconExitFullscreen /> : <IconFullscreen />}
                </button>
              )}
            </div>

            {/* Tabbed Jyotiṣa Paṭala Drawer */}
            {panelOpen && (
              <div className="pointer-events-auto min-h-0 w-[min(320px,calc(100vw-20px))] flex flex-col bg-[#070b14]/90 backdrop-blur-xl border border-[#e5be73]/24 rounded-2xl shadow-[0_18px_50px_rgba(0,0,0,0.72)] overflow-hidden">
                <div className="grid grid-cols-3 gap-1 p-1.5 border-b border-white/10 bg-[#04070f]/60 shrink-0">
                  {(
                    [
                      ["layers", "Layers"],
                      ["inspect", "Inspect"],
                      ["eclipses", "Eclipses"],
                    ] as Array<[DrawerTab, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setDrawerTab(id)}
                      className={`py-1 rounded-xl text-[11px] font-medium transition relative ${
                        drawerTab === id
                          ? "bg-[#e5be73]/18 text-[#e5be73] border border-[#e5be73]/40 font-semibold"
                          : "text-[#f2ede4]/65 hover:bg-white/8 hover:text-[#f2ede4] border border-transparent"
                      }`}
                    >
                      {label}
                      {id === "eclipses" && hasActiveEclipse && drawerTab !== "eclipses" && (
                        <span className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full bg-violet-400" />
                      )}
                    </button>
                  ))}
                </div>

                <div className="overflow-y-auto p-3 space-y-3 text-[11px]">
                  {/* TAB 1: LAYERS & QUICK TRACKING */}
                  {drawerTab === "layers" && (
                    <>
                      <div className="grid grid-cols-2 gap-1.5">
                        {layerItems.map((item) => (
                          <button
                            key={item.id}
                            onClick={item.onClick}
                            className={`flex items-center gap-2 py-1.5 px-2.5 rounded-xl text-[10.5px] font-medium border transition ${
                              item.active
                                ? item.ring
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/45 hover:bg-white/8 hover:text-[#f2ede4]/75"
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 transition ${
                                item.active ? item.dot : "bg-white/20"
                              }`}
                            />
                            <span className="truncate">{item.label}</span>
                          </button>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-white/10 space-y-1.5">
                        <p className="text-[9.5px] uppercase tracking-wider text-[#e5be73]/70 font-semibold">
                          Track Primary Luminaries
                        </p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              ["sun1", "Sun 1", "800 Y", "amber"],
                              ["sun2", "Sun 2", "800 Y", "amber"],
                              ["moon1", "Moon 1", "880 Y", "sky"],
                              ["moon2", "Moon 2", "880 Y", "sky"],
                            ] as const
                          ).map(([id, label, alt, tone]) => {
                            const active = trackTarget === id;
                            const activeCls =
                              tone === "amber"
                                ? "bg-amber-400/20 border-amber-400/50 text-amber-100"
                                : "bg-sky-400/20 border-sky-300/50 text-sky-100";
                            return (
                              <button
                                key={id}
                                onClick={() => toggleTrackBody(id)}
                                className={`flex items-center justify-between py-1.5 px-2.5 rounded-xl text-[10.5px] font-medium border transition ${
                                  active
                                    ? activeCls
                                    : "bg-white/[0.03] border-white/10 text-[#f2ede4]/80 hover:bg-white/8"
                                }`}
                              >
                                <span className="flex items-center gap-1.5">
                                  <IconCrosshair
                                    className={`w-3 h-3 ${
                                      active
                                        ? tone === "amber"
                                          ? "text-amber-300"
                                          : "text-sky-300"
                                        : "text-[#f2ede4]/45"
                                    }`}
                                  />
                                  <span>{label}</span>
                                </span>
                                <span className="text-[9px] text-[#f2ede4]/45 tabular-nums">
                                  {alt}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-white/10 space-y-1.5">
                        <p className="text-[9.5px] uppercase tracking-wider text-[#f2ede4]/55 font-semibold">
                          Guides &amp; Overlays
                        </p>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            onClick={toggleShowOrbits}
                            className={`py-1.5 px-2 rounded-xl text-[10px] font-medium border transition ${
                              showOrbits
                                ? "bg-[#e5be73]/15 border-[#e5be73]/40 text-[#f2ede4]"
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/50 hover:bg-white/8"
                            }`}
                          >
                            Solar Vīthis
                          </button>
                          <button
                            onClick={toggleShowLunarOrbits}
                            className={`py-1.5 px-2 rounded-xl text-[10px] font-medium border transition ${
                              showLunarOrbits
                                ? "bg-sky-400/15 border-sky-300/40 text-[#f2ede4]"
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/50 hover:bg-white/8"
                            }`}
                          >
                            15 Lunar Vīthis
                          </button>
                          <button
                            onClick={toggleShowStarBounds}
                            className={`py-1.5 px-2 rounded-xl text-[10px] font-medium border transition ${
                              showStarBounds
                                ? "bg-indigo-400/15 border-indigo-300/40 text-[#f2ede4]"
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/50 hover:bg-white/8"
                            }`}
                          >
                            1,121 Y Meru Ring
                          </button>
                          <button
                            onClick={toggleShowNakshatraRing}
                            className={`py-1.5 px-2 rounded-xl text-[10px] font-medium border transition ${
                              showNakshatraRing
                                ? "bg-teal-400/15 border-teal-300/40 text-[#f2ede4]"
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/50 hover:bg-white/8"
                            }`}
                          >
                            Nakṣatra Ring
                          </button>
                          <button
                            onClick={toggleShowNakshatraLabels}
                            title="3D labels appear when zoomed within 145 BU of the Nakṣatra ring (hidden in True 1:1)"
                            className={`py-1.5 px-2 rounded-xl text-[10px] font-medium border transition ${
                              showNakshatraLabels
                                ? "bg-teal-400/15 border-teal-300/40 text-[#f2ede4]"
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/50 hover:bg-white/8"
                            }`}
                          >
                            Nakṣatra Labels
                          </button>
                          <button
                            onClick={toggleShowGrahaOrbits}
                            className={`py-1.5 px-2 rounded-xl text-[10px] font-medium border transition ${
                              showGrahaOrbits
                                ? "bg-orange-400/15 border-orange-300/40 text-[#f2ede4]"
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/50 hover:bg-white/8"
                            }`}
                          >
                            5 Graha Orbits*
                          </button>
                          <button
                            onClick={toggleShowMinorGrahas}
                            className={`col-span-2 py-1.5 px-2 rounded-xl text-[10px] font-medium border transition ${
                              showMinorGrahas
                                ? "bg-orange-400/15 border-orange-300/40 text-[#f2ede4]"
                                : "bg-white/[0.03] border-white/10 text-[#f2ede4]/50 hover:bg-white/8"
                            }`}
                          >
                            166 Other Grahas (83 × 2)
                          </button>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-white/10 text-[9.5px] text-[#f2ede4]/50 space-y-1 leading-relaxed">
                        <p>
                          <span className="text-[#f2ede4]/75 font-medium">Keys:</span>{" "}
                          <kbd className="px-1 py-0.5 rounded bg-white/10 text-[#f2ede4]/85 text-[9px]">
                            Space
                          </kbd>{" "}
                          Play ·{" "}
                          <kbd className="px-1 py-0.5 rounded bg-white/10 text-[#f2ede4]/85 text-[9px]">
                            F
                          </kbd>{" "}
                          Fullscreen ·{" "}
                          <kbd className="px-1 py-0.5 rounded bg-white/10 text-[#f2ede4]/85 text-[9px]">
                            H
                          </kbd>{" "}
                          HUD
                        </p>
                        <p>Tārās: 12k sample of 1,33,950 koḍākoḍī (790 Y).</p>
                      </div>
                    </>
                  )}

                  {/* TAB 2: INSPECT GRAHAS & 28 NAKṢATRAS */}
                  {drawerTab === "inspect" && (
                    <>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[9.5px] uppercase tracking-wider text-orange-300/80 font-semibold">
                            5 Mahāgrahas (888–900 Y)
                          </span>
                          <span className="text-[9px] text-orange-200/55 tabular-nums">
                            1,830–1,835*
                          </span>
                        </div>
                        <div className="space-y-0.5 rounded-xl bg-[#04070f]/70 border border-white/10 p-1">
                          {GRAHA_DATA.map((g) => {
                            const isTracked = trackedGraha?.index === g.index;
                            const isTrackedP0 = isTracked && trackedPair === 0;
                            const isTrackedP1 = isTracked && trackedPair === 1;
                            return (
                              <div
                                key={g.index}
                                className={`w-full px-1.5 py-0.5 rounded-lg text-[10px] flex items-center justify-between gap-1 transition border ${
                                  isTracked
                                    ? "bg-orange-400/15 text-[#f2ede4] border-orange-300/45 font-medium"
                                    : "text-[#f2ede4]/80 hover:bg-white/8 border-transparent"
                                }`}
                              >
                                <button
                                  onClick={() => inspectGraha(g.index)}
                                  className="flex-1 min-w-0 py-0.5 flex items-center justify-between gap-1 text-left"
                                >
                                  <span className="flex items-center gap-1.5 truncate">
                                    <span
                                      className={`w-2 h-2 rounded-full ${g.dotClass} shrink-0`}
                                    />
                                    <span className="truncate">{g.name}</span>
                                    <span className="text-[8.5px] text-[#f2ede4]/40 shrink-0">
                                      ({g.englishName})
                                    </span>
                                  </span>
                                  <span className="text-[8.5px] text-[#f2ede4]/50 tabular-nums shrink-0">
                                    {g.altY}Y
                                  </span>
                                </button>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    onClick={() => inspectGraha(g.index, 0)}
                                    title={`${g.name} — Moon 1`}
                                    className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                                      isTrackedP0
                                        ? "bg-sky-300 text-[#070b14] border-sky-200 font-semibold"
                                        : "bg-white/5 border-white/10 text-sky-200/70 hover:bg-sky-400/20"
                                    }`}
                                  >
                                    ☽1
                                  </button>
                                  <button
                                    onClick={() => inspectGraha(g.index, 1)}
                                    title={`${g.name} — Moon 2`}
                                    className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                                      isTrackedP1
                                        ? "bg-sky-300 text-[#070b14] border-sky-200 font-semibold"
                                        : "bg-white/5 border-white/10 text-sky-200/70 hover:bg-sky-400/20"
                                    }`}
                                  >
                                    ☽2
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-white/10 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[9.5px] uppercase tracking-wider text-teal-300/80 font-semibold">
                            28 Nakṣatras (884 Y)
                          </span>
                          <span className="text-[9px] text-teal-200/55 tabular-nums">
                            1,835 speed
                          </span>
                        </div>
                        <input
                          type="text"
                          value={nakSearch}
                          onChange={(e) => setNakSearch(e.target.value)}
                          placeholder="Filter name, # or V1–V15..."
                          className="w-full px-2.5 py-1.5 rounded-xl text-[10.5px] bg-[#04070f]/80 border border-white/15 text-[#f2ede4] placeholder:text-[#f2ede4]/35 focus:outline-none focus:border-teal-300/50"
                        />
                        <div className="max-h-52 overflow-y-auto pr-0.5 space-y-0.5 rounded-xl bg-[#04070f]/70 border border-white/10 p-1">
                          {filteredNakshatras.map((nak) => {
                            const isTracked = trackedNak?.index === nak.index;
                            const isTrackedP0 = isTracked && trackedPair === 0;
                            const isTrackedP1 = isTracked && trackedPair === 1;
                            const isMoon = activeNakHudIdx.moon === nak.index;
                            const isSun = activeNakHudIdx.sun === nak.index;
                            return (
                              <div
                                key={nak.index}
                                className={`w-full px-1.5 py-0.5 rounded-lg text-[10px] flex items-center justify-between gap-1 transition border ${
                                  isTracked
                                    ? "bg-teal-400/15 text-[#f2ede4] border-teal-300/45 font-medium"
                                    : isMoon
                                    ? "bg-sky-400/10 text-sky-100 border-sky-300/25"
                                    : isSun
                                    ? "bg-amber-400/10 text-amber-100 border-amber-300/25"
                                    : "text-[#f2ede4]/75 hover:bg-white/8 border-transparent"
                                }`}
                              >
                                <button
                                  onClick={() => inspectNakshatra(nak.index)}
                                  className="flex-1 min-w-0 py-0.5 flex items-center justify-between gap-1 text-left"
                                >
                                  <span className="truncate flex items-center gap-1">
                                    <span className="text-[9px] text-[#f2ede4]/35 w-3.5 text-right tabular-nums shrink-0">
                                      {nak.index + 1}
                                    </span>
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${TIER_META[nak.tier].dot} shrink-0`}
                                    />
                                    <span className="truncate">{nak.name}</span>
                                    {isMoon && <span className="text-sky-300 shrink-0">☽</span>}
                                    {isSun && <span className="text-amber-300 shrink-0">☀</span>}
                                  </span>
                                  <span className="text-[8.5px] text-[#f2ede4]/45 tabular-nums shrink-0">
                                    V{nak.lunarVithi}
                                  </span>
                                </button>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    onClick={() => inspectNakshatra(nak.index, 0)}
                                    title={`${nak.name} — Moon 1`}
                                    className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                                      isTrackedP0
                                        ? "bg-sky-300 text-[#070b14] border-sky-200 font-semibold"
                                        : "bg-white/5 border-white/10 text-sky-200/70 hover:bg-sky-400/20"
                                    }`}
                                  >
                                    ☽1
                                  </button>
                                  <button
                                    onClick={() => inspectNakshatra(nak.index, 1)}
                                    title={`${nak.name} — Moon 2`}
                                    className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                                      isTrackedP1
                                        ? "bg-sky-300 text-[#070b14] border-sky-200 font-semibold"
                                        : "bg-white/5 border-white/10 text-sky-200/70 hover:bg-sky-400/20"
                                    }`}
                                  >
                                    ☽2
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                          {filteredNakshatras.length === 0 && (
                            <p className="text-center text-[10px] text-[#f2ede4]/45 py-3">
                              No matching Nakṣatra
                            </p>
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  {/* TAB 3: RĀHU, KETU & ECLIPSES */}
                  {drawerTab === "eclipses" && (
                    <>
                      <div className="rounded-xl bg-[#04070f]/70 border border-white/10 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between text-[10.5px] tabular-nums">
                          <span className="text-sky-200 font-medium">
                            {pakshaDay} · Tithi {tithiUI}/30
                          </span>
                          <span className="font-mono text-[10px] text-sky-300">
                            {phaseKalasUI}/16 kalās
                          </span>
                        </div>
                        <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-0.5 h-2">
                          {Array.from({ length: 16 }, (_, i) => (
                            <div
                              key={i}
                              className={`rounded-[2px] transition-colors ${
                                i < phaseKalasUI ? "bg-sky-300/90" : "bg-white/10"
                              }`}
                            />
                          ))}
                        </div>
                        <p className="text-[9.5px] text-[#f2ede4]/50">
                          Dina-Rāhu covers {16 - phaseKalasUI}/16 kalās (1/16 remains lit at
                          Amāvasyā).
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          onClick={() => jumpToEclipse("lunar")}
                          title="Fast-forward the clock to the next natural 6-month lunar eclipse"
                          className="py-2 px-2 rounded-xl text-[10px] font-medium border border-violet-400/35 bg-violet-400/10 text-violet-100 hover:bg-violet-400/20 transition text-center tabular-nums"
                        >
                          <div>Lunar Eclipse</div>
                          <div className="text-[9px] text-violet-200/70 mt-0.5">
                            {eclipseUI.lunarActive
                              ? `${lunarEclipsePct}% now`
                              : `in ~${Math.round(eclipseUI.lunarDaysUntil)}d`}
                          </div>
                        </button>
                        <button
                          onClick={() => jumpToEclipse("solar")}
                          title="Fast-forward the clock to the next natural 6-month solar eclipse"
                          className="py-2 px-2 rounded-xl text-[10px] font-medium border border-amber-400/35 bg-amber-400/10 text-amber-100 hover:bg-amber-400/20 transition text-center tabular-nums"
                        >
                          <div>Solar Eclipse</div>
                          <div className="text-[9px] text-amber-200/70 mt-0.5">
                            {eclipseUI.solarActive
                              ? `${solarEclipsePct}% now`
                              : `in ~${Math.round(eclipseUI.solarDaysUntil)}d`}
                          </div>
                        </button>
                      </div>

                      <div className="space-y-0.5 rounded-xl bg-[#04070f]/70 border border-white/10 p-1">
                        {RAHU_KETU_LIST.map((def) => {
                          const isTracked = trackedRk?.rk === def.rk;
                          const isTrackedP0 = isTracked && trackedPair === 0;
                          const isTrackedP1 = isTracked && trackedPair === 1;
                          const activeBtnClass =
                            def.rk === "ketu"
                              ? "bg-amber-300 text-[#070b14] border-amber-200 font-semibold"
                              : def.rk === "parvaRahu"
                              ? "bg-violet-300 text-[#070b14] border-violet-200 font-semibold"
                              : "bg-sky-300 text-[#070b14] border-sky-200 font-semibold";
                          const idleBtnClass =
                            def.rk === "ketu"
                              ? "bg-white/5 border-white/10 text-amber-200/70 hover:bg-amber-400/20"
                              : def.rk === "parvaRahu"
                              ? "bg-white/5 border-white/10 text-violet-200/70 hover:bg-violet-400/20"
                              : "bg-white/5 border-white/10 text-sky-200/70 hover:bg-sky-400/20";
                          return (
                            <div
                              key={def.rk}
                              className={`w-full px-1.5 py-1 rounded-lg text-[10px] flex items-center justify-between gap-1 transition border ${
                                isTracked
                                  ? "bg-violet-400/15 text-[#f2ede4] border-violet-300/45 font-medium"
                                  : "text-[#f2ede4]/80 hover:bg-white/8 border-transparent"
                              }`}
                            >
                              <button
                                onClick={() => inspectRahuKetu(def.rk)}
                                className="flex-1 min-w-0 flex items-center justify-between gap-1 text-left"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  <span
                                    className={`w-2 h-2 rounded-full ${def.dotClass} shrink-0`}
                                  />
                                  <span className="truncate">{def.name}</span>
                                </span>
                                <span className="text-[8.5px] text-[#f2ede4]/45 tabular-nums shrink-0">
                                  {def.hostAltY}Y
                                </span>
                              </button>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  onClick={() => inspectRahuKetu(def.rk, 0)}
                                  title={`${def.name} — ${def.pairName} 1`}
                                  className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                                    isTrackedP0 ? activeBtnClass : idleBtnClass
                                  }`}
                                >
                                  {def.pairPrefix}1
                                </button>
                                <button
                                  onClick={() => inspectRahuKetu(def.rk, 1)}
                                  title={`${def.name} — ${def.pairName} 2`}
                                  className={`px-1 py-0.5 rounded text-[8.5px] font-medium border transition ${
                                    isTrackedP1 ? activeBtnClass : idleBtnClass
                                  }`}
                                >
                                  {def.pairPrefix}2
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="pt-2 border-t border-white/10 text-[9px] text-[#f2ede4]/45 leading-relaxed space-y-1">
                        <p>
                          <span className="text-[#f2ede4]/70 font-medium">
                            Strict Digambar Canon:
                          </span>{" "}
                          <em>Tiloyapaṇṇattī</em> 7, <em>Trilokasāra</em>,{" "}
                          <em>Harivaṁśapurāṇa</em> 6.
                        </p>
                        <p>
                          *Asterisked items use derived or placeholder values where exact figures
                          are lost or qualitative in surviving texts (Tārā/Graha speeds &amp; Graha
                          lanes, uniform 6-month Parva-Rāhu/Ketu speeds, and the steady display tier
                          between the two Rāhu bowls).
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom-Center VLC-Style Observatory Playback Dock */}
          <div className="absolute bottom-2.5 sm:bottom-3.5 left-1/2 -translate-x-1/2 z-20 w-[min(860px,calc(100vw-16px))] pointer-events-none flex flex-col items-center gap-2">
            {/* Popover: Seasons, Solar Vīthi, Tithi & Lunar Vīthi Scrubbers */}
            {calendarOpen && (
              <div className="pointer-events-auto w-full max-w-[520px] bg-[#070b14]/94 backdrop-blur-xl border border-[#e5be73]/28 rounded-2xl p-3 shadow-[0_16px_48px_rgba(0,0,0,0.75)] grid grid-cols-1 sm:grid-cols-2 gap-3 text-[10px] tabular-nums">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[#f2ede4]/85">
                    <span>Solar Day {yearDayUI}/366</span>
                    <span className="text-emerald-300">{seasonInfo.season.split(" ")[0]}</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={366}
                    step={1}
                    value={yearDayUI}
                    onChange={(e) => scrubYearDay(parseInt(e.target.value, 10))}
                    className={SLIDER_CLASS}
                  />
                  <div className="flex justify-between text-[#f2ede4]/70 pt-0.5">
                    <span>Solar Vīthi #{vithiUI}/184</span>
                    <span className="text-[#e5be73]/85">{seasonInfo.ayana}</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={184}
                    step={1}
                    value={vithiUI}
                    onChange={(e) => scrubVithi(parseInt(e.target.value, 10))}
                    className={SLIDER_CLASS}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-sky-200/85">
                    <span>Tithi {tithiUI}/30</span>
                    <span>
                      {pakshaDay} · {phaseKalasUI}/16
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={30}
                    step={1}
                    value={tithiUI}
                    onChange={(e) => scrubTithi(parseInt(e.target.value, 10))}
                    className={SLIDER_CLASS}
                  />
                  <div className="flex justify-between text-sky-200/70 pt-0.5">
                    <span>
                      Lunar Vīthi #{lunarVithiUI}/{MOON_VITHI_COUNT}
                    </span>
                    <span className="text-[#f2ede4]/50">27 21/67d</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={MOON_VITHI_COUNT}
                    step={1}
                    value={lunarVithiUI}
                    onChange={(e) => scrubLunarVithi(parseInt(e.target.value, 10))}
                    className={SLIDER_CLASS}
                  />
                </div>
              </div>
            )}

            {/* Dedicated 30-Phase Moon Player (shown inside Bharata: Moon Phases POV) */}
            {moonPhaseUi.active && (
              <div className="pointer-events-auto w-full max-w-[580px] bg-[#070b14]/92 backdrop-blur-xl border border-sky-300/30 rounded-2xl px-2.5 sm:px-3.5 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.7)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-[10.5px]">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <button
                    onClick={() => stepMoonPhase(-1)}
                    title="Previous exact Tithi · opposite Moon (←)"
                    className="w-7 h-7 rounded-xl bg-white/8 border border-white/15 text-[#f2ede4]/90 hover:bg-white/15 hover:text-white flex items-center justify-center transition shrink-0"
                  >
                    <IconChevronLeft />
                  </button>

                  <div className="min-w-0 flex-1 px-1">
                    <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                      <button
                        onClick={switchMoonPhaseTwin}
                        title={`Switch directly under Moon ${moonPhaseUi.activeMoon === 0 ? 2 : 1}`}
                        className="px-1.5 py-0.2 rounded-md text-[9.5px] font-semibold bg-sky-400/18 border border-sky-300/40 text-sky-200 hover:bg-sky-400/30 transition shrink-0"
                      >
                        ☽{moonPhaseUi.activeMoon + 1}
                      </button>
                      <span className="font-semibold text-[#f2ede4]">
                        Phase {tithiUI}/30
                      </span>
                      <span className="text-white/25">·</span>
                      <span className="text-sky-200/90 truncate">{pakshaDay}</span>
                      <span className="text-white/25">·</span>
                      <span className="text-[#e5be73]/90">{phaseKalasUI}/16 kalās</span>
                    </div>
                    <div className="text-[9.5px] text-[#f2ede4]/60 mt-0.5 flex items-center gap-2 truncate">
                      {moonPhaseUi.mode === "locked" ? (
                        <span className="truncate">
                          0° straight up ({zenithBelowYUI} Y below) · ← / → next moon · Scroll zoom
                        </span>
                      ) : (
                        <>
                          <span>Free-look</span>
                          <button
                            onClick={resumeMoonPhaseLock}
                            className="px-1.5 py-0.2 rounded-md text-[9px] font-medium bg-sky-400/18 border border-sky-300/40 text-sky-200 hover:bg-sky-400/30 transition"
                          >
                            Re-lock 0° under ☽{moonPhaseUi.activeMoon + 1}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => stepMoonPhase(1)}
                    title="Next exact Tithi · opposite Moon (→)"
                    className="w-7 h-7 rounded-xl bg-white/8 border border-white/15 text-[#f2ede4]/90 hover:bg-white/15 hover:text-white flex items-center justify-center transition shrink-0"
                  >
                    <IconChevronRight />
                  </button>
                </div>

                {/* Real 3D Rāhu visibility toggle (same opaque bowl blended to sky color vs. dark arista-mani bowl) */}
                {povRealSky && !fullBright && (
                  <div className="flex items-center gap-1.5 shrink-0 pl-2 sm:border-l border-white/12">
                    <span className="text-[9.5px] text-[#f2ede4]/55">Rāhu</span>
                    <div className="flex items-center rounded-lg bg-white/5 border border-white/12 p-0.5 text-[9.5px]">
                      <button
                        onClick={() => setShowRahuRealSky(false)}
                        title="Real-life view: Rāhu blends seamlessly with the live sky while occulting the 3D Moon"
                        className={`px-2 py-0.5 rounded-md transition ${
                          !showRahuRealSky
                            ? "bg-sky-400/22 text-sky-200 font-semibold"
                            : "text-[#f2ede4]/55 hover:text-[#f2ede4]"
                        }`}
                      >
                        Hidden
                      </button>
                      <button
                        onClick={() => setShowRahuRealSky(true)}
                        title="Show the actual dark 3D Dina-Rāhu bowl beneath the Moon"
                        className={`px-2 py-0.5 rounded-md transition ${
                          showRahuRealSky
                            ? "bg-violet-400/25 text-violet-200 font-semibold"
                            : "text-[#f2ede4]/55 hover:text-[#f2ede4]"
                        }`}
                      >
                        Visible
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dedicated Eclipse Player (shown inside Bharata: Solar / Lunar Eclipse POV) */}
            {eclipsePovUi.active && !moonPhaseUi.active && (
              <div
                className={`pointer-events-auto w-full max-w-[580px] bg-[#070b14]/92 backdrop-blur-xl border ${
                  isSolarEcPov ? "border-amber-300/35" : "border-violet-300/35"
                } rounded-2xl px-2.5 sm:px-3.5 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.7)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-[10.5px]`}
              >
                <div className="min-w-0 flex-1 px-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                    <button
                      onClick={switchEclipseTwin}
                      title={`Switch directly under ${isSolarEcPov ? "Sun" : "Moon"} ${
                        eclipsePovUi.activeTwin === 0 ? 2 : 1
                      }`}
                      className={`px-1.5 py-0.2 rounded-md text-[9.5px] font-semibold border transition shrink-0 ${
                        isSolarEcPov
                          ? "bg-amber-400/18 border-amber-300/40 text-amber-200 hover:bg-amber-400/30"
                          : "bg-violet-400/18 border-violet-300/40 text-violet-200 hover:bg-violet-400/30"
                      }`}
                    >
                      {ecPovIcon}
                      {eclipsePovUi.activeTwin + 1}
                    </button>
                    <span className="font-semibold text-[#f2ede4]">
                      {isSolarEcPov ? "Sūryagrahaṇa" : "Candragrahaṇa"}
                    </span>
                    <span className="text-white/25">·</span>
                    <span
                      className={`truncate font-medium ${
                        isSolarEcPov ? "text-amber-200/95" : "text-violet-200/95"
                      }`}
                    >
                      {ecPovStatusLabel}
                    </span>
                  </div>
                  <div className="text-[9.5px] text-[#f2ede4]/60 mt-0.5 flex items-center gap-2 truncate">
                    {eclipsePovUi.mode === "locked" ? (
                      <span className="truncate">
                        0° straight up ({zenithBelowYUI} Y below) ·{" "}
                        {isSolarEcPov ? "Ketu" : "Parva-Rāhu"} transit · Scroll zoom
                      </span>
                    ) : (
                      <>
                        <span>{playing ? "Free-look" : "Free-look · Paused"}</span>
                        <button
                          onClick={resumeEclipseLock}
                          className={`px-1.5 py-0.2 rounded-md text-[9px] font-medium border transition ${
                            isSolarEcPov
                              ? "bg-amber-400/18 border-amber-300/40 text-amber-200 hover:bg-amber-400/30"
                              : "bg-violet-400/18 border-violet-300/40 text-violet-200 hover:bg-violet-400/30"
                          }`}
                        >
                          Re-lock 0° under {ecPovIcon}
                          {eclipsePovUi.activeTwin + 1}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={replayEclipse}
                    title="Rewind just before first contact and replay transit"
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-[9.5px] font-medium bg-white/8 border border-white/15 text-[#f2ede4]/90 hover:bg-white/15 hover:text-white transition"
                  >
                    <IconReset className="w-3 h-3" />
                    <span>Replay</span>
                  </button>

                  {povRealSky && !fullBright && (
                    <div className="flex items-center gap-1.5 pl-2 border-l border-white/12">
                      <span className="text-[9.5px] text-[#f2ede4]/55">
                        {isSolarEcPov ? "Ketu" : "Rāhu"}
                      </span>
                      <div className="flex items-center rounded-lg bg-white/5 border border-white/12 p-0.5 text-[9.5px]">
                        <button
                          onClick={() => setShowRahuRealSky(false)}
                          title={`Real-life view: ${
                            isSolarEcPov ? "Ketu" : "Parva-Rāhu"
                          } blends with the live sky while occulting the ${
                            isSolarEcPov ? "Sun" : "Moon"
                          }`}
                          className={`px-2 py-0.5 rounded-md transition ${
                            !showRahuRealSky
                              ? "bg-sky-400/22 text-sky-200 font-semibold"
                              : "text-[#f2ede4]/55 hover:text-[#f2ede4]"
                          }`}
                        >
                          Hidden
                        </button>
                        <button
                          onClick={() => setShowRahuRealSky(true)}
                          title={`Show the actual dark 3D ${
                            isSolarEcPov ? "Ketu" : "Parva-Rāhu"
                          } bowl`}
                          className={`px-2 py-0.5 rounded-md transition ${
                            showRahuRealSky
                              ? isSolarEcPov
                                ? "bg-amber-400/25 text-amber-200 font-semibold"
                                : "bg-violet-400/25 text-violet-200 font-semibold"
                              : "text-[#f2ede4]/55 hover:text-[#f2ede4]"
                          }`}
                        >
                          Visible
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Main Dock Bar */}
            <div className="pointer-events-auto w-full bg-[#070b14]/84 backdrop-blur-xl border border-[#e5be73]/24 rounded-2xl px-3 sm:px-3.5 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.65)] space-y-1.5">
              <div className="flex items-center justify-between gap-1.5 sm:gap-2">
                {/* Left: Play/Pause + Speed Controls */}
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <button
                    onClick={togglePlay}
                    title={playing ? "Pause (Space)" : "Play (Space)"}
                    className="w-7 h-7 rounded-full bg-[#e5be73] text-[#070b14] flex items-center justify-center hover:bg-[#efd193] transition shadow-md shadow-[#e5be73]/20 shrink-0"
                  >
                    {playing ? <IconPause /> : <IconPlay />}
                  </button>

                  {/* Inline speed chips on lg+ */}
                  <div className="hidden lg:flex items-center gap-0.5">
                    {SPEED_OPTIONS.map((sp) => (
                      <button
                        key={sp}
                        onClick={() => selectSpeed(sp)}
                        title={sp === REALTIME_SPEED ? "Real-time (1s = 1s)" : undefined}
                        className={`px-1.5 py-0.5 rounded-md text-[10px] tabular-nums transition ${
                          speed === sp
                            ? "bg-[#e5be73]/20 text-[#e5be73] border border-[#e5be73]/45 font-semibold"
                            : "text-[#f2ede4]/60 hover:bg-white/8 hover:text-[#f2ede4] border border-transparent"
                        }`}
                      >
                        {formatSpeed(sp)}
                      </button>
                    ))}
                  </div>

                  {/* Compact speed popover on smaller screens (3 even rows of 4 for 12 presets) */}
                  <div className="relative lg:hidden">
                    <button
                      onClick={() => {
                        const next = !speedMenuOpen;
                        closeAllPopovers();
                        setSpeedMenuOpen(next);
                      }}
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium tabular-nums border transition ${
                        speedMenuOpen
                          ? "bg-[#e5be73]/20 border-[#e5be73]/45 text-[#e5be73]"
                          : "bg-white/5 border-white/12 text-[#f2ede4]/85 hover:bg-white/10"
                      }`}
                    >
                      <span>{formatSpeed(speed)}</span>
                      <IconChevron up={!speedMenuOpen} className="w-2.5 h-2.5 opacity-70" />
                    </button>
                    {speedMenuOpen && (
                      <div className="absolute left-0 bottom-full mb-2 z-40 grid grid-cols-4 gap-1 w-64 bg-[#070b14]/95 backdrop-blur-xl border border-[#e5be73]/28 rounded-xl p-1.5 shadow-2xl">
                        {SPEED_OPTIONS.map((sp) => (
                          <button
                            key={sp}
                            onClick={() => selectSpeed(sp)}
                            title={sp === REALTIME_SPEED ? "Real-time (1s = 1s)" : undefined}
                            className={`py-1 rounded-lg text-[9.5px] tabular-nums transition ${
                              speed === sp
                                ? "bg-[#e5be73] text-[#070b14] font-semibold"
                                : "text-[#f2ede4]/80 hover:bg-white/10"
                            }`}
                          >
                            {formatSpeed(sp)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: 2-Day/1-Year Switcher, Year Sim, Scale, Vīthis & Tithi */}
                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                  {/* Timeline mode segmented control */}
                  <div className="flex items-center rounded-lg bg-white/5 border border-white/12 p-0.5 text-[9.5px]">
                    <button
                      onClick={() => setTimelineMode("2day")}
                      className={`px-1.5 py-0.5 rounded-md transition ${
                        timelineMode === "2day"
                          ? "bg-[#e5be73]/20 text-[#e5be73] font-semibold"
                          : "text-[#f2ede4]/55 hover:text-[#f2ede4]"
                      }`}
                    >
                      2-Day
                    </button>
                    <button
                      onClick={() => setTimelineMode("year")}
                      className={`px-1.5 py-0.5 rounded-md transition ${
                        timelineMode === "year"
                          ? "bg-[#e5be73]/20 text-[#e5be73] font-semibold"
                          : "text-[#f2ede4]/55 hover:text-[#f2ede4]"
                      }`}
                    >
                      1-Year
                    </button>
                  </div>

                  <button
                    onClick={toggleYearSim}
                    title="Accelerate solar & lunar Vīthi sweep across the 366-day year"
                    className={`px-1.5 sm:px-2 py-1 rounded-lg text-[9.5px] sm:text-[10px] font-medium border transition ${
                      yearSim
                        ? "bg-emerald-400/20 text-emerald-200 border-emerald-400/50 font-semibold"
                        : "bg-white/5 border-white/12 text-[#f2ede4]/75 hover:bg-white/10"
                    }`}
                  >
                    <span className="hidden sm:inline">{yearSim ? "Year On" : "Year Sim"}</span>
                    <span className="sm:hidden">{yearSim ? "366●" : "366d"}</span>
                  </button>

                  <button
                    onClick={toggleTrueDisc}
                    title="Toggle between Auto Visible (7:6) and True 1:1 disc radii"
                    className={`px-1.5 sm:px-2 py-1 rounded-lg text-[9.5px] sm:text-[10px] font-medium border transition ${
                      trueDiscScale
                        ? "bg-[#e5be73]/20 text-[#e5be73] border-[#e5be73]/45 font-semibold"
                        : "bg-white/5 border-white/12 text-[#f2ede4]/75 hover:bg-white/10"
                    }`}
                  >
                    {trueDiscScale ? "1:1" : "Auto"}
                  </button>

                  <button
                    onClick={() => {
                      const next = !calendarOpen;
                      closeAllPopovers();
                      setCalendarOpen(next);
                    }}
                    title="Adjust Solar Day, Solar Vīthi, Tithi & Lunar Vīthi"
                    className={`flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg text-[9.5px] sm:text-[10px] font-medium border transition ${
                      calendarOpen
                        ? "bg-[#e5be73]/20 border-[#e5be73]/45 text-[#e5be73]"
                        : "bg-white/5 border-white/12 text-[#f2ede4]/75 hover:bg-white/10"
                    }`}
                  >
                    <IconSliders className="w-3 h-3" />
                    <span className="hidden md:inline">Vīthis &amp; Tithi</span>
                  </button>
                </div>
              </div>

              {/* Timeline Scrubber: 2-Day (48h) or 1-Year (366d) */}
              {timelineMode === "2day" ? (
                <div className="flex items-center gap-2.5">
                  <span className="text-[9.5px] font-mono text-[#e5be73]/80 w-9 sm:w-10 tabular-nums shrink-0">
                    {simHourUI.toFixed(1)}h
                  </span>
                  <div className="flex-1 flex flex-col">
                    <input
                      type="range"
                      min={0}
                      max={48}
                      step={0.1}
                      value={simHourUI}
                      onChange={(e) => scrubHour(parseFloat(e.target.value))}
                      className={SLIDER_CLASS}
                    />
                    <div className="flex justify-between text-[8px] sm:text-[8.5px] text-[#f2ede4]/40 leading-none mt-1 tabular-nums">
                      <span>0h</span>
                      <span>12h ☀1</span>
                      <span>24h</span>
                      <span>36h ☀2</span>
                      <span>48h</span>
                    </div>
                  </div>
                  <span className="text-[9.5px] font-mono text-[#f2ede4]/50 w-8 sm:w-10 text-right tabular-nums shrink-0">
                    48h
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2.5">
                  <span className="text-[9.5px] font-mono text-[#e5be73]/80 w-12 sm:w-14 tabular-nums shrink-0">
                    Day {yearDayUI}
                  </span>
                  <div className="flex-1 flex flex-col">
                    <div className="relative flex items-center">
                      {/* Day 184 Uttarayana turn marker */}
                      <div
                        className="absolute top-1/2 -translate-y-1/2 w-px h-2.5 bg-emerald-300/60 pointer-events-none"
                        style={{ left: "50%" }}
                      />
                      <input
                        type="range"
                        min={1}
                        max={366}
                        step={1}
                        value={yearDayUI}
                        onChange={(e) => scrubYearDay(parseInt(e.target.value, 10))}
                        className={SLIDER_CLASS}
                      />
                    </div>
                    <div className="grid grid-cols-6 text-center text-[7.5px] sm:text-[8.5px] text-[#f2ede4]/40 leading-none mt-1">
                      {RITU_TICKS.map((r, i) => (
                        <span
                          key={r}
                          className={`truncate ${i === 3 ? "text-emerald-300/65" : ""}`}
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                  </div>
                  <span className="text-[9.5px] font-mono text-[#f2ede4]/50 w-8 sm:w-10 text-right tabular-nums shrink-0">
                    366
                  </span>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}