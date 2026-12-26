// Surakarta (Solo) geographic projection, sectors, and corridor helpers
// World coordinates: +X = East, -Z = North (+Z = South), +Y = Up, 1 unit = 1 meter

export const ORIGIN_LAT = -7.5695;
export const ORIGIN_LON = 110.8240;

const EARTH_RADIUS = 6378137;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const COS_ORIGIN = Math.cos(ORIGIN_LAT * DEG2RAD);
const R_COS = EARTH_RADIUS * COS_ORIGIN;
const ORIGIN_MERC_Y = Math.log(Math.tan(Math.PI / 4 + (ORIGIN_LAT * DEG2RAD) / 2));

export function latLonToWorld(lat, lon) {
  const x = (lon - ORIGIN_LON) * DEG2RAD * R_COS;
  const mercY = Math.log(Math.tan(Math.PI / 4 + (lat * DEG2RAD) / 2));
  const z = -(mercY - ORIGIN_MERC_Y) * R_COS;
  return { x, z };
}

export function worldToLatLon(wx, wz) {
  const lon = ORIGIN_LON + (wx / R_COS) * RAD2DEG;
  const mercY = ORIGIN_MERC_Y - wz / R_COS;
  const lat = (2 * Math.atan(Math.exp(mercY)) - Math.PI / 2) * RAD2DEG;
  return { lat, lon };
}

// Fast exact linear Mercator mapping from MVT tile pixel coordinates to world XZ
export function tilePixelToWorld(z, tx, ty, px, py, extent = 4096) {
  const n = 1 << z;
  const lon = ((tx + px / extent) / n) * 360.0 - 180.0;
  const x = (lon - ORIGIN_LON) * DEG2RAD * R_COS;
  const mercY = Math.PI * (1.0 - (2.0 * (ty + py / extent)) / n);
  const wz = -(mercY - ORIGIN_MERC_Y) * R_COS;
  return { x, z: wz };
}

export function tileBoundsWorld(z, tx, ty) {
  const a = tilePixelToWorld(z, tx, ty, 0, 0, 1);
  const b = tilePixelToWorld(z, tx, ty, 1, 1, 1);
  return { minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z };
}

export function worldToTile(wx, wz, z = 14) {
  const { lat, lon } = worldToLatLon(wx, wz);
  const n = 1 << z;
  const x = Math.floor(((lon + 180.0) / 360.0) * n);
  const latRad = lat * DEG2RAD;
  const y = Math.floor(((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n);
  return { x, y };
}

export function formatDMS(deg, posLabel, negLabel) {
  const label = deg >= 0 ? posLabel : negLabel;
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const mFull = (abs - d) * 60;
  const m = Math.floor(mFull);
  const s = (mFull - m) * 60;
  return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}"${label}`;
}

export function headingFromDir(dx, dz) {
  return ((Math.atan2(dx, -dz) * RAD2DEG) + 360) % 360;
}

const CARDINALS = [
  'NORTH',
  'NORTH-EAST',
  'EAST',
  'SOUTH-EAST',
  'SOUTH',
  'SOUTH-WEST',
  'WEST',
  'NORTH-WEST',
];

export function headingToCardinal(deg) {
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 45) % 8;
  return CARDINALS[idx];
}

// 5 Search Areas / Recon Mission Sectors in Surakarta
const RAW_SECTORS = [
  {
    id: 'slamet-riyadi',
    name: 'SLAMET RIYADI',
    subtitle: 'KORIDOR BOULEVARD UTAMA',
    channel: '01',
    lat: -7.56995,
    lon: 110.82176,
    radius: 215,
    mode: 'drone',
    entry: { lat: -7.56801, lon: 110.81514, alt: 78, heading: 106.5, pitch: -11 },
    streetEntry: { lat: -7.56898, lon: 110.81845, alt: 2.6, heading: 106.5, pitch: 1 },
    scanMessage: 'Koridor Slamet Riyadi terdeteksi // Arus lalu lintas malam aktif.',
    doneMessage: 'Sektor Slamet Riyadi terverifikasi // Lanjut ke Ngarsopuro.',
  },
  {
    id: 'ngarsopuro',
    name: 'NGARSOPURO',
    subtitle: 'KORIDOR NEON JL. DIPONEGORO',
    channel: '02',
    lat: -7.56845,
    lon: 110.82236,
    radius: 175,
    mode: 'street',
    entry: { lat: -7.56941, lon: 110.82212, alt: 2.6, heading: 14.2, pitch: 1.5 },
    streetEntry: { lat: -7.56941, lon: 110.82212, alt: 2.6, heading: 14.2, pitch: 1.5 },
    scanMessage: 'Ngarsopuro street-level // Sinyal neon dan pasar malam terdeteksi.',
    doneMessage: 'Sektor Ngarsopuro selesai dipindai // Arahkan ke Pasar Gede.',
  },
  {
    id: 'pasar-gede',
    name: 'PASAR GEDE',
    subtitle: 'DISTRIK LAMPION KALI PEPE',
    channel: '03',
    lat: -7.5694,
    lon: 110.8315,
    radius: 185,
    mode: 'drone',
    entry: { lat: -7.5693, lon: 110.8288, alt: 32, heading: 92, pitch: -9 },
    streetEntry: { lat: -7.5694, lon: 110.8300, alt: 2.6, heading: 90, pitch: 0 },
    scanMessage: 'Distrik Pasar Gede // Kanal Kali Pepe & lampion Pecinan aktif.',
    doneMessage: 'Sektor Pasar Gede terverifikasi // Lanjut ke Keraton Solo.',
  },
  {
    id: 'keraton-solo',
    name: 'KERATON SOLO',
    subtitle: 'ALUN-ALUN UTARA & KASUNANAN',
    channel: '04',
    lat: -7.5762,
    lon: 110.8278,
    radius: 215,
    mode: 'drone',
    entry: { lat: -7.5724, lon: 110.8277, alt: 72, heading: 180, pitch: -16 },
    streetEntry: { lat: -7.5736, lon: 110.8278, alt: 2.6, heading: 180, pitch: 0 },
    scanMessage: 'Kompleks Keraton Surakarta // Area Alun-Alun Utara terkunci.',
    doneMessage: 'Sektor Keraton Solo terverifikasi // Arahkan ke Kampus UNS.',
  },
  {
    id: 'kampus-uns',
    name: 'KAMPUS UNS',
    subtitle: 'KENTINGAN // JL. IR. SUTAMI',
    channel: '05',
    lat: -7.5594,
    lon: 110.8562,
    radius: 250,
    mode: 'drone',
    entry: { lat: -7.5612, lon: 110.8512, alt: 82, heading: 68, pitch: -14 },
    streetEntry: { lat: -7.5608, lon: 110.8535, alt: 2.6, heading: 68, pitch: 0 },
    scanMessage: 'Kampus UNS Kentingan // Sensor akademik dan koridor timur online.',
    doneMessage: 'Seluruh 5 sektor Surakarta selesai dipindai! Mode jelajah bebas.',
  },
];

export const SURAKARTA_SECTORS = RAW_SECTORS.map((s) => {
  const pos = latLonToWorld(s.lat, s.lon);
  const entryPos = latLonToWorld(s.entry.lat, s.entry.lon);
  const streetPos = latLonToWorld(s.streetEntry.lat, s.streetEntry.lon);
  return {
    ...s,
    worldX: pos.x,
    worldZ: pos.z,
    entryWorld: { x: entryPos.x, y: s.entry.alt, z: entryPos.z, heading: s.entry.heading, pitch: s.entry.pitch },
    streetWorld: { x: streetPos.x, y: s.streetEntry.alt, z: streetPos.z, heading: s.streetEntry.heading, pitch: s.streetEntry.pitch },
  };
});

// Major Solo commercial/CBD/lantern corridors (in world meters)
// Drives height profile & neon density for untagged OSM building footprints
const RAW_CORRIDORS = [
  // Slamet Riyadi spine (exact MVT centerline west to Gladag)
  { a: [-7.56574, 110.80742], b: [-7.57222, 110.82948], width: 185, commercial: 1.0, cbd: 1.0, lantern: 0.35 },
  // Ngarsopuro / Jl. Diponegoro (exact MVT neon night-market corridor)
  { a: [-7.57019, 110.82192], b: [-7.56735, 110.82265], width: 110, commercial: 1.0, cbd: 0.65, lantern: 1.0 },
  // Jl. Panglima Sudirman -> Pasar Gede -> Urip Sumoharjo
  { a: [-7.5707, 110.8279], b: [-7.5692, 110.8318], width: 150, commercial: 1.0, cbd: 0.85, lantern: 0.95 },
  { a: [-7.5692, 110.8318], b: [-7.5683, 110.8390], width: 135, commercial: 0.9, cbd: 0.55, lantern: 0.75 },
  // Jl. Yos Sudarso & Jl. Dr. Rajiman (Coyudan / Nonongan)
  { a: [-7.5695, 110.8218], b: [-7.5775, 110.8210], width: 120, commercial: 0.9, cbd: 0.55, lantern: 0.35 },
  // Jl. Adi Sucipto / Manahan / Solo Paragon
  { a: [-7.5612, 110.8112], b: [-7.5562, 110.8068], width: 165, commercial: 0.9, cbd: 0.8, lantern: 0.15 },
  // Jl. Ir. Sutami -> UNS Kentingan
  { a: [-7.5632, 110.8440], b: [-7.5592, 110.8585], width: 170, commercial: 0.85, cbd: 0.65, lantern: 0.3 },
  // Alun-Alun Utara -> Keraton axis
  { a: [-7.5707, 110.8279], b: [-7.5782, 110.8278], width: 120, commercial: 0.65, cbd: 0.35, lantern: 0.65 },
];

export const CORRIDOR_SEGMENTS = RAW_CORRIDORS.map((c) => {
  const pa = latLonToWorld(c.a[0], c.a[1]);
  const pb = latLonToWorld(c.b[0], c.b[1]);
  const dx = pb.x - pa.x;
  const dz = pb.z - pa.z;
  return {
    ax: pa.x,
    az: pa.z,
    bx: pb.x,
    bz: pb.z,
    dx,
    dz,
    lenSq: dx * dx + dz * dz,
    width: c.width,
    commercial: c.commercial,
    cbd: c.cbd,
    lantern: c.lantern,
  };
});

export function corridorProximity(wx, wz) {
  let commercial = 0;
  let cbd = 0;
  let lantern = 0;

  for (let i = 0; i < CORRIDOR_SEGMENTS.length; i++) {
    const s = CORRIDOR_SEGMENTS[i];
    const t = Math.max(0, Math.min(1, ((wx - s.ax) * s.dx + (wz - s.az) * s.dz) / s.lenSq));
    const px = s.ax + s.dx * t;
    const pz = s.az + s.dz * t;
    const dist = Math.hypot(wx - px, wz - pz);
    if (dist < s.width) {
      const f = 1.0 - dist / s.width;
      const smooth = f * f * (3 - 2 * f);
      if (smooth * s.commercial > commercial) commercial = smooth * s.commercial;
      if (smooth * s.cbd > cbd) cbd = smooth * s.cbd;
      if (smooth * s.lantern > lantern) lantern = smooth * s.lantern;
    }
  }
  return { commercial, cbd, lantern };
}
