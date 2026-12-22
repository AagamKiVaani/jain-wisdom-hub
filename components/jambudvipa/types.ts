import * as THREE from "three";

export type CameraPresetCategory = "overview" | "sky" | "regions" | "pov";
export type CameraPresetMode = "orbit" | "pov";

export type CameraPreset = {
  id: string;
  label: string;
  category: CameraPresetCategory;
  mode?: CameraPresetMode;
  pos: [number, number, number];
  target: [number, number, number];
};

export type TrackAngle = "default" | "top" | "under" | "ahead" | "meru";

// 0 = first twin (Moon 1 / Twin 1), 1 = 180° opposite twin (Moon 2 / Twin 2)
export type MoonPair = 0 | 1;

export type RahuKetuKind = "dinaRahu" | "parvaRahu" | "ketu";

export type TrackTarget =
  | "none"
  | "sun1"
  | "sun2"
  | "moon1"
  | "moon2"
  | { kind: "nak"; index: number; pair: MoonPair }
  | { kind: "graha"; index: number; pair: MoonPair }
  | { kind: "rahuKetu"; rk: RahuKetuKind; pair: MoonPair };

export type NakshatraTier = "A" | "J" | "M" | "U";

export type NakshatraDef = {
  index: number;
  name: string;
  tier: NakshatraTier;
  khandas: number;
  muhurtasLabel: string;
  lunarVithi: number; // Verified 8 occupied lanes of 15 (TP 7.463-464)
  startKhanda: number;
  endKhanda: number;
  midKhanda: number;
};

export type GrahaDef = {
  index: number;
  name: string;
  englishName: string;
  altY: number; // Exact canonical altitude in Yojanas (Dṛṣṭi 1: TP 7.83-99, HP 6.5-6)
  yBU: number; // altY / 1000
  trueR: number; // Canonical Vimana radius in BU (diameter / 2)
  diaLabel: string;
  material: string;
  raysLabel: string;
  maxAyu: string;
  bright: boolean; // true for Sukra (2,500 tīvra rays, TS 341)
  colorHex: number;
  deckHex: number;
  rimHex: number;
  dotClass: string;
  borderClass: string;
  placeholderVithi: number; // 1..15 inside the 510 48/61 Y belt (exact lanes lost, TP 7.457-458)
  gaganaSpeed: number; // Inside canonical (1830, 1835) band (exact per-planet speeds unspecified)
  initOffsetRad: number; // Spread initial angles across [0, PI)
};

export type RahuKetuDef = {
  rk: RahuKetuKind;
  name: string;
  role: string;
  hostAltY: number;
  pairPrefix: "☽" | "#";
  pairName: "Moon" | "Twin";
  diaLabel: string;
  thicknessLabel: string;
  material: string;
  clearanceLabel: string;
  speedLabel: string;
  rimHex: number;
  dotClass: string;
  borderClass: string;
};

export type LunarPhaseInfo = {
  displayTithi: number;
  coveredKalas: number; // 0 (Purnima) .. 15 (Amavasya)
  visibleKalas: number; // 16 (Purnima) .. 1 (Amavasya)
  displayVisibleKalas: number; // Rounded integer 1..16
  paksa: "Śukla" | "Kṛṣṇa";
  label: string;
};

export type EclipseState = {
  lunarCover: number; // 0..1 (Parva-Rahu occulting Candra)
  solarCover: number; // 0..1 (Ketu occulting Surya)
  lunarActive: boolean;
  solarActive: boolean;
  lunarDaysUntil: number;
  solarDaysUntil: number;
};

export type RahuKetuPlacement = {
  x: number;
  topY: number; // Flat top deck Y (render-safe gap below host bottom)
  centerY: number; // Visual center Y for camera targeting
  z: number;
  scale: number; // Radius in BU
  hostAngle: number; // Orbital angle around Meru (host for Dina-Rahu; own angle for Parva-Rahu/Ketu)
  cover: number; // 0..1 occultation fraction on host disc
};

export type SimState = {
  simHour48: number;
  yearDay: number;
  vithi: number;
  // Unwrapped in [0, 60) (= 2 synodic months = 360 deg lag) so Moon 1 & 2 never swap during tracking
  unwrappedTithi: number;
  lunarDayProg: number;
  lunarVithi: number;
  starLeadRad: number;
  nakLeadRad: number;
  grahaLeadRads: number[];
  minorGrahaLeadRad: number;
  // Continuous orbital lead of Parva-Rahu ahead of Moon 1 (advances +PI per 180 Tithis = 6 months)
  parvaRahuLeadRad: number;
  // Continuous orbital offset of Ketu relative to Sun 1 (advances -PI per 180 Tithis = 6 months)
  ketuLeadRad: number;
  playing: boolean;
  speed: number;
  yearSim: boolean;
  showSuns: boolean;
  showOrbits: boolean;
  showMoons: boolean;
  showLunarOrbits: boolean;
  showStars: boolean;
  showStarBounds: boolean;
  showNakshatras: boolean;
  showNakshatraRing: boolean;
  showNakshatraLabels: boolean;
  showGrahas: boolean;
  showGrahaOrbits: boolean;
  showMinorGrahas: boolean;
  showRahuKetu: boolean;
  fullBright: boolean;
  trueDiscScale: boolean;
  trackTarget: TrackTarget;
};

export type SolarKinematics = {
  sun1Angle: number;
  sun2Angle: number;
  solarR: number;
  atapaR: number;
  sun1Pos: THREE.Vector3;
  sun2Pos: THREE.Vector3;
};

export type LunarKinematics = {
  moon1Angle: number;
  moon2Angle: number;
  lunarLag: number;
  lunarR: number;
  moon1Pos: THREE.Vector3;
  moon2Pos: THREE.Vector3;
};