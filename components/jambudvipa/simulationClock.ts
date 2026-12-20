import * as THREE from "three";
import {
  MOON_TO_SUN_RATIO,
  MOON_TRUE_R,
  MOON_VITHI_COUNT,
  MOON_Y,
  NAKSHATRA_DATA,
  NAKSHATRA_Y,
  SIDEREAL_MONTH_DAYS,
  SUN_AUTO_MAX_R,
  SUN_AUTO_MIN_R,
  SUN_TRUE_R,
  SUN_Y,
  TOTAL_GAGANA_KHANDAS,
  VITHI_INNER_R,
  VITHI_OUTER_R,
} from "./constants";
import type { LunarKinematics, NakshatraDef, SolarKinematics } from "./types";

const GRAHA_MID_RING_R = (VITHI_INNER_R + VITHI_OUTER_R) * 0.5;

// Solar Vithi #1 -> #184 exact center radii:
// Vithi #1 inner edge = 49,820 Y (180 Y inside Jambudvipa) -> center = 49,820 + 24/61 Y
// Vithi #184 outer edge = 50,330 48/61 Y (330 48/61 Y in Lavana) -> center = 50,330 + 24/61 Y
// Exact 183 center-to-center steps of 2 48/61 Y (48/61 Y lane + 2 Y gap).
export function solarVithiToRadius(vithi: number): number {
  const t = (Math.max(1, Math.min(184, vithi)) - 1) / 183;
  const innerCenter = VITHI_INNER_R + SUN_TRUE_R;
  const outerCenter = VITHI_OUTER_R - SUN_TRUE_R;
  return innerCenter + (outerCenter - innerCenter) * t;
}

// Lunar Vithi #1 -> #15 exact center radii inside the same 510 48/61 Y Cara-Ksetra:
// Vithi #1 inner edge = 49,820 Y -> center = 49,820 + 28/61 Y
// Vithi #15 outer edge = 50,330 48/61 Y -> center = 50,330 20/61 Y
// Exact 14 even gaps of 35 214/427 Y between 56/61 Y lanes.
export function lunarVithiToRadius(vithi: number): number {
  const t = (Math.max(1, Math.min(MOON_VITHI_COUNT, vithi)) - 1) / (MOON_VITHI_COUNT - 1);
  const innerCenter = VITHI_INNER_R + MOON_TRUE_R;
  const outerCenter = VITHI_OUTER_R - MOON_TRUE_R;
  return innerCenter + (outerCenter - innerCenter) * t;
}

// Shared altitude helper for Stage 3C Grahas (888-900 Y):
// Stays pinned strictly at exact canonical altY/1000 in True 1:1 and close-up Auto inspection
// (zero vertical Vithi shift on scale toggle); lifts smoothly above scaled Nakshatras when zoomed out.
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
  const tierOffset = (altY - 884) * 0.006; // 4..16 Y -> 0.024..0.096 BU (preserves 888 < 891 < 894 < 897 < 900)
  const liftedY = nakLiftedY + 0.03 + tierOffset;
  return THREE.MathUtils.lerp(yBU, liftedY, farLift);
}

// Canonical Solar Atapa-Ksetra chord radius on r = 50 BU circle:
// Vithi #1 (18M day -> 54 deg half-arc -> 45.40 BU) -> Vithi #184 (12M day -> 36 deg half-arc -> 30.90 BU)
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
  // Shortest angular separation to the nearest Sun (2 Suns 180 deg apart -> range 0..90 deg)
  const rawLagDeg = (t / 30) * 180;
  const separationDeg = Math.round(Math.min(rawLagDeg, 180 - rawLagDeg));

  if (t === 15) return { label: "Pūrṇimā", paksa: "Śukla", separationDeg };
  if (t === 30) return { label: "Amāvasyā", paksa: "Kṛṣṇa", separationDeg };
  if (t < 15) return { label: "Śukla Pakṣa", paksa: "Śukla", separationDeg };
  return { label: "Kṛṣṇa Pakṣa", paksa: "Kṛṣṇa", separationDeg };
}

// 18 Muhurtas day on Vithi #1 -> 12 Muhurtas day on Vithi #184 (exact 2/61 M step per Vithi)
export function vithiToMuhurtas(vithi: number): { day: number; night: number } {
  const t = (Math.max(1, Math.min(184, vithi)) - 1) / 183;
  const day = 18 - 6 * t;
  return { day, night: 30 - day };
}

// Exact Digambar 6 Rtus (61 solar days each x 6 = 366 days; Tiloyapannatti 7 / Trilokasara):
// Daksinayana (Days 1-183, starting Sravana Krsna 1 on Vithi #1): Varsa -> Sarad -> Hemanta
// Uttarayana (Days 184-366, starting Magha Krsna 1 on Vithi #184): Sisira -> Vasanta -> Grisma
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
  const dayNum: 1 | 2 = h48 < 24 ? 1 : 2;
  const h24 = h48 % 24;
  const hh = Math.floor(h24);
  const mm = Math.floor((h24 - hh) * 60);
  const clockStr = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;

  // Exact Vithi-driven Sunrise & Sunset hours (18M day = 14.4h -> 04:48..19:12; 12M day = 9.6h -> 07:12..16:48)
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
// 00:00 -> +X (East) | 12:00 -> +Z (South/Bharata Noon) | 24:00 -> -X (West) | 36:00 -> Sun 2 at +Z (Bharata)
export function computeSolarKinematics(
  simHour48: number,
  vithi: number,
  out: SolarKinematics
): SolarKinematics {
  const sun1Angle = (simHour48 / 48) * Math.PI * 2;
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
// Advancing unwrappedTithi by (62/61) per solar day yields exact 1768/1830 angular speed relative to Sun.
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
  const wrapDiff = (a: number) => {
    const raw =
      ((((a - bharataAngle + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    return Math.abs(raw);
  };
  if (wrapDiff(m1) <= Math.PI * 0.25) return "Moon 1 over Bharata";
  if (wrapDiff(m2) <= Math.PI * 0.25) return "Moon 2 over Bharata";
  return "Moons over East & West Videha";
}

// Resolve which of the 28 canonical Naksatras a body occupies given (nakBaseAngle - bodyAngle) mod PI.
// Naksatras are ordered counter-clockwise so the slower Moon (1768), Sun (1830), and Grahas traverse forward.
export function getNakshatraForBody(nakBaseAngle: number, bodyAngle: number): NakshatraDef {
  const diff = (((nakBaseAngle - bodyAngle) % Math.PI) + Math.PI) % Math.PI;
  const khanda = (diff / Math.PI) * TOTAL_GAGANA_KHANDAS;
  for (let i = 0; i < NAKSHATRA_DATA.length; i++) {
    if (khanda < NAKSHATRA_DATA[i].endKhanda) return NAKSHATRA_DATA[i];
  }
  return NAKSHATRA_DATA[0];
}

// Return the (x, z) world position of the specified Nakshatra (0..27), picking the pair closer to cameraXZ.
export function getNearestNakshatraXZ(
  nakIndex: number,
  nakBaseAngle: number,
  camX: number,
  camZ: number
): { x: number; z: number; angle: number; r: number } {
  const nak = NAKSHATRA_DATA[nakIndex];
  const r = lunarVithiToRadius(nak.lunarVithi);
  const a0 = nakBaseAngle - (nak.midKhanda / TOTAL_GAGANA_KHANDAS) * Math.PI;
  const a1 = a0 - Math.PI;

  const x0 = r * Math.cos(a0);
  const z0 = r * Math.sin(a0);
  const x1 = r * Math.cos(a1);
  const z1 = r * Math.sin(a1);

  const d0 = (x0 - camX) ** 2 + (z0 - camZ) ** 2;
  const d1 = (x1 - camX) ** 2 + (z1 - camZ) ** 2;
  return d0 <= d1 ? { x: x0, z: z0, angle: a0, r } : { x: x1, z: z1, angle: a1, r };
}