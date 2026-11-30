/**
 * Seletor Geográfico Interativo (Google Maps Satélite/Híbrido via Leaflet)
 * Permite ao engenheiro:
 * - Clicar ou arrastar o pino diretamente sobre o telhado/fazenda no satélite do Google Maps
 * - Colar um link do Google Maps (@lat,lng ou ?q=lat,lng) ou coordenadas diretas
 * - Pesquisar cidade/endereço/propriedade
 * - Sincronizar automaticamente com a API NASA POWER (GHI + T2M reais)
 */

import { parseGoogleMapsInput } from '../engine/solarGeometry.js';

export class MapPicker {
  constructor({ mapContainerId, initialLat, initialLon, onSelectCoords }) {
    this.mapContainerId = mapContainerId;
    this.lat = initialLat;
    this.lon = initialLon;
    this.onSelectCoords = onSelectCoords;
    this.map = null;
    this.marker = null;
    this.tileLayer = null;
    this.currentLayerType = 'hybrid';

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
      zoom: 14,
      zoomControl: true,
    });

    this.setLayer('hybrid');

    // Pino arrastável de alta visibilidade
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

    // Clique no mapa move o pino e dispara cálculo
    this.map.on('click', (e) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lon = Number(e.latlng.lng.toFixed(6));
      this.moveTo(lat, lon, false);
      this.onSelectCoords(lat, lon, 'Ponto selecionado no mapa');
    });

    // Arrastar o pino também atualiza
    this.marker.on('dragend', () => {
      const pos = this.marker.getLatLng();
      const lat = Number(pos.lat.toFixed(6));
      const lon = Number(pos.lng.toFixed(6));
      this.lat = lat;
      this.lon = lon;
      this.onSelectCoords(lat, lon, 'Pino ajustado no telhado');
    });
  }

  setLayer(type) {
    if (!this.map || typeof window.L === 'undefined') return;
    const L = window.L;
    this.currentLayerType = type;

    if (this.tileLayer) {
      this.map.removeLayer(this.tileLayer);
    }

    if (type === 'hybrid') {
      // Google Maps Satélite Híbrido (imagens de satélite + estradas/cidades)
      this.tileLayer = L.tileLayer(
        'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
        {
          subdomains: ['0', '1', '2', '3'],
          maxZoom: 21,
          attribution: 'Map data © Google',
        }
      );
    } else if (type === 'streets') {
      // Google Maps Ruas
      this.tileLayer = L.tileLayer(
        'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
        {
          subdomains: ['0', '1', '2', '3'],
          maxZoom: 21,
          attribution: 'Map data © Google',
        }
      );
    } else {
      // OpenStreetMap fallback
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

  /**
   * Busca sugestões de endereço em tempo real para o dropdown (Nominatim Autocomplete).
   */
  async autocompleteAddress(query) {
    const cleaned = (query || '').trim();
    if (cleaned.length < 3) return [];

    // Se o usuário colou link do Google Maps ou coordenadas, oferece direto no dropdown
    const parsed = parseGoogleMapsInput(cleaned);
    if (parsed) {
      return [
        {
          lat: parsed.lat,
          lon: parsed.lon,
          title: `Coordenadas Google Maps (${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)})`,
          subtitle: 'Clique para centralizar o satélite neste ponto exato',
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

  /**
   * Busca endereço ou faz parse imediato de Link do Google Maps / Lat,Lon.
   */
  async searchOrParse(query) {
    const cleaned = (query || '').trim();
    if (!cleaned) return { ok: false, message: 'Digite um endereço ou cole um link do Google Maps.' };

    // 1. Tenta extrair coordenadas diretas ou link do Google Maps
    const parsed = parseGoogleMapsInput(cleaned);
    if (parsed) {
      this.moveTo(parsed.lat, parsed.lon, true, 17);
      this.onSelectCoords(parsed.lat, parsed.lon, 'Coordenadas / Link Google Maps');
      return { ok: true, lat: parsed.lat, lon: parsed.lon, label: 'Coordenadas Google Maps' };
    }

    // 2. Geocodificação via OpenStreetMap Nominatim (gratuito, sem chave)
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
      this.moveTo(lat, lon, true, 15);
      this.onSelectCoords(lat, lon, shortName);
      return { ok: true, lat, lon, label: shortName };
    } catch (err) {
      return { ok: false, message: 'Erro ao buscar endereço. Cole as coordenadas (lat, lon) ou clique no mapa.' };
    }
  }
}
