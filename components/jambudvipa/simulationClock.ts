import * as THREE from "three";
import {
  ECLIPSE_CYCLE_TITHIS,
  KETU_TRUE_R,
  MOON_TO_SUN_RATIO,
  MOON_TRUE_R,
  MOON_VITHI_COUNT,
  MOON_Y,
  NAKSHATRA_DATA,
  NAKSHATRA_Y,
  RAHU_KETU_THICKNESS_RATIO,
  RAHU_TRUE_R,
  SIDEREAL_MONTH_DAYS,
  SUN_AUTO_MAX_R,
  SUN_AUTO_MIN_R,
  SUN_TRUE_R,
  SUN_Y,
  TITHIS_PER_SOLAR_DAY,
  TOTAL_GAGANA_KHANDAS,
  VITHI_INNER_R,
  VITHI_OUTER_R,
} from "./constants";
import type {
  EclipseState,
  LunarKinematics,
  LunarPhaseInfo,
  MoonPair,
  NakshatraDef,
  RahuKetuKind,
  RahuKetuPlacement,
  SolarKinematics,
} from "./types";

const GRAHA_MID_RING_R = (VITHI_INNER_R + VITHI_OUTER_R) * 0.5;
const INV_SQRT2 = Math.SQRT1_2;
const TWO_PI = Math.PI * 2;

export function wrapAngle2Pi(a: number): number {
  return ((a % TWO_PI) + TWO_PI) % TWO_PI;
}

export function wrapAngleSigned(a: number): number {
  return ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

function wrapSignedPeriod(val: number, period: number): number {
  const half = period * 0.5;
  return ((((val + half) % period) + period) % period) - half;
}

// Shared Auto-Visible Sun radius scale.
// In ground Real Sky POV, drops the 0.022 BU close-up floor down to SUN_TRUE_R so the Sun (~0.53 deg)
// and Moon (~0.61 deg) stay at real-life apparent angular size instead of ballooning overhead.
export function computeSunAutoScale(dist: number, groundRealSky = false): number {
  const minR = groundRealSky ? SUN_TRUE_R : SUN_AUTO_MIN_R;
  return THREE.MathUtils.clamp(dist * 0.0046, minR, SUN_AUTO_MAX_R);
}

// Solar Vithi #1 -> #184 exact center radii:
// Vithi #1 inner edge = 49,820 Y (180 Y inside Jambudvipa) -> center = 49,820 + 24/61 Y
// Vithi #184 outer edge = 50,330 48/61 Y (330 48/61 Y in Lavana) -> center = 50,330 + 24/61 Y
export function solarVithiToRadius(vithi: number): number {
  const t = (Math.max(1, Math.min(184, vithi)) - 1) / 183;
  const innerCenter = VITHI_INNER_R + SUN_TRUE_R;
  const outerCenter = VITHI_OUTER_R - SUN_TRUE_R;
  return innerCenter + (outerCenter - innerCenter) * t;
}

// Lunar Vithi #1 -> #15 exact center radii inside the same 510 48/61 Y Cara-Ksetra:
export function lunarVithiToRadius(vithi: number): number {
  const t = (Math.max(1, Math.min(MOON_VITHI_COUNT, vithi)) - 1) / (MOON_VITHI_COUNT - 1);
  const innerCenter = VITHI_INNER_R + MOON_TRUE_R;
  const outerCenter = VITHI_OUTER_R - MOON_TRUE_R;
  return innerCenter + (outerCenter - innerCenter) * t;
}

// Shared altitude helper for Stage 3C Grahas (888-900 Y):
// Stays pinned strictly at exact canonical altY/1000 in True 1:1 and close-up Auto inspection;
// lifts smoothly above scaled Nakshatras when zoomed out.
export function computeGrahaBaseY(
  altY: number,
  camX: number,
  camY: number,
  camZ: number,
  trueDiscScale: boolean
): number {
  const yBU = altY / 1000;
  if (trueDiscScale) return yBU;
  const camR = Math.hypot(camX, camZ);
  const ringDist = Math.hypot(camR - GRAHA_MID_RING_R, camY - yBU);
  const farLift = THREE.MathUtils.smoothstep(ringDist, 2.5, 14.0);
  if (farLift <= 0.0001) return yBU;

  const ringSunAuto = THREE.MathUtils.clamp(ringDist * 0.0046, SUN_AUTO_MIN_R, SUN_AUTO_MAX_R);
  const ringMoonAuto = ringSunAuto * MOON_TO_SUN_RATIO;
  const ringMoonBaseY = Math.max(MOON_Y, SUN_Y + ringSunAuto * 0.59 + 0.04 + ringSunAuto * 0.12);
  const ringMoonSpireTop = ringMoonBaseY + ringMoonAuto * 1.59;
  const nakLiftedY = Math.max(NAKSHATRA_Y, ringMoonSpireTop + 0.025);
  const tierOffset = (altY - 884) * 0.006;
  const liftedY = nakLiftedY + 0.03 + tierOffset;
  return THREE.MathUtils.lerp(yBU, liftedY, farLift);
}

// Canonical Solar Atapa-Ksetra chord radius on r = 50 BU circle:
export function solarVithiToAtapaRadius(vithi: number): number {
  const t = (Math.max(1, Math.min(184, vithi)) - 1) / 183;
  const halfArcRad = THREE.MathUtils.degToRad(54 - 18 * t);
  return 100.0 * Math.sin(halfArcRad * 0.5);
}

// 366-Day Saura Varsa: Day 1 = Vithi #1 (Daksinayana start) -> Day 184 = Vithi #184 (Uttarayana start)
export function yearDayToSolarVithi(yearDay: number): number {
  const d = (((yearDay - 1) % 366) + 366) % 366;
  return d <= 183 ? 1 + d : 1 + (366 - d);
}

// Continuous 15-Vithi lunar oscillation over 1 canonical Naksatra-masa (1830 / 67 = 27 21/67 solar days)
export function dayToLunarVithi(dayProgress: number): number {
  const p =
    (((dayProgress % SIDEREAL_MONTH_DAYS) + SIDEREAL_MONTH_DAYS) % SIDEREAL_MONTH_DAYS) /
    SIDEREAL_MONTH_DAYS;
  const tri = p < 0.5 ? p * 2 : (1 - p) * 2;
  return 1 + tri * (MOON_VITHI_COUNT - 1);
}

// Map unwrapped Tithi [0, 60) cleanly to display integer 1..30 (15 = Purnima, 30 = Amavasya)
export function tithiToDisplayNumber(unwrappedTithi: number): number {
  const m = ((unwrappedTithi % 30) + 30) % 30;
  const r = Math.round(m);
  return r === 0 ? 30 : r;
}

export function tithiToPhaseInfo(displayTithi: number): {
  label: string;
  paksa: "Śukla" | "Kṛṣṇa";
  separationDeg: number;
} {
  const t = Math.max(1, Math.min(30, Math.round(displayTithi)));
  const rawLagDeg = (t / 30) * 180;
  const separationDeg = Math.round(Math.min(rawLagDeg, 180 - rawLagDeg));

  if (t === 15) return { label: "Pūrṇimā", paksa: "Śukla", separationDeg };
  if (t === 30) return { label: "Amāvasyā", paksa: "Kṛṣṇa", separationDeg };
  if (t < 15) return { label: "Śukla Pakṣa", paksa: "Śukla", separationDeg };
  return { label: "Kṛṣṇa Pakṣa", paksa: "Kṛṣṇa", separationDeg };
}

// 18 Muhurtas day on Vithi #1 -> 12 Muhurtas day on Vithi #184
export function vithiToMuhurtas(vithi: number): { day: number; night: number } {
  const t = (Math.max(1, Math.min(184, vithi)) - 1) / 183;
  const day = 18 - 6 * t;
  return { day, night: 30 - day };
}

// Exact Digambar 6 Rtus (61 solar days each x 6 = 366 days; Tiloyapannatti 7 / Trilokasara)
export function getYearSeasonInfo(yearDay: number): { ayana: string; season: string } {
  const d = (((yearDay - 1) % 366) + 366) % 366;
  const ayana = d < 183 ? "Dakṣiṇāyana" : "Uttarāyaṇa";

  let season = "Varṣā (Monsoon)";
  if (d < 61) season = "Varṣā (Monsoon)";
  else if (d < 122) season = "Śarad (Autumn)";
  else if (d < 183) season = "Hemanta (Pre-Winter)";
  else if (d < 244) season = "Śiśira (Winter)";
  else if (d < 305) season = "Vasanta (Spring)";
  else season = "Grīṣma (Summer)";

  return { ayana, season };
}

export function formatBharataClock(
  simHour48: number,
  vithi: number
): {
  dayNum: 1 | 2;
  clockStr: string;
  phase: string;
  overheadSun: string;
} {
  const h48 = ((simHour48 % 48) + 48) % 48;
  const totalMins48 = Math.round(h48 * 60) % 2880;
  const dayNum: 1 | 2 = totalMins48 < 1440 ? 1 : 2;
  const totalMins24 = totalMins48 % 1440;
  const hh = Math.floor(totalMins24 / 60);
  const mm = totalMins24 % 60;
  const h24 = h48 % 24;
  const clockStr = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;

  const { day } = vithiToMuhurtas(vithi);
  const halfDayHours = (day / 30) * 12;
  const sunriseH = 12 - halfDayHours;
  const sunsetH = 12 + halfDayHours;

  let phase = "Night";
  if (h24 >= sunriseH - 0.8 && h24 < sunriseH + 1.2) phase = "Sunrise (Dawn)";
  else if (h24 >= sunriseH + 1.2 && h24 < 10.5) phase = "Morning";
  else if (h24 >= 10.5 && h24 < 13.5) phase = "Midday (Noon)";
  else if (h24 >= 13.5 && h24 < sunsetH - 1.2) phase = "Afternoon";
  else if (h24 >= sunsetH - 1.2 && h24 < sunsetH + 0.8) phase = "Sunset (Dusk)";

  const overheadSun =
    h24 >= sunriseH && h24 <= sunsetH
      ? dayNum === 1
        ? "Sun 1 illuminating Bharata"
        : "Sun 2 illuminating Bharata"
      : "Suns illuminating East & West Videha";

  return { dayNum, clockStr, phase, overheadSun };
}

// Compute exact clockwise (pradaksina) 1:1 3D coordinates of Sun 1 & Sun 2
export function computeSolarKinematics(
  simHour48: number,
  vithi: number,
  out: SolarKinematics
): SolarKinematics {
  const sun1Angle = (simHour48 / 48) * TWO_PI;
  const sun2Angle = sun1Angle + Math.PI;
  const solarR = solarVithiToRadius(vithi);
  const atapaR = solarVithiToAtapaRadius(vithi);

  out.sun1Angle = sun1Angle;
  out.sun2Angle = sun2Angle;
  out.solarR = solarR;
  out.atapaR = atapaR;
  out.sun1Pos.set(solarR * Math.cos(sun1Angle), SUN_Y, solarR * Math.sin(sun1Angle));
  out.sun2Pos.set(solarR * Math.cos(sun2Angle), SUN_Y, solarR * Math.sin(sun2Angle));
  return out;
}

// Compute exact clockwise 1:1 3D coordinates of Moon 1 & Moon 2 at 880 Y (0.880 BU)
export function computeLunarKinematics(
  sun1Angle: number,
  unwrappedTithi: number,
  lunarVithi: number,
  out: LunarKinematics
): LunarKinematics {
  const lunarLag = (unwrappedTithi / 30) * Math.PI;
  const moon1Angle = sun1Angle - lunarLag;
  const moon2Angle = moon1Angle + Math.PI;
  const lunarR = lunarVithiToRadius(lunarVithi);

  out.lunarLag = lunarLag;
  out.moon1Angle = moon1Angle;
  out.moon2Angle = moon2Angle;
  out.lunarR = lunarR;
  out.moon1Pos.set(lunarR * Math.cos(moon1Angle), MOON_Y, lunarR * Math.sin(moon1Angle));
  out.moon2Pos.set(lunarR * Math.cos(moon2Angle), MOON_Y, lunarR * Math.sin(moon2Angle));
  return out;
}

// Shortest angular separation in degrees to the nearest Sun (2 Suns 180 deg apart -> 0..90 deg)
export function tithiToSeparationDeg(unwrappedTithi: number): number {
  const m = ((unwrappedTithi % 30) + 30) % 30;
  const rawLagDeg = (m / 30) * 180;
  return Math.min(rawLagDeg, 180 - rawLagDeg);
}

// Report which Moon is currently inside the +-45 deg illumination sector centered on Bharata (+Z = PI/2)
export function formatBharataMoon(
  sun1Angle: number,
  unwrappedTithi: number,
  showMoons: boolean
): string {
  if (!showMoons) return "Moons hidden";
  const lunarLag = (unwrappedTithi / 30) * Math.PI;
  const m1 = sun1Angle - lunarLag;
  const m2 = m1 + Math.PI;
  const bharataAngle = Math.PI * 0.5;
  if (Math.abs(wrapAngleSigned(m1 - bharataAngle)) <= Math.PI * 0.25) return "Moon 1 over Bharata";
  if (Math.abs(wrapAngleSigned(m2 - bharataAngle)) <= Math.PI * 0.25) return "Moon 2 over Bharata";
  return "Moons over East & West Videha";
}

// Resolve which of the 28 canonical Naksatras a body occupies given (nakBaseAngle - bodyAngle) mod PI.
export function getNakshatraForBody(nakBaseAngle: number, bodyAngle: number): NakshatraDef {
  const diff = (((nakBaseAngle - bodyAngle) % Math.PI) + Math.PI) % Math.PI;
  const khanda = (diff / Math.PI) * TOTAL_GAGANA_KHANDAS;
  for (let i = 0; i < NAKSHATRA_DATA.length; i++) {
    if (khanda < NAKSHATRA_DATA[i].endKhanda) return NAKSHATRA_DATA[i];
  }
  return NAKSHATRA_DATA[0];
}

// =============================================================================
// STAGE 4: DINA-RAHU (16 KALAS) & CONTINUOUS ORBITAL PARVA-RAHU / KETU
// =============================================================================

// true  = SE entry in Krsna, smooth 180 deg glide to NW exit in Sukla (opposite-side crescents)
// false = strict single-side SE (Agneya) entry & exit (no rim swing)
const DINA_RAHU_NW_FLIP = true;

// Exact Digambar 16-kala lunar phase (TP 7; TS 340-342):
// Purnima (15) -> 0 covered (16/16 lit) | Amavasya (0/30) -> 15 covered (1/16 lit crescent remains).
export function computeLunarPhaseInfo(unwrappedTithi: number): LunarPhaseInfo {
  const m = ((unwrappedTithi % 30) + 30) % 30;
  const coveredKalas = Math.abs(15 - m);
  const visibleKalas = 16 - coveredKalas;
  const displayTithi = tithiToDisplayNumber(unwrappedTithi);
  const info = tithiToPhaseInfo(displayTithi);
  return {
    displayTithi,
    coveredKalas,
    visibleKalas,
    displayVisibleKalas: Math.max(1, Math.min(16, Math.round(visibleKalas))),
    paksa: info.paksa,
    label: info.label,
  };
}

// Exact fraction of host circle area occulted by a slightly larger disc (rOcc >= rHost) at center distance d
function circleOverlapFraction(rHost: number, rOcc: number, d: number): number {
  if (d >= rHost + rOcc) return 0;
  if (d <= Math.abs(rOcc - rHost)) return 1;
  const r1Sq = rHost * rHost;
  const r2Sq = rOcc * rOcc;
  const dSq = d * d;
  const a1 = r1Sq * Math.acos(THREE.MathUtils.clamp((dSq + r1Sq - r2Sq) / (2 * d * rHost), -1, 1));
  const a2 = r2Sq * Math.acos(THREE.MathUtils.clamp((dSq + r2Sq - r1Sq) / (2 * d * rOcc), -1, 1));
  const k = Math.max(
    0,
    (-d + rHost + rOcc) * (d + rHost - rOcc) * (d - rHost + rOcc) * (d + rHost + rOcc)
  );
  return THREE.MathUtils.clamp((a1 + a2 - 0.5 * Math.sqrt(k)) / (Math.PI * r1Sq), 0, 1);
}

// Purely derived from the actual continuous orbital angles of Parva-Rahu and Ketu (no separate eclipse timer).
// Optional host-radius overrides keep ground Real Sky coverage & sky darkening locked to the actual rendered disc size.
export function computeEclipseState(
  parvaRahuLeadRad: number,
  ketuLeadRad: number,
  lunarR: number,
  solarR: number,
  trueDiscScale: boolean,
  sunHostROverride?: number,
  moonHostROverride?: number
): EclipseState {
  const lHostR =
    moonHostROverride ?? (trueDiscScale ? MOON_TRUE_R : SUN_AUTO_MIN_R * MOON_TO_SUN_RATIO);
  const lOccR = lHostR * (RAHU_TRUE_R / MOON_TRUE_R);
  const lAng = Math.abs(wrapSignedPeriod(parvaRahuLeadRad, Math.PI));
  const lunarCover = circleOverlapFraction(lHostR, lOccR, lAng * lunarR);

  const sHostR = sunHostROverride ?? (trueDiscScale ? SUN_TRUE_R : SUN_AUTO_MIN_R);
  const sOccR = sHostR * (KETU_TRUE_R / SUN_TRUE_R);
  const sAng = Math.abs(wrapSignedPeriod(ketuLeadRad, Math.PI));
  const solarCover = circleOverlapFraction(sHostR, sOccR, sAng * solarR);

  // Parva-Rahu advances +PI per 180 Tithis; Ketu recedes -PI per 180 Tithis
  const lMod = ((parvaRahuLeadRad % Math.PI) + Math.PI) % Math.PI;
  const lRemRad = (Math.PI - lMod) % Math.PI;
  const sRemRad = ((ketuLeadRad % Math.PI) + Math.PI) % Math.PI;

  const tithisPerRad = ECLIPSE_CYCLE_TITHIS / Math.PI;
  return {
    lunarCover,
    solarCover,
    // Threshold >= 0.005 aligns with Math.round(cover * 100) >= 1 so active badges never show 0%
    lunarActive: lunarCover >= 0.005,
    solarActive: solarCover >= 0.005,
    lunarDaysUntil: (lRemRad * tithisPerRad) / TITHIS_PER_SOLAR_DAY,
    solarDaysUntil: (sRemRad * tithisPerRad) / TITHIS_PER_SOLAR_DAY,
  };
}

// Single source of truth for Rahu & Ketu 3D position, scale, and render-safe vertical gap.
// Shared identically by rahuKetuSystem.ts and cameraController.ts (zero tracking/scale drift).
export function computeRahuKetuPlacement(
  rk: RahuKetuKind,
  pair: MoonPair,
  kin: SolarKinematics,
  lunarKin: LunarKinematics,
  unwrappedTithi: number,
  parvaRahuLeadRad: number,
  ketuLeadRad: number,
  camX: number,
  camY: number,
  camZ: number,
  trueDiscScale: boolean,
  out: RahuKetuPlacement,
  groundRealSky = false
): RahuKetuPlacement {
  if (rk === "dinaRahu") {
    const hostPos = pair === 0 ? lunarKin.moon1Pos : lunarKin.moon2Pos;
    const hostAngle = pair === 0 ? lunarKin.moon1Angle : lunarKin.moon2Angle;
    const dist = Math.hypot(camX - hostPos.x, camY - hostPos.y, camZ - hostPos.z);
    const sunAutoScale = computeSunAutoScale(dist, groundRealSky);
    const hostScale = trueDiscScale ? MOON_TRUE_R : sunAutoScale * MOON_TO_SUN_RATIO;
    const sunSpireTop = SUN_Y + sunAutoScale * 0.59;
    const hostBottomY = trueDiscScale
      ? MOON_Y
      : Math.max(MOON_Y, sunSpireTop + 0.04 + sunAutoScale * 0.12);
    const scale = hostScale * (RAHU_TRUE_R / MOON_TRUE_R);

    // Canonical clearance is 4 pramanangulas (~5.21e-9 BU); use a tiny non-z-fighting render gap in 3D
    const gap = trueDiscScale ? 0.000012 : Math.max(0.00004, hostScale * 0.012);
    const thick = scale * RAHU_KETU_THICKNESS_RATIO;

    const m = ((unwrappedTithi % 30) + 30) % 30;
    const phase = computeLunarPhaseInfo(unwrappedTithi);
    const coveredFrac = phase.coveredKalas / 16;

    // Align Agneya (SE) entry axis to the Moon's local orbital frame (outward + trailing):
    // matches exact compass SE (+X, +Z) over Bharata Ksetra (+Z, angle = PI/2) while keeping
    // Dina-Rahu steady relative to the Moon around the entire orbit instead of swinging 360 deg.
    const rHx = Math.cos(hostAngle);
    const rHz = Math.sin(hostAngle);
    const tHx = -Math.sin(hostAngle);
    const tHz = Math.cos(hostAngle);
    const seX = (rHx - tHx) * INV_SQRT2;
    const seZ = (rHz - tHz) * INV_SQRT2;
    const swX = -seZ;
    const swZ = seX;

    let theta = 0; // 0 = SE (Agneya, 7:30), Math.PI = NW (Vayavya, 1:30)
    let clearExtra =
      (1.0 - THREE.MathUtils.smoothstep(phase.coveredKalas, 0.0, 0.35)) * hostScale * 0.18;

    if (DINA_RAHU_NW_FLIP) {
      if (m < 0.5) {
        // Right after exact Amavasya (m = 0, SE, 1/16 sliver preserved), glide smoothly to NW (1:30)
        const uAma = THREE.MathUtils.smoothstep(m, 0.0, 0.5);
        theta = Math.PI * uAma;
      } else if (m < 14.35) {
        // Sukla Paksa: slide out NW (1:30)
        theta = Math.PI;
      } else if (m < 15.0) {
        // Approaching Purnima: swing smoothly 180 deg around the outer rim back to SE (7:30)
        const uPur = THREE.MathUtils.smoothstep(m, 14.35, 15.0);
        theta = Math.PI * (1.0 - uPur);
      } else {
        // Purnima (15.0) -> Krsna Paksa -> Amavasya (30.0): enter smoothly from SE (7:30)
        theta = 0;
      }

      // Keep Dina-Rahu cleanly detached from the Moon's edge throughout the Purnima rim swing
      const swingDetach =
        THREE.MathUtils.smoothstep(m, 14.1, 14.35) *
        (1.0 - THREE.MathUtils.smoothstep(m, 15.0, 15.25));
      clearExtra = Math.max(
        clearExtra,
        swingDetach * (coveredFrac * 2 * hostScale + hostScale * 0.18)
      );
    }

    const d = hostScale + scale - coveredFrac * (2 * hostScale) + clearExtra;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    out.x = hostPos.x + (seX * cosT + swX * sinT) * d;
    out.z = hostPos.z + (seZ * cosT + swZ * sinT) * d;
    out.topY = hostBottomY - gap;
    out.centerY = out.topY - thick * 0.5;
    out.scale = scale;
    out.hostAngle = hostAngle;
    out.cover = coveredFrac;
    return out;
  }

  // Parva-Rahu & Ketu: continuous circular orbits around Meru on the Moon's / Sun's active Vithi radius
  const isKetu = rk === "ketu";
  const orbitR = isKetu ? kin.solarR : lunarKin.lunarR;
  const selfAngle =
    (isKetu ? kin.sun1Angle + ketuLeadRad : lunarKin.moon1Angle + parvaRahuLeadRad) +
    pair * Math.PI;
  const selfX = orbitR * Math.cos(selfAngle);
  const selfZ = orbitR * Math.sin(selfAngle);
  const baseAlt = isKetu ? SUN_Y : MOON_Y;

  const dist = Math.hypot(camX - selfX, camY - baseAlt, camZ - selfZ);
  const sunAutoScale = computeSunAutoScale(dist, groundRealSky);

  let hostScale: number;
  let hostBottomY: number;
  let scale: number;

  if (isKetu) {
    hostScale = trueDiscScale ? SUN_TRUE_R : sunAutoScale;
    const closeMask = 1.0 - THREE.MathUtils.smoothstep(sunAutoScale, 0.022, 0.055);
    const yOffset = trueDiscScale ? hostScale : hostScale * closeMask;
    hostBottomY = SUN_Y + yOffset - hostScale;
    scale = hostScale * (KETU_TRUE_R / SUN_TRUE_R);
  } else {
    hostScale = trueDiscScale ? MOON_TRUE_R : sunAutoScale * MOON_TO_SUN_RATIO;
    const sunSpireTop = SUN_Y + sunAutoScale * 0.59;
    hostBottomY = trueDiscScale
      ? MOON_Y
      : Math.max(MOON_Y, sunSpireTop + 0.04 + sunAutoScale * 0.12);
    scale = hostScale * (RAHU_TRUE_R / MOON_TRUE_R);
  }

  const gap = trueDiscScale ? 0.000012 : Math.max(0.00004, hostScale * 0.012);
  const thick = scale * RAHU_KETU_THICKNESS_RATIO;
  const tierGap = trueDiscScale ? 0.000014 : Math.max(0.00006, hostScale * 0.018);

  const relAng = Math.abs(wrapSignedPeriod(isKetu ? ketuLeadRad : parvaRahuLeadRad, Math.PI));

  out.x = selfX;
  out.z = selfZ;
  // Hold Parva-Rahu on one steady flat tier just below Dina-Rahu's bottom so the two solid bowls
  // glide cleanly with zero vertical bobbing or clipping during eclipses. Ketu sits directly below Surya.
  out.topY = isKetu ? hostBottomY - gap : hostBottomY - gap - thick - tierGap;
  out.centerY = out.topY - thick * 0.5;
  out.scale = scale;
  out.hostAngle = selfAngle;
  out.cover = circleOverlapFraction(hostScale, scale, relAng * orbitR);
  return out;
}