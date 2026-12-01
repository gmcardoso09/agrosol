/**
 * Gráficos SVG responsivos de alta nitidez (sem dependência externa):
 * 1. Consumo vs. Geração mês a mês (gráfico de barras agrupadas + linha de consumo)
 * 2. Curva de Payback e Retorno Acumulado em 25 anos (área + linha + marco de payback)
 */

function formatCurrencyShort(val) {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}R$ ${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}R$ ${Math.round(abs / 1_000)}k`;
  return `${sign}R$ ${Math.round(abs)}`;
}

/**
 * Renderiza o gráfico de barras: Consumo vs. Geração mês a mês (Jan-Dez)
 */
export function renderGenerationChart(container, calc) {
  const data = calc.generation.monthlyData;
  const W = 560;
  const H = 260;
  const pad = { top: 24, right: 20, bottom: 38, left: 54 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const maxVal = Math.max(
    ...data.map((d) => Math.max(d.consumption, d.generation)),
    100
  ) * 1.15;

  const yTicks = 4;
  let gridLines = '';
  for (let i = 0; i <= yTicks; i++) {
    const val = Math.round((maxVal / yTicks) * i);
    const y = pad.top + plotH - (val / maxVal) * plotH;
    gridLines += `
      <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#E2E6E2" stroke-width="1"/>
      <text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#4B5852" font-size="10" font-family="Inter, sans-serif">${val.toLocaleString('pt-BR')}</text>
    `;
  }

  const slotW = plotW / data.length;
  const barW = Math.min(14, slotW * 0.34);

  let bars = '';
  data.forEach((d, i) => {
    const cx = pad.left + i * slotW + slotW / 2;
    const hCons = (d.consumption / maxVal) * plotH;
    const hGen = (d.generation / maxVal) * plotH;

    const yCons = pad.top + plotH - hCons;
    const yGen = pad.top + plotH - hGen;

    bars += `
      <g class="chart-bar-group">
        <title>${d.month}: Consumo ${d.consumption.toLocaleString('pt-BR')} kWh | Geração ${d.generation.toLocaleString('pt-BR')} kWh</title>
        <rect x="${(cx - barW - 1.5).toFixed(1)}" y="${yCons.toFixed(1)}" width="${barW.toFixed(1)}" height="${hCons.toFixed(1)}" rx="2" fill="#9AA6A0"/>
        <rect x="${(cx + 1.5).toFixed(1)}" y="${yGen.toFixed(1)}" width="${barW.toFixed(1)}" height="${hGen.toFixed(1)}" rx="2" fill="#14452F"/>
        <text x="${cx.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#4B5852" font-size="10.5" font-family="Inter, sans-serif">${d.month}</text>
      </g>
    `;
  });

  container.innerHTML = `
    <div class="chart-card-head">
      <div>
        <h4>Consumo vs. Geração Mensal (kWh)</h4>
        <p>Sazonalidade solar para ${calc.inputs.location.label}</p>
      </div>
      <div class="chart-legend">
        <span><i class="swatch swatch-cons"></i> Consumo</span>
        <span><i class="swatch swatch-gen"></i> Geração Solar</span>
      </div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Gráfico de Consumo vs Geração Mensal">
      ${gridLines}
      ${bars}
    </svg>
  `;
}

/**
 * Renderiza o gráfico de Curva de Payback & Retorno Acumulado (25 anos)
 */
export function renderPaybackChart(container, calc) {
  const pts = calc.financial.projection25Years;
  const W = 560;
  const H = 260;
  const pad = { top: 24, right: 20, bottom: 38, left: 66 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const minVal = Math.min(...pts.map((p) => p.cumulativeNet), -10000);
  const maxVal = Math.max(...pts.map((p) => p.cumulativeNet), 10000);
  const range = maxVal - minVal || 1;

  const xOf = (year) => pad.left + (year / 25) * plotW;
  const yOf = (val) => pad.top + plotH - ((val - minVal) / range) * plotH;
  const zeroY = yOf(0);

  // Linhas de grade Y (evita sobreposição de texto entre R$ 0 e o valor negativo inicial)
  const ySteps = [minVal, 0, maxVal * 0.5, maxVal];
  let gridLines = '';
  ySteps.forEach((val) => {
    const y = yOf(val);
    const isZero = Math.abs(val) < 1;
    const isMinCloseToZero = !isZero && val < 0 && Math.abs(y - zeroY) < 16;
    gridLines += `
      <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}"
        stroke="${isZero ? '#C88A1E' : '#E2E6E2'}"
        stroke-width="${isZero ? 1.3 : 1}"
        ${isZero ? 'stroke-dasharray="4 3"' : ''}/>
      ${
        isMinCloseToZero
          ? ''
          : `<text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="${isZero ? '#B47B12' : '#4B5852'}" font-size="10" font-family="Inter, sans-serif">
              ${formatCurrencyShort(val)}
            </text>`
      }
    `;
  });

  // Labels eixo X (Anos 0, 5, 10, 15, 20, 25)
  let xLabels = '';
  [0, 5, 10, 15, 20, 25].forEach((yr) => {
    const x = xOf(yr);
    xLabels += `<text x="${x.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#4B5852" font-size="10.5" font-family="Inter, sans-serif">Ano ${yr}</text>`;
  });

  // Caminho da linha e área
  const linePath = pts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.year).toFixed(1)},${yOf(p.cumulativeNet).toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L${xOf(25).toFixed(1)},${zeroY.toFixed(1)} L${xOf(0).toFixed(1)},${zeroY.toFixed(1)} Z`;

  // Ponto de Payback aproximado no gráfico
  const paybackYr = Math.min(25, calc.financial.paybackTotalMonths / 12);
  const pbX = xOf(paybackYr);

  // Pontos interativos a cada 5 anos
  const keyDots = [0, 5, 10, 15, 20, 25]
    .map((yr) => {
      const p = pts[yr];
      return `
        <g>
          <title>Ano ${yr}: Saldo Acumulado ${p.cumulativeNet.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}</title>
          <circle cx="${xOf(yr).toFixed(1)}" cy="${yOf(p.cumulativeNet).toFixed(1)}" r="3.8" fill="${p.cumulativeNet >= 0 ? '#14452F' : '#B47B12'}" stroke="#FFFFFF" stroke-width="1.5"/>
        </g>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="chart-card-head">
      <div>
        <h4>Curva de Payback & Lucro Acumulado (25 Anos)</h4>
        <p>Considera inflação tarifária (6,5%/ano) e degradação linear (0,55%/ano)</p>
      </div>
      <div class="chart-pill-payback">Payback: ${calc.financial.paybackFormatted}</div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Gráfico da Curva de Payback em 25 anos">
      ${gridLines}
      ${xLabels}
      <path d="${areaPath}" fill="rgba(20, 69, 47, 0.08)"/>
      <path d="${linePath}" fill="none" stroke="#14452F" stroke-width="2.4" stroke-linejoin="round"/>
      <!-- Marco do ponto de equilíbrio (Payback) -->
      <line x1="${pbX.toFixed(1)}" y1="${pad.top}" x2="${pbX.toFixed(1)}" y2="${zeroY.toFixed(1)}" stroke="#B47B12" stroke-width="1.2" stroke-dasharray="3 3"/>
      <circle cx="${pbX.toFixed(1)}" cy="${zeroY.toFixed(1)}" r="5" fill="#B47B12" stroke="#FFFFFF" stroke-width="2"/>
      <rect x="${Math.min(pbX - 36, W - 125).toFixed(1)}" y="${(pad.top - 2).toFixed(1)}" width="84" height="18" rx="4" fill="#B47B12"/>
      <text x="${(Math.min(pbX - 36, W - 125) + 42).toFixed(1)}" y="${(pad.top + 10.5).toFixed(1)}" text-anchor="middle" fill="#FFFFFF" font-size="9.5" font-weight="600" font-family="Inter, sans-serif">
        Retorno ~${paybackYr.toFixed(1)}a
      </text>
      ${keyDots}
    </svg>
  `;
}
