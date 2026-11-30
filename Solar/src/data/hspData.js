/**
 * Base de Irradiação Solar (HSP - Horas de Sol Pleno, média diária anual em kWh/m²·dia)
 * Fonte de referência: Atlas Brasileiro de Energia Solar (INPE / CRESESB).
 * Inclui os 27 estados brasileiros e polos estratégicos do Agro em SP e Sul de Minas.
 */

export const LOCATIONS = [
  // Polos Prioritários (Raio de 6h de Campinas-SP - Lean Canvas)
  { id: 'sp-campinas', label: 'Campinas / Região (SP)', uf: 'SP', region: 'Sudeste', lat: -22.9056, lon: -47.0608, hsp: 5.18, defaultTariff: 0.982, priority: true },
  { id: 'sp-holambra', label: 'Holambra / Circuito das Frutas (SP)', uf: 'SP', region: 'Sudeste', lat: -22.6331, lon: -47.0544, hsp: 5.15, defaultTariff: 0.982, priority: true },
  { id: 'sp-amparo', label: 'Amparo / Serra Negra (SP)', uf: 'SP', region: 'Sudeste', lat: -22.7031, lon: -46.7644, hsp: 5.12, defaultTariff: 0.982, priority: true },
  { id: 'sp-saocarlos', label: 'São Carlos / Descalvado (SP)', uf: 'SP', region: 'Sudeste', lat: -21.9039, lon: -47.6194, hsp: 5.32, defaultTariff: 0.982, priority: true },
  { id: 'sp-mogiana', label: 'Mogiana / Ribeirão Preto (SP)', uf: 'SP', region: 'Sudeste', lat: -21.1775, lon: -47.8103, hsp: 5.45, defaultTariff: 0.982, priority: true },
  { id: 'mg-sul', label: 'Sul de Minas / Pouso Alegre / Poços (MG)', uf: 'MG', region: 'Sudeste', lat: -22.2300, lon: -45.9364, hsp: 5.26, defaultTariff: 0.945, priority: true },
  { id: 'mg-guaxupe', label: 'Guaxupé / Sudoeste Mineiro (MG)', uf: 'MG', region: 'Sudeste', lat: -21.3056, lon: -46.7128, hsp: 5.38, defaultTariff: 0.945, priority: true },

  // Demais Estados Brasileiros (Média Estadual)
  { id: 'ac', label: 'Acre (AC)', uf: 'AC', region: 'Norte', lat: -9.9747, lon: -67.8100, hsp: 4.82, defaultTariff: 0.92 },
  { id: 'al', label: 'Alagoas (AL)', uf: 'AL', region: 'Nordeste', lat: -9.6658, lon: -35.7353, hsp: 5.56, defaultTariff: 0.95 },
  { id: 'ap', label: 'Amapá (AP)', uf: 'AP', region: 'Norte', lat: 0.0349, lon: -51.0694, hsp: 5.05, defaultTariff: 0.88 },
  { id: 'am', label: 'Amazonas (AM)', uf: 'AM', region: 'Norte', lat: -3.1190, lon: -60.0217, hsp: 4.78, defaultTariff: 0.96 },
  { id: 'ba', label: 'Bahia (BA)', uf: 'BA', region: 'Nordeste', lat: -12.9714, lon: -38.5014, hsp: 5.82, defaultTariff: 0.94 },
  { id: 'ce', label: 'Ceará (CE)', uf: 'CE', region: 'Nordeste', lat: -3.7172, lon: -38.5433, hsp: 5.85, defaultTariff: 0.93 },
  { id: 'df', label: 'Distrito Federal (DF)', uf: 'DF', region: 'Centro-Oeste', lat: -15.7939, lon: -47.8828, hsp: 5.48, defaultTariff: 0.89 },
  { id: 'es', label: 'Espírito Santo (ES)', uf: 'ES', region: 'Sudeste', lat: -20.3155, lon: -40.3128, hsp: 5.15, defaultTariff: 0.91 },
  { id: 'go', label: 'Goiás (GO)', uf: 'GO', region: 'Centro-Oeste', lat: -16.6869, lon: -49.2648, hsp: 5.54, defaultTariff: 0.92 },
  { id: 'ma', label: 'Maranhão (MA)', uf: 'MA', region: 'Nordeste', lat: -2.5307, lon: -44.3068, hsp: 5.52, defaultTariff: 0.94 },
  { id: 'mt', label: 'Mato Grosso (MT)', uf: 'MT', region: 'Centro-Oeste', lat: -15.6014, lon: -56.0979, hsp: 5.42, defaultTariff: 0.96 },
  { id: 'ms', label: 'Mato Grosso do Sul (MS)', uf: 'MS', region: 'Centro-Oeste', lat: -20.4697, lon: -54.6201, hsp: 5.35, defaultTariff: 0.95 },
  { id: 'mg', label: 'Minas Gerais — Média Estadual (MG)', uf: 'MG', region: 'Sudeste', lat: -19.9167, lon: -43.9345, hsp: 5.45, defaultTariff: 0.945 },
  { id: 'pa', label: 'Pará (PA)', uf: 'PA', region: 'Norte', lat: -1.4558, lon: -48.5044, hsp: 5.08, defaultTariff: 0.99 },
  { id: 'pb', label: 'Paraíba (PB)', uf: 'PB', region: 'Nordeste', lat: -7.1195, lon: -34.8450, hsp: 5.80, defaultTariff: 0.91 },
  { id: 'pr', label: 'Paraná (PR)', uf: 'PR', region: 'Sul', lat: -25.4284, lon: -49.2733, hsp: 4.86, defaultTariff: 0.87 },
  { id: 'pe', label: 'Pernambuco (PE)', uf: 'PE', region: 'Nordeste', lat: -8.0476, lon: -34.8770, hsp: 5.74, defaultTariff: 0.93 },
  { id: 'pi', label: 'Piauí (PI)', uf: 'PI', region: 'Nordeste', lat: -5.0892, lon: -42.8019, hsp: 5.88, defaultTariff: 0.95 },
  { id: 'rj', label: 'Rio de Janeiro (RJ)', uf: 'RJ', region: 'Sudeste', lat: -22.9068, lon: -43.1729, hsp: 4.98, defaultTariff: 1.02 },
  { id: 'rn', label: 'Rio Grande do Norte (RN)', uf: 'RN', region: 'Nordeste', lat: -5.7945, lon: -35.2110, hsp: 5.92, defaultTariff: 0.91 },
  { id: 'rs', label: 'Rio Grande do Sul (RS)', uf: 'RS', region: 'Sul', lat: -30.0346, lon: -51.2177, hsp: 4.68, defaultTariff: 0.89 },
  { id: 'ro', label: 'Rondônia (RO)', uf: 'RO', region: 'Norte', lat: -8.7612, lon: -63.9004, hsp: 4.95, defaultTariff: 0.93 },
  { id: 'rr', label: 'Roraima (RR)', uf: 'RR', region: 'Norte', lat: 2.8235, lon: -60.6758, hsp: 5.15, defaultTariff: 0.90 },
  { id: 'sc', label: 'Santa Catarina (SC)', uf: 'SC', region: 'Sul', lat: -27.5954, lon: -48.5480, hsp: 4.58, defaultTariff: 0.84 },
  { id: 'sp', label: 'São Paulo — Média Estadual (SP)', uf: 'SP', region: 'Sudeste', lat: -23.5505, lon: -46.6333, hsp: 5.15, defaultTariff: 0.982 },
  { id: 'se', label: 'Sergipe (SE)', uf: 'SE', region: 'Nordeste', lat: -10.9472, lon: -37.0731, hsp: 5.62, defaultTariff: 0.92 },
  { id: 'to', label: 'Tocantins (TO)', uf: 'TO', region: 'Norte', lat: -10.1840, lon: -48.3336, hsp: 5.58, defaultTariff: 0.94 },
];

export const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/**
 * Fatores sazonais de irradiação por região (média = 1.00)
 */
export const SEASONALITY_BY_REGION = {
  Sudeste:       [1.06, 1.08, 1.03, 0.97, 0.88, 0.84, 0.87, 0.98, 1.03, 1.08, 1.10, 1.08],
  Sul:           [1.22, 1.16, 1.05, 0.90, 0.76, 0.68, 0.72, 0.85, 0.96, 1.12, 1.26, 1.32],
  'Centro-Oeste':[0.97, 1.00, 1.01, 1.02, 0.98, 0.95, 0.98, 1.06, 1.05, 1.02, 0.99, 0.97],
  Nordeste:      [1.04, 1.03, 1.00, 0.95, 0.91, 0.88, 0.91, 0.98, 1.05, 1.09, 1.09, 1.07],
  Norte:         [0.92, 0.90, 0.92, 0.94, 0.98, 1.04, 1.08, 1.12, 1.10, 1.05, 0.99, 0.96],
};

/**
 * Especificações físicas dos módulos selecionáveis (Tier-1 N-Type / Mono PERC)
 */
export const MODULE_SPECS = {
  550: { powerW: 550, areaM2: 2.58, weightKg: 28.5, label: '550 Wp (Mono PERC Tier-1)' },
  585: { powerW: 585, areaM2: 2.58, weightKg: 29.0, label: '585 Wp (N-Type TOPCon Bifacial)' },
  610: { powerW: 610, areaM2: 2.70, weightKg: 31.5, label: '610 Wp (N-Type Alta Potência Agro)' },
};

/**
 * Custo de disponibilidade por padrão de entrada (REN 1000 ANEEL)
 */
export const GRID_PHASES = {
  monofasico: { id: 'monofasico', label: 'Monofásico', minKwh: 30 },
  bifasico:   { id: 'bifasico',   label: 'Bifásico',   minKwh: 50 },
  trifasico:  { id: 'trifasico',  label: 'Trifásico',  minKwh: 100 },
};

/**
 * Potências comerciais padrão de inversores (kW nominais)
 */
export const COMMERCIAL_INVERTERS_KW = [
  1.5, 2, 3, 3.6, 4, 5, 6, 7.5, 8, 10, 12, 15, 20, 25, 30, 36, 40, 50, 60, 75, 100, 125
];
