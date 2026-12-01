/**
 * Seletor Geográfico + Modelagem Direta de Telhado no Mapa Satélite (Leaflet + Google Maps)
 * Fluxo único que funciona 100% no navegador (localhost e GitHub Pages):
 * - Modo 'pin': clicar ou arrastar o marcador define a coordenada e consulta NASA POWER
 * - Modo 'roof': clicar nos cantos do telhado desenha o polígono geodésico diretamente no satélite
 *   e calcula área total (m²), área útil (-15% NBR), dimensões, orientação e capacidade de módulos
 * - Modo 'line': clicar em 2 pontos traça linhas auxiliares com distância real em metros
 * - Histórico completo de desfazer (Voltar / Ctrl+Z)
 */

import { parseGoogleMapsInput } from '../engine/solarGeometry.js';

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_M = 6378137;

function distanceMeters(p1, p2) {
  const dLat = (p2.lat - p1.lat) * DEG_TO_RAD;
  const dLon = (p2.lon - p1.lon) * DEG_TO_RAD;
  const lat1 = p1.lat * DEG_TO_RAD;
  const lat2 = p2.lat * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function projectToLocalMeters(pts, refLat, refLon) {
  const cosLat = Math.cos(refLat * DEG_TO_RAD);
  return pts.map((p) => ({
    x: (p.lon - refLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat,
    y: (p.lat - refLat) * DEG_TO_RAD * EARTH_RADIUS_M,
  }));
}

function computeRoofMetricsFromLatLngs(pts, moduleAreaM2 = 2.58) {
  if (!pts || pts.length < 3) return null;

  const refLat = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const refLon = pts.reduce((s, p) => s + p.lon, 0) / pts.length;
  const local = projectToLocalMeters(pts, refLat, refLon);

  let area2 = 0;
  let perimM = 0;
  let bestLen = -1;
  let bdx = 1;
  let bdy = 0;

  for (let i = 0; i < local.length; i++) {
    const p1 = local[i];
    const p2 = local[(i + 1) % local.length];
    area2 += p1.x * p2.y - p2.x * p1.y;
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    perimM += len;
    if (len > bestLen) {
      bestLen = len;
      bdx = p2.x - p1.x;
      bdy = p2.y - p1.y;
    }
  }

  const totalRoofAreaM2 = Number((Math.abs(area2) * 0.5).toFixed(1));
  const usableAreaM2 = Number((totalRoofAreaM2 * 0.85).toFixed(1));

  // Dimensões aproximadas pelo retângulo envolvente rotacionado ao longo da maior aresta
  const edgeAngle = Math.atan2(bdy, bdx);
  const cosA = Math.cos(-edgeAngle);
  const sinA = Math.sin(-edgeAngle);
  const rotXs = local.map((p) => p.x * cosA - p.y * sinA);
  const rotYs = local.map((p) => p.x * sinA + p.y * cosA);
  const dimA = Number((Math.max(...rotXs) - Math.min(...rotXs)).toFixed(1));
  const dimB = Number((Math.max(...rotYs) - Math.min(...rotYs)).toFixed(1));

  // Orientação (azimute perpendicular à maior aresta / cumeeira)
  // Em coordenadas locais (x = Leste, y = Norte), azimute = atan2(nx, ny)
  const normals = [
    [-bdy, bdx],
    [bdy, -bdx],
  ];
  const idealAz = refLat < 0 ? 0 : 180;
  const candidates = normals.map(([nx, ny]) => ((Math.atan2(nx, ny) * 180) / Math.PI + 360) % 360);
  const angDist = (a, b) => {
    const d = Math.abs(a - b) % 360;
    return Math.min(d, 360 - d);
  };
  const az = Math.round(
    candidates.reduce((best, c) => (angDist(c, idealAz) < angDist(best, idealAz) ? c : best))
  ) % 360;

  const dirs = [
    [0, 'Norte (N)'],
    [45, 'Nordeste (NE)'],
    [90, 'Leste (L)'],
    [135, 'Sudeste (SE)'],
    [180, 'Sul (S)'],
    [225, 'Sudoeste (SO)'],
    [270, 'Oeste (O)'],
    [315, 'Noroeste (NO)'],
    [360, 'Norte (N)'],
  ];
  const dirLabel = dirs.reduce((best, d) => (Math.abs(d[0] - az) < Math.abs(best[0] - az) ? d : best))[1];

  return {
    ok: true,
    totalRoofAreaM2,
    usableAreaM2,
    perimeterM: Number(perimM.toFixed(1)),
    dimensionsM: { width: Math.min(dimA, dimB), length: Math.max(dimA, dimB) },
    detectedAzimuthDeg: az,
    detectedOrientationLabel: `${az}° — ${dirLabel}`,
    recommendedTiltDeg: Math.max(10, Math.min(35, Math.round(Math.abs(refLat)))),
    maxModulesFit: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, moduleAreaM2))),
    vertexCount: pts.length,
    centerLat: Number(refLat.toFixed(6)),
    centerLon: Number(refLon.toFixed(6)),
  };
}

export class MapPicker {
  constructor({
    mapContainerId,
    initialLat,
    initialLon,
    onSelectCoords,
    onRoofChange,
    onToolStateChange,
    getModuleAreaM2,
  }) {
    this.mapContainerId = mapContainerId;
    this.lat = initialLat;
    this.lon = initialLon;
    this.onSelectCoords = onSelectCoords;
    this.onRoofChange = onRoofChange || (() => {});
    this.onToolStateChange = onToolStateChange || (() => {});
    this.getModuleAreaM2 = getModuleAreaM2 || (() => 2.58);

    this.map = null;
    this.marker = null;
    this.tileLayer = null;
    this.currentLayerType = 'hybrid';

    // Modelagem integrada no mapa satélite
    this.toolMode = 'pin'; // 'pin' | 'roof' | 'line'
    this.roofPoints = [];  // [{lat, lon}]
    this.auxLines = [];    // [{p1: {lat, lon}, p2: {lat, lon}}]
    this.pendingLineStart = null;
    this.history = [];
    this.drawLayer = null;

    this.initMap();
  }

  initMap() {
    const el = document.getElementById(this.mapContainerId);
    if (!el) return;

    if (typeof window.L === 'undefined') {
      el.innerHTML = `
        <div class="map-offline-fallback">
          <strong>Mapa interativo indisponível offline.</strong><br/>
          Você ainda pode colar um link do Google Maps ou informar Latitude/Longitude manualmente acima.
        </div>
      `;
      return;
    }

    const L = window.L;
    this.map = L.map(this.mapContainerId, {
      center: [this.lat, this.lon],
      zoom: 16,
      zoomControl: true,
    });

    this.setLayer('hybrid');
    this.drawLayer = L.layerGroup().addTo(this.map);

    const pinIcon = L.divIcon({
      className: 'agrosol-map-pin',
      html: `<div class="pin-pulse"></div><div class="pin-core"></div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });

    this.marker = L.marker([this.lat, this.lon], {
      draggable: true,
      icon: pinIcon,
    }).addTo(this.map);

    // Clique no mapa respeita o modo ativo: pin | roof | line
    this.map.on('click', (e) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lon = Number(e.latlng.lng.toFixed(6));

      if (this.toolMode === 'roof') {
        this.pushHistory();
        this.roofPoints.push({ lat, lon });
        this.redrawOverlays();
        this.emitRoofMetrics();
        this.emitToolState();
        return;
      }

      if (this.toolMode === 'line') {
        this.pushHistory();
        if (!this.pendingLineStart) {
          this.pendingLineStart = { lat, lon };
        } else {
          this.auxLines.push({ p1: this.pendingLineStart, p2: { lat, lon } });
          this.pendingLineStart = null;
        }
        this.redrawOverlays();
        this.emitToolState();
        return;
      }

      // Modo 'pin': move o marcador e define o local da instalação
      this.moveTo(lat, lon, true, Math.max(this.map.getZoom(), 18));
      this.onSelectCoords(lat, lon, 'Ponto selecionado no mapa');
    });

    this.marker.on('dragend', () => {
      const pos = this.marker.getLatLng();
      const lat = Number(pos.lat.toFixed(6));
      const lon = Number(pos.lng.toFixed(6));
      this.lat = lat;
      this.lon = lon;
      this.onSelectCoords(lat, lon, 'Marcador ajustado no telhado');
    });

    this.emitToolState();
  }

  setToolMode(mode) {
    this.toolMode = mode;
    if (mode !== 'line') {
      this.pendingLineStart = null;
    }
    const container = this.map?.getContainer();
    if (container) {
      container.style.cursor = mode === 'pin' ? '' : 'crosshair';
    }
    this.redrawOverlays();
    this.emitToolState();
  }

  pushHistory() {
    this.history.push({
      roofPoints: this.roofPoints.map((p) => ({ ...p })),
      auxLines: this.auxLines.map((l) => ({ p1: { ...l.p1 }, p2: { ...l.p2 } })),
      pendingLineStart: this.pendingLineStart ? { ...this.pendingLineStart } : null,
    });
    if (this.history.length > 60) {
      this.history.shift();
    }
  }

  undo() {
    if (this.history.length === 0) return false;
    const prev = this.history.pop();
    this.roofPoints = prev.roofPoints;
    this.auxLines = prev.auxLines;
    this.pendingLineStart = prev.pendingLineStart;
    this.redrawOverlays();
    this.emitRoofMetrics();
    this.emitToolState();
    return true;
  }

  clearDrawing() {
    if (this.roofPoints.length === 0 && this.auxLines.length === 0 && !this.pendingLineStart) {
      return;
    }
    this.pushHistory();
    this.roofPoints = [];
    this.auxLines = [];
    this.pendingLineStart = null;
    this.redrawOverlays();
    this.emitRoofMetrics();
    this.emitToolState();
  }

  recalculateRoofMetrics() {
    this.emitRoofMetrics();
  }

  emitRoofMetrics() {
    const metrics = computeRoofMetricsFromLatLngs(this.roofPoints, this.getModuleAreaM2());
    this.onRoofChange(metrics, {
      vertexCount: this.roofPoints.length,
      lineCount: this.auxLines.length,
    });
  }

  emitToolState() {
    this.onToolStateChange({
      toolMode: this.toolMode,
      canUndo: this.history.length > 0,
      vertexCount: this.roofPoints.length,
      lineCount: this.auxLines.length,
      hasPendingLine: Boolean(this.pendingLineStart),
    });
  }

  redrawOverlays() {
    if (!this.drawLayer || typeof window.L === 'undefined') return;
    const L = window.L;
    this.drawLayer.clearLayers();

    // 1. Polígono do telhado
    if (this.roofPoints.length >= 2) {
      const latlngs = this.roofPoints.map((p) => [p.lat, p.lon]);
      if (this.roofPoints.length >= 3) {
        L.polygon(latlngs, {
          color: '#14452F',
          weight: 2.5,
          fillColor: '#1E6B47',
          fillOpacity: 0.32,
          interactive: false,
        }).addTo(this.drawLayer);
      } else {
        L.polyline(latlngs, {
          color: '#14452F',
          weight: 2.5,
          dashArray: '5, 5',
          interactive: false,
        }).addTo(this.drawLayer);
      }
    }

    // Vértices numerados do telhado
    this.roofPoints.forEach((p, idx) => {
      const icon = L.divIcon({
        className: 'roof-vertex-pin',
        html: `<span>${idx + 1}</span>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      L.marker([p.lat, p.lon], { icon, interactive: false }).addTo(this.drawLayer);
    });

    // 2. Linhas auxiliares com distância em metros
    this.auxLines.forEach((seg) => {
      L.polyline(
        [
          [seg.p1.lat, seg.p1.lon],
          [seg.p2.lat, seg.p2.lon],
        ],
        {
          color: '#C88A1E',
          weight: 3,
          interactive: false,
        }
      ).addTo(this.drawLayer);

      [seg.p1, seg.p2].forEach((pt) => {
        L.circleMarker([pt.lat, pt.lon], {
          radius: 4.5,
          color: '#18201C',
          weight: 1.5,
          fillColor: '#C88A1E',
          fillOpacity: 1,
          interactive: false,
        }).addTo(this.drawLayer);
      });

      const distM = distanceMeters(seg.p1, seg.p2).toFixed(1);
      const midLat = (seg.p1.lat + seg.p2.lat) / 2;
      const midLon = (seg.p1.lon + seg.p2.lon) / 2;
      const labelIcon = L.divIcon({
        className: 'roof-line-label',
        html: `<span>${distM} m</span>`,
        iconSize: [58, 20],
        iconAnchor: [29, 10],
      });
      L.marker([midLat, midLon], { icon: labelIcon, interactive: false }).addTo(this.drawLayer);
    });

    // Ponto inicial de linha em andamento
    if (this.pendingLineStart) {
      L.circleMarker([this.pendingLineStart.lat, this.pendingLineStart.lon], {
        radius: 6,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#C88A1E',
        fillOpacity: 1,
        interactive: false,
      }).addTo(this.drawLayer);
    }
  }

  setLayer(type) {
    if (!this.map || typeof window.L === 'undefined') return;
    const L = window.L;
    this.currentLayerType = type;

    if (this.tileLayer) {
      this.map.removeLayer(this.tileLayer);
    }

    if (type === 'hybrid') {
      this.tileLayer = L.tileLayer(
        'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
        {
          subdomains: ['0', '1', '2', '3'],
          maxZoom: 21,
          attribution: 'Map data © Google',
        }
      );
    } else if (type === 'streets') {
      this.tileLayer = L.tileLayer(
        'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
        {
          subdomains: ['0', '1', '2', '3'],
          maxZoom: 21,
          attribution: 'Map data © Google',
        }
      );
    } else {
      this.tileLayer = L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          maxZoom: 19,
          attribution: '© OpenStreetMap',
        }
      );
    }

    this.tileLayer.addTo(this.map);
  }

  invalidateSize() {
    if (!this.map) return;
    setTimeout(() => {
      this.map.invalidateSize();
      this.map.panTo([this.lat, this.lon], { animate: false });
    }, 60);
  }

  moveTo(lat, lon, pan = true, zoom = null) {
    this.lat = Number(lat);
    this.lon = Number(lon);
    if (!this.map || !this.marker) return;
    this.marker.setLatLng([this.lat, this.lon]);
    if (pan) {
      if (zoom !== null) {
        this.map.setView([this.lat, this.lon], zoom, { animate: true });
      } else {
        this.map.panTo([this.lat, this.lon], { animate: true });
      }
    }
  }

  async autocompleteAddress(query) {
    const cleaned = (query || '').trim();
    if (cleaned.length < 3) return [];

    const parsed = parseGoogleMapsInput(cleaned);
    if (parsed) {
      return [
        {
          lat: parsed.lat,
          lon: parsed.lon,
          title: `Coordenadas Google Maps (${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)})`,
          subtitle: 'Clique para centralizar o satélite neste ponto e modelar o telhado',
          isCoords: true,
        },
      ];
    }

    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&countrycodes=br&q=${encodeURIComponent(cleaned)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return [];
      const items = await res.json();
      return items.map((item) => {
        const parts = item.display_name.split(',').map((s) => s.trim());
        return {
          lat: Number(parseFloat(item.lat).toFixed(6)),
          lon: Number(parseFloat(item.lon).toFixed(6)),
          title: parts.slice(0, 2).join(', '),
          subtitle: parts.slice(2, 5).join(', '),
          fullLabel: parts.slice(0, 3).join(', '),
        };
      });
    } catch {
      return [];
    }
  }

  async searchOrParse(query) {
    const cleaned = (query || '').trim();
    if (!cleaned) return { ok: false, message: 'Digite um endereço ou cole um link do Google Maps.' };

    const parsed = parseGoogleMapsInput(cleaned);
    if (parsed) {
      this.moveTo(parsed.lat, parsed.lon, true, 19);
      this.onSelectCoords(parsed.lat, parsed.lon, 'Coordenadas / Link Google Maps');
      return { ok: true, lat: parsed.lat, lon: parsed.lon, label: 'Coordenadas Google Maps' };
    }

    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(cleaned)}`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error('Falha na busca');
      const items = await res.json();
      if (!items || items.length === 0) {
        return { ok: false, message: 'Local não encontrado. Tente incluir a cidade/estado ou cole o link do Google Maps.' };
      }

      const lat = Number(parseFloat(items[0].lat).toFixed(6));
      const lon = Number(parseFloat(items[0].lon).toFixed(6));
      const shortName = items[0].display_name.split(',').slice(0, 3).join(',');
      this.moveTo(lat, lon, true, 19);
      this.onSelectCoords(lat, lon, shortName);
      return { ok: true, lat, lon, label: shortName };
    } catch {
      return { ok: false, message: 'Erro ao buscar endereço. Cole as coordenadas (lat, lon) ou clique no mapa.' };
    }
  }
}
