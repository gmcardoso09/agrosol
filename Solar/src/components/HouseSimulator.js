/**
 * Simulador Visual Interativo ("Casinha / Sede Rural Moderna")
 * SVG animado de alta precisão que reage em tempo real ao dimensionamento:
 * - Telhado dinâmico com quantidade exata de módulos em fileiras proporcionais
 * - Cabeamento CC (vermelho/preto) e CA com partículas luminosas animadas
 * - Modo Dia (Sol Pleno) vs. Modo Noite (Consumo de Créditos da Rede)
 * - Kit Autolimpante opcional no topo do telhado
 * - Tooltips educativos interativos ao passar o mouse ou clicar em cada componente
 */

export function getComponentInfo(calc) {
  const { sizing, inputs, generation, financial } = calc;
  return {
    panels: {
      title: 'Módulos Fotovoltaicos',
      badge: `${sizing.moduleCount} placas × ${inputs.moduleSpec.powerW} Wp`,
      summary: `Convertem a luz solar diretamente em energia elétrica em Corrente Contínua (CC). Seu sistema gera em média ${generation.monthlyGenerationAvg.toLocaleString('pt-BR')} kWh/mês ocupando ${sizing.roofAreaM2} m² de telhado.`,
      tech: `Potência real: ${sizing.installedKwp.toFixed(2)} kWp • Peso total: ${sizing.totalWeightKg.toLocaleString('pt-BR')} kg`,
    },
    cleaning: {
      title: 'Kit Autolimpante AgroSol',
      badge: inputs.includeSelfCleaning ? 'Ativo no Projeto' : 'Opcional (Desativado)',
      summary: 'Sistema de aspersão e lavagem automatizada alimentado pela própria energia da usina. Remove poeira rural e resíduos sem precisar colocar funcionários no telhado.',
      tech: `Evita até R$ ${financial.dustLossAvoidedAnnualR.toLocaleString('pt-BR')}/ano em perdas silenciosas por sujeira.`,
    },
    stringbox: {
      title: 'String Box CC & Proteção Incêndio',
      badge: 'NBR 16690 + NBR 17193:2025',
      summary: 'Central de proteção no lado de Corrente Contínua (cabos vermelho e preto). Protege contra surtos (DPS), arco elétrico (AFCI) e permite Desligamento Rápido (RSD) exigido para segurança e validade do seguro rural.',
      tech: 'Cabos XLPE dupla isolação UV/LSZH (NBR 16612) • Conectores MC4 padronizados',
    },
    inverter: {
      title: 'Inversor Solar On-Grid',
      badge: `${sizing.inverter.nominalKw} kW Nominal (FDI ${sizing.inverter.fdiPercent}%)`,
      summary: 'É o cérebro da usina: transforma a Corrente Contínua (CC) das placas em Corrente Alternada (CA) sincronizada com a rede da fazenda, com monitoramento remoto de geração.',
      tech: `Oversizing calibrado em ${sizing.inverter.fdiPercent}% para máxima eficiência ao longo do dia.`,
    },
    qdc: {
      title: 'Quadro de Distribuição & Cargas',
      badge: `${inputs.phaseSpec.label} (${Math.round(inputs.simultaneousRatio * 100)}% simultâneo)`,
      summary: 'Recebe a energia CA do inversor e alimenta imediatamente os equipamentos da propriedade (ordenha, resfriadores, aviários, câmaras frias e sede) antes mesmo de passar pelo medidor — fugindo da cobrança do Fio B!',
      tech: 'Autoconsumo instantâneo reduz o impacto da Lei 14.300/2022.',
    },
    meter: {
      title: 'Medidor Bidirecional',
      badge: 'Troca pela Concessionária',
      summary: 'Mede a energia nos dois sentidos: durante o dia registra o excedente injetado na rede (gerando créditos em kWh); à noite mede a energia puxada da rede e abate automaticamente usando seus créditos.',
      tech: `Custo mínimo de disponibilidade (${inputs.phaseSpec.label}): ${inputs.phaseSpec.minKwh} kWh/mês`,
    },
    grid: {
      title: 'Rede Elétrica (Concessionária)',
      badge: 'Sistema Compensação SCEE',
      summary: 'Funciona como uma "bateria virtual" para o excedente gerado de dia. Em propriedades com quedas frequentes de fase, nossa arquitetura pode receber módulo opcional de baterias LiFePO4 + ATS contra apagões.',
      tech: `Economia estimada de ${financial.savingsPercent}% na fatura mensal.`,
    },
  };
}

/**
 * Gera os retângulos SVG exatos dos painéis solares dentro do plano do telhado.
 * Garante encaixe perfeito sem quebrar layout para cenários baixos (4 placas),
 * médios (20 placas) ou altos (60-140+ placas).
 */
function buildRoofPanelsSvg(moduleCount, isDay) {
  // Área útil do telhado no SVG (retângulo inclinado em perspectiva leve)
  const roofX = 132;
  const roofY = 104;
  const roofW = 426;
  const roofH = 114;

  // Limite visual direto de 140 módulos individuais; acima disso mostra 140 + selo de galpão anexo
  const displayCount = Math.min(moduleCount, 140);
  const overflowCount = Math.max(0, moduleCount - 140);

  // Calcula proporção ideal de colunas × linhas para manter aspecto realista (~1.8:1 por painel)
  let cols, rows;
  if (displayCount <= 4) {
    cols = displayCount;
    rows = 1;
  } else if (displayCount <= 10) {
    cols = Math.ceil(displayCount / 2);
    rows = 2;
  } else if (displayCount <= 24) {
    cols = Math.ceil(displayCount / 3);
    rows = 3;
  } else if (displayCount <= 44) {
    cols = Math.ceil(displayCount / 4);
    rows = 4;
  } else if (displayCount <= 70) {
    cols = Math.ceil(displayCount / 5);
    rows = 5;
  } else if (displayCount <= 102) {
    cols = Math.ceil(displayCount / 6);
    rows = 6;
  } else {
    cols = Math.ceil(displayCount / 7);
    rows = 7;
  }

  const gapX = cols > 14 ? 2.5 : cols > 8 ? 4 : 6;
  const gapY = rows > 5 ? 2.5 : rows > 3 ? 4 : 6;

  // Calcula tamanho máximo de cada placa mantendo proporção agradável
  const maxPanelW = (roofW - gapX * (cols - 1)) / cols;
  const maxPanelH = (roofH - gapY * (rows - 1)) / rows;

  // Evita painéis excessivamente largos quando há poucas placas (ex: 4 placas)
  const panelH = Math.min(maxPanelH, 46);
  const panelW = Math.min(maxPanelW, panelH * 1.45);

  const totalGridW = cols * panelW + (cols - 1) * gapX;
  const totalGridH = rows * panelH + (rows - 1) * gapY;

  const startX = roofX + (roofW - totalGridW) / 2;
  const startY = roofY + (roofH - totalGridH) / 2;

  let panelsMarkup = '';
  let rendered = 0;

  for (let r = 0; r < rows; r++) {
    // Centraliza a última fileira se ela tiver menos módulos que as anteriores
    const remaining = displayCount - rendered;
    const colsInThisRow = Math.min(cols, remaining);
    const rowWidth = colsInThisRow * panelW + (colsInThisRow - 1) * gapX;
    const rowStartX = roofX + (roofW - rowWidth) / 2;

    for (let c = 0; c < colsInThisRow; c++) {
      const px = rowStartX + c * (panelW + gapX);
      const py = startY + r * (panelH + gapY);
      const fillUrl = isDay ? 'url(#panelGradDay)' : 'url(#panelGradNight)';
      const strokeColor = isDay ? '#38bdf8' : '#1e3a5f';

      panelsMarkup += `
        <g class="solar-panel-cell">
          <rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${panelW.toFixed(1)}" height="${panelH.toFixed(1)}" rx="1.8"
            fill="${fillUrl}" stroke="${strokeColor}" stroke-width="${cols > 12 ? 0.6 : 1}" />
          ${
            panelW >= 18
              ? `<line x1="${(px + panelW / 2).toFixed(1)}" y1="${py.toFixed(1)}" x2="${(px + panelW / 2).toFixed(1)}" y2="${(py + panelH).toFixed(1)}" stroke="rgba(148,163,184,0.28)" stroke-width="0.6"/>
                 <line x1="${px.toFixed(1)}" y1="${(py + panelH / 2).toFixed(1)}" x2="${(px + panelW).toFixed(1)}" y2="${(py + panelH / 2).toFixed(1)}" stroke="rgba(148,163,184,0.28)" stroke-width="0.6"/>`
              : ''
          }
        </g>
      `;
      rendered++;
    }
  }

  if (overflowCount > 0) {
    panelsMarkup += `
      <g transform="translate(345, 212)">
        <rect x="-108" y="-12" width="216" height="20" rx="10" fill="rgba(15, 23, 42, 0.92)" stroke="#f59e0b" stroke-width="1"/>
        <text x="0" y="2" text-anchor="middle" fill="#fbbf24" font-size="10.5" font-weight="700" font-family="Inter, sans-serif">
          + ${overflowCount} placas em telhado anexo (Total: ${moduleCount})
        </text>
      </g>
    `;
  }

  return panelsMarkup;
}

/**
 * Gera partículas luminosas animadas percorrendo um caminho SVG via <animateMotion>.
 */
function buildParticles(pathId, count, color, durationSec, reverse = false, radius = 3.5) {
  let markup = '';
  for (let i = 0; i < count; i++) {
    const begin = ((i / count) * durationSec).toFixed(2);
    const keyPoints = reverse ? '1;0' : '0;1';
    markup += `
      <circle r="${radius}" fill="${color}" filter="url(#glowStrong)">
        <animateMotion dur="${durationSec}s" begin="${begin}s" repeatCount="indefinite" keyPoints="${keyPoints}" keyTimes="0;1" calcMode="linear">
          <mpath href="#${pathId}" />
        </animateMotion>
      </circle>
    `;
  }
  return markup;
}

/**
 * Renderiza o simulador visual completo dentro do elemento container.
 */
export function renderHouseSimulator(container, calc, state, callbacks) {
  const { mode = 'day', activeTooltip = null } = state;
  const isDay = mode === 'day';
  const { sizing, inputs, generation } = calc;
  const infoMap = getComponentInfo(calc);
  const currentTip = activeTooltip ? infoMap[activeTooltip] : null;

  const panelsSvg = buildRoofPanelsSvg(sizing.moduleCount, isDay);

  // Fluxo energético conforme o modo selecionado
  const flowParticlesSvg = isDay
    ? `
      <!-- Dia: Placas -> String Box -> Inversor (CC) -->
      ${buildParticles('path-cc-pos', 4, '#fbbf24', 2.2, false, 3.6)}
      <!-- Dia: Inversor -> Quadro de Distribuição (CA) -->
      ${buildParticles('path-inv-qdc', 2, '#10b981', 1.4, false, 3.5)}
      <!-- Dia: QDC -> Cargas Internas da Propriedade -->
      ${buildParticles('path-qdc-loads', 3, '#34d399', 1.8, false, 3.2)}
      <!-- Dia: Excedente QDC -> Medidor Bidirecional -> Rede Elétrica (Créditos) -->
      ${buildParticles('path-qdc-meter', 3, '#10b981', 2.0, false, 3.5)}
      ${buildParticles('path-meter-grid', 4, '#10b981', 2.4, false, 3.6)}
    `
    : `
      <!-- Noite: Rede Elétrica -> Medidor Bidirecional -> QDC -> Cargas (Consumindo Créditos) -->
      ${buildParticles('path-meter-grid', 4, '#38bdf8', 2.4, true, 3.6)}
      ${buildParticles('path-qdc-meter', 3, '#38bdf8', 2.0, true, 3.5)}
      ${buildParticles('path-qdc-loads', 3, '#7dd3fc', 1.8, false, 3.2)}
    `;

  const cleaningSvg = inputs.includeSelfCleaning
    ? `
      <g class="sim-hotspot ${activeTooltip === 'cleaning' ? 'is-active' : ''}" data-component="cleaning" tabindex="0" role="button" aria-label="Kit Autolimpante">
        <!-- Barra de aspersão no topo do telhado -->
        <line x1="126" y1="95" x2="564" y2="95" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="190" cy="95" r="3" fill="#e0f2fe"/>
        <circle cx="290" cy="95" r="3" fill="#e0f2fe"/>
        <circle cx="390" cy="95" r="3" fill="#e0f2fe"/>
        <circle cx="490" cy="95" r="3" fill="#e0f2fe"/>
        <!-- Micro-jatos sutis -->
        <path d="M190,98 Q186,108 182,113 M190,98 Q194,108 198,113" stroke="rgba(56,189,248,0.55)" stroke-width="1.2" fill="none" stroke-dasharray="2 2"/>
        <path d="M390,98 Q386,108 382,113 M390,98 Q394,108 398,113" stroke="rgba(56,189,248,0.55)" stroke-width="1.2" fill="none" stroke-dasharray="2 2"/>
        <circle cx="564" cy="95" r="7" fill="#0ea5e9" opacity="0.25" class="hotspot-pulse"/>
        <circle cx="564" cy="95" r="3.5" fill="#38bdf8"/>
      </g>
    `
    : '';

  container.innerHTML = `
    <div class="sim-wrapper">
      <!-- Barra Superior de Controle do Simulador -->
      <div class="sim-toolbar">
        <div class="sim-toolbar-left">
          <span class="sim-live-dot ${isDay ? 'day' : 'night'}"></span>
          <div>
            <div class="sim-title">Simulação Interativa em Tempo Real</div>
            <div class="sim-subtitle">
              ${
                isDay
                  ? `Sol Pleno: ${sizing.moduleCount} módulos gerando energia para a propriedade e exportando créditos.`
                  : `Modo Noite: Placas em repouso — propriedade operando com créditos acumulados na rede.`
              }
            </div>
          </div>
        </div>

        <div class="sim-mode-toggle" role="group" aria-label="Modo de operação">
          <button type="button" class="mode-btn ${isDay ? 'active-day' : ''}" data-mode="day">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
            Modo Dia (Sol Pleno)
          </button>
          <button type="button" class="mode-btn ${!isDay ? 'active-night' : ''}" data-mode="night">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
            Modo Noite
          </button>
        </div>
      </div>

      <!-- Canvas SVG da Casinha / Sede Moderna -->
      <div class="sim-stage">
        <svg viewBox="0 0 920 480" class="house-svg" role="img" aria-label="Ilustração interativa do sistema fotovoltaico on-grid">
          <defs>
            <linearGradient id="skyDay" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#091e2c"/>
              <stop offset="55%" stop-color="#113647"/>
              <stop offset="100%" stop-color="#194a59"/>
            </linearGradient>
            <linearGradient id="skyNight" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#040911"/>
              <stop offset="60%" stop-color="#0a1624"/>
              <stop offset="100%" stop-color="#112236"/>
            </linearGradient>
            <linearGradient id="roofGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#273647"/>
              <stop offset="100%" stop-color="#182330"/>
            </linearGradient>
            <linearGradient id="panelGradDay" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#0f3460"/>
              <stop offset="50%" stop-color="#164e87"/>
              <stop offset="100%" stop-color="#0b2545"/>
            </linearGradient>
            <linearGradient id="panelGradNight" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#0b1524"/>
              <stop offset="100%" stop-color="#112036"/>
            </linearGradient>
            <linearGradient id="groundGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#0d2229"/>
              <stop offset="100%" stop-color="#061015"/>
            </linearGradient>
            <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#fde047" stop-opacity="0.9"/>
              <stop offset="45%" stop-color="#f59e0b" stop-opacity="0.35"/>
              <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
            </radialGradient>
            <filter id="glowStrong" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="2.8" result="blur"/>
              <feMerge>
                <feMergeNode in="blur"/>
                <feMergeNode in="SourceGraphic"/>
              </feMerge>
            </filter>
          </defs>

          <!-- Fundo do Céu -->
          <rect x="0" y="0" width="920" height="425" fill="${isDay ? 'url(#skyDay)' : 'url(#skyNight)'}"/>

          <!-- Sol ou Lua + Estrelas -->
          ${
            isDay
              ? `
                <g class="celestial-sun">
                  <circle cx="78" cy="70" r="62" fill="url(#sunGlow)"/>
                  <circle cx="78" cy="70" r="24" fill="#fbbf24"/>
                  <circle cx="78" cy="70" r="18" fill="#fef08a"/>
                  <!-- Raios suaves -->
                  <g stroke="#fde047" stroke-width="2" stroke-linecap="round" opacity="0.75">
                    <line x1="78" y1="34" x2="78" y2="24"/>
                    <line x1="78" y1="106" x2="78" y2="116"/>
                    <line x1="42" y1="70" x2="32" y2="70"/>
                    <line x1="114" y1="70" x2="124" y2="70"/>
                    <line x1="53" y1="45" x2="46" y2="38"/>
                    <line x1="103" y1="95" x2="110" y2="102"/>
                    <line x1="103" y1="45" x2="110" y2="38"/>
                    <line x1="53" y1="95" x2="46" y2="102"/>
                  </g>
                </g>
              `
              : `
                <g class="celestial-night">
                  <path d="M88,48 A22,22 0 1,0 105,84 A17,17 0 1,1 88,48 Z" fill="#e2e8f0"/>
                  <circle cx="170" cy="40" r="1.5" fill="#e2e8f0" opacity="0.8"/>
                  <circle cx="260" cy="30" r="1.2" fill="#94a3b8" opacity="0.7"/>
                  <circle cx="420" cy="36" r="1.6" fill="#e2e8f0" opacity="0.9"/>
                  <circle cx="620" cy="48" r="1.3" fill="#cbd5e1" opacity="0.7"/>
                  <circle cx="720" cy="34" r="1.8" fill="#e2e8f0" opacity="0.85"/>
                  <circle cx="790" cy="65" r="1.2" fill="#94a3b8" opacity="0.6"/>
                  <circle cx="510" cy="25" r="1.4" fill="#e2e8f0" opacity="0.7"/>
                </g>
              `
          }

          <!-- Silhueta sutil de colinas / horizonte agro -->
          <path d="M0,425 Q180,375 370,410 T760,395 T920,415 L920,425 Z" fill="#0b1f27" opacity="0.75"/>

          <!-- Solo / Base -->
          <rect x="0" y="425" width="920" height="55" fill="url(#groundGrad)"/>
          <line x1="0" y1="425" x2="920" y2="425" stroke="#1e3a46" stroke-width="2"/>

          <!-- ==================== ESTRUTURA DA SEDE / CASINHA ==================== -->
          <!-- Parede principal (Corte transversal interior + parede técnica direita) -->
          <rect x="130" y="232" width="440" height="193" rx="3" fill="#0f1d28" stroke="#2c4454" stroke-width="2"/>

          <!-- Sala interna em corte (Esquerda/Centro) -->
          <rect x="142" y="244" width="320" height="172" rx="2" fill="${isDay ? '#132635' : '#182b3a'}" stroke="#233b4d" stroke-width="1.2"/>

          <!-- Iluminação interna da casa -->
          <polygon points="245,244 295,244 330,370 210,370" fill="${isDay ? 'rgba(251,191,36,0.06)' : 'rgba(253,224,71,0.14)'}"/>
          <rect x="258" y="244" width="24" height="6" rx="2" fill="${isDay ? '#94a3b8' : '#fde047'}"/>

          <!-- Janela moderna interior -->
          <rect x="160" y="272" width="66" height="54" rx="3" fill="${isDay ? '#1d4d63' : '#0b1824'}" stroke="#38576b" stroke-width="2"/>
          <line x1="193" y1="272" x2="193" y2="326" stroke="#38576b" stroke-width="1.5"/>
          <line x1="160" y1="299" x2="226" y2="299" stroke="#38576b" stroke-width="1.5"/>

          <!-- Eletrodomésticos / Cargas Produtivas no Corte -->
          <!-- 1. Resfriador / Câmara Fria / Geladeira -->
          <g transform="translate(248, 326)">
            <rect x="0" y="0" width="46" height="86" rx="4" fill="#1e3345" stroke="#47667d" stroke-width="1.5"/>
            <line x1="0" y1="30" x2="46" y2="30" stroke="#47667d" stroke-width="1.2"/>
            <rect x="36" y="10" width="3" height="12" rx="1" fill="#94a3b8"/>
            <rect x="36" y="38" width="3" height="18" rx="1" fill="#94a3b8"/>
            <circle cx="10" cy="10" r="2.5" fill="${isDay ? '#10b981' : '#38bdf8'}"/>
            <text x="23" y="76" text-anchor="middle" fill="#94a3b8" font-size="8" font-family="Inter, sans-serif">CARGAS</text>
          </g>

          <!-- 2. Bancada / Painel de Controle / Motor / TV -->
          <g transform="translate(314, 344)">
            <rect x="0" y="22" width="76" height="46" rx="3" fill="#1a2d3d" stroke="#365166" stroke-width="1.2"/>
            <rect x="12" y="-12" width="52" height="30" rx="3" fill="#0c1822" stroke="${isDay ? '#10b981' : '#38bdf8'}" stroke-width="1.5"/>
            <polyline points="18,8 28,2 36,6 46,-4 58,0" fill="none" stroke="${isDay ? '#34d399' : '#38bdf8'}" stroke-width="1.6"/>
            <text x="38" y="48" text-anchor="middle" fill="#94a3b8" font-size="8" font-family="Inter, sans-serif">SEDE / AGRO</text>
          </g>

          <!-- Parede Técnica Lateral (Direita da Casa) -->
          <rect x="468" y="244" width="92" height="172" rx="2" fill="#0c1923" stroke="#243c4d" stroke-width="1.2"/>
          <text x="514" y="259" text-anchor="middle" fill="#64748b" font-size="8.5" font-weight="700" letter-spacing="0.8" font-family="Inter, sans-serif">PAREDE TÉCNICA</text>

          <!-- ==================== TELHADO DINÂMICO ==================== -->
          <g class="sim-hotspot ${activeTooltip === 'panels' ? 'is-active' : ''}" data-component="panels" tabindex="0" role="button" aria-label="Módulos Fotovoltaicos">
            <!-- Base do Telhado -->
            <polygon points="104,232 126,90 568,90 594,232" fill="url(#roofGrad)" stroke="#3d5669" stroke-width="2.2"/>
            <!-- Beiral / Calha -->
            <rect x="100" y="226" width="498" height="9" rx="3" fill="#1e2f3d" stroke="#476478" stroke-width="1.2"/>

            <!-- Painéis Solares Dinâmicos -->
            ${panelsSvg}

            <!-- Etiqueta flutuante de contagem de módulos no telhado -->
            <g transform="translate(132, 74)">
              <rect x="0" y="0" width="194" height="22" rx="11" fill="rgba(7, 17, 24, 0.9)" stroke="#f59e0b" stroke-width="1"/>
              <text x="97" y="14.5" text-anchor="middle" fill="#fbbf24" font-size="10.5" font-weight="700" font-family="Inter, sans-serif">
                ${sizing.moduleCount} Módulos • ${sizing.installedKwp.toFixed(2)} kWp
              </text>
            </g>

            <!-- Hotspot pulsante -->
            <circle cx="132" cy="108" r="8" fill="#f59e0b" opacity="0.25" class="hotspot-pulse"/>
            <circle cx="132" cy="108" r="3.8" fill="#fbbf24"/>
          </g>

          <!-- Kit Autolimpante Opcional -->
          ${cleaningSvg}

          <!-- ==================== CABEAMENTO VISÍVEL (CC E CA) ==================== -->
          <!-- Cabos CC (Vermelho + e Preto -) saindo do telhado até String Box e Inversor -->
          <path id="path-cc-pos" d="M510,224 L510,275 L510,322" fill="none" stroke="#ef4444" stroke-width="3" stroke-linecap="round"/>
          <path id="path-cc-neg" d="M518,224 L518,275 L518,322" fill="none" stroke="#64748b" stroke-width="3" stroke-linecap="round"/>

          <!-- Legenda CC -->
          <rect x="524" y="236" width="32" height="14" rx="3" fill="#450a0a" stroke="#ef4444" stroke-width="0.8"/>
          <text x="540" y="246" text-anchor="middle" fill="#fca5a5" font-size="8" font-weight="700" font-family="Inter, sans-serif">CC</text>

          <!-- Cabo CA: Inversor -> Quadro de Distribuição -->
          <path id="path-inv-qdc" d="M484,356 L444,356" fill="none" stroke="${isDay ? '#10b981' : '#334155'}" stroke-width="3.2" stroke-linecap="round"/>

          <!-- Cabo CA: QDC -> Cargas Internas -->
          <path id="path-qdc-loads" d="M412,356 L360,356 L360,368 M360,356 L294,356" fill="none" stroke="${isDay ? '#10b981' : '#38bdf8'}" stroke-width="2.6" stroke-dasharray="5 3"/>

          <!-- Cabo CA: QDC -> Medidor Bidirecional (via eletroduto subterrâneo / muro) -->
          <path id="path-qdc-meter" d="M428,382 L428,412 L680,412 L680,368" fill="none" stroke="${isDay ? '#10b981' : '#38bdf8'}" stroke-width="3.2" stroke-linejoin="round"/>

          <!-- Cabo CA: Medidor Bidirecional -> Poste (Rede Elétrica) -->
          <path id="path-meter-grid" d="M680,318 L680,260 L822,190" fill="none" stroke="${isDay ? '#10b981' : '#38bdf8'}" stroke-width="3.2" stroke-linejoin="round"/>

          <!-- ==================== COMPONENTES INTERATIVOS ==================== -->

          <!-- 1. String Box CC -->
          <g class="sim-hotspot ${activeTooltip === 'stringbox' ? 'is-active' : ''}" data-component="stringbox" tabindex="0" role="button" aria-label="String Box CC">
            <rect x="492" y="268" width="44" height="36" rx="4" fill="#1e293b" stroke="#ef4444" stroke-width="1.8"/>
            <rect x="498" y="273" width="12" height="12" rx="1.5" fill="#dc2626"/>
            <rect x="514" y="273" width="16" height="12" rx="1.5" fill="#334155"/>
            <text x="514" y="298" text-anchor="middle" fill="#cbd5e1" font-size="6.8" font-weight="700" font-family="Inter, sans-serif">STRING BOX</text>
            <circle cx="536" cy="268" r="6" fill="#ef4444" opacity="0.25" class="hotspot-pulse"/>
            <circle cx="536" cy="268" r="3" fill="#f87171"/>
          </g>

          <!-- 2. Inversor Solar -->
          <g class="sim-hotspot ${activeTooltip === 'inverter' ? 'is-active' : ''}" data-component="inverter" tabindex="0" role="button" aria-label="Inversor Solar">
            <rect x="484" y="322" width="60" height="68" rx="6" fill="#0f2937" stroke="${isDay ? '#10b981' : '#475569'}" stroke-width="2"/>
            <!-- Tela LCD do Inversor -->
            <rect x="492" y="332" width="44" height="22" rx="3" fill="${isDay ? '#064e3b' : '#0f172a'}" stroke="${isDay ? '#34d399' : '#334155'}" stroke-width="1"/>
            <text x="514" y="346" text-anchor="middle" fill="${isDay ? '#6ee7b7' : '#64748b'}" font-size="9.5" font-weight="700" font-family="monospace">
              ${sizing.inverter.nominalKw}kW
            </text>
            <!-- LED status -->
            <circle cx="498" cy="366" r="3" fill="${isDay ? '#10b981' : '#64748b'}"/>
            <text x="514" y="382" text-anchor="middle" fill="#e2e8f0" font-size="7.5" font-weight="700" font-family="Inter, sans-serif">INVERSOR</text>
            <circle cx="544" cy="322" r="7" fill="#10b981" opacity="0.25" class="hotspot-pulse"/>
            <circle cx="544" cy="322" r="3.3" fill="#34d399"/>
          </g>

          <!-- 3. Quadro de Distribuição (QDC) -->
          <g class="sim-hotspot ${activeTooltip === 'qdc' ? 'is-active' : ''}" data-component="qdc" tabindex="0" role="button" aria-label="Quadro de Distribuição">
            <rect x="408" y="330" width="38" height="52" rx="4" fill="#162938" stroke="#38bdf8" stroke-width="1.6"/>
            <rect x="415" y="338" width="24" height="8" rx="1.5" fill="#0ea5e9" opacity="0.6"/>
            <rect x="415" y="350" width="24" height="8" rx="1.5" fill="#10b981" opacity="0.7"/>
            <text x="427" y="374" text-anchor="middle" fill="#e2e8f0" font-size="7.5" font-weight="700" font-family="Inter, sans-serif">QDC</text>
            <circle cx="408" cy="330" r="6" fill="#38bdf8" opacity="0.25" class="hotspot-pulse"/>
            <circle cx="408" cy="330" r="3" fill="#38bdf8"/>
          </g>

          <!-- 4. Pilar & Medidor Bidirecional -->
          <g class="sim-hotspot ${activeTooltip === 'meter' ? 'is-active' : ''}" data-component="meter" tabindex="0" role="button" aria-label="Medidor Bidirecional">
            <!-- Mureta do padrão -->
            <rect x="656" y="305" width="48" height="120" rx="3" fill="#182734" stroke="#334c5e" stroke-width="1.8"/>
            <!-- Caixa do Medidor -->
            <rect x="663" y="318" width="34" height="50" rx="4" fill="#0b1721" stroke="${isDay ? '#10b981' : '#38bdf8'}" stroke-width="2"/>
            <rect x="668" y="325" width="24" height="14" rx="2" fill="#062830"/>
            <text x="680" y="335" text-anchor="middle" fill="${isDay ? '#34d399' : '#7dd3fc'}" font-size="8" font-weight="700" font-family="monospace">
              ${isDay ? 'EXP →' : '← IMP'}
            </text>
            <text x="680" y="356" text-anchor="middle" fill="#cbd5e1" font-size="6.5" font-weight="700" font-family="Inter, sans-serif">MEDIDOR</text>
            <text x="680" y="364" text-anchor="middle" fill="#94a3b8" font-size="6" font-family="Inter, sans-serif">BIDIREC.</text>

            <!-- Badge de Direção -->
            <rect x="625" y="276" width="110" height="20" rx="10" fill="rgba(7, 17, 24, 0.9)" stroke="${isDay ? '#10b981' : '#38bdf8'}" stroke-width="1"/>
            <text x="680" y="289" text-anchor="middle" fill="${isDay ? '#6ee7b7' : '#7dd3fc'}" font-size="8.8" font-weight="700" font-family="Inter, sans-serif">
              ${isDay ? 'Injetando Créditos →' : '← Usando Créditos'}
            </text>

            <circle cx="704" cy="318" r="7" fill="${isDay ? '#10b981' : '#38bdf8'}" opacity="0.25" class="hotspot-pulse"/>
            <circle cx="704" cy="318" r="3.2" fill="${isDay ? '#34d399' : '#7dd3fc'}"/>
          </g>

          <!-- 5. Poste / Rede Elétrica -->
          <g class="sim-hotspot ${activeTooltip === 'grid' ? 'is-active' : ''}" data-component="grid" tabindex="0" role="button" aria-label="Rede Elétrica">
            <!-- Poste concreto -->
            <polygon points="828,145 842,145 848,425 822,425" fill="#2c3e4f" stroke="#475d70" stroke-width="1.5"/>
            <!-- Cruzetas -->
            <rect x="795" y="160" width="80" height="7" rx="2" fill="#3a4f63"/>
            <rect x="802" y="185" width="66" height="6" rx="2" fill="#3a4f63"/>
            <!-- Isoladores -->
            <circle cx="805" cy="157" r="4" fill="#64748b"/>
            <circle cx="835" cy="157" r="4" fill="#64748b"/>
            <circle cx="865" cy="157" r="4" fill="#64748b"/>
            <!-- Transformador no poste -->
            <rect x="846" y="210" width="24" height="42" rx="4" fill="#1e2f3d" stroke="#476075" stroke-width="1.5"/>
            <!-- Cabos da concessionária saindo para a direita -->
            <path d="M865,157 Q892,165 920,160" fill="none" stroke="#64748b" stroke-width="1.8"/>
            <path d="M862,188 Q892,196 920,190" fill="none" stroke="#64748b" stroke-width="1.8"/>

            <rect x="782" y="432" width="106" height="22" rx="11" fill="rgba(15, 23, 42, 0.9)" stroke="#475569" stroke-width="1"/>
            <text x="835" y="446.5" text-anchor="middle" fill="#cbd5e1" font-size="9.5" font-weight="700" font-family="Inter, sans-serif">REDE ELÉTRICA</text>

            <circle cx="835" cy="145" r="7" fill="#f59e0b" opacity="0.25" class="hotspot-pulse"/>
            <circle cx="835" cy="145" r="3.2" fill="#fbbf24"/>
          </g>

          <!-- ==================== PARTÍCULAS ANIMADAS DE FLUXO ==================== -->
          <g class="energy-particles">
            ${flowParticlesSvg}
          </g>
        </svg>

        <!-- Legenda Interativa + Tooltip Educativo -->
        <div class="sim-footer-bar">
          <div class="sim-legend">
            <span class="legend-item"><i class="dot dot-cc"></i> Cabos CC (Placas → Inversor)</span>
            <span class="legend-item"><i class="dot dot-ca-day"></i> Energia Solar CA / Créditos</span>
            <span class="legend-item"><i class="dot dot-ca-night"></i> Consumo da Rede (Noite)</span>
          </div>
          <div class="sim-hint">Passe o mouse ou clique nos equipamentos da casa para detalhes técnicos</div>
        </div>

        <!-- Card Educativo Dinâmico -->
        <div class="sim-tooltip-card ${currentTip ? 'visible' : ''}" id="sim-tooltip-box">
          ${
            currentTip
              ? `
                <div class="tip-header">
                  <div>
                    <span class="tip-badge">${currentTip.badge}</span>
                    <h4>${currentTip.title}</h4>
                  </div>
                  <button type="button" class="tip-close" data-close-tip aria-label="Fechar dica">&times;</button>
                </div>
                <p class="tip-body">${currentTip.summary}</p>
                <div class="tip-tech">${currentTip.tech}</div>
              `
              : `
                <div class="tip-placeholder">
                  <strong>Dica interativa:</strong> Clique em <em>Placas</em>, <em>Kit Autolimpante</em>, <em>String Box</em>, <em>Inversor</em>, <em>QDC</em>, <em>Medidor</em> ou <em>Poste</em> para entender cada etapa da engenharia.
                </div>
              `
          }
        </div>
      </div>
    </div>
  `;

  // Event listeners para alternar Dia / Noite
  container.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onModeChange(btn.dataset.mode);
    });
  });

  // Event listeners para tooltips (click e hover)
  container.querySelectorAll('[data-component]').forEach((el) => {
    const compKey = el.dataset.component;
    el.addEventListener('click', () => callbacks.onSelectTooltip(compKey));
    el.addEventListener('mouseenter', () => {
      if (state.activeTooltip !== compKey) {
        callbacks.onHoverTooltip(compKey);
      }
    });
  });

  const closeBtn = container.querySelector('[data-close-tip]');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => callbacks.onSelectTooltip(null));
  }
}
