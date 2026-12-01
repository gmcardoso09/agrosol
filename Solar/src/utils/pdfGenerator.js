/**
 * Gerador nativo de documento PDF (PDF 1.4 válido em JavaScript puro, sem dependências externas).
 * Gera e faz o download do "Resumo Técnico e Financeiro da Simulação" formatado com a
 * identidade estratégica da AgroSol Engenharia (Lean Canvas).
 */

function sanitizePdfText(str) {
  // Converte acentos comuns para WinAnsi / ASCII seguro para fonte padrão Helvetica PDF Type1
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function money(val) {
  return 'R$ ' + Math.round(val).toLocaleString('pt-BR');
}

export function downloadSimulationPdf(calc, lead) {
  const { inputs, sizing, generation, financial } = calc;
  const dateStr = new Date().toLocaleDateString('pt-BR');

  // Comandos gráficos PDF (página A4: 595 x 842 pt)
  const ops = [];

  // Cabeçalho verde-agro fechado (#14452F)
  ops.push('0.08 0.27 0.18 rg');
  ops.push('0 735 595 107 re f');

  // Faixa ouro queimado (#B47B12)
  ops.push('0.71 0.48 0.07 rg');
  ops.push('0 731 595 4 re f');

  // Título da marca
  ops.push('1 1 1 rg');
  ops.push('BT /F2 20 Tf 40 800 Td (AGROSOL ENGENHARIA SOLAR) Tj ET');
  ops.push('0.64 0.89 0.78 rg');
  ops.push('BT /F1 10 Tf 40 782 Td (Engenharia Fotovoltaica de Alta Performance para o Campo | SP e Sul de Minas) Tj ET');
  ops.push('0.80 0.86 0.90 rg');
  ops.push(`BT /F1 9 Tf 40 755 Td (ESTUDO PRELIMINAR DE DIMENSIONAMENTO ON-GRID  |  Emitido em ${sanitizePdfText(dateStr)}) Tj ET`);

  // Bloco 1: Dados do Cliente / Propriedade
  let y = 702;
  ops.push('0.05 0.16 0.22 rg');
  ops.push('BT /F2 12 Tf 40 ' + y + ' Td (1. DADOS DO PRODUTOR E LOCALIDADE) Tj ET');
  y -= 18;
  ops.push('0.20 0.25 0.30 rg');
  ops.push(`BT /F1 10 Tf 40 ${y} Td (Produtor / Contato: ${sanitizePdfText(lead.name)}) Tj ET`);
  ops.push(`BT /F1 10 Tf 320 ${y} Td (WhatsApp: ${sanitizePdfText(lead.whatsapp)}) Tj ET`);
  y -= 15;
  ops.push(`BT /F1 10 Tf 40 ${y} Td (E-mail: ${sanitizePdfText(lead.email || 'Nao informado')}) Tj ET`);
  ops.push(`BT /F1 10 Tf 300 ${y} Td (Coordenadas: ${inputs.lat.toFixed(5)}, ${inputs.lon.toFixed(5)}) Tj ET`);
  y -= 15;
  ops.push(`BT /F1 10 Tf 40 ${y} Td (Local / Geometria: ${sanitizePdfText(inputs.location.label)} | Tilt ${inputs.tiltDeg} deg / Azimute ${inputs.azimuthDeg} deg | POA: ${calc.solarGeo.annualPoa} kWh/m2.d) Tj ET`);
  y -= 15;
  const groupLabel = inputs.tariffGroup === 'A'
    ? `Grupo A (Ponta R$ ${inputs.peakTariff.toFixed(2)} / FP R$ ${inputs.offPeakTariff.toFixed(2)} | Demanda ${inputs.contractedDemandKw} kW)`
    : `Grupo B (Tarifa R$ ${inputs.tariff.toFixed(3)}/kWh | Padrao: ${sanitizePdfText(inputs.phaseSpec.label)})`;
  ops.push(`BT /F1 10 Tf 40 ${y} Td (Consumo: ${inputs.effectiveMonthlyKwh.toLocaleString('pt-BR')} kWh/mes | ${groupLabel}) Tj ET`);
  y -= 15;
  ops.push(`BT /F1 10 Tf 40 ${y} Td (Fonte climatica: ${sanitizePdfText(calc.solarGeo.dataSource)} | Sombra: ${inputs.shadingEnabled ? inputs.shadingLossPct + '%' : '0%'} | Cabo CC: ~${sizing.cabling.totalCcCableM} m / CA: ~${sizing.cabling.caCableRunM} m | Estrutura: ${sanitizePdfText(sizing.roofTypeSpec.label)}) Tj ET`);

  // Linha divisória
  y -= 14;
  ops.push('0.85 0.88 0.91 RG 0.8 w 40 ' + y + ' m 555 ' + y + ' l S');

  // Bloco 2: Dimensionamento Técnico (Engenharia)
  y -= 24;
  ops.push('0.05 0.16 0.22 rg');
  ops.push('BT /F2 12 Tf 40 ' + y + ' Td (2. DIMENSIONAMENTO TECNICO DO SISTEMA) Tj ET');

  // Caixa cinza clara de resumo técnico
  y -= 102;
  ops.push('0.95 0.97 0.98 rg');
  ops.push(`40 ${y} 515 92 re f`);
  ops.push('0.82 0.88 0.90 RG 0.7 w');
  ops.push(`40 ${y} 515 92 re S`);

  const row1Y = y + 70;
  const row2Y = y + 44;
  const row3Y = y + 18;

  ops.push('0.06 0.14 0.20 rg');
  ops.push(`BT /F2 10 Tf 54 ${row1Y} Td (Potencia Real Instalada: ${sizing.installedKwp.toFixed(2)} kWp) Tj ET`);
  ops.push(`BT /F2 10 Tf 300 ${row1Y} Td (Quantidade de Modulos: ${sizing.moduleCount} x ${inputs.moduleSpec.powerW} Wp) Tj ET`);

  ops.push(`BT /F1 10 Tf 54 ${row2Y} Td (Inversor Sugerido: ${sizing.inverter.nominalKw} kW Nominal (FDI ${sizing.inverter.fdiPercent}%)) Tj ET`);
  ops.push(`BT /F1 10 Tf 300 ${row2Y} Td (Area Minima de Telhado: ${sizing.roofAreaM2} m2) Tj ET`);

  ops.push(`BT /F1 10 Tf 54 ${row3Y} Td (Peso Estimado na Estrutura: ${sizing.totalWeightKg.toLocaleString('pt-BR')} kg (${sizing.weightPerM2} kg/m2)) Tj ET`);
  ops.push(`BT /F1 10 Tf 300 ${row3Y} Td (Geracao Media Mensal: ${generation.monthlyGenerationAvg.toLocaleString('pt-BR')} kWh/mes) Tj ET`);

  // Bloco 3: Viabilidade Financeira e Crédito Rural (Pronamp)
  y -= 30;
  ops.push('0.05 0.16 0.22 rg');
  ops.push('BT /F2 12 Tf 40 ' + y + ' Td (3. PROJECAO FINANCEIRA E CREDITO RURAL PRONAMP) Tj ET');

  y -= 118;
  ops.push('0.93 0.98 0.96 rg');
  ops.push(`40 ${y} 515 108 re f`);
  ops.push('0.06 0.73 0.51 RG 1 w');
  ops.push(`40 ${y} 515 108 re S`);

  ops.push('0.04 0.35 0.25 rg');
  ops.push(`BT /F2 11 Tf 54 ${y + 84} Td (Economia Mensal Estimada: ${money(financial.monthlySavings)}/mes (-${financial.savingsPercent}% na fatura)) Tj ET`);
  ops.push(`BT /F2 11 Tf 54 ${y + 64} Td (Economia Anual (Ano 1): ${money(financial.annualSavings)}/ano) Tj ET`);
  ops.push('0.12 0.18 0.24 rg');
  ops.push(`BT /F1 10 Tf 54 ${y + 44} Td (Investimento Turnkey Estimado: ${money(financial.investment.min)} a ${money(financial.investment.max)} (Base: ${money(financial.investment.mid)})) Tj ET`);
  ops.push(`BT /F1 10 Tf 54 ${y + 26} Td (Tempo de Retorno (Payback): ${sanitizePdfText(financial.paybackFormatted)} | Retorno Acumulado em 25 Anos: ${money(financial.netProfit25y)}) Tj ET`);
  ops.push(`BT /F2 10 Tf 54 ${y + 10} Td (Simulacao Pronamp (ate 100% financiado, ~8% a.a. / 8 anos): parcela est. ${money(financial.pronampMonthlyInstallment)}/mes) Tj ET`);

  // Bloco 4: Diferenciais de Engenharia AgroSol (Lean Canvas)
  y -= 30;
  ops.push('0.05 0.16 0.22 rg');
  ops.push('BT /F2 12 Tf 40 ' + y + ' Td (4. PADRAO DE ENGENHARIA E SEGURANCA AGROSOL) Tj ET');
  y -= 18;
  ops.push('0.20 0.25 0.30 rg');
  const bullets = [
    '- Conformidade rigorosa ABNT NBR 16690 (lado CC), NBR 16612 (cabos XLPE UV/LSZH) e NBR 17193:2025 (AFCI + RSD).',
    '- Emissao de ART por Engenheiro Eletricista habilitado: preserva validade de seguros rurais e libera credito.',
    '- Dossie tecnico completo para aprovacao de financiamento de ate 100% via Pronamp (Sicredi, Banco do Brasil).',
    inputs.includeSelfCleaning
      ? `- Kit Autolimpante Integrado INCLUIDO: evita ate ${money(financial.dustLossAvoidedAnnualR)}/ano de perda por poeira rural.`
      : '- Kit Autolimpante Opcional disponivel para manter geracao maxima sob poeira intensa no campo.',
    '- Monitoramento remoto da geracao pelo inversor para acompanhamento de desempenho.',
  ];

  bullets.forEach((line) => {
    ops.push(`BT /F1 9.5 Tf 44 ${y} Td (${sanitizePdfText(line)}) Tj ET`);
    y -= 16;
  });

  // Bloco 5: Nota Técnica
  y -= 14;
  ops.push('0.45 0.50 0.55 rg');
  ops.push(`BT /F1 8.5 Tf 40 ${y} Td (Nota: Estimativa preliminar baseada em Performance Ratio de ${Math.round(inputs.performanceRatio * 100)}%, Fio B Lei 14.300/2022 e custo de disponibilidade) Tj ET`);
  ops.push(`BT /F1 8.5 Tf 40 ${y - 12} Td (de ${inputs.phaseSpec.minKwh} kWh. Valores finais confirmados apos visita tecnica presencial no raio de ate 6h de Campinas-SP.) Tj ET`);

  // Rodapé
  ops.push('0.08 0.27 0.18 rg');
  ops.push('0 0 595 36 re f');
  ops.push('0.88 0.93 0.90 rg');
  ops.push('BT /F1 8.5 Tf 40 14 Td (AgroSol Engenharia Solar | Engenharia fotovoltaica aplicada ao agronegocio.) Tj ET');

  const streamContent = ops.join('\n');

  // Monta estrutura PDF 1.4 válida com xref calculado com precisão
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj) => {
    offsets.push(pdf.length);
    pdf += obj;
  });

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = sanitizePdfText(lead.name || 'cliente').replace(/\s+/g, '_').toLowerCase();
  a.href = url;
  a.download = `simulacao-agrosol-${safeName}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
