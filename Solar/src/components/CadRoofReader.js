/**
 * Leitor Nativo de Arquivos CAD (DXF / DWG) para Projetos de Casas e Galpões Novos
 * - Faz parse direto de entidades LWPOLYLINE e POLYLINE em arquivos DXF (ASCII) no navegador
 * - Suporta unidades em Metros (m), Centímetros (cm) ou Milímetros (mm)
 * - Permite selecionar quais polígonos fechados da planta correspondem às superfícies do telhado
 * - Orienta conversão rápida quando um arquivo .dwg binário é enviado
 */

function parseDxfPolygons(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const polygons = [];

  let i = 0;
  while (i < lines.length - 1) {
    const code = lines[i];
    const value = lines[i + 1];

    if (code === '0' && value === 'LWPOLYLINE') {
      i += 2;
      let layer = '0';
      let isClosed = false;
      const pts = [];
      let curX = null;

      while (i < lines.length - 1) {
        const c = lines[i];
        const v = lines[i + 1];
        if (c === '0') break;
        if (c === '8') layer = v;
        if (c === '70') isClosed = (parseInt(v, 10) & 1) === 1;
        if (c === '10') curX = parseFloat(v);
        if (c === '20' && curX !== null) {
          const curY = parseFloat(v);
          if (Number.isFinite(curX) && Number.isFinite(curY)) {
            pts.push({ x: curX, y: curY });
          }
          curX = null;
        }
        i += 2;
      }

      if (pts.length >= 3) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        const distClose = Math.hypot(first.x - last.x, first.y - last.y);
        if (isClosed || distClose < 0.05) {
          polygons.push({ layer, points: pts });
        }
      }
      continue;
    }

    if (code === '0' && value === 'POLYLINE') {
      i += 2;
      let layer = '0';
      const pts = [];
      while (i < lines.length - 1) {
        const c = lines[i];
        const v = lines[i + 1];
        if (c === '0' && v === 'SEQEND') {
          i += 2;
          break;
        }
        if (c === '8') layer = v;
        if (c === '0' && v === 'VERTEX') {
          i += 2;
          let vx = null;
          let vy = null;
          while (i < lines.length - 1 && lines[i] !== '0') {
            if (lines[i] === '10') vx = parseFloat(lines[i + 1]);
            if (lines[i] === '20') vy = parseFloat(lines[i + 1]);
            i += 2;
          }
          if (Number.isFinite(vx) && Number.isFinite(vy)) {
            pts.push({ x: vx, y: vy });
          }
          continue;
        }
        i += 2;
      }
      if (pts.length >= 3) {
        polygons.push({ layer, points: pts });
      }
      continue;
    }

    i += 2;
  }

  return polygons;
}

function polygonAreaAndPerim(pts, unitScale) {
  let area2 = 0;
  let perim = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area2 += a.x * b.y - b.x * a.y;
    perim += Math.hypot(b.x - a.x, b.y - a.y);
  }
  const areaM2 = Math.abs(area2) * 0.5 * unitScale * unitScale;
  const perimM = perim * unitScale;
  const xs = pts.map((p) => p.x * unitScale);
  const ys = pts.map((p) => p.y * unitScale);
  return {
    areaM2: Number(areaM2.toFixed(1)),
    perimM: Number(perimM.toFixed(1)),
    widthM: Number((Math.max(...xs) - Math.min(...xs)).toFixed(1)),
    lengthM: Number((Math.max(...ys) - Math.min(...ys)).toFixed(1)),
  };
}

export class CadRoofReader {
  constructor({ containerEl, getContext, onResult }) {
    this.containerEl = containerEl;
    this.getContext = getContext;
    this.onResult = onResult;

    this.fileName = null;
    this.unit = 'm'; // 'm' | 'cm' | 'mm'
    this.rawPolygons = [];
    this.selectedIndices = new Set();
    this.notice = '';
    this.azimuthDeg = 0;

    this.render();
  }

  getUnitScale() {
    if (this.unit === 'mm') return 0.001;
    if (this.unit === 'cm') return 0.01;
    return 1;
  }

  render() {
    const scale = this.getUnitScale();
    const enriched = this.rawPolygons.map((poly, idx) => ({
      ...poly,
      idx,
      ...polygonAreaAndPerim(poly.points, scale),
    }));

    this.containerEl.innerHTML = `
      <div class="cad-card">
        <div class="cad-head">
          <div>
            <h4>Importar Planta de Cobertura (DXF / DWG)</h4>
            <p>Envie o arquivo <strong>.DXF</strong> do projeto arquitetônico (AutoCAD, Revit, SketchUp, LibreCAD) para extrair automaticamente os polígonos e áreas exatas das águas do telhado.</p>
          </div>
          <label class="btn btn-primary btn-sm upload-label">
            Importar Arquivo DXF / DWG
            <input type="file" id="cad-file-input" accept=".dxf,.dwg" hidden />
          </label>
        </div>

        <div class="cad-toolbar">
          <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:center;">
            <label class="inline-param">
              <span>Unidade do desenho:</span>
              <select id="cad-unit-select" class="select-mini">
                <option value="m" ${this.unit === 'm' ? 'selected' : ''}>Metros (m)</option>
                <option value="cm" ${this.unit === 'cm' ? 'selected' : ''}>Centímetros (cm)</option>
                <option value="mm" ${this.unit === 'mm' ? 'selected' : ''}>Milímetros (mm)</option>
              </select>
            </label>
            <label class="inline-param">
              <span>Orientação predominante:</span>
              <select id="cad-az-select" class="select-mini">
                <option value="0" ${this.azimuthDeg === 0 ? 'selected' : ''}>Norte (0°)</option>
                <option value="45" ${this.azimuthDeg === 45 ? 'selected' : ''}>Nordeste (45°)</option>
                <option value="90" ${this.azimuthDeg === 90 ? 'selected' : ''}>Leste (90°)</option>
                <option value="135" ${this.azimuthDeg === 135 ? 'selected' : ''}>Sudeste (135°)</option>
                <option value="180" ${this.azimuthDeg === 180 ? 'selected' : ''}>Sul (180°)</option>
                <option value="225" ${this.azimuthDeg === 225 ? 'selected' : ''}>Sudoeste (225°)</option>
                <option value="270" ${this.azimuthDeg === 270 ? 'selected' : ''}>Oeste (270°)</option>
                <option value="315" ${this.azimuthDeg === 315 ? 'selected' : ''}>Noroeste (315°)</option>
              </select>
            </label>
          </div>
          ${this.fileName ? `<span style="font-size:0.78rem; color:var(--text-secondary);">Arquivo: <strong>${this.fileName}</strong></span>` : ''}
        </div>

        ${
          this.rawPolygons.length > 0
            ? `
              <div class="cad-canvas-wrap">
                <canvas id="cad-canvas" width="760" height="340"></canvas>
              </div>
              <div class="cad-poly-list">
                ${enriched
                  .filter((p) => p.areaM2 >= 2)
                  .slice(0, 24)
                  .map(
                    (p) => `
                      <button type="button" class="cad-poly-chip ${this.selectedIndices.has(p.idx) ? 'selected' : ''}" data-cad-poly="${p.idx}">
                        ${p.layer !== '0' ? `[${p.layer}] ` : ''}Superfície ${p.idx + 1} — ${p.areaM2.toFixed(1)} m²
                      </button>
                    `
                  )
                  .join('')}
              </div>
            `
            : `
              <div class="roof-dropzone" id="cad-dropzone">
                <div class="drop-icon" aria-hidden="true">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <polyline points="14 2 14 8 20 8"/>
                    <line x1="16" y1="13" x2="8" y2="13"/>
                    <line x1="16" y1="17" x2="8" y2="17"/>
                  </svg>
                </div>
                <strong>Arraste um arquivo .DXF (ou .DWG) da planta de cobertura aqui</strong>
                <span>Para arquivos .DWG binários, exporte como DXF no AutoCAD/LibreCAD para leitura geométrica automática</span>
              </div>
            `
        }

        ${this.notice ? `<div class="cad-notice">${this.notice}</div>` : ''}
      </div>
    `;

    this.bindEvents();
    if (this.rawPolygons.length > 0) {
      this.drawCadCanvas();
    }
  }

  bindEvents() {
    const fileInp = this.containerEl.querySelector('#cad-file-input');
    if (fileInp) {
      fileInp.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        if (f) this.handleFile(f);
      });
    }

    const dropzone = this.containerEl.querySelector('#cad-dropzone');
    if (dropzone) {
      dropzone.addEventListener('click', () => fileInp?.click());
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const f = e.dataTransfer.files?.[0];
        if (f) this.handleFile(f);
      });
    }

    this.containerEl.querySelector('#cad-unit-select')?.addEventListener('change', (e) => {
      this.unit = e.target.value;
      this.emitResult();
      this.render();
    });

    this.containerEl.querySelector('#cad-az-select')?.addEventListener('change', (e) => {
      this.azimuthDeg = Number(e.target.value) || 0;
      this.emitResult();
    });

    this.containerEl.querySelectorAll('[data-cad-poly]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.cadPoly);
        if (this.selectedIndices.has(idx)) this.selectedIndices.delete(idx);
        else this.selectedIndices.add(idx);
        this.emitResult();
        this.render();
      });
    });
  }

  handleFile(file) {
    this.fileName = file.name;
    const ext = file.name.split('.').pop().toLowerCase();

    if (ext === 'dwg') {
      this.rawPolygons = [];
      this.selectedIndices.clear();
      this.notice =
        'Arquivo .DWG detectado (formato binário proprietário do AutoCAD). Para extração automática dos polígonos direto no navegador, abra o arquivo no AutoCAD, LibreCAD ou QCAD e salve como "AutoCAD DXF (.dxf)", depois importe aqui — ou use a opção "Dimensionais (várias superfícies)" na Etapa 2.';
      this.render();
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = String(ev.target.result || '');
      const polys = parseDxfPolygons(text);
      if (polys.length === 0) {
        this.rawPolygons = [];
        this.selectedIndices.clear();
        this.notice =
          'Nenhuma polilinha fechada (LWPOLYLINE/POLYLINE) foi encontrada neste DXF. Verifique se as águas do telhado estão desenhadas como polilinhas fechadas (comando PEDIT / BOUNDARY).';
        this.render();
        return;
      }

      // Heurística de unidade automática baseada no tamanho do maior polígono
      const maxSpan = Math.max(
        ...polys.map((p) => {
          const xs = p.points.map((pt) => pt.x);
          const ys = p.points.map((pt) => pt.y);
          return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        })
      );
      if (maxSpan > 1500) this.unit = 'mm';
      else if (maxSpan > 200) this.unit = 'cm';
      else this.unit = 'm';

      this.rawPolygons = polys;
      this.selectedIndices.clear();
      const scale = this.getUnitScale();
      polys.forEach((p, idx) => {
        const { areaM2 } = polygonAreaAndPerim(p.points, scale);
        if (areaM2 >= 8) this.selectedIndices.add(idx);
      });
      if (this.selectedIndices.size === 0) this.selectedIndices.add(0);

      this.notice = `${polys.length} superfície(s) fechada(s) lida(s) do DXF (unidade detectada: ${this.unit}). Clique nos chips abaixo para marcar/desmarcar quais superfícies compõem o telhado.`;
      this.emitResult();
      this.render();
    };
    reader.readAsText(file);
  }

  drawCadCanvas() {
    const canvas = this.containerEl.querySelector('#cad-canvas');
    if (!canvas || this.rawPolygons.length === 0) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#18201C';
    ctx.fillRect(0, 0, W, H);

    const allPts = this.rawPolygons.flatMap((p) => p.points);
    const minX = Math.min(...allPts.map((p) => p.x));
    const maxX = Math.max(...allPts.map((p) => p.x));
    const minY = Math.min(...allPts.map((p) => p.y));
    const maxY = Math.max(...allPts.map((p) => p.y));
    const pad = 28;
    const scale = Math.min((W - pad * 2) / Math.max(1e-6, maxX - minX), (H - pad * 2) / Math.max(1e-6, maxY - minY));
    const offsetX = (W - (maxX - minX) * scale) / 2;
    const offsetY = (H - (maxY - minY) * scale) / 2;

    const toCanvas = (p) => ({
      x: offsetX + (p.x - minX) * scale,
      y: H - (offsetY + (p.y - minY) * scale),
    });

    this.rawPolygons.forEach((poly, idx) => {
      const isSel = this.selectedIndices.has(idx);
      ctx.beginPath();
      poly.points.forEach((pt, i) => {
        const c = toCanvas(pt);
        if (i === 0) ctx.moveTo(c.x, c.y);
        else ctx.lineTo(c.x, c.y);
      });
      ctx.closePath();
      ctx.fillStyle = isSel ? 'rgba(20, 69, 47, 0.55)' : 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = isSel ? '#F5B82E' : 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = isSel ? 2.4 : 1;
      ctx.stroke();
    });
  }

  emitResult() {
    const scale = this.getUnitScale();
    const ctx = this.getContext();
    const chosen = Array.from(this.selectedIndices)
      .map((idx) => this.rawPolygons[idx])
      .filter(Boolean)
      .map((p) => polygonAreaAndPerim(p.points, scale));

    if (chosen.length === 0) {
      this.onResult(null);
      return;
    }

    const totalRoofAreaM2 = Number(chosen.reduce((s, c) => s + c.areaM2, 0).toFixed(1));
    const usableAreaM2 = Number((totalRoofAreaM2 * 0.85).toFixed(1));
    const perimeterM = Number(chosen.reduce((s, c) => s + c.perimM, 0).toFixed(1));
    const dirs = { 0: 'Norte (N)', 45: 'Nordeste (NE)', 90: 'Leste (L)', 135: 'Sudeste (SE)', 180: 'Sul (S)', 225: 'Sudoeste (SO)', 270: 'Oeste (O)', 315: 'Noroeste (NO)' };

    this.onResult({
      ok: true,
      roofCount: chosen.length,
      totalRoofAreaM2,
      usableAreaM2,
      perimeterM,
      dimensionsM: { width: chosen[0].widthM, length: chosen[0].lengthM },
      detectedAzimuthDeg: this.azimuthDeg,
      detectedOrientationLabel: `${this.azimuthDeg}° — ${dirs[this.azimuthDeg] || 'Norte (N)'}`,
      recommendedTiltDeg: Math.max(10, Math.min(35, Math.round(Math.abs(ctx.lat || -22.9)))),
      maxModulesFit: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, ctx.moduleAreaM2 || 2.58))),
      packedModulesCount: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, ctx.moduleAreaM2 || 2.58))),
    });
  }
}
