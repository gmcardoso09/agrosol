/**
 * Analisador Avançado de Telhados por Foto de Drone / Ortofoto
 * Recursos de precisão para casas com formatos irregulares (L, U, T) e desníveis:
 * 1. Detecção Côncava Real (Moore-Neighbor + Barreira Sobel + Douglas-Peucker) — preserva cantos em L/U/T
 * 2. Varinha Mágica por Água/Desnível: clique dentro de cada nível do telhado para segmentar separadamente
 * 3. Múltiplas superfícies na mesma foto (cada uma com sua área, cota em metros e inclinação)
 * 4. Arraste de vértices no canvas para ajuste fino + Voltar (Ctrl+Z) + Linhas auxiliares
 */

function computeSobelAndLabGrid(imgData, w, h) {
  const n = w * h;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const d = i * 4;
    lum[i] = 0.299 * imgData[d] + 0.587 * imgData[d + 1] + 0.114 * imgData[d + 2];
  }

  const grad = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -lum[i - w - 1] + lum[i - w + 1] -
        2 * lum[i - 1] + 2 * lum[i + 1] -
        lum[i + w - 1] + lum[i + w + 1];
      const gy =
        -lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1] +
        lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1];
      grad[i] = Math.hypot(gx, gy);
    }
  }
  return { lum, grad };
}

function morphClose(mask, w, h) {
  const dil = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (
        mask[i] || mask[i - 1] || mask[i + 1] ||
        mask[i - w] || mask[i + w] ||
        mask[i - w - 1] || mask[i - w + 1] || mask[i + w - 1] || mask[i + w + 1]
      ) {
        dil[i] = 1;
      }
    }
  }
  const ero = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (
        dil[i] && dil[i - 1] && dil[i + 1] &&
        dil[i - w] && dil[i + w]
      ) {
        ero[i] = 1;
      }
    }
  }
  return ero;
}

/**
 * Moore-Neighbor Contour Tracing — extrai o contorno CÔNCAVO exato (preserva formatos em L, U, T e recortes).
 */
function traceConcaveContour(mask, w, h) {
  let startX = -1;
  let startY = -1;
  outer: for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (mask[y * w + x]) {
        startX = x;
        startY = y;
        break outer;
      }
    }
  }
  if (startX === -1) return null;

  // Direções horárias: E, SE, S, SW, W, NW, N, NE
  const dx = [1, 1, 0, -1, -1, -1, 0, 1];
  const dy = [0, 1, 1, 1, 0, -1, -1, -1];

  const contour = [{ x: startX, y: startY }];
  let cx = startX;
  let cy = startY;
  let dir = 0; // entra pela esquerda (W -> E)
  const maxSteps = w * h * 2;

  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    const startSearch = (dir + 5) % 8; // gira para trás-esquerda
    for (let k = 0; k < 8; k++) {
      const nd = (startSearch + k) % 8;
      const nx = cx + dx[nd];
      const ny = cy + dy[nd];
      if (nx >= 1 && nx < w - 1 && ny >= 1 && ny < h - 1 && mask[ny * w + nx]) {
        cx = nx;
        cy = ny;
        dir = nd;
        found = true;
        break;
      }
    }
    if (!found) break;
    if (cx === startX && cy === startY && contour.length > 4) break;
    contour.push({ x: cx, y: cy });
  }

  return contour.length >= 8 ? contour : null;
}

function simplifyDouglasPeucker(pts, eps) {
  if (pts.length <= 3) return pts;
  let maxD = 0;
  let idx = 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const denom = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((b.y - a.y) * pts[i].x - (b.x - a.x) * pts[i].y + b.x * a.y - b.y * a.x) / denom;
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > eps) {
    const left = simplifyDouglasPeucker(pts.slice(0, idx + 1), eps);
    const right = simplifyDouglasPeucker(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}

export class RoofImageAnalyzer {
  constructor({ containerEl, getContext, onResult }) {
    this.containerEl = containerEl;
    this.getContext = getContext;
    this.onResult = onResult;

    this.imageEl = null;
    this.imageBase64 = null;
    this.imageWidth = 0;
    this.imageHeight = 0;

    this.scaleMode = 'drone'; // 'drone' | 'gmaps' | 'reference'
    this.zoom = 19;
    this.altitudeMeters = 40;
    this.fovDeg = 82;
    this.knownMeters = 10;

    // Suporte a múltiplas águas / níveis (desníveis) na mesma foto
    this.toolMode = 'magic'; // 'magic' | 'polygon' | 'line' | 'scale'
    this.surfaces = [{ name: 'Água / Nível 1', polygon: [], tiltDeg: 20 }];
    this.activeSurfaceIdx = 0;
    this.lines = [];
    this.pendingLineStart = null;
    this.scalePts = [];
    this.history = [];
    this.lastResult = null;
    this.tolerance = 46; // Sensibilidade da varinha mágica (desníveis / bordas)

    // Arraste fino de vértices no canvas
    this.draggingVertex = null; // { surfaceIdx, vertexIdx }

    this._onKeyDown = (e) => {
      if (!this.imageBase64) return;
      const tag = e.target?.tagName?.toLowerCase() || '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (this.history.length > 0) {
          e.preventDefault();
          this.undo();
        }
      }
    };
    document.addEventListener('keydown', this._onKeyDown);

    this.render();
  }

  get activeSurface() {
    return this.surfaces[this.activeSurfaceIdx] || this.surfaces[0];
  }

  render() {
    this.containerEl.innerHTML = `
      <div class="roof-analyzer-card">
        <div class="roof-head">
          <div>
            <span class="geo-badge-internal">DRONE / ORTOFOTO • CONTORNO CÔNCAVO & DESNÍVEIS</span>
            <h3>Medição Inteligente para Telhados Irregulares e com Desnível</h3>
            <p class="roof-sub">Use a <strong>Varinha Mágica</strong> para clicar dentro de cada água ou nível do telhado (preserva formatos em L, U, T e separa desníveis por borda/sombra). Arraste qualquer vértice para ajuste milimétrico.</p>
          </div>
          <label class="btn btn-primary btn-sm upload-label">
            Enviar Foto de Drone / Imagem
            <input type="file" id="roof-file-input" accept="image/*" hidden />
          </label>
        </div>

        <!-- Calibração de Escala -->
        <div class="roof-controls-bar">
          <div class="scale-tabs" role="group" aria-label="Tipo de imagem e escala">
            <button type="button" class="scale-tab ${this.scaleMode === 'drone' ? 'active' : ''}" data-scale-mode="drone">Foto de Drone</button>
            <button type="button" class="scale-tab ${this.scaleMode === 'gmaps' ? 'active' : ''}" data-scale-mode="gmaps">Ortofoto / Satélite</button>
            <button type="button" class="scale-tab ${this.scaleMode === 'reference' ? 'active' : ''}" data-scale-mode="reference">Medida de Referência</button>
          </div>

          <div class="scale-params" id="roof-scale-params">
            ${this.renderScaleParamsHtml()}
          </div>
        </div>

        <!-- Área do Canvas / Upload -->
        <div class="roof-stage" id="roof-stage">
          ${
            this.imageBase64
              ? `
                <!-- Barra de Múltiplas Águas / Desníveis -->
                <div class="multi-roof-bar">
                  <div class="roof-pills" id="drone-surface-pills">
                    ${this.surfaces
                      .map(
                        (s, idx) => `
                          <button type="button" class="roof-pill ${idx === this.activeSurfaceIdx ? 'active' : ''}" data-drone-surface="${idx}">
                            ${s.name} (${s.polygon.length} pts)
                          </button>
                        `
                      )
                      .join('')}
                  </div>
                  <div class="roof-multi-actions">
                    <button type="button" class="btn btn-secondary btn-sm" id="btn-drone-add-surface">+ Nova água / desnível</button>
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-drone-rem-surface">Remover atual</button>
                  </div>
                </div>

                <div class="roof-canvas-toolbar">
                  <div class="roof-tool-hints">
                    <span id="roof-instruction-text">${this.getInstructionText()}</span>
                  </div>
                  <div class="roof-tool-actions">
                    <button type="button" class="btn btn-ghost btn-sm ${this.toolMode === 'magic' ? 'btn-tool-active' : ''}" id="btn-tool-magic">Varinha Mágica (Clique no telhado)</button>
                    <button type="button" class="btn btn-ghost btn-sm ${this.toolMode === 'polygon' ? 'btn-tool-active' : ''}" id="btn-tool-poly">Desenhar Cantos</button>
                    <button type="button" class="btn btn-ghost btn-sm ${this.toolMode === 'line' ? 'btn-tool-active' : ''}" id="btn-add-line">Adicionar Linhas</button>
                    ${
                      this.scaleMode === 'reference'
                        ? `<button type="button" class="btn btn-ghost btn-sm ${this.toolMode === 'scale' ? 'btn-tool-active' : ''}" id="btn-mark-scale">${this.toolMode === 'scale' ? 'Marcando Escala' : 'Marcar 2 Pontos'}</button>`
                        : ''
                    }
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-undo-roof" ${this.history.length === 0 ? 'disabled' : ''}>Voltar (Ctrl+Z)</button>
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-clear-poly">Limpar</button>
                  </div>
                </div>
                <div class="roof-canvas-wrap">
                  <canvas id="roof-canvas"></canvas>
                </div>
              `
              : `
                <div class="roof-dropzone" id="roof-dropzone">
                  <div class="drop-icon" aria-hidden="true">
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                      <polyline points="17 8 12 3 7 8"/>
                      <line x1="12" y1="3" x2="12" y2="15"/>
                    </svg>
                  </div>
                  <strong>Arraste uma foto de drone ou ortofoto aqui</strong>
                  <span>Suporta telhados em L, U, T e múltiplos desníveis com clique inteligente e arraste de vértices</span>
                </div>
              `
          }
        </div>

        <div id="roof-result-box">
          ${this.renderResultHtml()}
        </div>
      </div>
    `;

    this.bindEvents();
    if (this.imageEl) {
      this.drawCanvas();
    }
  }

  renderScaleParamsHtml() {
    const tolHtml = `
      <label class="inline-param">
        <span>Sensib. borda:</span>
        <select id="roof-tol-select" class="select-mini">
          <option value="32" ${this.tolerance === 32 ? 'selected' : ''}>Alta (separa desníveis)</option>
          <option value="46" ${this.tolerance === 46 ? 'selected' : ''}>Média (padrão)</option>
          <option value="64" ${this.tolerance === 64 ? 'selected' : ''}>Ampla (telha variada)</option>
        </select>
      </label>
    `;

    if (this.scaleMode === 'gmaps') {
      return `
        <label class="inline-param">
          <span>Zoom:</span>
          <select id="roof-zoom-select" class="select-mini">
            <option value="18" ${this.zoom === 18 ? 'selected' : ''}>Zoom 18</option>
            <option value="19" ${this.zoom === 19 ? 'selected' : ''}>Zoom 19</option>
            <option value="20" ${this.zoom === 20 ? 'selected' : ''}>Zoom 20</option>
            <option value="21" ${this.zoom === 21 ? 'selected' : ''}>Zoom 21</option>
          </select>
        </label>
        ${tolHtml}
      `;
    }
    if (this.scaleMode === 'drone') {
      return `
        <label class="inline-param">
          <span>Altura (m):</span>
          <input type="number" id="roof-drone-alt" class="input-mini" value="${this.altitudeMeters}" min="5" max="300" step="1"/>
        </label>
        <label class="inline-param">
          <span>FOV (°):</span>
          <input type="number" id="roof-drone-fov" class="input-mini" value="${this.fovDeg}" min="40" max="120" step="1"/>
        </label>
        ${tolHtml}
      `;
    }
    return `
      <label class="inline-param">
        <span>Medida conhecida (m):</span>
        <input type="number" id="roof-known-m" class="input-mini" value="${this.knownMeters}" min="1" max="500" step="0.5"/>
      </label>
      ${tolHtml}
    `;
  }

  renderResultHtml() {
    if (!this.lastResult) return '';
    const r = this.lastResult;
    return `
      <div class="roof-result-panel">
        <div class="roof-result-grid">
          <div class="roof-stat">
            <span>Área Total (${r.roofCount || 1} água(s))</span>
            <strong>${r.totalRoofAreaM2.toFixed(1)} m²</strong>
            <small>~${r.dimensionsM.width}m × ${r.dimensionsM.length}m (${r.scaleLabel})</small>
          </div>
          <div class="roof-stat">
            <span>Área Útil p/ Placas</span>
            <strong>${r.usableAreaM2.toFixed(1)} m²</strong>
            <small>-15% recuos de segurança NBR 17193</small>
          </div>
          <div class="roof-stat">
            <span>Orientação Principal</span>
            <strong>${r.detectedOrientationLabel}</strong>
            <small>Aplicada automaticamente no cálculo</small>
          </div>
          <div class="roof-stat">
            <span>Perímetro Total</span>
            <strong>${r.perimeterM} m</strong>
            <small>Compatibilidade exibida na Etapa 5</small>
          </div>
        </div>
        <div class="roof-engine-foot">
          Motor: <strong>${r.engine}</strong> • ${r.detectionMethod} • Escala: ${(r.metersPerPixel * 100).toFixed(2)} cm/pixel
        </div>
      </div>
    `;
  }

  bindEvents() {
    const fileInput = this.containerEl.querySelector('#roof-file-input');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) this.loadImageFile(file);
      });
    }

    const dropzone = this.containerEl.querySelector('#roof-dropzone');
    if (dropzone) {
      dropzone.addEventListener('click', () => fileInput?.click());
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const file = e.dataTransfer.files?.[0];
        if (file) this.loadImageFile(file);
      });
    }

    this.containerEl.querySelectorAll('[data-scale-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.scaleMode = btn.dataset.scaleMode;
        this.toolMode = this.scaleMode === 'reference' && this.scalePts.length < 2 ? 'scale' : 'magic';
        this.render();
      });
    });

    this.containerEl.querySelector('#roof-tol-select')?.addEventListener('change', (e) => {
      this.tolerance = Number(e.target.value) || 46;
    });

    this.containerEl.querySelector('#roof-zoom-select')?.addEventListener('change', (e) => {
      this.zoom = Number(e.target.value);
      this.recomputeAllSurfaces();
    });
    this.containerEl.querySelector('#roof-drone-alt')?.addEventListener('input', (e) => {
      this.altitudeMeters = Number(e.target.value) || 40;
      this.recomputeAllSurfaces();
    });
    this.containerEl.querySelector('#roof-drone-fov')?.addEventListener('input', (e) => {
      this.fovDeg = Number(e.target.value) || 82;
      this.recomputeAllSurfaces();
    });
    this.containerEl.querySelector('#roof-known-m')?.addEventListener('input', (e) => {
      this.knownMeters = Number(e.target.value) || 10;
      this.recomputeAllSurfaces();
    });

    this.containerEl.querySelectorAll('[data-drone-surface]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeSurfaceIdx = Number(btn.dataset.droneSurface);
        this.render();
      });
    });

    this.containerEl.querySelector('#btn-drone-add-surface')?.addEventListener('click', () => {
      this.pushHistory();
      this.surfaces.push({ name: `Água / Nível ${this.surfaces.length + 1}`, polygon: [], tiltDeg: 20 });
      this.activeSurfaceIdx = this.surfaces.length - 1;
      this.toolMode = 'magic';
      this.render();
    });

    this.containerEl.querySelector('#btn-drone-rem-surface')?.addEventListener('click', () => {
      this.pushHistory();
      if (this.surfaces.length <= 1) {
        this.surfaces[0].polygon = [];
      } else {
        this.surfaces.splice(this.activeSurfaceIdx, 1);
        this.surfaces.forEach((s, i) => {
          s.name = `Água / Nível ${i + 1}`;
        });
        this.activeSurfaceIdx = Math.min(this.activeSurfaceIdx, this.surfaces.length - 1);
      }
      this.recomputeAllSurfaces();
      this.render();
    });

    this.containerEl.querySelector('#btn-tool-magic')?.addEventListener('click', () => {
      this.toolMode = 'magic';
      this.render();
    });
    this.containerEl.querySelector('#btn-tool-poly')?.addEventListener('click', () => {
      this.toolMode = 'polygon';
      this.render();
    });
    this.containerEl.querySelector('#btn-add-line')?.addEventListener('click', () => {
      this.pendingLineStart = null;
      this.toolMode = this.toolMode === 'line' ? 'magic' : 'line';
      this.render();
    });
    this.containerEl.querySelector('#btn-mark-scale')?.addEventListener('click', () => {
      this.toolMode = this.toolMode === 'scale' ? 'magic' : 'scale';
      if (this.toolMode === 'scale') this.scalePts = [];
      this.render();
    });
    this.containerEl.querySelector('#btn-undo-roof')?.addEventListener('click', () => this.undo());
    this.containerEl.querySelector('#btn-clear-poly')?.addEventListener('click', () => {
      this.pushHistory();
      this.surfaces = [{ name: 'Água / Nível 1', polygon: [], tiltDeg: 20 }];
      this.activeSurfaceIdx = 0;
      this.lines = [];
      this.pendingLineStart = null;
      this.lastResult = null;
      this.onResult(null);
      this.render();
    });

    const canvas = this.containerEl.querySelector('#roof-canvas');
    if (canvas) {
      canvas.addEventListener('mousedown', (e) => this.handlePointerDown(e, canvas));
      canvas.addEventListener('mousemove', (e) => this.handlePointerMove(e, canvas));
      canvas.addEventListener('mouseup', () => this.handlePointerUp());
    }
  }

  getCanvasCoords(e, canvas) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - rect.left) * this.imageWidth) / rect.width),
      y: Math.round(((e.clientY - rect.top) * this.imageHeight) / rect.height),
    };
  }

  findVertexNear(x, y) {
    const hitR = Math.max(14, this.imageWidth / 45);
    for (let sIdx = 0; sIdx < this.surfaces.length; sIdx++) {
      const pts = this.surfaces[sIdx].polygon;
      for (let vIdx = 0; vIdx < pts.length; vIdx++) {
        if (Math.hypot(pts[vIdx].x - x, pts[vIdx].y - y) <= hitR) {
          return { surfaceIdx: sIdx, vertexIdx: vIdx };
        }
      }
    }
    return null;
  }

  handlePointerDown(e, canvas) {
    if (!this.imageEl) return;
    const { x, y } = this.getCanvasCoords(e, canvas);

    // Arrastar vértice existente em qualquer modo (exceto escala)
    if (this.toolMode !== 'scale') {
      const hit = this.findVertexNear(x, y);
      if (hit) {
        this.pushHistory();
        this.draggingVertex = hit;
        this.activeSurfaceIdx = hit.surfaceIdx;
        return;
      }
    }

    this.pushHistory();

    if (this.toolMode === 'scale') {
      this.scalePts.push({ x, y });
      if (this.scalePts.length >= 2) this.toolMode = 'magic';
      this.drawCanvas();
      this.recomputeAllSurfaces();
      this.render();
      return;
    }

    if (this.toolMode === 'line') {
      if (!this.pendingLineStart) {
        this.pendingLineStart = { x, y };
      } else {
        this.lines.push({ p1: this.pendingLineStart, p2: { x, y } });
        this.pendingLineStart = null;
      }
      this.drawCanvas();
      this.updateInstruction();
      return;
    }

    if (this.toolMode === 'magic') {
      const detected = this.detectConcaveRoofAtSeed(x, y);
      if (detected && detected.length >= 3) {
        this.activeSurface.polygon = detected;
        this.recomputeAllSurfaces('Varinha Mágica Côncava (Barreira Sobel + Moore-Neighbor)');
        this.render();
      } else {
        // Se não segmentou, adiciona ponto manual
        this.activeSurface.polygon.push({ x, y });
        this.recomputeAllSurfaces();
        this.render();
      }
      return;
    }

    // Modo 'polygon' manual
    this.activeSurface.polygon.push({ x, y });
    this.recomputeAllSurfaces('Cantos demarcados manualmente');
    this.render();
  }

  handlePointerMove(e, canvas) {
    if (!this.draggingVertex || !this.imageEl) return;
    const { x, y } = this.getCanvasCoords(e, canvas);
    const { surfaceIdx, vertexIdx } = this.draggingVertex;
    this.surfaces[surfaceIdx].polygon[vertexIdx] = { x, y };
    this.drawCanvas();
  }

  handlePointerUp() {
    if (!this.draggingVertex) return;
    this.draggingVertex = null;
    this.recomputeAllSurfaces('Contorno ajustado manualmente (vértices)');
  }

  loadImageFile(file) {
    const reader = new FileReader();
    reader.onload = (ev) => this.loadImageDataUrl(ev.target.result);
    reader.readAsDataURL(file);
  }

  loadImageDataUrl(dataUrl, presetZoom = null) {
    const img = new Image();
    img.onload = () => {
      this.imageEl = img;
      this.imageBase64 = dataUrl;
      this.imageWidth = img.naturalWidth;
      this.imageHeight = img.naturalHeight;
      this.surfaces = [{ name: 'Água / Nível 1', polygon: [], tiltDeg: 20 }];
      this.activeSurfaceIdx = 0;
      this.lines = [];
      this.pendingLineStart = null;
      this.scalePts = [];
      this.history = [];
      this.lastResult = null;
      if (presetZoom !== null) {
        this.scaleMode = 'gmaps';
        this.zoom = Number(presetZoom);
      }
      this.toolMode = this.scaleMode === 'reference' ? 'scale' : 'magic';
      this.render();
    };
    img.src = dataUrl;
  }

  pushHistory() {
    this.history.push({
      surfaces: this.surfaces.map((s) => ({
        name: s.name,
        tiltDeg: s.tiltDeg,
        polygon: s.polygon.map((p) => ({ ...p })),
      })),
      activeSurfaceIdx: this.activeSurfaceIdx,
      lines: this.lines.map((l) => ({ p1: { ...l.p1 }, p2: { ...l.p2 } })),
      pendingLineStart: this.pendingLineStart ? { ...this.pendingLineStart } : null,
      scalePts: this.scalePts.map((p) => ({ ...p })),
    });
    if (this.history.length > 60) this.history.shift();
  }

  undo() {
    if (this.history.length === 0) return;
    const prev = this.history.pop();
    this.surfaces = prev.surfaces;
    this.activeSurfaceIdx = prev.activeSurfaceIdx;
    this.lines = prev.lines;
    this.pendingLineStart = prev.pendingLineStart;
    this.scalePts = prev.scalePts;
    this.recomputeAllSurfaces();
    this.render();
  }

  getCurrentMetersPerPixel() {
    const ctx = this.getContext();
    if (this.scaleMode === 'reference' && this.scalePts.length >= 2) {
      const dist = Math.hypot(this.scalePts[1].x - this.scalePts[0].x, this.scalePts[1].y - this.scalePts[0].y);
      if (dist > 2) return (this.knownMeters || 10) / dist;
    }
    if (this.scaleMode === 'drone' && this.imageWidth > 0) {
      return (2 * (this.altitudeMeters || 40) * Math.tan((((this.fovDeg || 82) / 2) * Math.PI) / 180)) / Math.max(100, this.imageWidth);
    }
    return (156543.03392 * Math.cos(((ctx.lat || -22.9) * Math.PI) / 180)) / Math.pow(2, this.zoom || 19);
  }

  getInstructionText() {
    if (this.toolMode === 'scale') {
      return `Clique no ponto ${this.scalePts.length + 1} de 2 da medida de referência (${this.knownMeters} m).`;
    }
    if (this.toolMode === 'magic') {
      return `Varinha Mágica (${this.activeSurface.name}): clique DENTRO do telhado/desnível para detectar o contorno côncavo. Arraste os pontos brancos para refinar.`;
    }
    if (this.toolMode === 'line') {
      return this.pendingLineStart
        ? 'Clique no ponto final da linha (ou pressione Ctrl+Z).'
        : `Modo Linhas: clique em dois pontos para medir distâncias (${this.lines.length} linha(s)).`;
    }
    return `Desenho manual (${this.activeSurface.name}): clique nos cantos (${this.activeSurface.polygon.length} pts) ou arraste qualquer vértice.`;
  }

  updateInstruction() {
    const el = this.containerEl.querySelector('#roof-instruction-text');
    if (el) el.textContent = this.getInstructionText();
  }

  /**
   * Segmentação Côncava com Barreira de Gradiente Sobel a partir do clique do usuário (seedX, seedY):
   * - Para exatamente em cumeeiras, desníveis, calhas e sombras fortes
   * - Preserva formatos em L, U, T e recortes via Moore-Neighbor Contour Tracing
   */
  detectConcaveRoofAtSeed(seedImgX, seedImgY) {
    if (!this.imageEl || this.imageWidth < 20 || this.imageHeight < 20) return null;
    const targetW = Math.min(260, this.imageWidth);
    const scale = targetW / this.imageWidth;
    const targetH = Math.max(20, Math.round(this.imageHeight * scale));

    const off = document.createElement('canvas');
    off.width = targetW;
    off.height = targetH;
    const octx = off.getContext('2d');
    octx.drawImage(this.imageEl, 0, 0, targetW, targetH);
    const imgData = octx.getImageData(0, 0, targetW, targetH).data;
    const { grad } = computeSobelAndLabGrid(imgData, targetW, targetH);

    const sx = Math.min(targetW - 3, Math.max(2, Math.round(seedImgX * scale)));
    const sy = Math.min(targetH - 3, Math.max(2, Math.round(seedImgY * scale)));

    // Média de cor em uma pequena vizinhança 5x5 no ponto clicado
    let sr = 0, sg = 0, sb = 0, cnt = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const dIdx = ((sy + dy) * targetW + (sx + dx)) * 4;
        sr += imgData[dIdx];
        sg += imgData[dIdx + 1];
        sb += imgData[dIdx + 2];
        cnt++;
      }
    }
    const mr = sr / cnt;
    const mg = sg / cnt;
    const mb = sb / cnt;

    // Limiar de barreira Sobel: impede atravessar desníveis/cumeeiras/bordas nítidas
    const sobelBarrier = this.tolerance <= 35 ? 65 : this.tolerance <= 50 ? 92 : 130;

    const visited = new Uint8Array(targetW * targetH);
    const mask = new Uint8Array(targetW * targetH);
    const queue = [sx, sy];
    visited[sy * targetW + sx] = 1;
    let qHead = 0;
    let pixels = 0;

    while (qHead < queue.length) {
      const x = queue[qHead++];
      const y = queue[qHead++];
      const pIdx = y * targetW + x;
      const dIdx = pIdx * 4;
      const colorDist = Math.hypot(imgData[dIdx] - mr, imgData[dIdx + 1] - mg, imgData[dIdx + 2] - mb);

      if (colorDist <= this.tolerance) {
        mask[pIdx] = 1;
        pixels++;
        // Se for uma borda forte (desnível/cumeeira), inclui o pixel mas não expande além dela
        if (grad[pIdx] > sobelBarrier && pixels > 15) continue;

        const neighbors = [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx >= 2 && nx < targetW - 2 && ny >= 2 && ny < targetH - 2) {
            const nIdx = ny * targetW + nx;
            if (!visited[nIdx]) {
              visited[nIdx] = 1;
              queue.push(nx, ny);
            }
          }
        }
      }
    }

    if (pixels < 35) return null;

    const cleanMask = morphClose(mask, targetW, targetH);
    const contour = traceConcaveContour(cleanMask, targetW, targetH);
    if (!contour) return null;

    // Simplifica preservando cantos côncavos (L, U, T)
    const eps = Math.max(2.2, targetW * 0.016);
    const simplified = simplifyDouglasPeucker(contour.concat([contour[0]]), eps);
    simplified.pop();
    if (simplified.length < 3) return null;

    return simplified.map((p) => ({
      x: Math.round(p.x / scale),
      y: Math.round(p.y / scale),
    }));
  }

  recomputeAllSurfaces(methodLabel = 'Contorno côncavo multi-superfície') {
    const ctx = this.getContext();
    const mpp = this.getCurrentMetersPerPixel();
    const valid = this.surfaces.filter((s) => s.polygon.length >= 3);

    if (valid.length === 0) {
      this.lastResult = null;
      const box = this.containerEl.querySelector('#roof-result-box');
      if (box) box.innerHTML = '';
      this.onResult(null);
      return;
    }

    let totalArea = 0;
    let totalPerim = 0;
    let primaryDims = { width: 0, length: 0 };
    let primaryAz = 0;

    valid.forEach((surf, idx) => {
      const pts = surf.polygon;
      let area2 = 0;
      let perim = 0;
      let bestLen = -1;
      let bdx = 1;
      let bdy = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        area2 += a.x * b.y - b.x * a.y;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        perim += len;
        if (len > bestLen) {
          bestLen = len;
          bdx = b.x - a.x;
          bdy = b.y - a.y;
        }
      }
      totalArea += Math.abs(area2) * 0.5 * mpp * mpp;
      totalPerim += perim * mpp;

      if (idx === 0) {
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        primaryDims = {
          width: Number(((Math.max(...xs) - Math.min(...xs)) * mpp).toFixed(1)),
          length: Number(((Math.max(...ys) - Math.min(...ys)) * mpp).toFixed(1)),
        };
        const normals = [[-bdy, bdx], [bdy, -bdx]];
        const idealAz = (ctx.lat || -22.9) < 0 ? 0 : 180;
        const cands = normals.map(([nx, ny]) => ((Math.atan2(nx, -ny) * 180) / Math.PI + 360) % 360);
        const angDist = (a, b) => {
          const d = Math.abs(a - b) % 360;
          return Math.min(d, 360 - d);
        };
        primaryAz = Math.round(cands.reduce((best, c) => (angDist(c, idealAz) < angDist(best, idealAz) ? c : best))) % 360;
      }
    });

    const totalRoofAreaM2 = Number(totalArea.toFixed(1));
    const usableAreaM2 = Number((totalRoofAreaM2 * 0.85).toFixed(1));
    const dirs = [[0, 'Norte (N)'], [45, 'Nordeste (NE)'], [90, 'Leste (L)'], [135, 'Sudeste (SE)'], [180, 'Sul (S)'], [225, 'Sudoeste (SO)'], [270, 'Oeste (O)'], [315, 'Noroeste (NO)'], [360, 'Norte (N)']];
    const dirLabel = dirs.reduce((best, d) => (Math.abs(d[0] - primaryAz) < Math.abs(best[0] - primaryAz) ? d : best))[1];

    const scaleLabel =
      this.scaleMode === 'drone'
        ? `Drone (${this.altitudeMeters}m, FOV ${this.fovDeg}°)`
        : this.scaleMode === 'reference'
        ? `Referência (${this.knownMeters}m)`
        : `Ortofoto (Zoom ${this.zoom})`;

    this.lastResult = {
      ok: true,
      engine: 'Visão Computacional Côncava (Browser)',
      detectionMethod: methodLabel,
      scaleLabel,
      metersPerPixel: Number(mpp.toFixed(5)),
      roofCount: valid.length,
      totalRoofAreaM2,
      usableAreaM2,
      perimeterM: Number(totalPerim.toFixed(1)),
      dimensionsM: primaryDims,
      detectedAzimuthDeg: primaryAz,
      detectedOrientationLabel:
        valid.length > 1 ? `${primaryAz}° — ${dirLabel} (+${valid.length - 1} água)` : `${primaryAz}° — ${dirLabel}`,
      recommendedTiltDeg: Math.max(10, Math.min(35, Math.round(Math.abs(ctx.lat || -22.9)))),
      maxModulesFit: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, ctx.moduleAreaM2 || 2.58))),
      packedModulesCount: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, ctx.moduleAreaM2 || 2.58))),
    };

    const box = this.containerEl.querySelector('#roof-result-box');
    if (box) box.innerHTML = this.renderResultHtml();
    this.onResult(this.lastResult);
  }

  drawCanvas() {
    const canvas = this.containerEl.querySelector('#roof-canvas');
    if (!canvas || !this.imageEl) return;
    canvas.width = this.imageWidth;
    canvas.height = this.imageHeight;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(this.imageEl, 0, 0);

    const mpp = this.getCurrentMetersPerPixel();

    // Linha de escala
    if (this.scalePts.length > 0) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(3, this.imageWidth / 250);
      ctx.beginPath();
      ctx.moveTo(this.scalePts[0].x, this.scalePts[0].y);
      if (this.scalePts.length > 1) ctx.lineTo(this.scalePts[1].x, this.scalePts[1].y);
      ctx.stroke();
    }

    // Desenha todas as águas / níveis do telhado com cotas automáticas
    this.surfaces.forEach((surf, sIdx) => {
      const pts = surf.polygon;
      if (pts.length === 0) return;
      const isActive = sIdx === this.activeSurfaceIdx;

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      if (pts.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = isActive ? 'rgba(20, 69, 47, 0.30)' : 'rgba(20, 69, 47, 0.16)';
        ctx.fill();
      }
      ctx.strokeStyle = isActive ? '#F5B82E' : '#CBD3CD';
      ctx.lineWidth = Math.max(3, this.imageWidth / 220);
      ctx.stroke();

      // Cotas em metros nas arestas
      const edgeFont = Math.max(11, Math.round(this.imageWidth / 58));
      const edgeCount = pts.length >= 3 ? pts.length : pts.length - 1;
      for (let i = 0; i < edgeCount; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const distPx = Math.hypot(b.x - a.x, b.y - a.y);
        if (distPx < 24) continue;
        const distM = (distPx * mpp).toFixed(1);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        ctx.font = `bold ${edgeFont}px Inter, sans-serif`;
        const lbl = `${distM} m`;
        const tw = ctx.measureText(lbl).width;
        ctx.fillStyle = isActive ? '#F5B82E' : '#18201C';
        ctx.fillRect(mx - tw / 2 - 4, my - edgeFont / 2 - 2, tw + 8, edgeFont + 5);
        ctx.fillStyle = isActive ? '#18201C' : '#FFFFFF';
        ctx.fillText(lbl, mx - tw / 2, my + edgeFont / 2 - 1);
      }

      // Vértices arrastáveis
      pts.forEach((pt, idx) => {
        const r = Math.max(6, this.imageWidth / 130);
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#18201C';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#18201C';
        ctx.font = `bold ${Math.max(10, Math.round(r * 1.1))}px Inter, sans-serif`;
        ctx.fillText(String(idx + 1), pt.x - r * 0.32, pt.y + r * 0.36);
      });
    });

    // Linhas auxiliares
    this.lines.forEach((seg) => {
      ctx.strokeStyle = '#C88A1E';
      ctx.lineWidth = Math.max(3, this.imageWidth / 250);
      ctx.beginPath();
      ctx.moveTo(seg.p1.x, seg.p1.y);
      ctx.lineTo(seg.p2.x, seg.p2.y);
      ctx.stroke();
      const distM = (Math.hypot(seg.p2.x - seg.p1.x, seg.p2.y - seg.p1.y) * mpp).toFixed(1);
      const mx = (seg.p1.x + seg.p2.x) / 2;
      const my = (seg.p1.y + seg.p2.y) / 2;
      const fontSize = Math.max(12, Math.round(this.imageWidth / 54));
      ctx.font = `bold ${fontSize}px Inter, sans-serif`;
      const lbl = `${distM} m`;
      const tw = ctx.measureText(lbl).width;
      ctx.fillStyle = 'rgba(24, 32, 28, 0.9)';
      ctx.fillRect(mx - tw / 2 - 5, my - fontSize - 2, tw + 10, fontSize + 5);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(lbl, mx - tw / 2, my - 2);
    });
  }

  refreshComparison() {
    if (!this.lastResult) return;
    const box = this.containerEl.querySelector('#roof-result-box');
    if (box) box.innerHTML = this.renderResultHtml();
  }
}
