import type {
  CameraPreset,
  GrahaDef,
  NakshatraDef,
  NakshatraTier,
  RahuKetuDef,
  RahuKetuKind,
} from "./types";

// =============================================================================
// STRICT 1:1 DIGAMBAR AGAMA CONSTANTS (1.0 BU = 1,000 Pramana Yojanas)
// Coordinates: Three.js Y-up (+X East, -X West, +Z South/Bharata, -Z North/Airavata, +Y Up)
// =============================================================================

export const JAMBU_RADIUS_BU = 50.0;

// Canonical 510 48/61 Y Solar & Lunar Cara-Ksetra:
// Inner edge = 180 Y inside Jambudvipa (49.820 BU) -> Outer edge = 330 48/61 Y into Lavana (50.330787 BU)
export const VITHI_INNER_R = 49.82;
export const VITHI_OUTER_R = 50.0 + (330 + 48 / 61) / 1000; // 50.330786885 BU

// Exact 1:1 Altitudes & Vimana Radii (Tiloyapannatti 7; Trilokasara 340-376)
export const SUN_Y = 0.8; // 800 Yojanas above Citra-Prthvi
export const MOON_Y = 0.88; // 880 Yojanas above Citra-Prthvi (80 Y above Sun)

export const SUN_TRUE_R = (48 / 61) / 1000 / 2; // 48/61 Y diameter -> 0.00039344 BU radius
export const MOON_TRUE_R = (56 / 61) / 1000 / 2; // 56/61 Y diameter -> 0.00045902 BU radius
export const MOON_TO_SUN_RATIO = 56 / 48; // Exact 7:6 Moon > Sun proportion
export const MOON_VITHI_COUNT = 15;

// Stage 3A: Taras (Stars) — 790 Y altitude, 1/16 to 1/8 Y diameter (1/4 to 1/2 Kosa)
export const STAR_Y = 0.79; // 790 Yojanas above Citra-Prthvi (10 Y below Sun)
export const MERU_RADIUS_AT_790Y = (4477 + 3 / 11) / 1000; // 4,477 3/11 Y (straight shaft above Nandana step-in)
export const STAR_MERU_CLEARANCE = 1.121; // 1,121 Y mandatory clearance from Meru's wall
export const STAR_INNER_R = MERU_RADIUS_AT_790Y + STAR_MERU_CLEARANCE; // 5,598 3/11 Y -> 5.59827 BU
export const STAR_OUTER_R = JAMBU_RADIUS_BU; // 50.0 BU (over Jambudvipa)
export const STAR_TRUE_DIA_MIN = 0.0625 / 1000; // 1/4 Kosa = 1/16 Y diameter
export const STAR_TRUE_DIA_MAX = 0.125 / 1000; // 1/2 Kosa = 1/8 Y diameter
export const STAR_GAGANA_SPEED = 1840; // Placeholder > Naksatra (1835); exact speed lost per TP 7.496
export const STAR_REPRESENTATIVE_COUNT = 12000; // GPU representative sample of 1,33,950 kodakodi

// Stage 3B: 28 Naksatras (56 total = 28 x 2 synchronized pairs) — Trilokasara 351, 399-402
export const NAKSHATRA_Y = 0.884; // 884 Yojanas above Citra-Prthvi (4 Y above Moon)
export const NAKSHATRA_COUNT = 28;
export const NAKSHATRA_TRUE_R = 0.25 / 1000 / 2; // 1 Kosa (1/4 Y) diameter -> 0.000125 BU radius
export const NAKSHATRA_GAGANA_SPEED = 1835; // Exact Trilokasara 402 (vs Sun 1830, Moon 1768)
export const TOTAL_GAGANA_KHANDAS = 54900; // 30 Muhurtas x 1,830 = 180 deg semicircle
export const NAKSHATRA_ACTIVE_VITHIS = [1, 3, 6, 7, 8, 10, 11, 15] as const;

const RAW_NAKSHATRAS: Array<[string, NakshatraTier, number, string, number]> = [
  ["Abhijit", "A", 630, "9 27/67M", 1],
  ["Śravaṇa", "M", 2010, "30M", 1],
  ["Dhaniṣṭhā", "M", 2010, "30M", 1],
  ["Śatabhiṣak", "J", 1005, "15M", 1],
  ["Pūrvābhādrapada", "M", 2010, "30M", 1],
  ["Uttarābhādrapada", "U", 3015, "45M", 1],
  ["Revatī", "M", 2010, "30M", 1],
  ["Aśvinī", "M", 2010, "30M", 1],
  ["Bharaṇī", "J", 1005, "15M", 1],
  ["Kṛttikā", "M", 2010, "30M", 6],
  ["Rohiṇī", "U", 3015, "45M", 7],
  ["Mṛgaśīrṣa", "M", 2010, "30M", 15],
  ["Ārdrā", "J", 1005, "15M", 15],
  ["Punarvasu", "U", 3015, "45M", 3],
  ["Puṣya", "M", 2010, "30M", 15],
  ["Āśleṣā", "J", 1005, "15M", 15],
  ["Maghā", "M", 2010, "30M", 3],
  ["Pūrvāphālgunī", "M", 2010, "30M", 1],
  ["Uttarāphālgunī", "U", 3015, "45M", 1],
  ["Hasta", "M", 2010, "30M", 15],
  ["Citrā", "M", 2010, "30M", 7],
  ["Svāti", "J", 1005, "15M", 1],
  ["Viśākhā", "U", 3015, "45M", 8],
  ["Anurādhā", "M", 2010, "30M", 10],
  ["Jyeṣṭhā", "J", 1005, "15M", 11],
  ["Mūla", "M", 2010, "30M", 15],
  ["Pūrvāṣāḍhā", "M", 2010, "30M", 15],
  ["Uttarāṣāḍhā", "U", 3015, "45M", 15],
];

let khandaCursor = 0;
export const NAKSHATRA_DATA: NakshatraDef[] = RAW_NAKSHATRAS.map(
  ([name, tier, khandas, muhurtasLabel, lunarVithi], index) => {
    const startKhanda = khandaCursor;
    const endKhanda = startKhanda + khandas;
    khandaCursor = endKhanda;
    return {
      index,
      name,
      tier,
      khandas,
      muhurtasLabel,
      lunarVithi,
      startKhanda,
      endKhanda,
      midKhanda: startKhanda + khandas * 0.5,
    };
  }
);

// Stage 3C: 5 Mahagrahas (10 paired) + 83 remaining Grahas per Moon (166 paired) = 176 total
// Strictly Digambar: TP 7.83-101, 457-458; TS 341; Harivamsapurana 6.5-21
export const GRAHA_COUNT = 5;
export const GRAHA_AUTO_REF_MIN_R = 0.0075; // Close-up Auto radius for 1 Kosa (Sukra)
export const GRAHA_AUTO_REF_MAX_R = 0.24; // Far-orbit Auto radius cap for 1 Kosa (Sukra)
export const MINOR_GRAHA_PAIR_COUNT = 83; // 88 - 5 = 83 per Moon -> 166 total in Jambudvipa
export const MINOR_GRAHA_TRUE_DIA = 0.125 / 1000; // 1/2 Kosa = 1/8 Y diameter
export const MINOR_GRAHA_GAGANA_SPEED = 1832.5; // Midpoint of canonical (1830, 1835) band

export const GRAHA_DATA: GrahaDef[] = [
  {
    index: 0,
    name: "Budha",
    englishName: "Mercury",
    altY: 888,
    yBU: 0.888,
    trueR: 0.125 / 1000 / 2, // 1/2 Kosa = 1/8 Y diameter
    diaLabel: "½ Kośa (⅛ Y)",
    material: "Gold (Suvarṇamaya)",
    raysLabel: "Mandakara (soft)",
    maxAyu: "½ Palya",
    bright: false,
    colorHex: 0xfacc15,
    deckHex: 0xfef08a,
    rimHex: 0xeab308,
    dotClass: "bg-yellow-400",
    borderClass: "border-yellow-400/50",
    placeholderVithi: 3,
    gaganaSpeed: 1834.2,
    initOffsetRad: 0.38,
  },
  {
    index: 1,
    name: "Śukra",
    englishName: "Venus",
    altY: 891,
    yBU: 0.891,
    trueR: 0.25 / 1000 / 2, // 1 Kosa = 1/4 Y diameter
    diaLabel: "1 Kośa (¼ Y)",
    material: "Silver (Rajatamaya · Mālatī-white)",
    raysLabel: "2,500 bright rays (TS 341)",
    maxAyu: "1 Palya + 100 yrs",
    bright: true,
    colorHex: 0xf1f5f9,
    deckHex: 0xffffff,
    rimHex: 0xcbd5e1,
    dotClass: "bg-slate-100",
    borderClass: "border-slate-200/55",
    placeholderVithi: 6,
    gaganaSpeed: 1833.4,
    initOffsetRad: 0.92,
  },
  {
    index: 2,
    name: "Bṛhaspati",
    englishName: "Jupiter",
    altY: 894,
    yBU: 0.894,
    trueR: 0.23 / 1000 / 2, // Slightly less than 1 Kosa (kincit-nyuna 1 Kosa, HP 6.11)
    diaLabel: "< 1 Kośa (kiñcit-nyūna)",
    material: "Pearl / Crystal (Muktā-Sphaṭika)",
    raysLabel: "Mandakara (soft)",
    maxAyu: "¾ Palya",
    bright: false,
    colorHex: 0xf5ecd2,
    deckHex: 0xfffbeb,
    rimHex: 0xe6d5a8,
    dotClass: "bg-amber-100",
    borderClass: "border-amber-200/50",
    placeholderVithi: 9,
    gaganaSpeed: 1832.6,
    initOffsetRad: 1.28,
  },
  {
    index: 3,
    name: "Maṅgala",
    englishName: "Mars",
    altY: 897,
    yBU: 0.897,
    trueR: 0.125 / 1000 / 2, // 1/2 Kosa = 1/8 Y diameter
    diaLabel: "½ Kośa (⅛ Y)",
    material: "Ruby Gem (Lohitākṣa)",
    raysLabel: "Mandakara (soft)",
    maxAyu: "½ Palya",
    bright: false,
    colorHex: 0xf87171,
    deckHex: 0xfecaca,
    rimHex: 0xdc2626,
    dotClass: "bg-red-400",
    borderClass: "border-red-400/50",
    placeholderVithi: 12,
    gaganaSpeed: 1831.8,
    initOffsetRad: 2.05,
  },
  {
    index: 4,
    name: "Śani",
    englishName: "Saturn",
    altY: 900,
    yBU: 0.9,
    trueR: 0.125 / 1000 / 2, // 1/2 Kosa = 1/8 Y diameter
    diaLabel: "½ Kośa (⅛ Y)",
    material: "Burnished Gold (Tapta-suvarṇa)",
    raysLabel: "Mandakara (soft)",
    maxAyu: "½ Palya",
    bright: false,
    colorHex: 0xd97706,
    deckHex: 0xfbbf24,
    rimHex: 0xb45309,
    dotClass: "bg-amber-600",
    borderClass: "border-amber-500/50",
    placeholderVithi: 14,
    gaganaSpeed: 1831.0,
    initOffsetRad: 2.65,
  },
];

// Stage 4: Rahu (Dina-Rahu & Parva-Rahu) & Ketu (Arista) — Graha-class Vimanas
// Strictly Digambar: TP 7.201-216, 7.275-277; TS 340; Harivamsapurana 6.17-18; Siddhantasaradipaka
export const RAHU_TRUE_R = 0.96 / 1000 / 2; // < 1 Y (kincit-nyuna; HP 6.18: 1 Y) -> 0.00048 BU radius
export const KETU_TRUE_R = RAHU_TRUE_R; // Identical dimensions per TP Part 3
// Primary Tiloyapannatti reading: < 1/2 Y thickness -> exact 1:2 ardha-golakara hemisphere (height = radius)
export const RAHU_KETU_THICKNESS_RATIO = 1.0;

// Exact continuous orbital speeds derived from the canonical 6-synodic-month (180 Tithi) eclipse interval:
// Sun - Moon = 62 khandas/Muhurta = PI per 30 Tithis -> PI per 180 Tithis = 62 / 6 = 31 / 3 khandas/Muhurta.
export const ECLIPSE_CYCLE_TITHIS = 180; // 6 synodic months (6 x 30 Tithis)
export const PARVA_RAHU_GAGANA_SPEED = 1768 + 31 / 3; // 1,778 1/3 -> overtakes Candra every 180 Tithis
export const KETU_GAGANA_SPEED = 1830 - 31 / 3; // 1,819 2/3 -> met by Surya every 180 Tithis

// Canonical Yuga Day 1 starts on Sravana Krsna 1 (Tithi 16, 15/16 kalas, Moon 1 in Abhijit, Vithi #1):
// - Parva-Rahu starts 89 deg behind Moon 1 (271 deg) -> naturally meets Moon 1 after 89 Tithis (16 + 89 = 105, Purnima)
// - Ketu starts 104 deg ahead of Sun 1 -> naturally meets Sun 1 after 104 Tithis (16 + 104 = 120, Amavasya)
export const PARVA_RAHU_INIT_LEAD_RAD = (271 / 180) * Math.PI;
export const KETU_INIT_LEAD_RAD = (104 / 180) * Math.PI;

export const RAHU_KETU_LIST: RahuKetuDef[] = [
  {
    rk: "dinaRahu",
    name: "Dina-Rāhu",
    role: "Daily lunar phases (16 kalās · SE entry)",
    hostAltY: 880,
    pairPrefix: "☽",
    pairName: "Moon",
    diaLabel: "< 1 Y (kiñcit-nyūna)",
    thicknessLabel: "< ½ Y (ardha-golākāra)*",
    material: "Ariṣṭa-maṇi · Añjana-śyāma",
    clearanceLabel: "4 pramāṇāṅgulas below Candra",
    speedLabel: "Rides with Candra (1,768)",
    rimHex: 0x64748b,
    dotClass: "bg-slate-400",
    borderClass: "border-slate-400/50",
  },
  {
    rk: "parvaRahu",
    name: "Parva-Rāhu",
    role: "6-month lunar eclipse (Pūrṇimā)",
    hostAltY: 880,
    pairPrefix: "#",
    pairName: "Twin",
    diaLabel: "< 1 Y (kiñcit-nyūna)",
    thicknessLabel: "< ½ Y (ardha-golākāra)*",
    material: "Ariṣṭa-maṇi · Añjana-śyāma",
    clearanceLabel: "4 pramāṇāṅgulas below Candra",
    speedLabel: "1,778⅓ speed* (every 6 mo)",
    rimHex: 0x7c3aed,
    dotClass: "bg-violet-400",
    borderClass: "border-violet-400/50",
  },
  {
    rk: "ketu",
    name: "Ketu (Ariṣṭa)",
    role: "6-month solar eclipse (Amāvasyā)",
    hostAltY: 800,
    pairPrefix: "#",
    pairName: "Twin",
    diaLabel: "< 1 Y (kiñcit-nyūna)",
    thicknessLabel: "< ½ Y (ardha-golākāra)*",
    material: "Ariṣṭa-maṇi · Añjana-śyāma",
    clearanceLabel: "4 pramāṇāṅgulas below Sūrya",
    speedLabel: "1,819⅔ speed* (every 6 mo)",
    rimHex: 0xb45309,
    dotClass: "bg-amber-600",
    borderClass: "border-amber-600/50",
  },
];

export const RAHU_KETU_MAP: Record<RahuKetuKind, RahuKetuDef> = {
  dinaRahu: RAHU_KETU_LIST[0],
  parvaRahu: RAHU_KETU_LIST[1],
  ketu: RAHU_KETU_LIST[2],
};

// Exact 5-Year Yuga Ratios (1,830 solar days = 62 synodic months = 67 sidereal months)
export const SUN_GAGANA_SPEED = 1830;
export const MOON_GAGANA_SPEED = 1768;
export const TITHIS_PER_SOLAR_DAY = 62 / 61; // (62 * 30) / 1830 = 29.5161 days per 30-Tithi month
export const SIDEREAL_MONTH_DAYS = 1830 / 67; // 27 21/67 solar days per 15-Vithi lunar sweep

// Exact Auto-Visible Scale Floors (shared between solar/lunar rendering & camera tracking)
export const SUN_AUTO_MIN_R = 0.022;
export const SUN_AUTO_MAX_R = 0.68;

// Exact 190-Part Ksetra & Gajadanta Boundaries (for Zero-Bleed Bhogabhumi Self-Illumination)
export const KURU_GAJADANTA_CY = 36.82;
export const KURU_GAJADANTA_R = 33.47;

export const SPEED_OPTIONS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 3, 10, 30] as const;

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: "orbital",
    label: "Orbital Overview",
    pos: [66, 114, 198],
    target: [0, 30, 0],
  },
  {
    id: "videha",
    label: "East Mahavideha",
    pos: [46, 22, 26],
    target: [34, 0.5, -2],
  },
  {
    id: "bharata",
    label: "Bharata Kshetra",
    pos: [0, 2.2, 53.2],
    target: [0, 0.08, 49.55],
  },
  {
    id: "meru",
    label: "Meru Summit",
    pos: [0.78, 99.62, 0.98],
    target: [0, 99.015, 0],
  },
  {
    id: "uttarakuru",
    label: "Jambū Vṛkṣa (8Y)",
    pos: [10.538, 0.028, -12.958],
    target: [10.5005, 0.011, -13.0],
  },
  {
    id: "lavana",
    label: "Lavaṇa Samudra",
    pos: [220, 215, 355],
    target: [0, 12, 0],
  },
  {
    id: "patalas",
    label: "Subterranean Pātālas",
    pos: [255, -65, 295],
    target: [0, -45, 0],
  },
];