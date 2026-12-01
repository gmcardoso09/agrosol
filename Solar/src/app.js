import { LOCATIONS } from './data/hspData.js';
import { calculateSolarSystem } from './engine/solarEngine.js';
import {
  fetchNasaPowerClimatology,
  getOptimalTilt,
  getAzimuthLabel,
} from './engine/solarGeometry.js';
import { MapPicker } from './components/MapPicker.js';
import { RoofImageAnalyzer } from './components/RoofImageAnalyzer.js';
import { CadRoofReader } from './components/CadRoofReader.js';
import { renderHouseSimulator } from './components/HouseSimulator.js';
import { renderGenerationChart, renderPaybackChart } from './components/Charts.js';
import { downloadSimulationPdf } from './utils/pdfGenerator.js';

// Cache persistente em localStorage + memória das consultas NASA POWER
const NASA_CACHE_KEY = 'agrosol_nasa_cache_v1';
const DRAFT_STORAGE_KEY = 'agrosol_sim_draft_v1';
const nasaCache = new Map();

try {
  const rawCache = localStorage.getItem(NASA_CACHE_KEY);
  if (rawCache) {
    const parsed = JSON.parse(rawCache);
    Object.entries(parsed).forEach(([k, v]) => nasaCache.set(k, v));
  }
} catch {
  // Ignora falha de leitura do localStorage
}

function persistNasaCache() {
  try {
    const entries = Array.from(nasaCache.entries()).slice(-25);
    localStorage.setItem(NASA_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignora quota cheia
  }
}

// Estado central da aplicação
const state = {
  inputMode: 'bill',
  monthlyKwh: 2500,
  monthlyBill: 2455,
  tariff: 0.982,
  detectedUf: 'SP',
  tariffAutoLabel: 'Automática — SP',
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
  // Grupo A, custos, sombreamento e cabeamento
  tariffGroup: 'B',
  peakTariff: 1.65,
  offPeakTariff: 0.62,
  peakSharePct: 20,
  contractedDemandKw: 45,
  demandTariffKw: 32,
  customCostPerWp: null,
  shadingEnabled: false,
  shadingLossPct: 7,
  cableDistanceM: 0,
  roofType: 'metalico',
  // UI
  activeTab: 'home',       // 'home' | 'simulator' | 'reports' | 'engineering' | 'norms'
  wizardStep: 1,           // 1: Local | 2: Fonte | 3: Modelar | 4: Parâmetros | 5: Resultados
  roofSource: 'satellite', // 'satellite' | 'drone' | 'cad' | 'manual'
  satRoofMetrics: null,
  droneRoofMetrics: null,
  cadRoofMetrics: null,
  manualRoofMetrics: null,
  manualSurfaces: [
    { name: 'Superfície 1', length: 24, width: 8, azimuthDeg: 0, tiltDeg: 20 },
  ],
  locInputMode: 'address', // 'address' | 'gmaps'
  simMode: 'day',
  activeTooltip: null,
  activePreset: 'medium',
};

let latestCalc = null;
let mapPicker = null;
let roofAnalyzer = null;
let cadReader = null;
let nasaFetchSeq = 0;
let acTimer = null;

// Presets para teste rápido (Baixo / Médio / Alto)
const PRESETS = {
  low: {
    inputMode: 'bill',
    monthlyKwh: 400,
    monthlyBill: 393,
    phase: 'bifasico',
    simultaneousRatio: 0.40,
  },
  medium: {
    inputMode: 'bill',
    monthlyKwh: 2500,
    monthlyBill: 2455,
    phase: 'trifasico',
    simultaneousRatio: 0.55,
  },
  high: {
    inputMode: 'bill',
    monthlyKwh: 6800,
    monthlyBill: 6678,
    phase: 'trifasico',
    simultaneousRatio: 0.65,
  },
};

let reverseGeoSeq = 0;

function findNearestLocation(lat, lon) {
  let best = LOCATIONS[0];
  let bestDist = Infinity;
  for (const loc of LOCATIONS) {
    const dLat = loc.lat - lat;
    const dLon = loc.lon - lon;
    const d2 = dLat * dLat + dLon * dLon;
    if (d2 < bestDist) {
      bestDist = d2;
      best = loc;
    }
  }
  return best;
}

/**
 * Detecta o estado (UF) pela coordenada do mapa e puxa automaticamente a tarifa média estadual.
 */
function syncTariffFromCoords(lat, lon) {
  const nearest = findNearestLocation(lat, lon);
  if (nearest) {
    state.locationId = nearest.id;
    state.detectedUf = nearest.uf;
    state.tariff = nearest.defaultTariff;
    state.tariffAutoLabel = `Automática — ${nearest.uf}`;
    const sel = document.getElementById('select-location');
    if (sel) sel.value = nearest.id;
  }

  const reqId = ++reverseGeoSeq;
  fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=5`, {
    headers: { Accept: 'application/json' },
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (reqId !== reverseGeoSeq || !data || !data.address) return;
      const iso = data.address['ISO3166-2-lvl4'] || '';
      const ufMatch = iso.match(/^BR-([A-Z]{2})$/i);
      if (!ufMatch) return;
      const uf = ufMatch[1].toUpperCase();
      const stateLoc = LOCATIONS.find((l) => l.uf === uf && !l.priority) || LOCATIONS.find((l) => l.uf === uf);
      if (!stateLoc) return;
      if (state.detectedUf !== uf || state.tariff !== stateLoc.defaultTariff) {
        state.detectedUf = uf;
        state.locationId = stateLoc.id;
        state.tariff = stateLoc.defaultTariff;
        state.tariffAutoLabel = `Automática — ${uf}`;
        const sel = document.getElementById('select-location');
        if (sel) sel.value = stateLoc.id;
        updateApp();
      }
    })
    .catch(() => {
      // Mantém a tarifa do polo/estado mais próximo já aplicada acima
    });
}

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
    persistNasaCache();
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

// Rotas SPA por aba (/simulador, /graficos, /engenharia, /normas)
const TAB_TO_PATH = {
  home: '/',
  simulator: '/simulador',
  reports: '/graficos',
  engineering: '/engenharia',
  norms: '/normas',
};

const PATH_TO_TAB = {
  '/': 'home',
  '/inicio': 'home',
  '/localizacao': 'simulator',
  '/simulador': 'simulator',
  '/graficos': 'reports',
  '/engenharia': 'engineering',
  '/normas': 'norms',
};

const USE_HASH_ROUTING =
  window.location.hostname.endsWith('github.io') || window.location.protocol === 'file:';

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

function getTabFromCurrentUrl() {
  const hash = (window.location.hash || '').replace(/^#/, '').replace(/\/+$/, '');
  if (hash) {
    const normalizedHash = hash.startsWith('/') ? hash : `/${hash}`;
    if (PATH_TO_TAB[normalizedHash]) return PATH_TO_TAB[normalizedHash];
  }
  let normalized = (window.location.pathname || '/').replace(/\/index\.html$/i, '').replace(/\/+$/, '');
  if (BASE_PATH && normalized.startsWith(BASE_PATH)) {
    normalized = normalized.slice(BASE_PATH.length);
  }
  normalized = normalized || '/';
  return PATH_TO_TAB[normalized] || 'home';
}

function switchTab(tabName, { pushHistory = true } = {}) {
  const resolvedTab = TAB_TO_PATH[tabName] ? tabName : 'home';
  state.activeTab = resolvedTab;

  if (pushHistory) {
    if (USE_HASH_ROUTING) {
      const targetHash = `#${TAB_TO_PATH[resolvedTab]}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState({ tab: resolvedTab }, '', targetHash);
      }
    } else {
      const targetPath = `${BASE_PATH}${TAB_TO_PATH[resolvedTab]}`;
      const currentPath = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
      if (currentPath !== (targetPath.replace(/\/+$/, '') || '/')) {
        window.history.pushState({ tab: resolvedTab }, '', targetPath);
      }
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
    const isToolTab = resolvedTab === 'simulator' || resolvedTab === 'reports';
    toolsTrigger.classList.toggle('has-active-child', isToolTab);
  }

  document.querySelectorAll('.tab-view').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${resolvedTab}`);
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });

  // Garante que o Leaflet recalcule o tamanho do mapa satélite ao abrir o Simulador
  if (resolvedTab === 'simulator' && mapPicker) {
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
          ? `Medido: ${state.roofImageResult.usableAreaM2.toFixed(1)} m² úteis (${state.roofImageResult.packedModulesCount || state.roofImageResult.maxModulesFit} placas)`
          : `Área líquida placas: ${sizing.netPanelAreaM2} m² (+15% vãos NBR)`
      }</small>
    </div>
    <div class="eng-item">
      <span>Peso Total (${sizing.roofTypeSpec.label})</span>
      <strong>${sizing.totalWeightKg.toLocaleString('pt-BR')} kg</strong>
      <small>Carga: ${sizing.weightPerM2} kg/m² (incl. ${sizing.roofTypeSpec.structureKgPerMod} kg/mód. estrutura)</small>
    </div>
    <div class="eng-item">
      <span>Geração Real (POA ${solarGeo.annualPoa} h/d)</span>
      <strong>${generation.monthlyGenerationAvg.toLocaleString('pt-BR')} kWh/mês</strong>
      <small>${generation.annualGeneration.toLocaleString('pt-BR')} kWh/ano • ${solarGeo.annualSpecificYield} kWh/kWp·ano</small>
    </div>
    <div class="eng-item">
      <span>Cabo Solar CC (${sizing.cabling.cableSectionMm2} mm² XLPE)</span>
      <strong>~${sizing.cabling.totalCcCableM.toLocaleString('pt-BR')} m totais</strong>
      <small>${sizing.cabling.numStrings} string(s) • Queda CC: ${sizing.cabling.ccVoltageDropPct}% ${sizing.cabling.nbr16690Ok ? '(NBR 16690 OK)' : '(Revisar bitola)'}</small>
    </div>
    <div class="eng-item">
      <span>Rota Cabo CA (Inversor → Padrão)</span>
      <strong>~${sizing.cabling.caCableRunM} m</strong>
      <small>${sizing.cabling.isMeasuredOnMap ? 'Medido pelas linhas no mapa' : 'Estimado automaticamente pela área'}</small>
    </div>
    <div class="eng-item">
      <span>Sombreamento Aplicado</span>
      <strong>${inputs.shadingEnabled ? `-${inputs.shadingLossPct}%` : 'Sem sombra (0%)'}</strong>
      <small>${inputs.shadingEnabled ? 'Descontado no PR efetivo' : 'Ative na Etapa 4 se houver obstáculos'}</small>
    </div>
    <div class="eng-item">
      <span>Custo Base Turnkey</span>
      <strong>R$ ${financial.investment.basePerWp.toFixed(2).replace('.', ',')}/Wp</strong>
      <small>${financial.investment.isCustomCost ? 'Valor personalizado informado' : 'Curva de mercado por porte'}</small>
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

  const tariffBadge = document.getElementById('label-tariff-state');
  if (tariffBadge) tariffBadge.textContent = state.tariffAutoLabel;

  const modLabel = document.getElementById('label-module-power');
  if (modLabel) modLabel.textContent = `${state.modulePowerW} Wp`;

  const modInput = document.getElementById('input-module-power');
  if (modInput && document.activeElement !== modInput) {
    modInput.value = state.modulePowerW;
  }

  const kwhInput = document.getElementById('input-kwh');
  if (kwhInput && document.activeElement !== kwhInput) kwhInput.value = state.monthlyKwh;
  const billInput = document.getElementById('input-bill');
  if (billInput && document.activeElement !== billInput) billInput.value = state.monthlyBill;
  const tariffInput = document.getElementById('input-tariff');
  if (tariffInput && document.activeElement !== tariffInput) tariffInput.value = state.tariff;
  document.getElementById('input-hsp').value = Number(state.hspOverride.toFixed(2));
  document.getElementById('input-pr').value = Math.round(state.performanceRatio * 100);
  document.getElementById('input-simult').value = Math.round(state.simultaneousRatio * 100);
  document.getElementById('toggle-cleaning').checked = state.includeSelfCleaning;

  // Grupo B vs Grupo A
  const isGroupA = state.tariffGroup === 'A';
  const btnB = document.getElementById('group-tariff-b');
  const btnA = document.getElementById('group-tariff-a');
  const wrapB = document.getElementById('group-b-tariff-wrap');
  const wrapA = document.getElementById('group-a-tariff-wrap');
  if (btnB) btnB.classList.toggle('active', !isGroupA);
  if (btnA) btnA.classList.toggle('active', isGroupA);
  if (wrapB) wrapB.style.display = isGroupA ? 'none' : 'block';
  if (wrapA) wrapA.style.display = isGroupA ? 'block' : 'none';

  const setNumIfIdle = (id, val) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = val;
  };
  setNumIfIdle('input-peak-tariff', state.peakTariff);
  setNumIfIdle('input-offpeak-tariff', state.offPeakTariff);
  setNumIfIdle('input-peak-share', state.peakSharePct);
  setNumIfIdle('input-demand-kw', state.contractedDemandKw);
  setNumIfIdle('input-demand-tariff', state.demandTariffKw);
  setNumIfIdle('input-shading', state.shadingLossPct);
  setNumIfIdle('input-cable-dist', state.cableDistanceM);
  setNumIfIdle('input-custom-wp', state.customCostPerWp ? state.customCostPerWp : '');

  const lblShading = document.getElementById('label-shading');
  if (lblShading) lblShading.textContent = `${state.shadingLossPct}%`;

  const toggleShading = document.getElementById('toggle-shading');
  if (toggleShading) toggleShading.checked = Boolean(state.shadingEnabled);
  const shadingWrap = document.getElementById('shading-options-wrap');
  if (shadingWrap) shadingWrap.style.display = state.shadingEnabled ? 'block' : 'none';

  const roofTypeSel = document.getElementById('select-roof-type');
  if (roofTypeSel) roofTypeSel.value = state.roofType || 'metalico';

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

let updateDebounceTimer = null;
function scheduleUpdateApp(delayMs = 150) {
  clearTimeout(updateDebounceTimer);
  updateDebounceTimer = setTimeout(() => {
    updateApp();
  }, delayMs);
}

function saveSimulationDraft() {
  try {
    const draft = {
      inputMode: state.inputMode,
      monthlyKwh: state.monthlyKwh,
      monthlyBill: state.monthlyBill,
      tariff: state.tariff,
      detectedUf: state.detectedUf,
      tariffAutoLabel: state.tariffAutoLabel,
      locationId: state.locationId,
      lat: state.lat,
      lon: state.lon,
      locationLabel: state.locationLabel,
      phase: state.phase,
      modulePowerW: state.modulePowerW,
      performanceRatio: state.performanceRatio,
      includeSelfCleaning: state.includeSelfCleaning,
      simultaneousRatio: state.simultaneousRatio,
      tariffGroup: state.tariffGroup,
      peakTariff: state.peakTariff,
      offPeakTariff: state.offPeakTariff,
      peakSharePct: state.peakSharePct,
      contractedDemandKw: state.contractedDemandKw,
      demandTariffKw: state.demandTariffKw,
      customCostPerWp: state.customCostPerWp,
      shadingEnabled: state.shadingEnabled,
      shadingLossPct: state.shadingLossPct,
      cableDistanceM: state.cableDistanceM,
      roofType: state.roofType,
      roofSource: state.roofSource,
      manualRoofMetrics: state.manualRoofMetrics,
      mapDrawing: mapPicker ? mapPicker.exportState() : null,
    };
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignora falha de escrita no localStorage
  }
}

function restoreSimulationDraft() {
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const shared = urlParams.get('sim');
    const raw = shared
      ? decodeURIComponent(escape(atob(shared)))
      : localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return false;
    const draft = JSON.parse(raw);
    if (!draft || typeof draft !== 'object') return false;

    const scalarKeys = [
      'inputMode', 'monthlyKwh', 'monthlyBill', 'tariff', 'detectedUf',
      'tariffAutoLabel', 'locationId', 'lat', 'lon', 'locationLabel',
      'phase', 'modulePowerW', 'performanceRatio', 'includeSelfCleaning',
      'simultaneousRatio', 'tariffGroup', 'peakTariff', 'offPeakTariff',
      'peakSharePct', 'contractedDemandKw', 'demandTariffKw', 'customCostPerWp',
      'shadingEnabled', 'shadingLossPct', 'cableDistanceM', 'roofType', 'roofSource', 'manualRoofMetrics',
    ];
    scalarKeys.forEach((k) => {
      if (draft[k] !== undefined) state[k] = draft[k];
    });
    if (draft.mapDrawing && mapPicker) {
      mapPicker.moveTo(state.lat, state.lon, true, 18);
      mapPicker.importState(draft.mapDrawing);
    }
    syncActiveRoofFromSource();
    return true;
  } catch {
    return false;
  }
}

function buildShareableSimUrl() {
  const payload = {
    inputMode: state.inputMode,
    monthlyKwh: state.monthlyKwh,
    monthlyBill: state.monthlyBill,
    tariff: state.tariff,
    lat: state.lat,
    lon: state.lon,
    locationLabel: state.locationLabel,
    phase: state.phase,
    modulePowerW: state.modulePowerW,
    tariffGroup: state.tariffGroup,
    customCostPerWp: state.customCostPerWp,
    shadingLossPct: state.shadingLossPct,
    cableDistanceM: state.cableDistanceM,
    mapDrawing: mapPicker ? mapPicker.exportState() : null,
  };
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  const base = `${window.location.origin}${window.location.pathname}`;
  const hash = USE_HASH_ROUTING ? '#/simulador' : '';
  return `${base}?sim=${encodeURIComponent(encoded)}${hash}`;
}

function updateApp() {
  latestCalc = calculateSolarSystem(state);

  if (state.inputMode === 'kwh') {
    state.monthlyBill = Math.round(state.monthlyKwh * latestCalc.inputs.tariff);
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

  const wizGen = document.getElementById('wizard-chart-generation');
  const wizPb = document.getElementById('wizard-chart-payback');
  if (wizGen) renderGenerationChart(wizGen, latestCalc);
  if (wizPb) renderPaybackChart(wizPb, latestCalc);

  if (roofAnalyzer) {
    roofAnalyzer.refreshComparison();
  }
  renderWizardPanels(latestCalc);
  saveSimulationDraft();
}

const SOURCE_LABELS = {
  satellite: 'Satélite (Google Maps)',
  drone: 'Foto de Drone / Ortofoto',
  cad: 'Arquivo CAD (DXF / DWG)',
  manual: 'Dimensionais (várias superfícies)',
};

function getActiveRoofMetrics() {
  if (state.roofSource === 'satellite') return state.satRoofMetrics;
  if (state.roofSource === 'drone') return state.droneRoofMetrics;
  if (state.roofSource === 'cad') return state.cadRoofMetrics;
  if (state.roofSource === 'manual') return state.manualRoofMetrics;
  return null;
}

function syncActiveRoofFromSource() {
  const active = getActiveRoofMetrics();
  state.roofImageResult = active;
  if (active) {
    state.azimuthDeg = active.detectedAzimuthDeg;
    state.tiltDeg = active.recommendedTiltDeg;
    state.orientationSource = `${SOURCE_LABELS[state.roofSource]} (${active.totalRoofAreaM2} m² totais / ${active.usableAreaM2} m² úteis)`;
  } else {
    applyAutoOrientationFromLocation(state.lat);
  }
}

function buildRoofLimitAlertHtml(r, calc) {
  if (!r || !calc) return '';
  const requiredModules = calc.sizing.moduleCount;
  const requiredAreaM2 = calc.sizing.roofAreaM2;
  const areaFit = Math.max(0, Math.floor(r.usableAreaM2 / Math.max(1, calc.inputs.moduleSpec.areaM2)));
  const maxModulesFit =
    r.packedModulesCount > 0 ? Math.min(areaFit, r.packedModulesCount) : areaFit;
  const fits = maxModulesFit >= requiredModules;
  const deficit = Math.max(0, requiredModules - maxModulesFit);
  const surplus = Math.max(0, maxModulesFit - requiredModules);

  return fits
    ? `
      <div class="roof-limit-alert is-ok" role="status">
        <div class="roof-limit-alert-head">
          <span class="roof-limit-badge">Capacidade Compatível</span>
          <strong>Telhado comporta os ${requiredModules} módulos dimensionados</strong>
        </div>
        <p>
          Área útil medida de <strong>${r.usableAreaM2.toFixed(1)} m²</strong> (capacidade para até <strong>${maxModulesFit} módulos</strong>, folga de ${surplus} módulos frente à demanda de ${requiredAreaM2.toFixed(1)} m²).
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
          O telhado medido possui <strong>${r.usableAreaM2.toFixed(1)} m² úteis</strong> (máximo de <strong>${maxModulesFit} módulos</strong>), enquanto o consumo atual exige <strong>${requiredModules} módulos</strong> (${requiredAreaM2.toFixed(1)} m²). Considere incluir um telhado anexo, estrutura de solo ou ajustar a potência do projeto.
        </p>
      </div>
    `;
}

function buildRoofStatsHtml(r, calc) {
  if (!r || !calc) return '';
  const requiredModules = calc.sizing.moduleCount;
  const maxModulesFit = Math.max(0, Math.floor(r.usableAreaM2 / Math.max(1, calc.inputs.moduleSpec.areaM2)));
  const fits = maxModulesFit >= requiredModules;
  const deficit = Math.max(0, requiredModules - maxModulesFit);

  return `
    <div class="roof-result-panel">
      <div class="roof-result-grid">
        <div class="roof-stat">
          <span>Área Total do Telhado</span>
          <strong>${r.totalRoofAreaM2.toFixed(1)} m²</strong>
          <small>~${r.dimensionsM.width}m × ${r.dimensionsM.length}m${r.perimeterM ? ` (Perímetro ${r.perimeterM} m)` : ''}</small>
        </div>
        <div class="roof-stat">
          <span>Área Útil p/ Placas</span>
          <strong>${r.usableAreaM2.toFixed(1)} m²</strong>
          <small>-15% recuos de segurança NBR 17193</small>
        </div>
        <div class="roof-stat">
          <span>Orientação</span>
          <strong>${r.detectedOrientationLabel}</strong>
          <small>Aplicada automaticamente no cálculo</small>
        </div>
        <div class="roof-stat ${fits ? 'stat-ok' : 'stat-warn'}">
          <span>Capacidade do Telhado</span>
          <strong>Até ${maxModulesFit} módulos</strong>
          <small>${fits ? `Comporta os ${requiredModules} módulos` : `Fator limitante: faltam ${deficit} módulos`}</small>
        </div>
      </div>
    </div>
  `;
}

function buildRoofGeometryOnlyHtml(r) {
  if (!r) return '';
  const roofTag = r.roofCount && r.roofCount > 1 ? ` (${r.roofCount} telhados)` : '';
  const cableNote = r.totalCableDistanceM > 0 ? ` • Cabo medido: ${r.totalCableDistanceM} m` : '';
  return `
    <div class="roof-result-panel">
      <div class="roof-result-grid">
        <div class="roof-stat">
          <span>Área Total${roofTag}</span>
          <strong>${r.totalRoofAreaM2.toFixed(1)} m²</strong>
          <small>~${r.dimensionsM.width}m × ${r.dimensionsM.length}m${cableNote}</small>
        </div>
        <div class="roof-stat">
          <span>Área Útil p/ Placas</span>
          <strong>${r.usableAreaM2.toFixed(1)} m²</strong>
          <small>-15% recuos de segurança NBR 17193</small>
        </div>
        <div class="roof-stat">
          <span>Encaixe Real no Polígono</span>
          <strong>${r.packedModulesCount || r.maxModulesFit} placas</strong>
          <small>Grade geométrica alinhada ao telhado</small>
        </div>
        <div class="roof-stat">
          <span>Orientação</span>
          <strong>${r.detectedOrientationLabel}</strong>
          <small>Compatibilidade exibida na Etapa 5</small>
        </div>
      </div>
    </div>
  `;
}

function renderWizardPanels(calc) {
  // Etapa 3 (Satélite): medição geométrica em tempo real no mapa satélite
  const satBox = document.getElementById('sat-roof-result-box');
  if (satBox) {
    if (state.wizardStep === 3 && state.roofSource === 'satellite' && state.satRoofMetrics) {
      satBox.innerHTML = buildRoofGeometryOnlyHtml(state.satRoofMetrics);
    } else {
      satBox.innerHTML = '';
    }
  }

  // Etapa 2: status de cada uma das 4 fontes
  const satStatus = document.getElementById('source-sat-status');
  if (satStatus) {
    satStatus.textContent = state.satRoofMetrics
      ? `${state.satRoofMetrics.totalRoofAreaM2.toFixed(1)} m² (${state.satRoofMetrics.usableAreaM2.toFixed(1)} m² úteis)`
      : 'Nenhum contorno desenhado';
  }
  const droneStatus = document.getElementById('source-drone-status');
  if (droneStatus) {
    droneStatus.textContent = state.droneRoofMetrics
      ? `${state.droneRoofMetrics.totalRoofAreaM2.toFixed(1)} m² (${state.droneRoofMetrics.usableAreaM2.toFixed(1)} m² úteis)`
      : 'Nenhuma imagem medida';
  }
  const cadStatus = document.getElementById('source-cad-status');
  if (cadStatus) {
    cadStatus.textContent = state.cadRoofMetrics
      ? `${state.cadRoofMetrics.totalRoofAreaM2.toFixed(1)} m² (${state.cadRoofMetrics.roofCount || 1} superfície(s))`
      : 'Nenhum arquivo importado';
  }
  const manualStatus = document.getElementById('source-manual-status');
  if (manualStatus) {
    manualStatus.textContent = state.manualRoofMetrics
      ? `${state.manualRoofMetrics.totalRoofAreaM2.toFixed(1)} m² (${state.manualRoofMetrics.roofCount || 1} superfície(s))`
      : 'Nenhuma superfície informada';
  }

  // Radio cards ativos + painéis da Etapa 3
  document.querySelectorAll('.source-option').forEach((label) => {
    const inp = label.querySelector('input[name="roof-source"]');
    const isSel = inp && inp.value === state.roofSource;
    label.classList.toggle('is-selected', Boolean(isSel));
    if (inp) inp.checked = Boolean(isSel);
  });

  document.querySelectorAll('[data-source-detail]').forEach((el) => {
    el.hidden = el.dataset.sourceDetail !== state.roofSource;
  });

  // Título dinâmico da Etapa 3 conforme a fonte escolhida na Etapa 2
  const step3Title = document.getElementById('step3-title');
  const step3Desc = document.getElementById('step3-desc');
  const step3Meta = {
    satellite: {
      title: 'Modelar o telhado no mapa satélite',
      desc: 'Clique nos cantos de cada telhado sobre a imagem de satélite. O sistema encaixa os módulos reais e permite somar múltiplos telhados ou medir cabos com linhas.',
    },
    drone: {
      title: 'Medição automática por foto de drone ou ortofoto',
      desc: 'Envie a imagem aérea para detecção automática do contorno e cotas em metros, podendo ajustar os cantos ou usar Ctrl+Z.',
    },
    cad: {
      title: 'Importar planta de cobertura (DXF / DWG)',
      desc: 'Para projetos novos em CAD: importe o arquivo .DXF e selecione quais superfícies compõem o telhado.',
    },
    manual: {
      title: 'Informar dimensionais das superfícies do telhado',
      desc: 'Cadastre uma ou mais águas/telhados com comprimento, largura, orientação e inclinação.',
    },
  };
  if (step3Title && step3Meta[state.roofSource]) step3Title.textContent = step3Meta[state.roofSource].title;
  if (step3Desc && step3Meta[state.roofSource]) step3Desc.textContent = step3Meta[state.roofSource].desc;

  // Resumo geométrico unificado da Etapa 3 (para Drone, CAD e Manual; Satélite usa #sat-roof-result-box)
  const sourceSummary = document.getElementById('roof-source-summary');
  if (sourceSummary) {
    const active = getActiveRoofMetrics();
    sourceSummary.innerHTML =
      state.wizardStep === 3 && state.roofSource !== 'satellite' && active
        ? buildRoofGeometryOnlyHtml(active)
        : '';
  }

  // Etapa 5: Alerta de fator limitante no topo dos resultados
  const resultsAlert = document.getElementById('results-limit-alert');
  if (resultsAlert) {
    const active = getActiveRoofMetrics();
    resultsAlert.innerHTML = active ? buildRoofLimitAlertHtml(active, calc) : '';
  }

  syncWizardStepperAndNav();
}

function syncWizardStepperAndNav() {
  const step = state.wizardStep;

  document.querySelectorAll('.wizard-panel[data-step]').forEach((panel) => {
    panel.hidden = Number(panel.dataset.step) !== step;
  });

  // Mapa visível na Etapa 1 (Local) e na Etapa 3 quando a fonte for Satélite
  const mapStage = document.getElementById('wizard-map-stage');
  if (mapStage) {
    const showMap = step === 1 || (step === 3 && state.roofSource === 'satellite');
    mapStage.hidden = !showMap;
  }

  document.querySelectorAll('.wizard-step-btn[data-step-target]').forEach((btn) => {
    const num = Number(btn.dataset.stepTarget);
    btn.classList.toggle('is-active', num === step);
    btn.classList.toggle('is-done', num < step);
    if (num === step) btn.setAttribute('aria-current', 'step');
    else btn.removeAttribute('aria-current');
  });

  const prevBtn = document.getElementById('wizard-prev-btn');
  const nextBtn = document.getElementById('wizard-next-btn');
  const statusEl = document.getElementById('wizard-nav-status');

  if (prevBtn) {
    prevBtn.disabled = step <= 1;
    prevBtn.style.visibility = step <= 1 ? 'hidden' : 'visible';
  }

  const nextLabels = {
    1: 'Avançar: Fonte das medidas →',
    2: 'Avançar: Modelar telhado →',
    3: 'Avançar: Informações e parâmetros →',
    4: 'Ver resultados →',
  };

  if (nextBtn) {
    if (step >= 5) {
      nextBtn.style.display = 'none';
    } else {
      nextBtn.style.display = '';
      nextBtn.textContent = nextLabels[step] || 'Avançar →';
    }
  }

  if (statusEl) {
    const activeRoof = getActiveRoofMetrics();
    const roofNote = activeRoof ? ` • Telhado: ${activeRoof.usableAreaM2.toFixed(1)} m² úteis` : '';
    statusEl.textContent = `Etapa ${step} de 5 • ${state.locationLabel}${roofNote}`;
  }
}

function goToWizardStep(step) {
  const target = Math.min(5, Math.max(1, Number(step) || 1));
  state.wizardStep = target;

  syncWizardStepperAndNav();

  if (mapPicker) {
    if (target === 1) {
      mapPicker.setToolMode('pin');
      mapPicker.invalidateSize();
    } else if (target === 3 && state.roofSource === 'satellite') {
      mapPicker.setToolMode('roof');
      mapPicker.moveTo(state.lat, state.lon, true, 19);
      mapPicker.invalidateSize();
    }
  }

  renderWizardPanels(latestCalc);
  document.getElementById('simulador')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function updateMapToolUI({ toolMode, canUndo, vertexCount, lineCount, hasPendingLine, totalCableDistanceM = 0, roofs = [], activeRoofIndex = 0 }) {
  document.querySelectorAll('[data-map-tool]').forEach((btn) => {
    btn.classList.toggle('btn-tool-active', btn.dataset.mapTool === toolMode);
  });

  const undoBtn = document.getElementById('btn-map-undo');
  if (undoBtn) undoBtn.disabled = !canUndo;

  // Renderiza os botões de seleção de múltiplos telhados (Telhado 1, Telhado 2...)
  const pillsEl = document.getElementById('roof-pills');
  if (pillsEl) {
    pillsEl.innerHTML = roofs
      .map(
        (r) => `
          <button type="button" class="roof-pill ${r.isActive ? 'active' : ''}" data-select-roof="${r.index}">
            ${r.name} (${r.pointCount} pts)
          </button>
        `
      )
      .join('');
    pillsEl.querySelectorAll('[data-select-roof]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mapPicker?.selectRoof(Number(btn.dataset.selectRoof));
      });
    });
  }

  const activeName = roofs[activeRoofIndex]?.name || 'Telhado 1';
  const hint = document.getElementById('map-tool-hint');
  if (!hint) return;

  if (state.wizardStep === 1) {
    hint.textContent = 'Clique sobre a propriedade no mapa satélite ou busque um endereço acima. Depois clique em "Avançar: Desenhar telhado".';
  } else if (toolMode === 'roof') {
    hint.textContent =
      vertexCount < 3
        ? `Desenhando ${activeName}: clique nos cantos sobre o satélite (${vertexCount} ponto(s), mínimo 3). Use Voltar ou Ctrl+Z para desfazer.`
        : `${activeName} modelado (${vertexCount} pts). Adicione outro telhado, meça cabeamento com linhas ou avance para a Etapa 3.`;
  } else if (toolMode === 'line') {
    hint.textContent = hasPendingLine
      ? 'Clique no ponto final da linha de cabeamento no mapa (ou pressione Ctrl+Z para voltar).'
      : `Modo Linhas (Cabeamento): clique no ponto inicial e final (${lineCount} linha(s) • total medido: ${totalCableDistanceM} m).`;
  } else {
    hint.textContent = 'Clique sobre a propriedade no mapa para posicionar o marcador.';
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
      syncTariffFromCoords(chosen.lat, chosen.lon);
      mapPicker.moveTo(chosen.lat, chosen.lon, true, 18);
      loadNasaClimatologyForCoords(chosen.lat, chosen.lon);
      updateApp();
    });
  });
}

// Webhook Google Apps Script para gravação automática de leads no Google Sheets
const LEADS_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbzAIQPw5vXTKhjB0omJ23hmI_7bTusVtARBbtCcBzkLKmbcZCr6d2ToR18S1WCz9KmEqA/exec';

function sendLeadToGoogleSheets(calc, lead) {
  if (!LEADS_WEBHOOK_URL || !calc) return;
  const { inputs, sizing, financial } = calc;
  const activeRoof = getActiveRoofMetrics();

  const payload = {
    name: lead.name,
    whatsapp: lead.whatsapp,
    email: lead.email || '',
    locationLabel: inputs.location.label,
    uf: state.detectedUf || inputs.location.uf || '',
    coords: `${inputs.lat.toFixed(5)}, ${inputs.lon.toFixed(5)}`,
    monthlyBill: Math.round(inputs.currentMonthlyBill),
    monthlyKwh: inputs.effectiveMonthlyKwh,
    installedKwp: Number(sizing.installedKwp.toFixed(2)),
    moduleCount: sizing.moduleCount,
    modulePowerW: inputs.moduleSpec.powerW,
    roofAreaM2: activeRoof ? activeRoof.usableAreaM2 : sizing.roofAreaM2,
    investmentMid: financial.investment.mid,
    monthlySavings: Math.round(financial.monthlySavings),
    payback: financial.paybackFormatted,
  };

  // text/plain + no-cors evita preflight OPTIONS (CORS) no Google Apps Script
  return fetch(LEADS_WEBHOOK_URL, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Não bloqueia o download do PDF se o usuário estiver offline
  });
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
  // Mapa Google Satélite + Modelagem Integrada do Telhado
  mapPicker = new MapPicker({
    mapContainerId: 'solar-map',
    initialLat: state.lat,
    initialLon: state.lon,
    getModuleAreaM2: () => (latestCalc ? latestCalc.inputs.moduleSpec.areaM2 : 2.58),
    onSelectCoords: (lat, lon, label) => {
      state.lat = lat;
      state.lon = lon;
      state.locationLabel = label;
      applyAutoOrientationFromLocation(lat);
      syncTariffFromCoords(lat, lon);
      loadNasaClimatologyForCoords(lat, lon);
      updateApp();
    },
    onRoofChange: (metrics, extra) => {
      state.satRoofMetrics = metrics;
      if (extra && typeof extra.totalCableDistanceM === 'number' && extra.lineCount > 0) {
        state.cableDistanceM = Math.round(extra.totalCableDistanceM);
      }
      if (metrics) {
        state.roofSource = 'satellite';
      }
      syncActiveRoofFromSource();
      updateApp();
    },
    onToolStateChange: (toolState) => {
      updateMapToolUI(toolState);
    },
  });

  // Botões de múltiplos telhados (Etapa 2)
  document.getElementById('btn-add-roof')?.addEventListener('click', () => {
    mapPicker?.addNewRoof();
  });
  document.getElementById('btn-remove-roof')?.addEventListener('click', () => {
    if (mapPicker) mapPicker.removeRoof(mapPicker.activeRoofIndex);
  });

  // Navegação do assistente (5 etapas)
  document.querySelectorAll('.wizard-step-btn[data-step-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      goToWizardStep(Number(btn.dataset.stepTarget));
    });
  });
  document.getElementById('wizard-prev-btn')?.addEventListener('click', () => {
    goToWizardStep(state.wizardStep - 1);
  });
  document.getElementById('wizard-next-btn')?.addEventListener('click', () => {
    goToWizardStep(state.wizardStep + 1);
  });
  document.getElementById('wizard-restart-btn')?.addEventListener('click', () => {
    mapPicker?.clearDrawing();
    state.satRoofMetrics = null;
    state.droneRoofMetrics = null;
    state.manualRoofMetrics = null;
    state.roofSource = 'satellite';
    state.cableDistanceM = 0;
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    syncActiveRoofFromSource();
    updateApp();
    goToWizardStep(1);
  });
  document.getElementById('wizard-pdf-btn')?.addEventListener('click', openLeadModal);
  document.getElementById('wizard-share-btn')?.addEventListener('click', async () => {
    const shareUrl = buildShareableSimUrl();
    const msgEl = document.getElementById('wizard-share-msg');
    try {
      await navigator.clipboard.writeText(shareUrl);
      if (msgEl) msgEl.textContent = 'Link copiado para a área de transferência.';
    } catch {
      if (msgEl) msgEl.textContent = shareUrl;
    }
  });

  // Etapa 3: alternar fonte das medidas (Satélite / Drone / Manual)
  document.querySelectorAll('input[name="roof-source"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      state.roofSource = inp.value;
      syncActiveRoofFromSource();
      updateApp();
    });
  });

  // Etapa 3: dimensionais de múltiplas superfícies
  const renderManualSurfacesList = () => {
    const container = document.getElementById('manual-surfaces-list');
    if (!container) return;
    const dirs = [
      [0, 'Norte (N)'],
      [45, 'Nordeste (NE)'],
      [90, 'Leste (L)'],
      [135, 'Sudeste (SE)'],
      [180, 'Sul (S)'],
      [225, 'Sudoeste (SO)'],
      [270, 'Oeste (O)'],
      [315, 'Noroeste (NO)'],
    ];
    container.innerHTML = state.manualSurfaces
      .map(
        (s, idx) => `
          <div class="surface-row-card" data-surface-idx="${idx}">
            <div class="field">
              <label><span>Nome</span></label>
              <input type="text" class="input" data-sf-field="name" value="${s.name}" />
            </div>
            <div class="field">
              <label><span>Comprimento (m)</span></label>
              <input type="number" class="input" data-sf-field="length" min="1" max="500" step="0.1" value="${s.length}" />
            </div>
            <div class="field">
              <label><span>Largura (m)</span></label>
              <input type="number" class="input" data-sf-field="width" min="1" max="200" step="0.1" value="${s.width}" />
            </div>
            <div class="field">
              <label><span>Orientação</span></label>
              <select class="select" data-sf-field="azimuthDeg">
                ${dirs
                  .map(
                    ([deg, lbl]) =>
                      `<option value="${deg}" ${Number(s.azimuthDeg) === deg ? 'selected' : ''}>${lbl}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label><span>Inclinação (°)</span></label>
              <input type="number" class="input" data-sf-field="tiltDeg" min="3" max="45" step="1" value="${s.tiltDeg}" />
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-remove-surface="${idx}" ${state.manualSurfaces.length <= 1 ? 'disabled' : ''}>Remover</button>
          </div>
        `
      )
      .join('');

    container.querySelectorAll('.surface-row-card').forEach((row) => {
      const idx = Number(row.dataset.surfaceIdx);
      row.querySelectorAll('[data-sf-field]').forEach((inp) => {
        inp.addEventListener('input', () => {
          const field = inp.dataset.sfField;
          state.manualSurfaces[idx][field] =
            field === 'name' ? inp.value : Number(inp.value) || 0;
        });
      });
      row.querySelector('[data-remove-surface]')?.addEventListener('click', () => {
        if (state.manualSurfaces.length > 1) {
          state.manualSurfaces.splice(idx, 1);
          renderManualSurfacesList();
          applyManualMeasures();
        }
      });
    });
  };

  const applyManualMeasures = () => {
    const msgEl = document.getElementById('manual-msg');
    const valid = state.manualSurfaces.filter(
      (s) => Number(s.length) >= 1 && Number(s.width) >= 1
    );
    if (valid.length === 0) {
      if (msgEl) msgEl.textContent = 'Informe ao menos uma superfície com comprimento e largura válidos.';
      return;
    }

    const totalRoofAreaM2 = Number(
      valid.reduce((acc, s) => acc + Number(s.length) * Number(s.width), 0).toFixed(1)
    );
    const usableAreaM2 = Number((totalRoofAreaM2 * 0.85).toFixed(1));
    const perimeterM = Number(
      valid.reduce((acc, s) => acc + 2 * (Number(s.length) + Number(s.width)), 0).toFixed(1)
    );
    const modArea = latestCalc ? latestCalc.inputs.moduleSpec.areaM2 : 2.58;
    const primary = valid[0];
    const azDeg = Number(primary.azimuthDeg) || 0;
    const tiltDeg = Math.min(45, Math.max(3, Number(primary.tiltDeg) || getOptimalTilt(state.lat)));

    state.manualRoofMetrics = {
      ok: true,
      roofCount: valid.length,
      totalRoofAreaM2,
      usableAreaM2,
      perimeterM,
      dimensionsM: { width: Math.min(primary.length, primary.width), length: Math.max(primary.length, primary.width) },
      detectedAzimuthDeg: azDeg,
      detectedOrientationLabel:
        valid.length > 1
          ? `${azDeg}° — ${getAzimuthLabel(azDeg)} (+${valid.length - 1} superf.)`
          : `${azDeg}° — ${getAzimuthLabel(azDeg)}`,
      recommendedTiltDeg: tiltDeg,
      maxModulesFit: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, modArea))),
      packedModulesCount: Math.max(0, Math.floor(usableAreaM2 / Math.max(1, modArea))),
    };
    state.roofSource = 'manual';
    syncActiveRoofFromSource();
    if (msgEl) {
      msgEl.textContent = `${valid.length} superfície(s) aplicada(s): ${totalRoofAreaM2} m² totais (${usableAreaM2} m² úteis).`;
    }
    updateApp();
  };

  renderManualSurfacesList();
  document.getElementById('btn-add-surface')?.addEventListener('click', () => {
    state.manualSurfaces.push({
      name: `Superfície ${state.manualSurfaces.length + 1}`,
      length: 12,
      width: 6,
      azimuthDeg: 0,
      tiltDeg: 20,
    });
    renderManualSurfacesList();
  });
  document.getElementById('manual-apply-btn')?.addEventListener('click', applyManualMeasures);

  // Barra de modelagem no mapa (Etapa 3 Satélite: Telhado, Linhas, Voltar/Ctrl+Z, Limpar)
  document.querySelectorAll('[data-map-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      mapPicker.setToolMode(btn.dataset.mapTool);
    });
  });
  document.getElementById('btn-map-undo')?.addEventListener('click', () => {
    mapPicker.undo();
  });
  document.getElementById('btn-map-clear')?.addEventListener('click', () => {
    mapPicker.clearDrawing();
  });

  // Atalho Ctrl+Z / Cmd+Z para desfazer pontos e linhas no mapa (Etapa 3 Satélite)
  document.addEventListener('keydown', (e) => {
    if (state.activeTab !== 'simulator' || state.wizardStep !== 3 || state.roofSource !== 'satellite') return;
    const tag = e.target?.tagName?.toLowerCase() || '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      if (mapPicker && mapPicker.undo()) {
        e.preventDefault();
      }
    }
  });

  // Analisador de Área do Telhado por Imagem (Etapa 3 — Foto de Drone / Ortofoto)
  roofAnalyzer = new RoofImageAnalyzer({
    containerEl: document.getElementById('roof-analyzer-root'),
    getContext: () => ({
      lat: state.lat,
      moduleAreaM2: latestCalc ? latestCalc.inputs.moduleSpec.areaM2 : 2.58,
      requiredModules: latestCalc ? latestCalc.sizing.moduleCount : 30,
      requiredRoofAreaM2: latestCalc ? latestCalc.sizing.roofAreaM2 : 77.4,
    }),
    onResult: (data) => {
      state.droneRoofMetrics = data;
      state.roofSource = 'drone';
      syncActiveRoofFromSource();
      updateApp();
    },
  });

  // Leitor de Arquivos CAD (Etapa 3 — DXF / DWG para casas novas)
  const cadContainer = document.getElementById('cad-roof-root');
  if (cadContainer) {
    cadReader = new CadRoofReader({
      containerEl: cadContainer,
      getContext: () => ({
        lat: state.lat,
        moduleAreaM2: latestCalc ? latestCalc.inputs.moduleSpec.areaM2 : 2.58,
      }),
      onResult: (data) => {
        state.cadRoofMetrics = data;
        if (data) state.roofSource = 'cad';
        syncActiveRoofFromSource();
        updateApp();
      },
    });
  }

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
    scheduleUpdateApp();
  });

  document.getElementById('input-bill').addEventListener('input', (e) => {
    state.monthlyBill = Math.max(100, Number(e.target.value) || 100);
    state.activePreset = null;
    scheduleUpdateApp();
  });

  document.getElementById('group-tariff-b')?.addEventListener('click', () => {
    state.tariffGroup = 'B';
    updateApp();
  });
  document.getElementById('group-tariff-a')?.addEventListener('click', () => {
    state.tariffGroup = 'A';
    updateApp();
  });

  const bindNumInput = (id, key, min, max, fallback, transform = (v) => v) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      const raw = e.target.value.trim();
      if (raw === '' && fallback === null) {
        state[key] = null;
        scheduleUpdateApp();
        return;
      }
      const num = Number(raw);
      if (Number.isFinite(num)) {
        state[key] = transform(Math.min(max, Math.max(min, num)));
        scheduleUpdateApp();
      }
    });
  };

  bindNumInput('input-peak-tariff', 'peakTariff', 0.4, 4.0, 1.65);
  bindNumInput('input-offpeak-tariff', 'offPeakTariff', 0.25, 2.5, 0.62);
  bindNumInput('input-peak-share', 'peakSharePct', 5, 60, 20, Math.round);
  bindNumInput('input-demand-kw', 'contractedDemandKw', 0, 500, 45);
  bindNumInput('input-demand-tariff', 'demandTariffKw', 0, 150, 32);
  bindNumInput('input-shading', 'shadingLossPct', 0, 35, 0, Math.round);
  bindNumInput('input-cable-dist', 'cableDistanceM', 0, 500, 0, Math.round);
  bindNumInput('input-custom-wp', 'customCostPerWp', 0.5, 15, null);

  document.getElementById('select-location').addEventListener('change', (e) => {
    state.locationId = e.target.value;
    const loc = LOCATIONS.find((l) => l.id === state.locationId);
    if (loc) {
      state.lat = loc.lat;
      state.lon = loc.lon;
      state.locationLabel = loc.label;
      state.hspOverride = loc.hsp;
      state.tariff = loc.defaultTariff;
      state.detectedUf = loc.uf;
      state.tariffAutoLabel = `Automática — ${loc.uf}`;
      applyAutoOrientationFromLocation(loc.lat);
      mapPicker.moveTo(loc.lat, loc.lon, true, 12);
      loadNasaClimatologyForCoords(loc.lat, loc.lon);
    }
    updateApp();
  });

  document.getElementById('input-tariff').addEventListener('input', (e) => {
    state.tariff = Math.max(0.30, Number(e.target.value) || 0.982);
    state.tariffAutoLabel = 'Editada manualmente';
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

  document.getElementById('input-module-power')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (Number.isFinite(val) && val >= 250 && val <= 900) {
      state.modulePowerW = Math.round(val);
      state.activePreset = null;
      mapPicker?.recalculateRoofMetrics();
      scheduleUpdateApp();
    }
  });

  document.getElementById('toggle-cleaning').addEventListener('change', (e) => {
    state.includeSelfCleaning = e.target.checked;
    updateApp();
  });

  document.getElementById('select-roof-type')?.addEventListener('change', (e) => {
    state.roofType = e.target.value;
    updateApp();
  });

  document.getElementById('toggle-shading')?.addEventListener('change', (e) => {
    state.shadingEnabled = e.target.checked;
    updateApp();
  });

  document.getElementById('select-shading-profile')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val !== 'custom') {
      state.shadingLossPct = Number(val);
      updateApp();
    }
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

  // Navegação do histórico do navegador (Voltar / Avançar e hashchange no GitHub Pages)
  window.addEventListener('popstate', () => {
    switchTab(getTabFromCurrentUrl(), { pushHistory: false });
  });
  window.addEventListener('hashchange', () => {
    switchTab(getTabFromCurrentUrl(), { pushHistory: false });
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
    sendLeadToGoogleSheets(latestCalc, lead);
    downloadSimulationPdf(latestCalc, lead);
    document.getElementById('form-feedback').classList.add('show');
  });
}

// Inicialização
populateLocations();
applyAutoOrientationFromLocation(state.lat);
bindEvents();
const restoredFromStorageOrUrl = restoreSimulationDraft();
updateApp();
const initialTab = new URLSearchParams(window.location.search).has('sim')
  ? 'simulator'
  : getTabFromCurrentUrl();
switchTab(initialTab, { pushHistory: false });
if (!restoredFromStorageOrUrl) {
  loadNasaClimatologyForCoords(state.lat, state.lon);
} else {
  loadNasaClimatologyForCoords(state.lat, state.lon);
}
