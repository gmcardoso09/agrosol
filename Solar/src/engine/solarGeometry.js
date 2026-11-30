/**
 * Motor de Geometria Solar & Climatologia Real (NASA POWER + Transposição POA)
 *
 * Referências de engenharia:
 * - Duffie & Beckman, "Solar Engineering of Thermal Processes" (transposição Liu-Jordan + Erbs)
 * - NASA POWER Climatology API (ALLSKY_SFC_SW_DWN = GHI em kWh/m²/dia, T2M = Temp. ambiente °C)
 * - Modelo térmico NOCT para módulos N-Type / Mono PERC (coeficiente γ = -0.35 %/°C)
 */

export const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// Dia médio representativo de cada mês (Klein, 1977)
const REP_DAY_OF_YEAR = [17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344];
const MONTH_KEYS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Faz parse de coordenadas coladas pelo engenheiro:
 * - Link completo do Google Maps:
 *   https://www.google.com/maps/@-22.9056,-47.0608,17z
 *   https://www.google.com/maps/place/.../@-22.734,-47.331,15z/...
 *   https://maps.google.com/?q=-22.9056,-47.0608
 *   ...!3d-22.9056!4d-47.0608...
 * - Ou coordenadas diretas: "-22.9056, -47.0608" ou "-22.9056 -47.0608"
 */
export function parseGoogleMapsInput(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const text = raw.trim();

  // 1. Padrão !3dLAT!4dLNG (mais preciso em links de Place do Google Maps)
  const bangMatch = text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (bangMatch) {
    return validateCoords(parseFloat(bangMatch[1]), parseFloat(bangMatch[2]));
  }

  // 2. Padrão @LAT,LNG
  const atMatch = text.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  if (atMatch) {
    return validateCoords(parseFloat(atMatch[1]), parseFloat(atMatch[2]));
  }

  // 3. Padrão ?q=LAT,LNG ou ll=LAT,LNG
  const qMatch = text.match(/[?&](?:q|ll|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  if (qMatch) {
    return validateCoords(parseFloat(qMatch[1]), parseFloat(qMatch[2]));
  }

  // 4. Coordenadas puras: "-22.9056, -47.0608" ou "-22.9056 -47.0608"
  const rawMatch = text.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (rawMatch) {
    return validateCoords(parseFloat(rawMatch[1]), parseFloat(rawMatch[2]));
  }

  return null;
}

function validateCoords(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return {
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
  };
}

/**
 * Consulta a climatologia real de 20 anos na API NASA POWER (gratuita, sem API Key).
 * Retorna 12 valores mensais de GHI (kWh/m²/dia) e 12 de Temperatura Ambiente (°C).
 */
export async function fetchNasaPowerClimatology(lat, lon) {
  const url =
    `https://power.larc.nasa.gov/api/temporal/climatology/point` +
    `?parameters=ALLSKY_SFC_SW_DWN,T2M&community=RE` +
    `&longitude=${lon.toFixed(4)}&latitude=${lat.toFixed(4)}&format=JSON`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 9000);

  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();

    const ghiObj = json?.properties?.parameter?.ALLSKY_SFC_SW_DWN;
    const t2mObj = json?.properties?.parameter?.T2M;
    if (!ghiObj || !t2mObj) throw new Error('Dados NASA POWER incompletos');

    const monthlyGhi = MONTH_KEYS.map((k) => Number(ghiObj[k]));
    const monthlyTempC = MONTH_KEYS.map((k) => Number(t2mObj[k]));

    if (monthlyGhi.some((v) => !Number.isFinite(v) || v <= 0)) {
      throw new Error('Valores de irradiação inválidos');
    }

    const annualGhi = Number(
      (monthlyGhi.reduce((s, v) => s + v, 0) / 12).toFixed(2)
    );
    const annualTempC = Number(
      (monthlyTempC.reduce((s, v) => s + v, 0) / 12).toFixed(1)
    );

    return {
      source: 'NASA POWER (Climatologia Real 20 anos)',
      isLive: true,
      lat,
      lon,
      monthlyGhi,
      monthlyTempC,
      annualGhi,
      annualTempC,
    };
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

/**
 * Calcula a inclinação ótima aproximada para a latitude (regra prática de engenharia solar).
 */
export function getOptimalTilt(lat) {
  const absLat = Math.abs(lat);
  return Math.max(10, Math.min(35, Math.round(absLat)));
}

/**
 * Converte Azimute de bússola (0°=Norte, 90°=Leste, 180°=Sul, 270°=Oeste)
 * para o ângulo de desvio em relação ao equador (0° = voltado para o equador).
 * No Hemisfério Sul (lat < 0), 0° (Norte) é o ótimo (desvio 0°).
 * No Hemisfério Norte (lat >= 0), 180° (Sul) é o ótimo (desvio 0°).
 */
function azimuthToEquatorDeviationDeg(azimuthCompassDeg, lat) {
  const norm = ((azimuthCompassDeg % 360) + 360) % 360;
  const optimalCompass = lat < 0 ? 0 : 180;
  let diff = norm - optimalCompass;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return diff; // -180 a +180 (0 = perfeito para o equador, ±90 = Leste/Oeste, ±180 = oposto)
}

/**
 * Transposição horária integrada (Liu-Jordan + Correlação de Erbs) para cada mês:
 * Converte GHI horizontal mensal (kWh/m²/dia) em Irradiação no Plano Inclinado (POA)
 * considerando Latitude exata, Inclinação (tiltDeg) e Azimute (azimuthCompassDeg).
 */
export function computeMonthlyPOA({
  lat,
  monthlyGhi,
  monthlyTempC,
  tiltDeg = 15,
  azimuthCompassDeg = 0,
  albedo = 0.20,
}) {
  const phi = lat * DEG2RAD;
  const beta = Math.max(0, Math.min(60, Number(tiltDeg) || 0)) * DEG2RAD;
  // Convenção Duffie-Beckman: gamma_s = 0 voltado para o Sul (HN) ou Norte (HS)
  const devDeg = azimuthToEquatorDeviationDeg(azimuthCompassDeg, lat);
  const gammaRad = devDeg * DEG2RAD;
  const isSouthHemisphere = lat < 0;

  const monthlyPoa = [];
  const monthlyThermalFactor = [];

  for (let m = 0; m < 12; m++) {
    const n = REP_DAY_OF_YEAR[m];
    const ghi = monthlyGhi[m]; // kWh/m²/dia
    const tAmb = monthlyTempC ? monthlyTempC[m] : 23.0;

    // 1. Declinação solar (Cooper, 1969)
    const delta = 23.45 * Math.sin(((360 * (284 + n)) / 365) * DEG2RAD) * DEG2RAD;

    // 2. Ângulo horário do pôr do sol (rad)
    const cosWs = Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(delta)));
    const ws = Math.acos(cosWs);

    // 3. Irradiação extraterrestre diária H0 (kWh/m²/dia)
    const Gsc = 1.367; // kW/m²
    const dr = 1 + 0.033 * Math.cos(((360 * n) / 365) * DEG2RAD);
    const H0 =
      (24 / Math.PI) *
      Gsc *
      dr *
      (ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws));

    // 4. Índice de claridade Kt e fração difusa Kd (Erbs et al., 1982)
    const Kt = Math.max(0.15, Math.min(0.85, ghi / Math.max(H0, 0.5)));
    let Kd;
    if (Kt <= 0.22) {
      Kd = 1 - 0.09 * Kt;
    } else if (Kt <= 0.80) {
      Kd = 0.9511 - 0.1604 * Kt + 4.388 * Kt ** 2 - 16.638 * Kt ** 3 + 12.336 * Kt ** 4;
    } else {
      Kd = 0.165;
    }
    Kd = Math.max(0.12, Math.min(0.95, Kd));

    // 5. Integração horária de Rb (fator geométrico de radiação direta) de -ws a +ws
    // Mais precisa que a fórmula simplificada pois suporta qualquer azimute (N/NE/L/SE/S/SO/O/NO)
    const steps = 24;
    let sumCosTheta = 0;
    let sumCosThetaZ = 0;

    // No HS, invertemos o sinal de phi e delta para usar a equação padrão voltada ao equador
    const phiEq = isSouthHemisphere ? -phi : phi;
    const deltaEq = isSouthHemisphere ? -delta : delta;

    for (let s = 0; s < steps; s++) {
      const w = -ws + ((s + 0.5) / steps) * (2 * ws);

      const cosThetaZ =
        Math.sin(phiEq) * Math.sin(deltaEq) +
        Math.cos(phiEq) * Math.cos(deltaEq) * Math.cos(w);

      if (cosThetaZ <= 0.02) continue;

      const cosTheta =
        Math.sin(deltaEq) * Math.sin(phiEq) * Math.cos(beta) -
        Math.sin(deltaEq) * Math.cos(phiEq) * Math.sin(beta) * Math.cos(gammaRad) +
        Math.cos(deltaEq) * Math.cos(phiEq) * Math.cos(beta) * Math.cos(w) +
        Math.cos(deltaEq) * Math.sin(phiEq) * Math.sin(beta) * Math.cos(gammaRad) * Math.cos(w) +
        Math.cos(deltaEq) * Math.sin(beta) * Math.sin(gammaRad) * Math.sin(w);

      sumCosThetaZ += cosThetaZ;
      sumCosTheta += Math.max(0, cosTheta);
    }

    const Rb = sumCosThetaZ > 0 ? Math.min(2.2, sumCosTheta / sumCosThetaZ) : 1.0;

    // 6. Modelo Isotrópico Liu-Jordan para POA diário (Direta + Difusa + Albedo)
    const beamPoa = ghi * (1 - Kd) * Rb;
    const diffusePoa = ghi * Kd * ((1 + Math.cos(beta)) / 2);
    const groundPoa = ghi * albedo * ((1 - Math.cos(beta)) / 2);
    const poa = Number(Math.max(0.5, beamPoa + diffusePoa + groundPoa).toFixed(3));

    monthlyPoa.push(poa);

    // 7. Fator Térmico Real (Modelo NOCT = 45°C, γ = -0.35%/°C para N-Type/PERC)
    // Irradiância média efetiva durante horas de pico ~650 W/m²
    const tCell = tAmb + ((45 - 20) / 800) * 650;
    const thermalLoss = Math.max(0, (tCell - 25) * 0.0035);
    const thermalFactor = Number(Math.max(0.82, Math.min(1.03, 1 - thermalLoss)).toFixed(4));
    monthlyThermalFactor.push(thermalFactor);
  }

  const annualGhi = monthlyGhi.reduce((s, v) => s + v, 0) / 12;
  const annualPoa = monthlyPoa.reduce((s, v) => s + v, 0) / 12;
  const avgThermalFactor = monthlyThermalFactor.reduce((s, v) => s + v, 0) / 12;

  return {
    monthlyPoa,
    monthlyThermalFactor,
    annualGhi: Number(annualGhi.toFixed(2)),
    annualPoa: Number(annualPoa.toFixed(2)),
    transpositionGainPct: Number((((annualPoa / annualGhi) - 1) * 100).toFixed(1)),
    avgThermalLossPct: Number(((1 - avgThermalFactor) * 100).toFixed(1)),
  };
}

/**
 * Converte azimute em graus (0-360) para rótulo cardinal legível.
 */
export function getAzimuthLabel(deg) {
  const norm = ((deg % 360) + 360) % 360;
  const dirs = [
    { deg: 0, label: 'Norte (N)' },
    { deg: 45, label: 'Nordeste (NE)' },
    { deg: 90, label: 'Leste (L)' },
    { deg: 135, label: 'Sudeste (SE)' },
    { deg: 180, label: 'Sul (S)' },
    { deg: 225, label: 'Sudoeste (SO)' },
    { deg: 270, label: 'Oeste (O)' },
    { deg: 315, label: 'Noroeste (NO)' },
    { deg: 360, label: 'Norte (N)' },
  ];
  const closest = dirs.reduce((best, d) =>
    Math.abs(d.deg - norm) < Math.abs(best.deg - norm) ? d : best
  );
  return `${Math.round(norm)}° — ${closest.label}`;
}
