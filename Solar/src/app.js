import { LOCATIONS } from './data/hspData.js';
import { calculateSolarSystem } from './engine/solarEngine.js';
import {
  fetchNasaPowerClimatology,
  getOptimalTilt,
  getAzimuthLabel,
} from './engine/solarGeometry.js';
import { MapPicker } from './components/MapPicker.js';
import { RoofImageAnalyzer } from './components/RoofImageAnalyzer.js';
import { renderHouseSimulator } from './components/HouseSimulator.js';
import { renderGenerationChart, renderPaybackChart } from './components/Charts.js';
import { downloadSimulationPdf } from './utils/pdfGenerator.js';

// Cache em memória das consultas NASA POWER
const nasaCache = new Map();

// Estado central da aplicação
const state = {
  inputMode: 'kwh',
  monthlyKwh: 2500,
  monthlyBill: 2455,
  tariff: 0.982,
  locationId: 'sp-campinas',
  lat: -22.9056,
  lon: -47.0608,
  locationLabel: 'Campinas / Região (SP)',
  // Calculados automaticamente pelo SW (ou detectados pelo Python na imagem do telhado)
  tiltDeg: 23,
  azimuthDeg: 0,
  orientationSource: 'Análise automática pela latitude (Hemisfério Sul → Norte 0°)',
  roofImageResult: null,
  nasaData: null,
  nasaStatus: 'loading', // 'loading' | 'live' | 'fallback'
  hspOverride: 5.18,
  phase: 'trifasico',
  modulePowerW: 585,
  performanceRatio: 0.80,
  includeSelfCleaning: true,
  simultaneousRatio: 0.55,
  // UI
  activeTab: 'home',       // 'home' | 'location' | 'simulator' | 'reports'
  locInputMode: 'address', // 'address' | 'gmaps'
  simMode: 'day',
  activeTooltip: null,
  activePreset: 'medium',
};

let latestCalc = null;
let mapPicker = null;
let roofAnalyzer = null;
let nasaFetchSeq = 0;
let acTimer = null;

// Presets para teste rápido (Baixo / Médio / Alto)
const PRESETS = {
  low: {
    inputMode: 'kwh',
    monthlyKwh: 400,
    monthlyBill: 393,
    phase: 'bifasico',
    modulePowerW: 550,
    simultaneousRatio: 0.40,
  },
  medium: {
    inputMode: 'kwh',
    monthlyKwh: 2500,
    monthlyBill: 2455,
    phase: 'trifasico',
    modulePowerW: 585,
    simultaneousRatio: 0.55,
  },
  high: {
    inputMode: 'kwh',
    monthlyKwh: 6800,
    monthlyBill: 6678,
    phase: 'trifasico',
    modulePowerW: 610,
    simultaneousRatio: 0.65,
  },
};

function fmtMoney(val) {
  return val.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  });
}

function populateLocations() {
  const sel = document.getElementById('select-location');
  const priorityGroup = document.createElement('optgroup');
  priorityGroup.label = 'Polos Prioritários AgroSol (SP e Sul de Minas)';

  const statesGroup = document.createElement('optgroup');
  statesGroup.label = 'Demais Estados do Brasil (Média Estadual)';

  LOCATIONS.forEach((loc) => {
    const opt = document.createElement('option');
    opt.value = loc.id;
    opt.textContent = `${loc.label} — HSP ${loc.hsp.toFixed(2)}`;
    if (loc.priority) priorityGroup.appendChild(opt);
    else statesGroup.appendChild(opt);
  });

  sel.appendChild(priorityGroup);
  sel.appendChild(statesGroup);
  sel.value = state.locationId;
}

/**
 * Atualiza orientação e inclinação automaticamente conforme a coordenada escolhida.
 */
function applyAutoOrientationFromLocation(lat) {
  state.tiltDeg = getOptimalTilt(lat);
  state.azimuthDeg = lat < 0 ? 0 : 180;
  state.orientationSource =
    lat < 0
      ? `Automática pela latitude (${lat.toFixed(2)}°): face Norte (0°), inclinação ${state.tiltDeg}°`
      : `Automática pela latitude (${lat.toFixed(2)}°): face Sul (180°), inclinação ${state.tiltDeg}°`;
}

/**
 * Consulta a climatologia real NASA POWER para a coordenada (lat, lon) atual.
 */
async function loadNasaClimatologyForCoords(lat, lon) {
  const reqId = ++nasaFetchSeq;
  const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;

  if (nasaCache.has(cacheKey)) {
    const cached = nasaCache.get(cacheKey);
    state.nasaData = cached;
    state.hspOverride = cached.annualGhi;
    state.nasaStatus = 'live';
    updateApp();
    return;
  }

  state.nasaStatus = 'loading';
  renderNasaStatus();

  try {
    const data = await fetchNasaPowerClimatology(lat, lon);
    if (reqId !== nasaFetchSeq) return;
    nasaCache.set(cacheKey, data);
    state.nasaData = data;
    state.hspOverride = data.annualGhi;
    state.nasaStatus = 'live';
    updateApp();
  } catch {
    if (reqId !== nasaFetchSeq) return;
    state.nasaData = null;
    state.nasaStatus = 'fallback';
    updateApp();
  }
}

function renderNasaStatus() {
  const bar = document.getElementById('nasa-status-bar');
  const txt = document.getElementById('nasa-status-text');
  if (!bar || !txt) return;

  bar.classList.remove('loading', 'fallback');
  if (state.nasaStatus === 'loading') {
    bar.classList.add('loading');
    txt.textContent = `Consultando climatologia real NASA POWER (${state.lat.toFixed(4)}, ${state.lon.toFixed(4)})...`;
  } else if (state.nasaStatus === 'live' && state.nasaData) {
    txt.textContent = `NASA POWER (Climatologia Real 20 anos) • ${state.lat.toFixed(4)}, ${state.lon.toFixed(4)}`;
  } else {
    bar.classList.add('fallback');
    txt.textContent = `Base Regional (Atlas Solar) • ${state.lat.toFixed(4)}, ${state.lon.toFixed(4)}`;
  }
}

function renderGeoTelemetry(calc) {
  const { solarGeo, inputs } = calc;
  const gain = solarGeo.transpositionGainPct;
  const gainSign = gain >= 0 ? '+' : '';
  const gainClass = gain < -5 ? 'warn' : '';

  const desc = document.getElementById('auto-orient-desc');
  if (desc) {
    desc.innerHTML = `
      <strong>${getAzimuthLabel(inputs.azimuthDeg)}</strong> • Inclinação <strong>${inputs.tiltDeg}°</strong>.<br/>
      ${state.orientationSource}
    `;
  }

  document.getElementById('geo-telemetry-grid').innerHTML = `
    <div class="geo-metric">
      <span>GHI Horizontal</span>
      <strong>${solarGeo.annualGhi.toFixed(2)} kWh/m²·d</strong>
      <small>${solarGeo.isLiveNasa ? 'Satélite NASA POWER' : 'Base Regional'}</small>
    </div>
    <div class="geo-metric">
      <span>POA no Telhado</span>
      <strong>${solarGeo.annualPoa.toFixed(2)} kWh/m²·d</strong>
      <small class="${gainClass}">${gainSign}${gain.toFixed(1)}% (automático)</small>
    </div>
    <div class="geo-metric">
      <span>Temp. Local (T2M)</span>
      <strong>${solarGeo.avgTempC.toFixed(1)} °C</strong>
      <small>Perda térmica real: -${solarGeo.avgThermalLossPct}%</small>
    </div>
    <div class="geo-metric">
      <span>Produtividade</span>
      <strong>${solarGeo.annualSpecificYield.toLocaleString('pt-BR')} kWh/kWp·a</strong>
      <small>PR efetivo: ${solarGeo.avgEffectivePrPct}%</small>
    </div>
  `;

  const badge = document.getElementById('map-coords-badge');
  if (badge) {
    badge.textContent = `${state.locationLabel} • ${state.lat.toFixed(5)}, ${state.lon.toFixed(5)}`;
  }
  const gmapsLink = document.getElementById('open-gmaps-link');
  if (gmapsLink) {
    gmapsLink.href = `https://www.google.com/maps/@${state.lat.toFixed(6)},${state.lon.toFixed(6)},18z`;
  }
}

function kpiCardsHtml(calc) {
  const { sizing, financial, inputs } = calc;
  return `
    <div class="kpi-card highlight-amber">
      <div class="kpi-label">Sistema Recomendado</div>
      <div class="kpi-value amber">${sizing.installedKwp.toFixed(2)} kWp</div>
      <div class="kpi-sub"><strong>${sizing.moduleCount} módulos</strong> de ${inputs.moduleSpec.powerW} Wp (Nec.: ${sizing.requiredKwp} kWp)</div>
    </div>

    <div class="kpi-card highlight-emerald">
      <div class="kpi-label">Economia Mensal Estimada</div>
      <div class="kpi-value emerald">${fmtMoney(financial.monthlySavings)}</div>
      <div class="kpi-sub"><strong>${fmtMoney(financial.annualSavings)}/ano</strong> (-${financial.savingsPercent}% na fatura)</div>
    </div>

    <div class="kpi-card">
      <div class="kpi-label">Investimento Estimado (Turnkey)</div>
      <div class="kpi-value">${fmtMoney(financial.investment.mid)}</div>
      <div class="kpi-sub">Faixa: ${fmtMoney(financial.investment.min)} a ${fmtMoney(financial.investment.max)}</div>
    </div>

    <div class="kpi-card">
      <div class="kpi-label">Retorno (Payback) &amp; 25 Anos</div>
      <div class="kpi-value">${financial.paybackFormatted}</div>
      <div class="kpi-sub">Lucro líquido 25a: <strong style="color:var(--emerald-bright);">${fmtMoney(financial.netProfit25y)}</strong></div>
    </div>
  `;
}

// Rotas SPA por aba (/simulador, /localizacao, /graficos, /engenharia, /normas)
const TAB_TO_PATH = {
  home: '/',
  location: '/localizacao',
  simulator: '/simulador',
  reports: '/graficos',
  engineering: '/engenharia',
  norms: '/normas',
};

const PATH_TO_TAB = {
  '/': 'home',
  '/inicio': 'home',
  '/localizacao': 'location',
  '/simulador': 'simulator',
  '/graficos': 'reports',
  '/engenharia': 'engineering',
  '/normas': 'norms',
};

function detectBasePath() {
  let p = (window.location.pathname || '/').replace(/\/index\.html$/i, '').replace(/\/+$/, '');
  for (const route of Object.keys(PATH_TO_TAB)) {
    if (route !== '/' && p.endsWith(route)) {
      p = p.slice(0, -route.length);
      break;
    }
  }
  return p;
}

const BASE_PATH = detectBasePath();

function getTabFromPathname(pathname) {
  let normalized = (pathname || '/').replace(/\/index\.html$/i, '').replace(/\/+$/, '');
  if (BASE_PATH && normalized.startsWith(BASE_PATH)) {
    normalized = normalized.slice(BASE_PATH.length);
  }
  normalized = normalized || '/';
  return PATH_TO_TAB[normalized] || 'home';
}

function switchTab(tabName, { pushHistory = true } = {}) {
  const resolvedTab = TAB_TO_PATH[tabName] ? tabName : 'home';
  state.activeTab = resolvedTab;

  if (pushHistory && window.location.protocol !== 'file:') {
    const targetPath = `${BASE_PATH}${TAB_TO_PATH[resolvedTab]}`;
    const currentPath = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
    if (currentPath !== (targetPath.replace(/\/+$/, '') || '/')) {
      window.history.pushState({ tab: resolvedTab }, '', targetPath);
    }
  }

  document.querySelectorAll('.app-tab').forEach((btn) => {
    const isActive = btn.dataset.tab === resolvedTab;
    btn.classList.toggle('active', isActive);
    if (btn.classList.contains('nav-link')) {
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
  });

  // Destaca o botão "Ferramentas" quando uma ferramenta estiver aberta
  const toolsTrigger = document.getElementById('tools-dropdown-btn');
  if (toolsTrigger) {
    const isToolTab = resolvedTab === 'location' || resolvedTab === 'simulator' || resolvedTab === 'reports';
    toolsTrigger.classList.toggle('has-active-child', isToolTab);
  }

  document.querySelectorAll('.tab-view').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${resolvedTab}`);
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });

  // Garante que o Leaflet recalcule o tamanho do mapa satélite ao abrir a aba de Localização
  if (resolvedTab === 'location' && mapPicker) {
    mapPicker.invalidateSize();
  }
}

function renderDashboard(calc) {
  const { sizing, generation, financial, inputs, solarGeo } = calc;

  document.getElementById('kpi-dashboard').innerHTML = kpiCardsHtml(calc);
  const reportsKpi = document.getElementById('reports-kpi-summary');
  if (reportsKpi) reportsKpi.innerHTML = kpiCardsHtml(calc);

  const locStrip = document.getElementById('active-loc-strip');
  if (locStrip) {
    locStrip.innerHTML = `
      <div>
        Local ativo: <strong>${inputs.location.label}</strong> (${inputs.lat.toFixed(4)}, ${inputs.lon.toFixed(4)}) •
        POA: <strong>${solarGeo.annualPoa} kWh/m²·d</strong> •
        Orientação: <strong>${inputs.azimuthLabel}</strong> (${inputs.tiltDeg}°)
        ${state.roofImageResult ? ` • Telhado medido (Python): <strong>${state.roofImageResult.usableAreaM2} m² úteis</strong>` : ''}
      </div>
      <span class="source-badge">${solarGeo.isLiveNasa ? 'NASA POWER' : 'Base Regional'}</span>
    `;
  }

  document.getElementById('eng-strip').innerHTML = `
    <div class="eng-item">
      <span>Inversor Nominal Sugerido</span>
      <strong>${sizing.inverter.nominalKw} kW On-Grid</strong>
      <small>FDI / Oversizing: ${sizing.inverter.fdiPercent}% ${sizing.inverter.withinIdealRange ? '(Faixa ideal 115–130%)' : '(Calibrado)'}</small>
    </div>
    <div class="eng-item">
      <span>Área Mínima de Telhado</span>
      <strong>${sizing.roofAreaM2.toFixed(1)} m²</strong>
      <small>${
        state.roofImageResult
          ? `Medido (Python): ${state.roofImageResult.usableAreaM2.toFixed(1)} m² úteis`
          : `Área líquida placas: ${sizing.netPanelAreaM2} m² (+15% vãos NBR)`
      }</small>
    </div>
    <div class="eng-item">
      <span>Peso Total na Estrutura</span>
      <strong>${sizing.totalWeightKg.toLocaleString('pt-BR')} kg</strong>
      <small>Carga distribuída: ${sizing.weightPerM2} kg/m² (incl. trilhos)</small>
    </div>
    <div class="eng-item">
      <span>Geração Real (POA ${solarGeo.annualPoa} h/d)</span>
      <strong>${generation.monthlyGenerationAvg.toLocaleString('pt-BR')} kWh/mês</strong>
      <small>${generation.annualGeneration.toLocaleString('pt-BR')} kWh/ano • ${solarGeo.annualSpecificYield} kWh/kWp·ano</small>
    </div>
  `;

  document.getElementById('pronamp-banner').innerHTML = `
    <div>
      <h4>Financiamento Rural Pronamp: parcela est. de ${fmtMoney(financial.pronampMonthlyInstallment)}/mês vs. economia de ${fmtMoney(financial.monthlySavings)}/mês</h4>
      <p>
        ${
          financial.monthlySavings >= financial.pronampMonthlyInstallment
            ? 'A economia mensal estimada na fatura supera o valor da parcela desde o início da operação.'
            : 'Entregamos o dossiê técnico completo (ART e NBR 17193:2025) para análise em banco ou cooperativa.'
        }
        ${
          inputs.includeSelfCleaning
            ? ` • Kit Autolimpante incluso (protege até ${fmtMoney(financial.dustLossAvoidedAnnualR)}/ano contra perdas por poeira).`
            : ''
        }
      </p>
    </div>
    <button type="button" class="btn btn-primary" id="open-pdf-modal-btn">
      Baixar Resumo em PDF
    </button>
  `;

  document.getElementById('open-pdf-modal-btn').addEventListener('click', openLeadModal);
}

function syncFormLabels() {
  document.getElementById('label-kwh').textContent = `${state.monthlyKwh.toLocaleString('pt-BR')} kWh/mês`;
  document.getElementById('label-bill').textContent = `${fmtMoney(state.monthlyBill)}/mês`;
  document.getElementById('label-hsp-badge').textContent = `${state.hspOverride.toFixed(2).replace('.', ',')} h/dia`;
  document.getElementById('label-pr').textContent = `${Math.round(state.performanceRatio * 100)}%`;
  document.getElementById('label-simult').textContent = `${Math.round(state.simultaneousRatio * 100)}%`;

  document.getElementById('input-kwh').value = state.monthlyKwh;
  document.getElementById('input-bill').value = state.monthlyBill;
  document.getElementById('input-tariff').value = state.tariff;
  document.getElementById('input-hsp').value = Number(state.hspOverride.toFixed(2));
  document.getElementById('input-pr').value = Math.round(state.performanceRatio * 100);
  document.getElementById('input-simult').value = Math.round(state.simultaneousRatio * 100);
  document.getElementById('toggle-cleaning').checked = state.includeSelfCleaning;

  document.getElementById('group-kwh').style.display = state.inputMode === 'kwh' ? 'block' : 'none';
  document.getElementById('group-bill').style.display = state.inputMode === 'bill' ? 'block' : 'none';
  document.getElementById('mode-kwh').classList.toggle('active', state.inputMode === 'kwh');
  document.getElementById('mode-bill').classList.toggle('active', state.inputMode === 'bill');

  // Alterna painéis de modo de localização (Endereço vs Google Maps)
  document.getElementById('panel-loc-address').style.display = state.locInputMode === 'address' ? 'block' : 'none';
  document.getElementById('panel-loc-gmaps').style.display = state.locInputMode === 'gmaps' ? 'block' : 'none';
  document.querySelectorAll('[data-loc-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.locMode === state.locInputMode);
  });

  document.querySelectorAll('[data-phase]').forEach((b) => {
    b.classList.toggle('active', b.dataset.phase === state.phase);
  });
  document.querySelectorAll('[data-module]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.module) === state.modulePowerW);
  });
  document.querySelectorAll('[data-preset]').forEach((b) => {
    b.classList.toggle('active', b.dataset.preset === state.activePreset);
  });
}

function updateApp() {
  latestCalc = calculateSolarSystem(state);

  if (state.inputMode === 'kwh') {
    state.monthlyBill = Math.round(state.monthlyKwh * state.tariff);
  } else {
    state.monthlyKwh = latestCalc.inputs.effectiveMonthlyKwh;
  }

  syncFormLabels();
  renderNasaStatus();
  renderGeoTelemetry(latestCalc);

  renderHouseSimulator(
    document.getElementById('house-simulator-root'),
    latestCalc,
    { mode: state.simMode, activeTooltip: state.activeTooltip },
    {
      onModeChange: (newMode) => {
        state.simMode = newMode;
        updateApp();
      },
      onSelectTooltip: (compKey) => {
        state.activeTooltip = state.activeTooltip === compKey ? null : compKey;
        updateApp();
      },
      onHoverTooltip: (compKey) => {
        state.activeTooltip = compKey;
        const box = document.getElementById('sim-tooltip-box');
        if (box && latestCalc) {
          import('./components/HouseSimulator.js').then(({ getComponentInfo }) => {
            const tip = getComponentInfo(latestCalc)[compKey];
            if (!tip) return;
            box.classList.add('visible');
            box.innerHTML = `
              <div class="tip-header">
                <div>
                  <span class="tip-badge">${tip.badge}</span>
                  <h4>${tip.title}</h4>
                </div>
                <button type="button" class="tip-close" id="dynamic-close-tip" aria-label="Fechar">&times;</button>
              </div>
              <p class="tip-body">${tip.summary}</p>
              <div class="tip-tech">${tip.tech}</div>
            `;
            document.getElementById('dynamic-close-tip')?.addEventListener('click', () => {
              state.activeTooltip = null;
              updateApp();
            });
          });
        }
      },
    }
  );

  renderDashboard(latestCalc);
  renderGenerationChart(document.getElementById('chart-generation'), latestCalc);
  renderPaybackChart(document.getElementById('chart-payback'), latestCalc);

  if (roofAnalyzer) {
    roofAnalyzer.refreshComparison();
  }
}

// ==================== AUTOCOMPLETE DROPDOWN DE ENDEREÇOS ====================
function renderAddressDropdown(items) {
  const dd = document.getElementById('address-dropdown');
  if (!dd) return;

  if (!items || items.length === 0) {
    dd.innerHTML = `<div class="ac-empty">Nenhum endereço encontrado. Tente incluir a cidade e o estado (ex.: Holambra, SP).</div>`;
    dd.classList.add('open');
    return;
  }

  dd.innerHTML = items
    .map(
      (item, idx) => `
        <button type="button" class="ac-item" data-ac-idx="${idx}" role="option">
          <div>
            <div class="ac-item-title">${item.title}</div>
            ${item.subtitle ? `<div class="ac-item-sub">${item.subtitle}</div>` : ''}
          </div>
        </button>
      `
    )
    .join('');

  dd.classList.add('open');

  dd.querySelectorAll('.ac-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosen = items[Number(btn.dataset.acIdx)];
      if (!chosen) return;
      dd.classList.remove('open');
      document.getElementById('address-autocomplete-input').value = chosen.fullLabel || chosen.title;
      document.getElementById('geo-search-msg').textContent = `Local selecionado no mapa: ${chosen.title}`;

      state.lat = chosen.lat;
      state.lon = chosen.lon;
      state.locationLabel = chosen.fullLabel || chosen.title;
      applyAutoOrientationFromLocation(chosen.lat);
      mapPicker.moveTo(chosen.lat, chosen.lon, true, 18);
      loadNasaClimatologyForCoords(chosen.lat, chosen.lon);
      showSatelliteRoofPrompt(state.locationLabel, state.lat, state.lon);
      updateApp();
    });
  });
}

/**
 * Exibe a pergunta amigável para usar a imagem de satélite do local selecionado como foto do telhado.
 */
function showSatelliteRoofPrompt(label, lat, lon) {
  const promptEl = document.getElementById('satellite-roof-prompt');
  const locEl = document.getElementById('sat-prompt-location');
  const useBtn = document.getElementById('btn-use-sat-roof');
  if (!promptEl || !locEl || !useBtn) return;

  locEl.textContent = `${label} (${lat.toFixed(5)}, ${lon.toFixed(5)}) — Imagem satélite de alta resolução`;
  useBtn.disabled = false;
  useBtn.textContent = 'Usar imagem de satélite';
  promptEl.style.display = 'flex';
}

function hideSatelliteRoofPrompt() {
  const promptEl = document.getElementById('satellite-roof-prompt');
  if (promptEl) promptEl.style.display = 'none';
}

async function captureCurrentLocationAsRoofPhoto() {
  const useBtn = document.getElementById('btn-use-sat-roof');
  if (useBtn) {
    useBtn.disabled = true;
    useBtn.textContent = 'Capturando imagem (Python)...';
  }

  try {
    const res = await fetch('/api/capture-satellite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: state.lat,
        lon: state.lon,
        zoom: 19,
      }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Falha ao capturar imagem de satélite');

    roofAnalyzer.loadImageDataUrl(data.imageBase64, data.zoom);
    hideSatelliteRoofPrompt();

    // Rola suavemente até o analisador do telhado para o engenheiro já marcar os cantos
    document.getElementById('roof-analyzer-root')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (err) {
    if (useBtn) {
      useBtn.disabled = false;
      useBtn.textContent = 'Tentar novamente';
    }
    const msg = document.getElementById('geo-search-msg');
    if (msg) msg.textContent = `Erro ao capturar satélite: ${err.message}`;
  }
}

// ==================== MODAL DE LEAD & PDF ====================
function openLeadModal() {
  const modal = document.getElementById('lead-modal');
  const summary = document.getElementById('modal-calc-summary');
  if (latestCalc) {
    summary.innerHTML = `
      Sistema dimensionado: <strong>${latestCalc.sizing.installedKwp.toFixed(2)} kWp (${latestCalc.sizing.moduleCount} módulos)</strong> •
      POA: <strong>${latestCalc.solarGeo.annualPoa} kWh/m²·d</strong> •
      Economia: <strong>${fmtMoney(latestCalc.financial.monthlySavings)}/mês</strong> •
      Payback: <strong>${latestCalc.financial.paybackFormatted}</strong>
    `;
  }
  document.getElementById('form-feedback').classList.remove('show');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

function closeLeadModal() {
  const modal = document.getElementById('lead-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

// ==================== EVENT BINDINGS ====================
function bindEvents() {
  // Mapa Google Satélite
  mapPicker = new MapPicker({
    mapContainerId: 'solar-map',
    initialLat: state.lat,
    initialLon: state.lon,
    onSelectCoords: (lat, lon, label) => {
      state.lat = lat;
      state.lon = lon;
      state.locationLabel = label;
      applyAutoOrientationFromLocation(lat);
      loadNasaClimatologyForCoords(lat, lon);
      showSatelliteRoofPrompt(label, lat, lon);
      updateApp();
    },
  });

  // Botões da pergunta "Usar imagem de satélite como foto do telhado?"
  document.getElementById('btn-use-sat-roof').addEventListener('click', captureCurrentLocationAsRoofPhoto);
  document.getElementById('btn-dismiss-sat-roof').addEventListener('click', hideSatelliteRoofPrompt);

  // Analisador de Área do Telhado por Imagem (Python Backend)
  roofAnalyzer = new RoofImageAnalyzer({
    containerEl: document.getElementById('roof-analyzer-root'),
    getContext: () => ({
      lat: state.lat,
      moduleAreaM2: latestCalc ? latestCalc.inputs.moduleSpec.areaM2 : 2.58,
      requiredModules: latestCalc ? latestCalc.sizing.moduleCount : 30,
      requiredRoofAreaM2: latestCalc ? latestCalc.sizing.roofAreaM2 : 77.4,
    }),
    onResult: (data) => {
      state.roofImageResult = data;
      // Atualiza automaticamente a orientação e inclinação com o que o Python detectou na imagem!
      state.azimuthDeg = data.detectedAzimuthDeg;
      state.tiltDeg = data.recommendedTiltDeg;
      state.orientationSource = `Detectada automaticamente pelo Python na imagem do telhado (${data.totalRoofAreaM2} m² totais / ${data.usableAreaM2} m² úteis)`;
      updateApp();
    },
  });

  // Botões de modo: Digitar Endereço vs Google Maps
  document.querySelectorAll('[data-loc-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.locInputMode = btn.dataset.locMode;
      syncFormLabels();
    });
  });

  // Camada do mapa (Satélite / Mapa)
  document.querySelectorAll('[data-map-layer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-map-layer]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      mapPicker.setLayer(btn.dataset.mapLayer);
    });
  });

  // Autocomplete Dropdown ao digitar endereço
  const addrInput = document.getElementById('address-autocomplete-input');
  const addrDropdown = document.getElementById('address-dropdown');

  const triggerAutocomplete = async () => {
    const q = addrInput.value.trim();
    if (q.length < 3) {
      addrDropdown.classList.remove('open');
      return;
    }
    const items = await mapPicker.autocompleteAddress(q);
    renderAddressDropdown(items);
  };

  addrInput.addEventListener('input', () => {
    clearTimeout(acTimer);
    acTimer = setTimeout(triggerAutocomplete, 320);
  });

  addrInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(acTimer);
      triggerAutocomplete();
    }
  });

  document.getElementById('address-search-btn').addEventListener('click', () => {
    clearTimeout(acTimer);
    triggerAutocomplete();
  });

  // Fecha dropdown ao clicar fora
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-box')) {
      addrDropdown.classList.remove('open');
    }
  });

  // Modo B: Colar link do Google Maps
  document.getElementById('geo-gmaps-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('gmaps-link-input');
    await mapPicker.searchOrParse(input.value);
  });

  // Inputs de Consumo e Engenharia
  document.getElementById('mode-kwh').addEventListener('click', () => {
    state.inputMode = 'kwh';
    updateApp();
  });
  document.getElementById('mode-bill').addEventListener('click', () => {
    state.inputMode = 'bill';
    updateApp();
  });

  document.getElementById('input-kwh').addEventListener('input', (e) => {
    state.monthlyKwh = Math.max(80, Number(e.target.value) || 100);
    state.activePreset = null;
    updateApp();
  });

  document.getElementById('input-bill').addEventListener('input', (e) => {
    state.monthlyBill = Math.max(100, Number(e.target.value) || 100);
    state.activePreset = null;
    updateApp();
  });

  document.getElementById('select-location').addEventListener('change', (e) => {
    state.locationId = e.target.value;
    const loc = LOCATIONS.find((l) => l.id === state.locationId);
    if (loc) {
      state.lat = loc.lat;
      state.lon = loc.lon;
      state.locationLabel = loc.label;
      state.hspOverride = loc.hsp;
      state.tariff = loc.defaultTariff;
      applyAutoOrientationFromLocation(loc.lat);
      mapPicker.moveTo(loc.lat, loc.lon, true, 12);
      loadNasaClimatologyForCoords(loc.lat, loc.lon);
    }
    updateApp();
  });

  document.getElementById('input-tariff').addEventListener('input', (e) => {
    state.tariff = Math.max(0.30, Number(e.target.value) || 0.982);
    updateApp();
  });

  document.getElementById('input-hsp').addEventListener('input', (e) => {
    state.hspOverride = Math.min(7.5, Math.max(3.0, Number(e.target.value) || 5.0));
    updateApp();
  });

  document.querySelectorAll('[data-phase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.phase = btn.dataset.phase;
      state.activePreset = null;
      updateApp();
    });
  });

  document.querySelectorAll('[data-module]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.modulePowerW = Number(btn.dataset.module);
      state.activePreset = null;
      updateApp();
    });
  });

  document.getElementById('toggle-cleaning').addEventListener('change', (e) => {
    state.includeSelfCleaning = e.target.checked;
    updateApp();
  });

  document.getElementById('input-pr').addEventListener('input', (e) => {
    const val = Math.min(88, Math.max(70, Number(e.target.value) || 80));
    state.performanceRatio = val / 100;
    updateApp();
  });

  document.getElementById('input-simult').addEventListener('input', (e) => {
    const val = Math.min(85, Math.max(20, Number(e.target.value) || 55));
    state.simultaneousRatio = val / 100;
    updateApp();
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.preset;
      Object.assign(state, PRESETS[key], { activePreset: key });
      updateApp();
    });
  });

  // Dropdown "Ferramentas" (clique, teclado, clique fora e Esc)
  const toolsDropdown = document.getElementById('tools-dropdown');
  const toolsBtn = document.getElementById('tools-dropdown-btn');
  const toolsMenu = document.getElementById('tools-dropdown-menu');
  const toolItems = toolsMenu ? Array.from(toolsMenu.querySelectorAll('[role="menuitem"]')) : [];

  const setToolsDropdownOpen = (isOpen, focusFirst = false) => {
    if (!toolsDropdown || !toolsBtn || !toolsMenu) return;
    toolsDropdown.classList.toggle('open', isOpen);
    toolsBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    toolsMenu.hidden = !isOpen;
    if (isOpen && focusFirst && toolItems[0]) {
      toolItems[0].focus();
    }
  };

  if (toolsBtn && toolsMenu) {
    toolsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = toolsMenu.hidden;
      setToolsDropdownOpen(willOpen, false);
    });

    toolsBtn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setToolsDropdownOpen(true, true);
      } else if (e.key === 'Escape') {
        setToolsDropdownOpen(false);
      }
    });

    toolsMenu.addEventListener('keydown', (e) => {
      const currentIdx = toolItems.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        setToolsDropdownOpen(false);
        toolsBtn.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = toolItems[(currentIdx + 1) % toolItems.length];
        next?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = toolItems[(currentIdx - 1 + toolItems.length) % toolItems.length];
        prev?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        toolItems[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        toolItems[toolItems.length - 1]?.focus();
      } else if (e.key === 'Tab') {
        setToolsDropdownOpen(false);
      }
    });

    document.addEventListener('click', (e) => {
      if (!toolsDropdown.contains(e.target)) {
        setToolsDropdownOpen(false);
      }
    });
  }

  // Navegação por Abas / Rotas SPA (Navbar, Dropdown e botões internos data-go-tab)
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      setToolsDropdownOpen(false);
      switchTab(btn.dataset.tab);
    });
  });
  document.querySelectorAll('[data-go-tab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      setToolsDropdownOpen(false);
      switchTab(btn.dataset.goTab);
    });
  });

  // Navegação do histórico do navegador (Voltar / Avançar)
  window.addEventListener('popstate', () => {
    const tabFromUrl = getTabFromPathname(window.location.pathname);
    switchTab(tabFromUrl, { pushHistory: false });
  });

  // Modal Triggers + fechamento via Esc
  document.getElementById('top-pdf-btn')?.addEventListener('click', openLeadModal);
  document.getElementById('cta-bottom-pdf')?.addEventListener('click', openLeadModal);
  document.getElementById('modal-close-btn').addEventListener('click', closeLeadModal);
  document.getElementById('lead-modal').addEventListener('click', (e) => {
    if (e.target.id === 'lead-modal') closeLeadModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('lead-modal');
      if (modal?.classList.contains('open')) {
        closeLeadModal();
      }
    }
  });

  document.getElementById('lead-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const lead = {
      name: document.getElementById('lead-name').value.trim(),
      whatsapp: document.getElementById('lead-whatsapp').value.trim(),
      email: document.getElementById('lead-email').value.trim(),
    };
    if (!lead.name || !lead.whatsapp) return;
    downloadSimulationPdf(latestCalc, lead);
    document.getElementById('form-feedback').classList.add('show');
  });
}

// Inicialização
populateLocations();
applyAutoOrientationFromLocation(state.lat);
bindEvents();
updateApp();
switchTab(getTabFromPathname(window.location.pathname), { pushHistory: false });
loadNasaClimatologyForCoords(state.lat, state.lon);
