// Tactical Visor HUD Controller (matches reference aerial & street-level HUD)
// Top-left street/heading, top-center compass tape, top-right WIB/DMS/ALT/SPD/FR,
// bottom-left SEARCH AREAS, bottom-center RX waveform + typewriter, toggleable radar minimap.

import {
  formatDMS,
  headingToCardinal,
  headingFromDir,
  worldToLatLon,
  SURAKARTA_SECTORS,
} from './geo.js';

export class TacticalHUD {
  constructor(callbacks = {}) {
    this.cb = callbacks;

    this.root = document.getElementById('hud-root');
    this.elLocation = document.getElementById('hud-location');
    this.elSubline = document.getElementById('hud-subline');
    this.elClock = document.getElementById('hud-clock');
    this.elLat = document.getElementById('hud-lat');
    this.elLon = document.getElementById('hud-lon');
    this.elAlt = document.getElementById('hud-alt');
    this.elSpd = document.getElementById('hud-spd');
    this.elFr = document.getElementById('hud-fr');
    this.elHeadingDeg = document.getElementById('hud-heading-deg');
    this.elSectorList = document.getElementById('hud-sectors');
    this.elRxChannel = document.getElementById('hud-rx-ch');
    this.elRxText = document.getElementById('hud-rx-text');
    this.elMinimapWrap = document.getElementById('hud-minimap-wrap');
    this.elHelpModal = document.getElementById('help-modal');
    this.elStatusPill = document.getElementById('hud-mode-btn');
    this.elTourBtn = document.getElementById('hud-tour-btn');
    this.elAudioBtn = document.getElementById('hud-audio-btn');
    this.elMapBtn = document.getElementById('hud-map-btn');
    this.elTileTag = document.getElementById('hud-tile-tag');

    this.compassCanvas = document.getElementById('hud-compass');
    this.compassCtx = this.compassCanvas.getContext('2d');

    this.waveCanvas = document.getElementById('hud-rx-wave');
    this.waveCtx = this.waveCanvas.getContext('2d');

    this.minimapCanvas = document.getElementById('hud-minimap');
    this.minimapCtx = this.minimapCanvas.getContext('2d');

    // Typewriter state
    this.fullMessage = 'Uplink Surakarta online // Pilih Search Area atau jelajah bebas.';
    this.typedChars = 0;
    this.typeAccum = 0;
    this.rxActivity = 0.35;

    // UI visibility toggles
    this.pureHud = false;
    this.minimapOpen = false;
    this.helpOpen = false;
    this.frameCount = 0;
    this.lastClockSec = -1;
    this.lastSectorSig = '';

    this.buildSectorRows();
    this.bindButtons();
  }

  buildSectorRows() {
    this.sectorRows = [];
    this.elSectorList.innerHTML = '';
    SURAKARTA_SECTORS.forEach((sec, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sector-row';
      btn.dataset.index = String(idx);
      btn.innerHTML = `
        <span class="sector-bar"></span>
        <span class="sector-name">${sec.name}</span>
        <span class="sector-status">WAIT</span>
      `;
      btn.addEventListener('click', () => {
        if (this.cb.onSelectSector) this.cb.onSelectSector(idx);
      });
      this.elSectorList.appendChild(btn);
      this.sectorRows.push({
        btn,
        statusEl: btn.querySelector('.sector-status'),
      });
    });
  }

  bindButtons() {
    if (this.elStatusPill) {
      this.elStatusPill.addEventListener('click', () => this.cb.onToggleMode && this.cb.onToggleMode());
    }
    if (this.elTourBtn) {
      this.elTourBtn.addEventListener('click', () => this.cb.onToggleTour && this.cb.onToggleTour());
    }
    if (this.elAudioBtn) {
      this.elAudioBtn.addEventListener('click', () => {
        if (!this.cb.onToggleAudio) return;
        const on = this.cb.onToggleAudio();
        this.elAudioBtn.classList.toggle('active', on);
        this.elAudioBtn.textContent = on ? '[M] SFX ON' : '[M] AUDIO';
      });
    }
    if (this.elMapBtn) {
      this.elMapBtn.addEventListener('click', () => this.toggleMinimap());
    }
    const helpBtn = document.getElementById('hud-help-btn');
    if (helpBtn) helpBtn.addEventListener('click', () => this.toggleHelp());
    const helpClose = document.getElementById('help-close');
    if (helpClose) helpClose.addEventListener('click', () => this.toggleHelp(false));
    const pureBtn = document.getElementById('hud-pure-btn');
    if (pureBtn) pureBtn.addEventListener('click', () => this.togglePureHud());
  }

  setMessage(text, channel = '01') {
    if (this.fullMessage === text && this.elRxChannel.textContent === channel) return;
    this.fullMessage = text;
    this.typedChars = 0;
    this.typeAccum = 0;
    this.rxActivity = 1.0;
    this.elRxChannel.textContent = channel;
  }

  setTileCount(count, anyFallback) {
    if (!this.elTileTag) return;
    this.elTileTag.textContent = anyFallback
      ? `TILE ${count} · LOCAL`
      : `OSM ${count} TILES`;
  }

  toggleMinimap(force) {
    this.minimapOpen = typeof force === 'boolean' ? force : !this.minimapOpen;
    this.elMinimapWrap.classList.toggle('hidden', !this.minimapOpen);
    if (this.elMapBtn) this.elMapBtn.classList.toggle('active', this.minimapOpen);
  }

  toggleHelp(force) {
    this.helpOpen = typeof force === 'boolean' ? force : !this.helpOpen;
    this.elHelpModal.classList.toggle('hidden', !this.helpOpen);
  }

  togglePureHud() {
    this.pureHud = !this.pureHud;
    this.root.classList.toggle('pure-hud', this.pureHud);
  }

  update(dt, time, state) {
    this.frameCount++;

    // Location & subline
    const loc = state.locationName || 'SURAKARTA CORE';
    if (this.elLocation.textContent !== loc) {
      this.elLocation.textContent = loc;
    }

    let sub = '';
    if (state.tourActive) {
      sub = `AUTOPILOT // ${headingToCardinal(state.headingDeg)}`;
    } else if (state.mode === 'street' || state.pos.y <= 18.0) {
      sub = 'STREET LEVEL';
    } else {
      sub = `HEADING ${headingToCardinal(state.headingDeg)}`;
    }
    if (this.elSubline.textContent !== sub) {
      this.elSubline.textContent = sub;
    }

    // Active button states
    if (this.elStatusPill) {
      this.elStatusPill.classList.toggle('active', state.mode === 'street');
      this.elStatusPill.textContent = state.mode === 'street' ? '[V] DRONE' : '[V] STREET';
    }
    if (this.elTourBtn) {
      this.elTourBtn.classList.toggle('active', state.tourActive);
    }

    // Live WIB Clock (UTC+7)
    const nowMs = Date.now() + 7 * 3600 * 1000;
    const d = new Date(nowMs);
    const sec = d.getUTCSeconds();
    if (sec !== this.lastClockSec) {
      this.lastClockSec = sec;
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mm = String(d.getUTCMinutes()).padStart(2, '0');
      const ss = String(sec).padStart(2, '0');
      this.elClock.textContent = `${hh}:${mm}:${ss}`;
    }

    // Live DMS Lat/Lon
    const { lat, lon } = worldToLatLon(state.pos.x, state.pos.z);
    this.elLat.textContent = formatDMS(lat, 'N', 'S');
    this.elLon.textContent = formatDMS(lon, 'E', 'W');

    // ALT formatting matching reference images (124 M when high, 002.6 M when low)
    if (state.pos.y < 20) {
      this.elAlt.textContent = `${state.pos.y.toFixed(1).padStart(5, '0')} M`;
    } else {
      this.elAlt.textContent = `${String(Math.round(state.pos.y)).padStart(3, '0')} M`;
    }

    // SPD & FR
    this.elSpd.textContent = `${String(Math.round(state.speedKmh)).padStart(4, '0')} KM/H`;
    this.elFr.textContent = String(this.frameCount).padStart(6, '0');

    // Heading degrees
    const hInt = Math.round(state.headingDeg) % 360;
    this.elHeadingDeg.textContent = `${String(hInt).padStart(3, '0')}°`;

    // Compass tape canvas
    this.drawCompass(state.headingDeg, state.pos, state.targetSectorIdx);

    // Sector statuses
    const sig = state.sectorStates.map((s) => `${s.status}:${Math.floor(s.progress * 10)}`).join('|');
    if (sig !== this.lastSectorSig) {
      this.lastSectorSig = sig;
      state.sectorStates.forEach((st, idx) => {
        const row = this.sectorRows[idx];
        row.btn.classList.toggle('scanning', st.status === 'SCAN');
        row.btn.classList.toggle('done', st.status === 'DONE');
        if (st.status === 'SCAN') {
          row.statusEl.textContent = 'SCAN.';
        } else if (st.status === 'DONE') {
          row.statusEl.textContent = 'DONE';
        } else {
          row.statusEl.textContent = 'WAIT';
        }
      });
    }

    // Typewriter RX box
    if (this.typedChars < this.fullMessage.length) {
      this.typeAccum += dt * 36;
      const next = Math.min(this.fullMessage.length, Math.floor(this.typeAccum));
      if (next !== this.typedChars) {
        this.typedChars = next;
        this.elRxText.textContent = this.fullMessage.slice(0, this.typedChars);
      }
      this.rxActivity = Math.max(this.rxActivity, 0.85);
    } else {
      this.rxActivity = Math.max(0.18 + Math.min(0.4, state.speedKmh / 900), this.rxActivity - dt * 0.6);
    }

    this.drawWaveform(time, state.isScanning ? 1.0 : this.rxActivity);

    // Optional live tactical radar minimap
    if (this.minimapOpen) {
      this.drawMinimap(state.pos, state.headingDeg, state.minimapRoads, state.sectorStates);
    }
  }

  drawCompass(headingDeg, pos, targetIdx) {
    const ctx = this.compassCtx;
    const w = this.compassCanvas.width;
    const h = this.compassCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const pxPerDeg = 4.2;

    // Horizontal tick marks (-50° .. +50° around current heading)
    const startDeg = Math.floor((headingDeg - 50) / 5) * 5;
    const endDeg = Math.ceil((headingDeg + 50) / 5) * 5;

    ctx.textAlign = 'center';
    ctx.font = '600 10px "JetBrains Mono", monospace';

    for (let deg = startDeg; deg <= endDeg; deg += 5) {
      const diff = deg - headingDeg;
      const x = cx + diff * pxPerDeg;
      if (x < 4 || x > w - 4) continue;

      const edgeFade = Math.min(1, Math.min(x, w - x) / 68);
      const isMajor = ((deg % 15) + 15) % 15 === 0;
      const norm = ((deg % 360) + 360) % 360;

      ctx.strokeStyle = `rgba(255, 255, 255, ${edgeFade * (isMajor ? 0.62 : 0.25)})`;
      ctx.lineWidth = isMajor ? 1.4 : 1.0;
      ctx.beginPath();
      ctx.moveTo(x, isMajor ? 6 : 12);
      ctx.lineTo(x, 22);
      ctx.stroke();

      if (norm === 0 || norm === 90 || norm === 180 || norm === 270) {
        const lbl = norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S' : 'W';
        ctx.fillStyle = `rgba(255, 255, 255, ${edgeFade * 0.7})`;
        ctx.fillText(lbl, x, 36);
      }
    }

    // Target sector bearing orange diamond pip
    const targetSec = SURAKARTA_SECTORS[targetIdx];
    if (targetSec) {
      const bDeg = headingFromDir(targetSec.worldX - pos.x, targetSec.worldZ - pos.z);
      let d = bDeg - headingDeg;
      while (d > 180) d -= 360;
      while (d < -180) d += 360;
      const tx = Math.max(14, Math.min(w - 14, cx + d * pxPerDeg));
      ctx.fillStyle = '#ff5a26';
      ctx.beginPath();
      ctx.moveTo(tx, 2);
      ctx.lineTo(tx + 4.5, 6.5);
      ctx.lineTo(tx, 11);
      ctx.lineTo(tx - 4.5, 6.5);
      ctx.closePath();
      ctx.fill();
    }

    // Center orange upward pointer triangle
    ctx.fillStyle = '#ff5a26';
    ctx.beginPath();
    ctx.moveTo(cx, 25);
    ctx.lineTo(cx - 5, 34);
    ctx.lineTo(cx + 5, 34);
    ctx.closePath();
    ctx.fill();
  }

  drawWaveform(time, energy) {
    const ctx = this.waveCtx;
    const w = this.waveCanvas.width;
    const h = this.waveCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const bars = 26;
    const gap = w / bars;
    const cy = h * 0.5;

    for (let i = 0; i < bars; i++) {
      const x = i * gap + gap * 0.5;
      const env = Math.sin((i / (bars - 1)) * Math.PI);
      const wave =
        Math.abs(Math.sin(time * 9.5 + i * 0.72)) * 0.55 +
        Math.abs(Math.cos(time * 15.3 - i * 1.13)) * 0.45;
      const barH = Math.max(2, wave * env * energy * (h - 6));

      ctx.fillStyle = `rgba(255, 112, 56, ${0.42 + 0.55 * energy * env})`;
      ctx.fillRect(x - 1.2, cy - barH * 0.5, 2.4, barH);
    }
  }

  drawMinimap(pos, headingDeg, roads, sectorStates) {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const scale = 0.055; // pixels per meter (~1.8km radius visible)

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(8, 10, 14, 0.86)';
    ctx.fillRect(0, 0, w, h);

    // Subtle radar grid rings
    ctx.strokeStyle = 'rgba(255, 110, 52, 0.14)';
    ctx.lineWidth = 1;
    [35, 70, 105].forEach((r) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Live OSM roads around player
    if (roads && roads.length) {
      for (let i = 0; i < roads.length; i++) {
        const rd = roads[i];
        ctx.strokeStyle =
          rd.cls >= 3
            ? 'rgba(255, 175, 92, 0.65)'
            : rd.cls === 2
              ? 'rgba(255, 130, 72, 0.36)'
              : 'rgba(180, 180, 195, 0.18)';
        ctx.lineWidth = rd.cls >= 3 ? 1.8 : 1.0;
        ctx.beginPath();
        for (let p = 0; p < rd.pts.length; p++) {
          const sx = cx + (rd.pts[p].x - pos.x) * scale;
          const sy = cy + (rd.pts[p].z - pos.z) * scale;
          if (p === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
    }

    // 5 Surakarta Search Areas
    ctx.font = '600 8px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    SURAKARTA_SECTORS.forEach((sec, idx) => {
      const sx = cx + (sec.worldX - pos.x) * scale;
      const sy = cy + (sec.worldZ - pos.z) * scale;
      const clampedX = Math.max(10, Math.min(w - 10, sx));
      const clampedY = Math.max(10, Math.min(h - 10, sy));
      const st = sectorStates[idx]?.status || 'WAIT';
      const col = st === 'DONE' ? '#2ef2c9' : '#ff5a26';

      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, st === 'SCAN' ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    });

    // Player heading cone
    const hRad = headingDeg * (Math.PI / 180);
    const dirX = Math.sin(hRad);
    const dirY = -Math.cos(hRad);
    ctx.fillStyle = 'rgba(255, 120, 64, 0.20)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 26, Math.atan2(dirY, dirX) - 0.45, Math.atan2(dirY, dirX) + 0.45);
    ctx.closePath();
    ctx.fill();

    // Player dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
}
