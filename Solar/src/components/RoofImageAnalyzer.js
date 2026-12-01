/**
 * Analisador de Área de Telhado por Imagem (Google Maps / Google Earth / Drone)
 * Envia a imagem e os pontos/calibração para o backend Python (/api/analyze-roof)
 * para calcular área total (m²), área útil, orientação automática e capacidade de módulos.
 */

export class RoofImageAnalyzer {
  constructor({ containerEl, getContext, onResult }) {
    this.containerEl = containerEl;
    this.getContext = getContext; // () => ({ lat, moduleAreaM2, requiredModules })
    this.onResult = onResult;

    this.imageEl = null;
    this.imageBase64 = null;
    this.imageWidth = 0;
    this.imageHeight = 0;

    this.scaleMode = 'gmaps'; // 'gmaps' | 'reference' | 'drone'
    this.zoom = 19;
    this.altitudeMeters = 40;
    this.fovDeg = 82;
    this.knownMeters = 10;

    this.toolMode = 'polygon'; // 'polygon' | 'line' | 'scale'
    this.polygon = [];         // [{x, y}] em coordenadas da imagem original
    this.lines = [];           // [{p1: {x,y}, p2: {x,y}}] linhas auxiliares / medições
    this.pendingLineStart = null;
    this.scalePts = [];        // [p1, p2] em coordenadas da imagem original
    this.history = [];         // Pilha de desfazer (Voltar / Ctrl+Z)
    this.lastResult = null;

    this._onKeyDown = (e) => {
      if (!this.imageBase64) return;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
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

  render() {
    this.containerEl.innerHTML = `
      <div class="roof-analyzer-card">
        <div class="roof-head">
          <div>
            <span class="geo-badge-internal">PASSO 2 • PYTHON • CÁLCULO DE TELHADO</span>
            <h3>Calcular Área do Telhado por Imagem (Google Maps, Earth ou Drone)</h3>
            <p class="roof-sub">Envie uma captura do Google Maps/Earth ou foto de drone, marque os cantos do telhado (ou utilize a detecção automática) para calcular área útil e orientação.</p>
          </div>
          <label class="btn btn-primary btn-sm upload-label">
            Enviar Imagem do Telhado
            <input type="file" id="roof-file-input" accept="image/*" hidden />
          </label>
        </div>

        <!-- Calibração de Escala -->
        <div class="roof-controls-bar">
          <div class="scale-tabs" role="group" aria-label="Tipo de imagem e escala">
            <button type="button" class="scale-tab ${this.scaleMode === 'gmaps' ? 'active' : ''}" data-scale-mode="gmaps">Google Maps / Earth</button>
            <button type="button" class="scale-tab ${this.scaleMode === 'drone' ? 'active' : ''}" data-scale-mode="drone">Foto de Drone</button>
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
                <div class="roof-canvas-toolbar">
                  <div class="roof-tool-hints">
                    <span id="roof-instruction-text">
                      ${this.getInstructionText()}
                    </span>
                  </div>
                  <div class="roof-tool-actions">
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-undo-roof" ${this.history.length === 0 ? 'disabled' : ''} title="Voltar ao estado anterior (Ctrl+Z)">
                      Voltar (Ctrl+Z)
                    </button>
                    <button type="button" class="btn btn-ghost btn-sm ${this.toolMode === 'line' ? 'btn-tool-active' : ''}" id="btn-add-line">
                      ${this.toolMode === 'line' ? 'Concluir Linhas' : 'Adicionar Linhas'}
                    </button>
                    ${
                      this.scaleMode === 'reference'
                        ? `<button type="button" class="btn btn-ghost btn-sm ${this.toolMode === 'scale' ? 'btn-tool-active' : ''}" id="btn-mark-scale">${this.toolMode === 'scale' ? 'Marcando Escala' : 'Marcar 2 Pontos'}</button>`
                        : ''
                    }
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-auto-detect">Detectar Telhado (Python)</button>
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-clear-poly">Limpar</button>
                    <button type="button" class="btn btn-primary btn-sm" id="btn-calc-roof">Calcular Área (Python)</button>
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
                  <strong>Arraste uma imagem do Google Maps, Google Earth ou Drone</strong>
                  <span>ou clique em "Enviar Imagem do Telhado" acima (PNG, JPG ou WebP)</span>
                </div>
              `
          }
        </div>

        <!-- Resultado Python -->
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
    if (this.scaleMode === 'gmaps') {
      return `
        <label class="inline-param">
          <span>Zoom do Print:</span>
          <select id="roof-zoom-select" class="select-mini">
            <option value="18" ${this.zoom === 18 ? 'selected' : ''}>Zoom 18 (Quarteirão)</option>
            <option value="19" ${this.zoom === 19 ? 'selected' : ''}>Zoom 19 (Galpão / Casa)</option>
            <option value="20" ${this.zoom === 20 ? 'selected' : ''}>Zoom 20 (Detalhe Telhado)</option>
            <option value="21" ${this.zoom === 21 ? 'selected' : ''}>Zoom 21 (Máximo)</option>
          </select>
        </label>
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
      `;
    }
    return `
      <label class="inline-param">
        <span>Medida conhecida (m):</span>
        <input type="number" id="roof-known-m" class="input-mini" value="${this.knownMeters}" min="1" max="500" step="0.5"/>
      </label>
    `;
  }

  renderResultHtml() {
    if (!this.lastResult) return '';
    const r = this.lastResult;
    const ctx = this.getContext();
    const fits = r.maxModulesFit >= ctx.requiredModules;
    const deficit = Math.max(0, ctx.requiredModules - r.maxModulesFit);
    const surplus = Math.max(0, r.maxModulesFit - ctx.requiredModules);
    const reqAreaM2 = ctx.requiredRoofAreaM2 || Number((ctx.requiredModules * (ctx.moduleAreaM2 || 2.58) * 1.15).toFixed(1));

    const limitAlertHtml = fits
      ? `
        <div class="roof-limit-alert is-ok" role="status">
          <div class="roof-limit-alert-head">
            <span class="roof-limit-badge">Capacidade Compatível</span>
            <strong>Telhado comporta os ${ctx.requiredModules} módulos dimensionados</strong>
          </div>
          <p>
            Área útil medida de <strong>${r.usableAreaM2.toFixed(1)} m²</strong> (capacidade para até <strong>${r.maxModulesFit} módulos</strong>, folga de ${surplus} módulos frente à demanda atual de ${reqAreaM2.toFixed(1)} m²).
          </p>
        </div>
      `
      : `
        <div class="roof-limit-alert" role="alert">
          <div class="roof-limit-alert-head">
            <span class="roof-limit-badge">Alerta • Fator Limitante</span>
            <strong>Área útil insuficiente para o sistema dimensionado (-${deficit} módulos)</strong>
          </div>
          <p>
            O telhado modelado possui <strong>${r.usableAreaM2.toFixed(1)} m² úteis</strong> (máximo de <strong>${r.maxModulesFit} módulos</strong>), enquanto o consumo atual exige <strong>${ctx.requiredModules} módulos</strong> (${reqAreaM2.toFixed(1)} m²). Considere incluir um telhado anexo, estrutura de solo ou ajustar a potência do projeto.
          </p>
        </div>
      `;

    return `
      ${limitAlertHtml}
      <div class="roof-result-panel">
        <div class="roof-result-grid">
          <div class="roof-stat">
            <span>Área Total do Telhado</span>
            <strong>${r.totalRoofAreaM2.toFixed(1)} m²</strong>
            <small>~${r.dimensionsM.width}m × ${r.dimensionsM.length}m (${r.scaleLabel})</small>
          </div>
          <div class="roof-stat">
            <span>Área Útil p/ Placas</span>
            <strong>${r.usableAreaM2.toFixed(1)} m²</strong>
            <small>-15% recuos de segurança NBR 17193</small>
          </div>
          <div class="roof-stat">
            <span>Orientação Detectada (SW)</span>
            <strong>${r.detectedOrientationLabel}</strong>
            <small>Aplicada automaticamente na geração</small>
          </div>
          <div class="roof-stat ${fits ? 'stat-ok' : 'stat-warn'}">
            <span>Capacidade do Telhado</span>
            <strong>Até ${r.maxModulesFit} módulos</strong>
            <small>${
              fits
                ? `Comporta os ${ctx.requiredModules} módulos dimensionados`
                : `Fator limitante: faltam ${deficit} módulos`
            }</small>
          </div>
        </div>
        <div class="roof-engine-foot">
          Motor: <strong>${r.engine}</strong> • ${r.detectionMethod} • Escala: ${(r.metersPerPixel * 100).toFixed(2)} cm/pixel${this.lines.length > 0 ? ` • Linhas auxiliares: ${this.lines.length}` : ''}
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
        this.toolMode = this.scaleMode === 'reference' && this.scalePts.length < 2 ? 'scale' : 'polygon';
        this.render();
      });
    });

    const zoomSel = this.containerEl.querySelector('#roof-zoom-select');
    if (zoomSel) {
      zoomSel.addEventListener('change', (e) => {
        this.zoom = Number(e.target.value);
        if (this.polygon.length >= 3) this.analyzeWithPython(false);
      });
    }

    const altInp = this.containerEl.querySelector('#roof-drone-alt');
    if (altInp) {
      altInp.addEventListener('input', (e) => {
        this.altitudeMeters = Number(e.target.value) || 40;
      });
    }
    const fovInp = this.containerEl.querySelector('#roof-drone-fov');
    if (fovInp) {
      fovInp.addEventListener('input', (e) => {
        this.fovDeg = Number(e.target.value) || 82;
      });
    }
    const knownInp = this.containerEl.querySelector('#roof-known-m');
    if (knownInp) {
      knownInp.addEventListener('input', (e) => {
        this.knownMeters = Number(e.target.value) || 10;
      });
    }

    const undoBtn = this.containerEl.querySelector('#btn-undo-roof');
    if (undoBtn) {
      undoBtn.addEventListener('click', () => this.undo());
    }

    const addLineBtn = this.containerEl.querySelector('#btn-add-line');
    if (addLineBtn) {
      addLineBtn.addEventListener('click', () => {
        this.pendingLineStart = null;
        this.toolMode = this.toolMode === 'line' ? 'polygon' : 'line';
        this.render();
      });
    }

    const markScaleBtn = this.containerEl.querySelector('#btn-mark-scale');
    if (markScaleBtn) {
      markScaleBtn.addEventListener('click', () => {
        this.pendingLineStart = null;
        this.toolMode = this.toolMode === 'scale' ? 'polygon' : 'scale';
        if (this.toolMode === 'scale') this.scalePts = [];
        this.render();
      });
    }

    const autoBtn = this.containerEl.querySelector('#btn-auto-detect');
    if (autoBtn) {
      autoBtn.addEventListener('click', () => {
        this.pushHistory();
        this.analyzeWithPython(true);
      });
    }

    const clearBtn = this.containerEl.querySelector('#btn-clear-poly');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (this.polygon.length > 0 || this.lines.length > 0 || this.scalePts.length > 0 || this.pendingLineStart) {
          this.pushHistory();
        }
        this.polygon = [];
        this.lines = [];
        this.pendingLineStart = null;
        this.scalePts = [];
        this.lastResult = null;
        this.toolMode = 'polygon';
        this.render();
      });
    }

    const calcBtn = this.containerEl.querySelector('#btn-calc-roof');
    if (calcBtn) {
      calcBtn.addEventListener('click', () => this.analyzeWithPython(false));
    }

    const canvas = this.containerEl.querySelector('#roof-canvas');
    if (canvas) {
      canvas.addEventListener('click', (e) => this.handleCanvasClick(e, canvas));
    }
  }

  loadImageFile(file) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      this.loadImageDataUrl(ev.target.result);
    };
    reader.readAsDataURL(file);
  }

  /**
   * Carrega diretamente uma imagem (ex.: mosaico de satélite capturado pelo Python)
   * já calibrada para o zoom exato do Google Maps.
   */
  loadImageDataUrl(dataUrl, presetZoom = null) {
    const img = new Image();
    img.onload = () => {
      this.imageEl = img;
      this.imageBase64 = dataUrl;
      this.imageWidth = img.naturalWidth;
      this.imageHeight = img.naturalHeight;
      this.polygon = [];
      this.lines = [];
      this.pendingLineStart = null;
      this.scalePts = [];
      this.history = [];
      this.lastResult = null;
      if (presetZoom !== null) {
        this.scaleMode = 'gmaps';
        this.zoom = Number(presetZoom);
      }
      this.toolMode = this.scaleMode === 'reference' ? 'scale' : 'polygon';
      this.render();
    };
    img.src = dataUrl;
  }

  pushHistory() {
    this.history.push({
      polygon: this.polygon.map((p) => ({ ...p })),
      lines: this.lines.map((l) => ({ p1: { ...l.p1 }, p2: { ...l.p2 } })),
      pendingLineStart: this.pendingLineStart ? { ...this.pendingLineStart } : null,
      scalePts: this.scalePts.map((p) => ({ ...p })),
      lastResult: this.lastResult,
    });
    if (this.history.length > 60) {
      this.history.shift();
    }
    this.syncUndoButton();
  }

  undo() {
    if (this.history.length === 0) return;
    const prev = this.history.pop();
    this.polygon = prev.polygon;
    this.lines = prev.lines;
    this.pendingLineStart = prev.pendingLineStart;
    this.scalePts = prev.scalePts;
    this.lastResult = prev.lastResult;

    this.drawCanvas();
    this.updateInstruction();
    this.syncUndoButton();

    const box = this.containerEl.querySelector('#roof-result-box');
    if (box) box.innerHTML = this.renderResultHtml();

    if (this.polygon.length >= 3) {
      this.analyzeWithPython(false);
    }
  }

  syncUndoButton() {
    const undoBtn = this.containerEl.querySelector('#btn-undo-roof');
    if (undoBtn) {
      undoBtn.disabled = this.history.length === 0;
    }
  }

  getCurrentMetersPerPixel() {
    if (this.lastResult && this.lastResult.metersPerPixel) {
      return this.lastResult.metersPerPixel;
    }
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
    if (this.toolMode === 'line') {
      return this.pendingLineStart
        ? 'Clique no ponto final da linha auxiliar (ou pressione Ctrl+Z para voltar).'
        : `Modo Adicionar Linhas: clique no ponto inicial e final (${this.lines.length} linha(s) adicionada(s)).`;
    }
    return `Clique nos cantos do telhado (${this.polygon.length} pontos marcados). Use Voltar ou Ctrl+Z para desfazer.`;
  }

  handleCanvasClick(e, canvas) {
    if (!this.imageEl) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = this.imageWidth / rect.width;
    const scaleY = this.imageHeight / rect.height;
    const x = Math.round((e.clientX - rect.left) * scaleX);
    const y = Math.round((e.clientY - rect.top) * scaleY);

    this.pushHistory();

    if (this.toolMode === 'scale') {
      this.scalePts.push({ x, y });
      if (this.scalePts.length >= 2) {
        this.toolMode = 'polygon';
      }
      this.drawCanvas();
      this.updateInstruction();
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
      const box = this.containerEl.querySelector('#roof-result-box');
      if (box && this.lastResult) box.innerHTML = this.renderResultHtml();
      return;
    }

    this.polygon.push({ x, y });
    this.drawCanvas();
    this.updateInstruction();

    // Auto-calcula no Python assim que tiver 3 ou mais cantos (para exibir alerta de fator limitante durante a modelagem)
    if (this.polygon.length >= 3) {
      this.analyzeWithPython(false);
    }
  }

  updateInstruction() {
    const el = this.containerEl.querySelector('#roof-instruction-text');
    if (!el) return;
    el.textContent = this.getInstructionText();
  }

  drawCanvas() {
    const canvas = this.containerEl.querySelector('#roof-canvas');
    if (!canvas || !this.imageEl) return;
    canvas.width = this.imageWidth;
    canvas.height = this.imageHeight;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(this.imageEl, 0, 0);

    // Desenha linha de escala se houver
    if (this.scalePts.length > 0) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(3, this.imageWidth / 250);
      ctx.beginPath();
      ctx.moveTo(this.scalePts[0].x, this.scalePts[0].y);
      if (this.scalePts.length > 1) {
        ctx.lineTo(this.scalePts[1].x, this.scalePts[1].y);
      }
      ctx.stroke();

      this.scalePts.forEach((pt) => {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(6, this.imageWidth / 140), 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Desenha polígono do telhado
    if (this.polygon.length > 0) {
      ctx.beginPath();
      ctx.moveTo(this.polygon[0].x, this.polygon[0].y);
      for (let i = 1; i < this.polygon.length; i++) {
        ctx.lineTo(this.polygon[i].x, this.polygon[i].y);
      }
      if (this.polygon.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
        ctx.fill();
      }
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = Math.max(3, this.imageWidth / 240);
      ctx.stroke();

      this.polygon.forEach((pt, idx) => {
        const r = Math.max(6, this.imageWidth / 130);
        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = '#061017';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${Math.max(12, Math.round(this.imageWidth / 55))}px Inter, sans-serif`;
        ctx.fillText(String(idx + 1), pt.x + r + 3, pt.y - 3);
      });
    }

    // Desenha linhas auxiliares / medições adicionadas pelo usuário
    const mpp = this.getCurrentMetersPerPixel();
    if (this.lines.length > 0) {
      this.lines.forEach((seg) => {
        ctx.strokeStyle = '#C88A1E';
        ctx.lineWidth = Math.max(3, this.imageWidth / 250);
        ctx.beginPath();
        ctx.moveTo(seg.p1.x, seg.p1.y);
        ctx.lineTo(seg.p2.x, seg.p2.y);
        ctx.stroke();

        const r = Math.max(5, this.imageWidth / 150);
        [seg.p1, seg.p2].forEach((pt) => {
          ctx.fillStyle = '#C88A1E';
          ctx.strokeStyle = '#18201C';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });

        const distPx = Math.hypot(seg.p2.x - seg.p1.x, seg.p2.y - seg.p1.y);
        const distM = (distPx * mpp).toFixed(1);
        const mx = (seg.p1.x + seg.p2.x) / 2;
        const my = (seg.p1.y + seg.p2.y) / 2;
        const fontSize = Math.max(12, Math.round(this.imageWidth / 52));
        ctx.font = `bold ${fontSize}px Inter, sans-serif`;
        const label = `${distM} m`;
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(24, 32, 28, 0.88)';
        ctx.fillRect(mx - tw / 2 - 6, my - fontSize - 2, tw + 12, fontSize + 6);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, mx - tw / 2, my - 2);
      });
    }

    if (this.pendingLineStart) {
      const r = Math.max(6, this.imageWidth / 140);
      ctx.fillStyle = '#C88A1E';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.pendingLineStart.x, this.pendingLineStart.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  async analyzeWithPython(autoDetect = false) {
    if (!this.imageBase64) return;
    const ctx = this.getContext();

    const calibration = { mode: this.scaleMode };
    if (this.scaleMode === 'gmaps') {
      calibration.zoom = this.zoom;
    } else if (this.scaleMode === 'drone') {
      calibration.altitudeMeters = this.altitudeMeters;
      calibration.fovDeg = this.fovDeg;
    } else if (this.scaleMode === 'reference') {
      calibration.knownMeters = this.knownMeters;
      calibration.p1 = this.scalePts[0] || null;
      calibration.p2 = this.scalePts[1] || null;
    }

    const body = {
      lat: ctx.lat,
      moduleAreaM2: ctx.moduleAreaM2,
      imageWidth: this.imageWidth,
      imageHeight: this.imageHeight,
      imageBase64: autoDetect ? this.imageBase64 : '',
      polygon: autoDetect ? [] : this.polygon,
      autoDetect,
      calibration,
    };

    try {
      const res = await fetch('/api/analyze-roof', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Erro no cálculo Python');

      this.applyAnalysisResult(data, autoDetect);
    } catch {
      // Fallback automático para hospedagem estática (ex.: GitHub Pages sem servidor Python)
      const fallbackData = this.computeLocalFallback(body);
      this.applyAnalysisResult(fallbackData, autoDetect);
    }
  }

  applyAnalysisResult(data, autoDetect) {
    this.lastResult = data;
    if (autoDetect && Array.isArray(data.polygon)) {
      this.polygon = data.polygon;
    }
    this.drawCanvas();
    const box = this.containerEl.querySelector('#roof-result-box');
    if (box) box.innerHTML = this.renderResultHtml();
    this.onResult(data);
  }

  computeLocalFallback({ lat, moduleAreaM2, imageWidth, imageHeight, polygon, autoDetect, calibration }) {
    let pts = polygon;
    let detectionMethod = 'Polígono demarcado no telhado';
    if (autoDetect || !pts || pts.length < 3) {
      const mx = Math.round(imageWidth * 0.24);
      const my = Math.round(imageHeight * 0.24);
      pts = [
        { x: mx, y: my },
        { x: imageWidth - mx, y: my },
        { x: imageWidth - mx, y: imageHeight - my },
        { x: mx, y: imageHeight - my },
      ];
      detectionMethod = 'Detecção Geométrica Inicial (clique nos cantos para precisão)';
    }

    let gsd = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, calibration.zoom || 19);
    let scaleLabel = `Google Maps / Earth (Zoom ${calibration.zoom || 19})`;
    if (calibration.mode === 'reference' && calibration.p1 && calibration.p2) {
      const dist = Math.hypot(calibration.p2.x - calibration.p1.x, calibration.p2.y - calibration.p1.y);
      if (dist > 2) {
        gsd = (calibration.knownMeters || 10) / dist;
        scaleLabel = `Referência calibrada (${calibration.knownMeters || 10} m)`;
      }
    } else if (calibration.mode === 'drone') {
      const alt = calibration.altitudeMeters || 40;
      const fov = calibration.fovDeg || 82;
      gsd = (2 * alt * Math.tan(((fov / 2) * Math.PI) / 180)) / Math.max(100, imageWidth);
      scaleLabel = `Drone (${alt} m AGL, FOV ${fov}°)`;
    }

    let area2 = 0;
    let perim = 0;
    let bestLen = -1;
    let bdx = 1;
    let bdy = 0;
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 1) % pts.length];
      area2 += p1.x * p2.y - p2.x * p1.y;
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      perim += len;
      if (len > bestLen) {
        bestLen = len;
        bdx = p2.x - p1.x;
        bdy = p2.y - p1.y;
      }
    }

    const totalRoofAreaM2 = Number((Math.abs(area2) * 0.5 * gsd * gsd).toFixed(1));
    const usableAreaM2 = Number((totalRoofAreaM2 * 0.85).toFixed(1));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const widthM = Number(((Math.max(...xs) - Math.min(...xs)) * gsd).toFixed(1));
    const lengthM = Number(((Math.max(...ys) - Math.min(...ys)) * gsd).toFixed(1));

    const normals = [[-bdy, bdx], [bdy, -bdx]];
    const idealAz = lat < 0 ? 0 : 180;
    const candidates = normals.map(([nx, ny]) => ((Math.atan2(nx, -ny) * 180) / Math.PI + 360) % 360);
    const angDist = (a, b) => {
      const d = Math.abs(a - b) % 360;
      return Math.min(d, 360 - d);
    };
    const az = Math.round(candidates.reduce((best, c) => (angDist(c, idealAz) < angDist(best, idealAz) ? c : best))) % 360;
    const dirs = [[0, 'Norte (N)'], [45, 'Nordeste (NE)'], [90, 'Leste (L)'], [135, 'Sudeste (SE)'], [180, 'Sul (S)'], [225, 'Sudoeste (SO)'], [270, 'Oeste (O)'], [315, 'Noroeste (NO)'], [360, 'Norte (N)']];
    const dirLabel = dirs.reduce((best, d) => (Math.abs(d[0] - az) < Math.abs(best[0] - az) ? d : best))[1];

    return {
      ok: true,
      engine: 'Modo Web Estático (GitHub Pages Fallback)',
      detectionMethod,
      scaleLabel,
      metersPerPixel: Number(gsd.toFixed(5)),
      polygon: pts,
      totalRoofAreaM2,
      usableAreaM2,
      perimeterM: Number((perim * gsd).toFixed(1)),
      dimensionsM: { width: widthM, length: lengthM },
      detectedAzimuthDeg: az,
      detectedOrientationLabel: `${az}° — ${dirLabel}`,
      recommendedTiltDeg: Math.max(10, Math.min(35, Math.round(Math.abs(lat)))),
      maxModulesFit: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, moduleAreaM2))),
    };
  }

  refreshComparison() {
    if (!this.lastResult) return;
    const box = this.containerEl.querySelector('#roof-result-box');
    if (box) box.innerHTML = this.renderResultHtml();
  }
}
