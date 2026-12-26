// Live OpenStreetMap z=14 Vector Tile Streamer & Geometry Builder for Surakarta
// Fetches real MVT tiles from OpenFreeMap, merges per-tile BufferGeometries,
// extracts real street names & collision AABBs, and streams around the player.

import * as THREE from 'three';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import earcut from 'earcut';
import {
  tilePixelToWorld,
  tileBoundsWorld,
  worldToTile,
  corridorProximity,
} from './geo.js';

const TILE_ZOOM = 14;
const FALLBACK_TILE_URL = 'https://tiles.openfreemap.org/planet/20261220_080001_pt/{z}/{x}/{y}.pbf';

const ROAD_STYLE = {
  motorway: { width: 16.0, y: 0.22, cls: 3, traffic: true, neon: false },
  trunk: { width: 14.5, y: 0.21, cls: 3, traffic: true, neon: true },
  primary: { width: 13.0, y: 0.20, cls: 3, traffic: true, neon: true },
  secondary: { width: 10.0, y: 0.17, cls: 2, traffic: true, neon: true },
  tertiary: { width: 7.4, y: 0.14, cls: 1, traffic: true, neon: false },
  minor: { width: 4.8, y: 0.11, cls: 0, traffic: false, neon: false },
  service: { width: 3.0, y: 0.09, cls: 0, traffic: false, neon: false },
  path: { width: 2.2, y: 0.08, cls: 0, traffic: false, neon: false },
  track: { width: 2.2, y: 0.08, cls: 0, traffic: false, neon: false },
};

const NAME_CLASS_PRIORITY = {
  motorway: 0,
  trunk: 0,
  primary: 1,
  secondary: 2,
  tertiary: 3,
  minor: 4,
  service: 5,
};

function hash2D(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function ringSignedArea(ring) {
  let area = 0;
  for (let i = 0, len = ring.length; i < len - 1; i++) {
    area += ring[i].x * ring[i + 1].y - ring[i + 1].x * ring[i].y;
  }
  return area * 0.5;
}

function worldPolyArea(pts) {
  let area = 0;
  for (let i = 0, len = pts.length; i < len; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % len];
    area += a.x * b.z - b.x * a.z;
  }
  return Math.abs(area) * 0.5;
}

function formatStreetName(raw) {
  if (!raw) return '';
  let name = String(raw).trim();
  name = name
    .replace(/\bJalan\s+Brigadir\s+Jenderal\s+/gi, 'JL. ')
    .replace(/\bJalan\s+Panglima\s+Besar\s+/gi, 'JL. PANG. ')
    .replace(/\bJalan\s+Insinyur\s+Haji\s+/gi, 'JL. IR. H. ')
    .replace(/\bJalan\s+Insinyur\s+/gi, 'JL. IR. ')
    .replace(/\bJalan\s+Jenderal\s+/gi, 'JL. JEND. ')
    .replace(/\bJalan\s+Jendral\s+/gi, 'JL. JEND. ')
    .replace(/\bJalan\s+Dokter\s+/gi, 'JL. DR. ')
    .replace(/\bJalan\s+Profesor\s+/gi, 'JL. PROF. ')
    .replace(/\bJalan\s+/gi, 'JL. ')
    .replace(/\s+Widiodiningrat$/i, '')
    .replace(/\s+Kartawijaya$/i, '');
  if (name.length > 28) {
    name = name.slice(0, 27).trim();
  }
  return name.toUpperCase();
}

function distToSegmentSq(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lSq = dx * dx + dz * dz;
  if (lSq < 1e-4) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lSq));
  const cx = ax + t * dx;
  const cz = az + t * dz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

export class OSMTileManager {
  constructor(scene, materials) {
    this.scene = scene;
    this.materials = materials;
    this.root = new THREE.Group();
    this.root.name = 'osm_tiles';
    this.scene.add(this.root);

    this.tileTemplate = FALLBACK_TILE_URL;
    this.tiles = new Map();       // key -> { tx, ty, group, streets, minimapRoads, colliders, lastUsed, isFallback }
    this.inFlight = new Set();    // keys currently fetching
    this.buildQueue = [];         // decoded tiles waiting to build geometry (1 per frame)
    this.loadedCount = 0;
    this.centerReady = false;
    this.onTileStats = null;
    this.lastCenterKey = '';
  }

  async init() {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch('https://tiles.openfreemap.org/planet', { signal: controller.signal });
      clearTimeout(timeoutId);
      if (resp.ok) {
        const meta = await resp.json();
        if (meta && Array.isArray(meta.tiles) && meta.tiles[0]) {
          this.tileTemplate = meta.tiles[0];
        }
      }
    } catch {
      // Silently fall back to verified pinned snapshot URL
    }
  }

  key(tx, ty) {
    return `${TILE_ZOOM}/${tx}/${ty}`;
  }

  update(camX, camZ) {
    // Build at most 1 queued tile per frame to keep frame pacing smooth
    if (this.buildQueue.length > 0) {
      const job = this.buildQueue.shift();
      if (!this.tiles.has(job.key)) {
        const record = job.fallback
          ? this.buildFallbackTile(job.tx, job.ty)
          : this.buildTileFromMVT(job.tx, job.ty, job.vectorTile);
        this.root.add(record.group);
        this.tiles.set(job.key, record);
        this.loadedCount = this.tiles.size;
        if (this.onTileStats) this.onTileStats(this.loadedCount, job.fallback);
      }
    }

    const ct = worldToTile(camX, camZ, TILE_ZOOM);
    const ck = this.key(ct.x, ct.y);
    const now = performance.now();

    if (ck !== this.lastCenterKey) {
      this.lastCenterKey = ck;
      // Queue 3x3 ring around camera sorted by distance (center first)
      const needed = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          needed.push({ tx: ct.x + dx, ty: ct.y + dy, dist: dx * dx + dy * dy });
        }
      }
      needed.sort((a, b) => a.dist - b.dist);

      for (const item of needed) {
        const k = this.key(item.tx, item.ty);
        const existing = this.tiles.get(k);
        if (existing) {
          existing.lastUsed = now;
        } else if (!this.inFlight.has(k) && !this.buildQueue.some((j) => j.key === k)) {
          this.fetchTile(item.tx, item.ty);
        }
      }

      // Dispose very distant tiles if cache grows beyond 16
      if (this.tiles.size > 16) {
        for (const [k, t] of this.tiles.entries()) {
          const md = Math.abs(t.tx - ct.x) + Math.abs(t.ty - ct.y);
          if (md > 3) {
            this.disposeTile(t);
            this.tiles.delete(k);
          }
        }
        this.loadedCount = this.tiles.size;
      }
    }

    const centerTile = this.tiles.get(ck);
    if (centerTile) {
      centerTile.lastUsed = now;
      this.centerReady = true;
    }
  }

  async fetchTile(tx, ty) {
    const k = this.key(tx, ty);
    this.inFlight.add(k);
    const url = this.tileTemplate
      .replace('{z}', String(TILE_ZOOM))
      .replace('{x}', String(tx))
      .replace('{y}', String(ty));

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
      this.buildQueue.push({ key: k, tx, ty, vectorTile: vt, fallback: false });
    } catch {
      this.buildQueue.push({ key: k, tx, ty, vectorTile: null, fallback: true });
    } finally {
      this.inFlight.delete(k);
    }
  }

  disposeTile(tile) {
    this.root.remove(tile.group);
    tile.group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
    });
  }

  // ---------------------------------------------------------------------------
  // Build real OSM geometry from decoded VectorTile
  // ---------------------------------------------------------------------------
  buildTileFromMVT(tx, ty, vt) {
    const group = new THREE.Group();
    group.name = `tile_${tx}_${ty}`;

    const streets = [];
    const minimapRoads = [];
    const colliders = new Map(); // cellKey -> array of {minX,maxX,minZ,maxZ,h}

    const addCollider = (minX, maxX, minZ, maxZ, h) => {
      if (h < 5.5) return;
      const cs = 40;
      const gx0 = Math.floor(minX / cs);
      const gx1 = Math.floor(maxX / cs);
      const gz0 = Math.floor(minZ / cs);
      const gz1 = Math.floor(maxZ / cs);
      const box = { minX, maxX, minZ, maxZ, h };
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const ck = `${gx},${gz}`;
          let arr = colliders.get(ck);
          if (!arr) {
            arr = [];
            colliders.set(ck, arr);
          }
          arr.push(box);
        }
      }
    };

    // 1. Buildings
    if (vt.layers.building) {
      const mesh = this.buildBuildingsLayer(tx, ty, vt.layers.building, addCollider);
      if (mesh) group.add(mesh);
    }

    // 2. Parks & Plazas
    const parkMesh = this.buildParksLayer(tx, ty, vt.layers.park, vt.layers.landuse);
    if (parkMesh) group.add(parkMesh);

    // 3. Water & Waterways
    const waterMesh = this.buildWaterLayer(tx, ty, vt.layers.water, vt.layers.waterway);
    if (waterMesh) group.add(waterMesh);

    // 4. Roads + Traffic Light Trails + Neon Signs + Lanterns
    if (vt.layers.transportation) {
      const res = this.buildRoadsLayer(tx, ty, vt.layers.transportation);
      if (res.roadMesh) group.add(res.roadMesh);
      if (res.trafficMesh) group.add(res.trafficMesh);
      if (res.signMesh) group.add(res.signMesh);
      if (res.lanternPoints) group.add(res.lanternPoints);
      minimapRoads.push(...res.minimapRoads);
    }

    // 5. Real Street Names
    if (vt.layers.transportation_name) {
      const layer = vt.layers.transportation_name;
      const extent = layer.extent || 4096;
      for (let i = 0; i < layer.length; i++) {
        const feat = layer.feature(i);
        const props = feat.properties || {};
        const rawName = props.name || props['name:id'] || props.name_int || '';
        const formatted = formatStreetName(rawName);
        if (!formatted) continue;
        const cls = props.class || 'minor';
        const priority = NAME_CLASS_PRIORITY[cls] ?? 5;
        const geoms = feat.loadGeometry();
        for (let g = 0; g < geoms.length; g++) {
          const line = geoms[g];
          if (line.length < 2) continue;
          const pts = [];
          for (let p = 0; p < line.length; p++) {
            pts.push(tilePixelToWorld(TILE_ZOOM, tx, ty, line[p].x, line[p].y, extent));
          }
          streets.push({ name: formatted, priority, cls, pts });
        }
      }
    }

    return {
      tx,
      ty,
      group,
      streets,
      minimapRoads,
      colliders,
      lastUsed: performance.now(),
      isFallback: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Building Layer Extrusion (splits OpenFreeMap merged MultiPolygons safely!)
  // ---------------------------------------------------------------------------
  buildBuildingsLayer(tx, ty, layer, addCollider) {
    const extent = layer.extent || 4096;

    const pos = [];
    const norm = [];
    const uvs = [];
    const aRoof = [];
    const aSeed = [];
    const aHeight = [];
    const aDistrict = [];
    const indices = [];

    let vertexCount = 0;

    const pushVert = (x, y, z, nx, ny, nz, u, v, roof, seed, h, dist) => {
      pos.push(x, y, z);
      norm.push(nx, ny, nz);
      uvs.push(u, v);
      aRoof.push(roof);
      aSeed.push(seed);
      aHeight.push(h);
      aDistrict.push(dist);
      return vertexCount++;
    };

    const emitBuildingPolygon = (outerRing, holeRings, props) => {
      // Deduplicate tile-border overlaps via centroid in [0, extent)
      let cx = 0;
      let cy = 0;
      const nOuter = outerRing.length - 1;
      if (nOuter < 3) return;
      for (let i = 0; i < nOuter; i++) {
        cx += outerRing[i].x;
        cy += outerRing[i].y;
      }
      cx /= nOuter;
      cy /= nOuter;
      if (cx < 0 || cx >= extent || cy < 0 || cy >= extent) return;

      // Convert rings to world XZ
      const outerW = new Array(nOuter);
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < nOuter; i++) {
        const w = tilePixelToWorld(TILE_ZOOM, tx, ty, outerRing[i].x, outerRing[i].y, extent);
        outerW[i] = w;
        if (w.x < minX) minX = w.x;
        if (w.x > maxX) maxX = w.x;
        if (w.z < minZ) minZ = w.z;
        if (w.z > maxZ) maxZ = w.z;
      }

      const areaM2 = worldPolyArea(outerW);
      if (areaM2 < 10) return;

      const midX = (minX + maxX) * 0.5;
      const midZ = (minZ + maxZ) * 0.5;
      const seed = hash2D(Math.round(midX * 0.5), Math.round(midZ * 0.5));
      const prox = corridorProximity(midX, midZ);

      // Height & district assignment: preserve real tagged OSM heights (> 10 or explicit != default 10/5)
      const rawH = Number(props.render_height || 0);
      let height;
      let district = 0; // 0=kampung, 1=commercial ruko, 2=CBD tower

      if (rawH > 11) {
        height = Math.min(rawH, 138);
        district = height >= 22 ? 2 : 1;
      } else if (prox.cbd > 0.34 && areaM2 > 210 && seed > 0.25) {
        // Dramatized Slamet Riyadi / Solo Paragon / Sudirman skyline on real OSM plots
        height = 24 + Math.pow(seed, 0.8) * 58 * (0.65 + 0.55 * prox.cbd);
        district = 2;
      } else if (areaM2 > 520 && prox.commercial > 0.15) {
        height = 22 + seed * 36;
        district = 2;
      } else if (prox.commercial > 0.22 || (areaM2 >= 115 && areaM2 < 520 && seed > 0.35)) {
        height = 9.5 + seed * (13.0 + prox.commercial * 8.0);
        district = 1;
      } else {
        // Sprawling Solo residential kampung carpet
        height = 4.6 + seed * 5.8;
        district = prox.lantern > 0.35 ? 1 : 0;
      }

      addCollider(minX, maxX, minZ, maxZ, height);

      // Helper to extrude a closed world ring (both outer CW & hole CCW produce outward normals)
      const extrudeRing = (ringW) => {
        let uAccum = 0;
        const m = ringW.length;
        for (let i = 0; i < m; i++) {
          const p0 = ringW[i];
          const p1 = ringW[(i + 1) % m];
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const len = Math.hypot(dx, dz);
          if (len < 0.15) continue;
          const nx = dz / len;
          const nz = -dx / len;

          const i0 = pushVert(p0.x, 0, p0.z, nx, 0, nz, uAccum, 0, 0, seed, height, district);
          const i1 = pushVert(p1.x, 0, p1.z, nx, 0, nz, uAccum + len, 0, 0, seed, height, district);
          const i2 = pushVert(p1.x, height, p1.z, nx, 0, nz, uAccum + len, height, 0, seed, height, district);
          const i3 = pushVert(p0.x, height, p0.z, nx, 0, nz, uAccum, height, 0, seed, height, district);

          // Outward CCW winding verified against normal (dz, 0, -dx)
          indices.push(i0, i3, i1, i1, i3, i2);
          uAccum += len;
        }
      };

      extrudeRing(outerW);

      // Roof triangulation via earcut (handles holes properly)
      const flat = [];
      for (let i = 0; i < outerW.length; i++) {
        flat.push(outerW[i].x, outerW[i].z);
      }
      const holeIndices = [];
      for (let h = 0; h < holeRings.length; h++) {
        const hr = holeRings[h];
        const m = hr.length - 1;
        if (m < 3) continue;
        const hw = new Array(m);
        for (let i = 0; i < m; i++) {
          hw[i] = tilePixelToWorld(TILE_ZOOM, tx, ty, hr[i].x, hr[i].y, extent);
        }
        extrudeRing(hw);
        holeIndices.push(flat.length / 2);
        for (let i = 0; i < hw.length; i++) {
          flat.push(hw[i].x, hw[i].z);
        }
      }

      const roofTris = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
      const baseV = vertexCount;
      for (let i = 0; i < flat.length; i += 2) {
        const rx = flat[i];
        const rz = flat[i + 1];
        pushVert(rx, height, rz, 0, 1, 0, rx * 0.1, rz * 0.1, 1, seed, height, district);
      }
      for (let i = 0; i < roofTris.length; i += 3) {
        const a = roofTris[i];
        const b = roofTris[i + 1];
        const c = roofTris[i + 2];
        const ax = flat[a * 2];
        const az = flat[a * 2 + 1];
        const bx = flat[b * 2];
        const bz = flat[b * 2 + 1];
        const cx2 = flat[c * 2];
        const cz2 = flat[c * 2 + 1];
        // Verify cross product Y component points UP (+Y)
        const crossY = (bz - az) * (cx2 - ax) - (bx - ax) * (cz2 - az);
        if (crossY >= 0) {
          indices.push(baseV + a, baseV + b, baseV + c);
        } else {
          indices.push(baseV + a, baseV + c, baseV + b);
        }
      }
    };

    for (let i = 0; i < layer.length; i++) {
      const feat = layer.feature(i);
      const props = feat.properties || {};
      if (props.hide_3d) continue;
      if (feat.type !== 3) continue; // Polygon only

      const rings = feat.loadGeometry();
      let currentOuter = null;
      let currentHoles = [];

      for (let r = 0; r < rings.length; r++) {
        const ring = rings[r];
        if (ring.length < 4) continue;
        const area = ringSignedArea(ring);
        if (area > 0) {
          if (currentOuter) emitBuildingPolygon(currentOuter, currentHoles, props);
          currentOuter = ring;
          currentHoles = [];
        } else if (area < 0 && currentOuter) {
          currentHoles.push(ring);
        }
      }
      if (currentOuter) emitBuildingPolygon(currentOuter, currentHoles, props);
    }

    if (vertexCount === 0) return null;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aRoof', new THREE.Float32BufferAttribute(aRoof, 1));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(aSeed, 1));
    geo.setAttribute('aHeight', new THREE.Float32BufferAttribute(aHeight, 1));
    geo.setAttribute('aDistrict', new THREE.Float32BufferAttribute(aDistrict, 1));
    geo.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
    geo.computeBoundingSphere();

    return new THREE.Mesh(geo, this.materials.building);
  }

  // ---------------------------------------------------------------------------
  // Roads, Traffic Light Trails, Vertical Neon Signs & Lanterns
  // ---------------------------------------------------------------------------
  buildRoadsLayer(tx, ty, layer) {
    const extent = layer.extent || 4096;

    const rPos = [];
    const rUv = [];
    const rCls = [];
    const rIdx = [];
    let rVC = 0;

    const tPos = [];
    const tUv = [];
    const tPhase = [];
    const tSpeed = [];
    const tDir = [];
    const tSegLen = [];
    const tIdx = [];
    let tVC = 0;

    const sPos = [];
    const sUv = [];
    const sIdx = [];
    let sVC = 0;

    const lPos = [];
    const lCol = [];
    const lSize = [];

    const minimapRoads = [];

    const emitSignQuad = (cx, cy, cz, dirX, dirZ, w, h, signIdx) => {
      const col = signIdx % 4;
      const row = Math.floor(signIdx / 4);
      const u0 = col * 0.25;
      const u1 = u0 + 0.25;
      const v0 = 1.0 - (row + 1) * 0.5;
      const v1 = 1.0 - row * 0.5;

      const hw = w * 0.5;
      const hh = h * 0.5;
      const dx = dirX * hw;
      const dz = dirZ * hw;

      const base = sVC;
      sPos.push(
        cx - dx, cy - hh, cz - dz,
        cx + dx, cy - hh, cz + dz,
        cx + dx, cy + hh, cz + dz,
        cx - dx, cy + hh, cz - dz
      );
      sUv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      sIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      sVC += 4;
    };

    const emitTrafficRibbon = (ax, az, bx, bz, perpX, perpZ, segLen, offset, width, y, dir, speed, phase) => {
      const hw = width * 0.5;
      const ox = perpX * offset;
      const oz = perpZ * offset;
      const base = tVC;
      tPos.push(
        ax + ox - perpX * hw, y, az + oz - perpZ * hw,
        ax + ox + perpX * hw, y, az + oz + perpZ * hw,
        bx + ox - perpX * hw, y, bz + oz - perpZ * hw,
        bx + ox + perpX * hw, y, bz + oz + perpZ * hw
      );
      tUv.push(0, 0, 1, 0, 0, segLen, 1, segLen);
      for (let k = 0; k < 4; k++) {
        tPhase.push(phase);
        tSpeed.push(speed);
        tDir.push(dir);
        tSegLen.push(segLen);
      }
      tIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      tVC += 4;
    };

    for (let i = 0; i < layer.length; i++) {
      const feat = layer.feature(i);
      if (feat.type !== 2) continue; // LineString
      const props = feat.properties || {};
      const clsName = props.class || 'minor';
      const style = ROAD_STYLE[clsName];
      if (!style) continue;

      const hw = style.width * 0.5;
      const y = style.y;
      const geoms = feat.loadGeometry();

      for (let g = 0; g < geoms.length; g++) {
        const line = geoms[g];
        if (line.length < 2) continue;

        const pts = [];
        for (let p = 0; p < line.length; p++) {
          pts.push(tilePixelToWorld(TILE_ZOOM, tx, ty, line[p].x, line[p].y, extent));
        }

        if (style.cls >= 1) {
          minimapRoads.push({ cls: style.cls, pts });
        }

        let along = 0;
        let signAccum = 0;
        let lampAccum = 0;

        for (let p = 0; p < pts.length - 1; p++) {
          const a = pts[p];
          const b = pts[p + 1];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 0.8) continue;

          const dirX = dx / segLen;
          const dirZ = dz / segLen;
          const perpX = -dirZ;
          const perpZ = dirX;

          // Road quad (CCW upward +Y normal: (base, base+1, base+2), (base+1, base+3, base+2))
          const base = rVC;
          rPos.push(
            a.x - perpX * hw, y, a.z - perpZ * hw,
            a.x + perpX * hw, y, a.z + perpZ * hw,
            b.x - perpX * hw, y, b.z - perpZ * hw,
            b.x + perpX * hw, y, b.z + perpZ * hw
          );
          rUv.push(0, along, 1, along, 0, along + segLen, 1, along + segLen);
          rCls.push(style.cls, style.cls, style.cls, style.cls);
          rIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
          rVC += 4;

          // Traffic light trails (Indonesia left-hand traffic!)
          if (style.traffic && segLen > 14) {
            const seed = hash2D(a.x * 0.13, a.z * 0.17);
            const laneOff = Math.max(hw * 0.44, 1.9);
            const speed = 13.0 + seed * 10.0;
            // Left lane -> forward headlights/amber & taillights
            emitTrafficRibbon(a.x, a.z, b.x, b.z, perpX, perpZ, segLen, -laneOff, 1.4, y + 0.16, 1.0, speed, seed);
            emitTrafficRibbon(a.x, a.z, b.x, b.z, perpX, perpZ, segLen, -laneOff * 0.38, 1.1, y + 0.14, 0.0, speed * 0.92, seed + 0.31);
            // Right lane -> opposing red taillights & amber headlights
            emitTrafficRibbon(a.x, a.z, b.x, b.z, perpX, perpZ, segLen, laneOff, 1.4, y + 0.16, 0.0, speed * 1.06, seed + 0.62);
            emitTrafficRibbon(a.x, a.z, b.x, b.z, perpX, perpZ, segLen, laneOff * 0.38, 1.1, y + 0.14, 1.0, speed * 0.88, seed + 0.15);
          }

          // Neon signs & hanging lanterns along commercial/lantern corridors
          const midX = (a.x + b.x) * 0.5;
          const midZ = (a.z + b.z) * 0.5;
          const prox = corridorProximity(midX, midZ);

          if ((style.neon || prox.lantern > 0.3) && segLen > 6) {
            // Vertical neon banners along both sides (perpendicular to street like Melawai/Ngarsopuro!)
            const signStep = prox.lantern > 0.35 ? 16 : 28;
            signAccum += segLen;
            while (signAccum >= signStep) {
              signAccum -= signStep;
              const t = Math.max(0.1, Math.min(0.9, 1.0 - signAccum / segLen));
              const sx = a.x + dx * t;
              const sz = a.z + dz * t;
              const sideHash = hash2D(sx * 0.21, sz * 0.21);
              if (sideHash > 0.24) {
                const sIdx = Math.floor(hash2D(sz * 0.31, sx * 0.19) * 8) % 8;
                const sh = 3.2 + sideHash * 2.8;
                const sy = 5.4 + hash2D(sx * 0.4, sz * 0.1) * 4.5;
                emitSignQuad(
                  sx - perpX * (hw + 1.6), sy, sz - perpZ * (hw + 1.6),
                  perpX, perpZ, 1.25, sh, sIdx
                );
              }
              if (sideHash < 0.78) {
                const sIdx = Math.floor(hash2D(sx * 0.37, sz * 0.13) * 8) % 8;
                const sh = 3.0 + (1.0 - sideHash) * 2.8;
                const sy = 5.2 + hash2D(sz * 0.4, sx * 0.2) * 4.8;
                emitSignQuad(
                  sx + perpX * (hw + 1.6), sy, sz + perpZ * (hw + 1.6),
                  perpX, perpZ, 1.25, sh, sIdx
                );
              }
            }
          }

          // Streetlights & overhead glowing orange lanterns (Ngarsopuro / Pasar Gede signature!)
          if (style.cls >= 1 || prox.lantern > 0.25) {
            const lampStep = prox.lantern > 0.4 ? 12 : 34;
            lampAccum += segLen;
            while (lampAccum >= lampStep) {
              lampAccum -= lampStep;
              const t = Math.max(0.05, Math.min(0.95, 1.0 - lampAccum / segLen));
              const lx = a.x + dx * t;
              const lz = a.z + dz * t;

              if (prox.lantern > 0.42) {
                // Overhead warm-orange/red festoon lanterns across corridor
                for (let k = -1; k <= 1; k++) {
                  const off = k * (hw * 0.58);
                  const hOff = k === 0 ? 7.6 : 8.3;
                  lPos.push(lx + perpX * off, hOff, lz + perpZ * off);
                  const isRed = hash2D(lx + k * 5, lz) > 0.65;
                  lCol.push(1.0, isRed ? 0.34 : 0.62, isRed ? 0.10 : 0.18);
                  lSize.push(1.75);
                }
              } else {
                // Classic warm sodium boulevard streetlights
                lPos.push(lx - perpX * (hw + 1.0), 8.2, lz - perpZ * (hw + 1.0));
                lCol.push(1.0, 0.68, 0.32);
                lSize.push(1.9);

                lPos.push(lx + perpX * (hw + 1.0), 8.2, lz + perpZ * (hw + 1.0));
                lCol.push(1.0, 0.68, 0.32);
                lSize.push(1.9);
              }
            }
          }

          along += segLen;
        }
      }
    }

    let roadMesh = null;
    if (rVC > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
      geo.setAttribute('aRoadClass', new THREE.Float32BufferAttribute(rCls, 1));
      geo.setIndex(new THREE.Uint32BufferAttribute(rIdx, 1));
      geo.computeBoundingSphere();
      roadMesh = new THREE.Mesh(geo, this.materials.road);
    }

    let trafficMesh = null;
    if (tVC > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
      geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(tPhase, 1));
      geo.setAttribute('aSpeed', new THREE.Float32BufferAttribute(tSpeed, 1));
      geo.setAttribute('aDir', new THREE.Float32BufferAttribute(tDir, 1));
      geo.setAttribute('aSegLen', new THREE.Float32BufferAttribute(tSegLen, 1));
      geo.setIndex(new THREE.Uint32BufferAttribute(tIdx, 1));
      geo.computeBoundingSphere();
      trafficMesh = new THREE.Mesh(geo, this.materials.traffic);
    }

    let signMesh = null;
    if (sVC > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
      geo.setIndex(new THREE.Uint32BufferAttribute(sIdx, 1));
      geo.computeBoundingSphere();
      signMesh = new THREE.Mesh(geo, this.materials.neonSign);
    }

    let lanternPoints = null;
    if (lPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(lPos, 3));
      geo.setAttribute('aColor', new THREE.Float32BufferAttribute(lCol, 3));
      geo.setAttribute('aSize', new THREE.Float32BufferAttribute(lSize, 1));
      geo.computeBoundingSphere();
      lanternPoints = new THREE.Points(geo, this.materials.lantern);
    }

    return { roadMesh, trafficMesh, signMesh, lanternPoints, minimapRoads };
  }

  // ---------------------------------------------------------------------------
  // Water & Waterway Layer (Kali Pepe, Bengawan Solo, Lakes)
  // ---------------------------------------------------------------------------
  buildWaterLayer(tx, ty, waterLayer, waterwayLayer) {
    const pos = [];
    const idx = [];
    let vc = 0;

    if (waterLayer) {
      const extent = waterLayer.extent || 4096;
      for (let i = 0; i < waterLayer.length; i++) {
        const feat = waterLayer.feature(i);
        if (feat.type !== 3) continue;
        const rings = feat.loadGeometry();
        let outer = null;
        let holes = [];
        const flush = () => {
          if (!outer) return;
          const flat = [];
          for (let k = 0; k < outer.length - 1; k++) {
            const w = tilePixelToWorld(TILE_ZOOM, tx, ty, outer[k].x, outer[k].y, extent);
            flat.push(w.x, w.z);
          }
          const hIdx = [];
          for (const hr of holes) {
            if (hr.length < 4) continue;
            hIdx.push(flat.length / 2);
            for (let k = 0; k < hr.length - 1; k++) {
              const w = tilePixelToWorld(TILE_ZOOM, tx, ty, hr[k].x, hr[k].y, extent);
              flat.push(w.x, w.z);
            }
          }
          const tris = earcut(flat, hIdx.length ? hIdx : undefined, 2);
          const base = vc;
          for (let k = 0; k < flat.length; k += 2) {
            pos.push(flat[k], 0.05, flat[k + 1]);
            vc++;
          }
          for (let k = 0; k < tris.length; k += 3) {
            const a = tris[k], b = tris[k + 1], c = tris[k + 2];
            const crossY = (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2])
                         - (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]);
            if (crossY >= 0) idx.push(base + a, base + b, base + c);
            else idx.push(base + a, base + c, base + b);
          }
        };
        for (const r of rings) {
          if (r.length < 4) continue;
          const area = ringSignedArea(r);
          if (area > 0) { flush(); outer = r; holes = []; }
          else if (area < 0 && outer) holes.push(r);
        }
        flush();
      }
    }

    if (waterwayLayer) {
      const extent = waterwayLayer.extent || 4096;
      for (let i = 0; i < waterwayLayer.length; i++) {
        const feat = waterwayLayer.feature(i);
        if (feat.type !== 2) continue;
        const props = feat.properties || {};
        const hw = props.class === 'river' ? 8.5 : props.class === 'canal' ? 4.5 : 3.0;
        const geoms = feat.loadGeometry();
        for (const line of geoms) {
          for (let p = 0; p < line.length - 1; p++) {
            const a = tilePixelToWorld(TILE_ZOOM, tx, ty, line[p].x, line[p].y, extent);
            const b = tilePixelToWorld(TILE_ZOOM, tx, ty, line[p + 1].x, line[p + 1].y, extent);
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const len = Math.hypot(dx, dz);
            if (len < 1) continue;
            const px = -dz / len * hw;
            const pz = dx / len * hw;
            const base = vc;
            pos.push(
              a.x - px, 0.04, a.z - pz,
              a.x + px, 0.04, a.z + pz,
              b.x - px, 0.04, b.z - pz,
              b.x + px, 0.04, b.z + pz
            );
            idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
            vc += 4;
          }
        }
      }
    }

    if (vc === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(new THREE.Uint32BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, this.materials.water);
  }

  // ---------------------------------------------------------------------------
  // Park / Plaza Layer
  // ---------------------------------------------------------------------------
  buildParksLayer(tx, ty, parkLayer, landuseLayer) {
    const pos = [];
    const idx = [];
    let vc = 0;

    const addLayer = (layer, allowFn) => {
      if (!layer) return;
      const extent = layer.extent || 4096;
      for (let i = 0; i < layer.length; i++) {
        const feat = layer.feature(i);
        if (feat.type !== 3) continue;
        const props = feat.properties || {};
        if (!allowFn(props)) continue;
        const rings = feat.loadGeometry();
        for (const r of rings) {
          if (r.length < 4 || ringSignedArea(r) <= 0) continue;
          const flat = [];
          for (let k = 0; k < r.length - 1; k++) {
            const w = tilePixelToWorld(TILE_ZOOM, tx, ty, r[k].x, r[k].y, extent);
            flat.push(w.x, w.z);
          }
          const tris = earcut(flat, undefined, 2);
          const base = vc;
          for (let k = 0; k < flat.length; k += 2) {
            pos.push(flat[k], 0.03, flat[k + 1]);
            vc++;
          }
          for (let k = 0; k < tris.length; k += 3) {
            const a = tris[k], b = tris[k + 1], c = tris[k + 2];
            const crossY = (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2])
                         - (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]);
            if (crossY >= 0) idx.push(base + a, base + b, base + c);
            else idx.push(base + a, base + c, base + b);
          }
        }
      }
    };

    addLayer(parkLayer, () => true);
    addLayer(landuseLayer, (p) => p.class === 'park' || p.class === 'grass' || p.class === 'stadium' || p.class === 'pitch' || p.class === 'cemetery');

    if (vc === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(new THREE.Uint32BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, this.materials.park);
  }

  // ---------------------------------------------------------------------------
  // Offline Procedural Fallback Tile (guarantees non-empty city even without net)
  // ---------------------------------------------------------------------------
  buildFallbackTile(tx, ty) {
    const group = new THREE.Group();
    const b = tileBoundsWorld(TILE_ZOOM, tx, ty);
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const count = 80;
    const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x161925, emissive: 0x26140a, roughness: 0.4 }), count);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const rx = hash2D(tx * 17 + i, ty * 13);
      const rz = hash2D(ty * 29 + i, tx * 7);
      const bh = 8 + hash2D(i * 3, tx + ty) * 48;
      dummy.position.set(b.minX + rx * w, bh * 0.5, b.minZ + rz * d);
      dummy.scale.set(22 + rx * 28, bh, 22 + rz * 28);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    group.add(inst);
    return {
      tx,
      ty,
      group,
      streets: [{ name: 'SURAKARTA OFFLINE SECTOR', priority: 1, cls: 'primary', pts: [{ x: b.minX, z: (b.minZ + b.maxZ) * 0.5 }, { x: b.maxX, z: (b.minZ + b.maxZ) * 0.5 }] }],
      minimapRoads: [],
      colliders: new Map(),
      lastUsed: performance.now(),
      isFallback: true,
    };
  }

  // ---------------------------------------------------------------------------
  // Live Street Name Lookup (queries loaded OSM tiles)
  // ---------------------------------------------------------------------------
  getNearestStreetName(wx, wz) {
    const maxDistSq = 150 * 150;
    let bestName = '';
    let bestScore = Infinity;

    for (const tile of this.tiles.values()) {
      for (let i = 0; i < tile.streets.length; i++) {
        const st = tile.streets[i];
        const pts = st.pts;
        for (let p = 0; p < pts.length - 1; p++) {
          const dSq = distToSegmentSq(wx, wz, pts[p].x, pts[p].z, pts[p + 1].x, pts[p + 1].z);
          if (dSq > maxDistSq) continue;
          // Strongly favor named major arterials when flying near boulevards
          const score = Math.sqrt(dSq) + st.priority * 20;
          if (score < bestScore) {
            bestScore = score;
            bestName = st.name;
          }
        }
      }
    }
    return bestName || 'SURAKARTA CORE';
  }

  getMinimapRoads() {
    const out = [];
    for (const tile of this.tiles.values()) {
      for (let i = 0; i < tile.minimapRoads.length; i++) {
        out.push(tile.minimapRoads[i]);
      }
    }
    return out;
  }

  // Gentle street-level AABB push-out collision so camera slides smoothly along walls
  resolveBuildingCollision(x, y, z, radius = 3.0) {
    if (y > 42) return { x, z };
    const ct = worldToTile(x, z, TILE_ZOOM);
    const cs = 40;
    const gx = Math.floor(x / cs);
    const gz = Math.floor(z / cs);

    let nx = x;
    let nz = z;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const tile = this.tiles.get(this.key(ct.x + dx, ct.y + dy));
        if (!tile) continue;
        for (let cx = gx - 1; cx <= gx + 1; cx++) {
          for (let cz = gz - 1; cz <= gz + 1; cz++) {
            const list = tile.colliders.get(`${cx},${cz}`);
            if (!list) continue;
            for (let i = 0; i < list.length; i++) {
              const b = list[i];
              if (y >= b.h + 1.5) continue;
              const closestX = Math.max(b.minX, Math.min(nx, b.maxX));
              const closestZ = Math.max(b.minZ, Math.min(nz, b.maxZ));
              const distX = nx - closestX;
              const distZ = nz - closestZ;
              const distSq = distX * distX + distZ * distZ;
              if (distSq < radius * radius) {
                if (distSq > 0.0001) {
                  const dist = Math.sqrt(distSq);
                  const push = radius - dist;
                  nx += (distX / dist) * push;
                  nz += (distZ / dist) * push;
                } else {
                  // Inside box: push out nearest edge
                  const toL = Math.abs(nx - b.minX);
                  const toR = Math.abs(b.maxX - nx);
                  const toT = Math.abs(nz - b.minZ);
                  const toB = Math.abs(b.maxZ - nz);
                  const m = Math.min(toL, toR, toT, toB);
                  if (m === toL) nx = b.minX - radius;
                  else if (m === toR) nx = b.maxX + radius;
                  else if (m === toT) nz = b.minZ - radius;
                  else nz = b.maxZ + radius;
                }
              }
            }
          }
        }
      }
    }
    return { x: nx, z: nz };
  }
}
