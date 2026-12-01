import {
  LOCATIONS,
  MONTHS,
  SEASONALITY_BY_REGION,
  MODULE_SPECS,
  GRID_PHASES,
  COMMERCIAL_INVERTERS_KW,
} from '../data/hspData.js';
import {
  DAYS_IN_MONTH,
  computeMonthlyPOA,
  getAzimuthLabel,
} from './solarGeometry.js';

/**
 * Seleciona a potência nominal ideal do inversor buscando FDI (oversizing) entre 115% e 130%.
 */
function selectInverter(installedKwp) {
  const targetMinKw = installedKwp / 1.30; // FDI = 130%
  const targetMaxKw = installedKwp / 1.15; // FDI = 115%
  const idealKw = installedKwp / 1.22;     // Ponto central ideal ~122%

  const inRange = COMMERCIAL_INVERTERS_KW.filter(
    (kw) => kw >= targetMinKw && kw <= targetMaxKw
  );

  let chosenKw;
  if (inRange.length > 0) {
    chosenKw = inRange.reduce((best, kw) =>
      Math.abs(kw - idealKw) < Math.abs(best - idealKw) ? kw : best
    );
  } else {
    const safeOptions = COMMERCIAL_INVERTERS_KW.filter(
      (kw) => installedKwp / kw <= 1.35
    );
    if (safeOptions.length > 0) {
      chosenKw = safeOptions[0];
    } else {
      const count75 = Math.ceil(installedKwp / (75 * 1.25));
      chosenKw = count75 * 75;
    }
  }

  const fdi = (installedKwp / chosenKw) * 100;
  return {
    nominalKw: chosenKw,
    fdiPercent: Number(fdi.toFixed(1)),
    withinIdealRange: fdi >= 115 && fdi <= 130,
  };
}

const ROOF_TYPES = {
  metalico: { id: 'metalico', label: 'Metálico / Galpão', structureKgPerMod: 2.8, thermalFactor: 0.985 },
  fibrocimento: { id: 'fibrocimento', label: 'Fibrocimento', structureKgPerMod: 3.5, thermalFactor: 0.995 },
  ceramico: { id: 'ceramico', label: 'Cerâmico', structureKgPerMod: 4.2, thermalFactor: 1.0 },
  laje_solo: { id: 'laje_solo', label: 'Laje / Solo', structureKgPerMod: 6.5, thermalFactor: 1.015 },
};

/**
 * Estima a faixa de investimento Turnkey (R$) realista para o mercado brasileiro 2026
 * incluindo Engenharia NBR 16690 / 16612 / 17193:2025, ART, Dossiê Pronamp e Kit Autolimpante opcional.
 */
function estimateInvestment(installedKwp, includeSelfCleaning, customCostPerWp = null, caDistanceM = 0) {
  let basePerWp;
  if (Number(customCostPerWp) > 0) {
    basePerWp = Number(customCostPerWp);
  } else if (installedKwp <= 4) basePerWp = 3.85;
  else if (installedKwp <= 8) basePerWp = 3.35;
  else if (installedKwp <= 15) basePerWp = 2.95;
  else if (installedKwp <= 30) basePerWp = 2.68;
  else if (installedKwp <= 60) basePerWp = 2.48;
  else basePerWp = 2.32;

  const baseCost = installedKwp * 1000 * basePerWp;
  const cleaningKitCost = includeSelfCleaning
    ? Math.round(1800 + installedKwp * 140)
    : 0;
  // Custo adicional estimado de cabeamento CA/CC + eletroduto acima de 20 m padrão
  const extraCableM = Math.max(0, Number(caDistanceM || 0) - 20);
  const cableExtraCost = extraCableM > 0 ? Math.round(extraCableM * (38 + installedKwp * 0.6)) : 0;

  const mid = Math.round((baseCost + cleaningKitCost + cableExtraCost) / 100) * 100;
  const min = Math.round((mid * 0.92) / 100) * 100;
  const max = Math.round((mid * 1.09) / 100) * 100;

  return {
    min,
    mid,
    max,
    basePerWp: Number(basePerWp.toFixed(2)),
    isCustomCost: Number(customCostPerWp) > 0,
    cleaningKitCost,
    cableExtraCost,
    pricePerWp: Number((mid / (installedKwp * 1000)).toFixed(2)),
  };
}

/**
 * Motor principal de dimensionamento fotovoltaico On-Grid de alta precisão:
 * Usa climatologia real NASA POWER (GHI + T2M) quando disponível para (lat, lon) +
 * transposição horária Liu-Jordan/Erbs para o plano inclinado do telhado (tilt, azimuth) +
 * fator térmico real por mês e dias exatos do calendário (365 dias).
 */
export function calculateSolarSystem(params) {
  const {
    inputMode = 'kwh',
    monthlyKwh = 2500,
    monthlyBill = 2455,
    tariff = 0.982,
    locationId = 'sp-campinas',
    lat = -22.9056,
    lon = -47.0608,
    locationLabel = null,
    tiltDeg = 20,
    azimuthDeg = 0,
    nasaData = null,          // { monthlyGhi[12], monthlyTempC[12], annualGhi, annualTempC, source, isLive }
    hspOverride = null,       // Ajuste manual opcional sobre o GHI horizontal
    phase = 'trifasico',
    modulePowerW = 585,
    performanceRatio = 0.80,
    includeSelfCleaning = true,
    simultaneousRatio = 0.55,
    // Novos parâmetros (Grupo A, custos editáveis, sombra e cabeamento)
    tariffGroup = 'B',        // 'B' | 'A'
    peakTariff = 1.65,
    offPeakTariff = 0.62,
    peakSharePct = 20,
    contractedDemandKw = 45,
    demandTariffKw = 32,
    customCostPerWp = null,
    shadingEnabled = false,
    shadingLossPct = 0,
    cableDistanceM = 0,
    roofType = 'metalico',
  } = params;

  const location = LOCATIONS.find((l) => l.id === locationId) || LOCATIONS[0];
  const safeLat = Number.isFinite(Number(lat)) ? Number(lat) : location.lat;
  const safeLon = Number.isFinite(Number(lon)) ? Number(lon) : location.lon;
  const isGroupA = tariffGroup === 'A';
  const safePeakShare = Math.min(60, Math.max(5, Number(peakSharePct) || 20)) / 100;
  const safePeakTariff = Math.max(0.40, Number(peakTariff) || 1.65);
  const safeOffPeakTariff = Math.max(0.25, Number(offPeakTariff) || 0.62);
  const safeDemandKw = Math.max(0, Number(contractedDemandKw) || 0);
  const safeDemandTariff = Math.max(0, Number(demandTariffKw) || 0);
  const blendedGroupATariff = safePeakShare * safePeakTariff + (1 - safePeakShare) * safeOffPeakTariff;
  const safeTariff = isGroupA ? blendedGroupATariff : Math.max(0.30, Number(tariff) || 0.982);

  const roofTypeSpec = ROOF_TYPES[roofType] || ROOF_TYPES.metalico;
  const safeShadingPct = shadingEnabled ? Math.min(35, Math.max(0, Number(shadingLossPct) || 0)) : 0;
  const measuredCableM = Math.max(0, Number(cableDistanceM) || 0);
  const basePr = Math.min(0.92, Math.max(0.60, Number(performanceRatio) || 0.80));
  const preliminaryCableLossPct = measuredCableM > 20 ? Math.min(3.5, (measuredCableM - 20) * 0.02) : 0.8;
  const pr = Math.max(
    0.50,
    basePr * roofTypeSpec.thermalFactor * (1 - safeShadingPct / 100) * (1 - preliminaryCableLossPct / 100)
  );
  const phaseSpec = GRID_PHASES[phase] || GRID_PHASES.trifasico;
  const safePowerW = Math.min(900, Math.max(250, Math.round(Number(modulePowerW) || 585)));
  const moduleSpec = MODULE_SPECS[safePowerW] || {
    powerW: safePowerW,
    areaM2: Number((safePowerW / 226.7).toFixed(2)),
    weightKg: Number((safePowerW * 0.0496).toFixed(1)),
    label: `${safePowerW} Wp (Potência informada)`,
  };

  // 1. Perfil mensal de GHI horizontal (kWh/m²/dia) e Temperatura Ambiente (°C)
  let baseMonthlyGhi;
  let monthlyTempC;
  let dataSource;
  let isLiveNasa = false;

  if (nasaData && Array.isArray(nasaData.monthlyGhi) && nasaData.monthlyGhi.length === 12) {
    baseMonthlyGhi = [...nasaData.monthlyGhi];
    monthlyTempC = nasaData.monthlyTempC;
    dataSource = nasaData.source || 'NASA POWER (Climatologia Real 20 anos)';
    isLiveNasa = true;
  } else {
    const seasonality = SEASONALITY_BY_REGION[location.region] || SEASONALITY_BY_REGION.Sudeste;
    baseMonthlyGhi = seasonality.map((f) => Number((location.hsp * f).toFixed(3)));
    monthlyTempC = [24, 24.5, 23.5, 21.5, 19, 17.5, 17.5, 19.5, 21.5, 22.5, 23, 23.5];
    dataSource = 'Atlas Solar INPE/CRESESB (Fallback Regional)';
  }

  // Se o engenheiro ajustou manualmente o GHI/HSP, escala a curva mensal proporcionalmente
  const rawAnnualGhi = baseMonthlyGhi.reduce((s, v) => s + v, 0) / 12;
  const targetGhi = Number(hspOverride) > 0 ? Number(hspOverride) : rawAnnualGhi;
  const ghiScale = targetGhi / rawAnnualGhi;
  const monthlyGhi = baseMonthlyGhi.map((v) => Number((v * ghiScale).toFixed(3)));

  // 2. Transposição para o Plano Inclinado do Telhado (POA) + Fator Térmico Real (NOCT)
  const poaModel = computeMonthlyPOA({
    lat: safeLat,
    monthlyGhi,
    monthlyTempC,
    tiltDeg,
    azimuthCompassDeg: azimuthDeg,
  });

  // PR mensal efetivo combinando o PR de engenharia configurado com a variação térmica real (ref. 0.92)
  const monthlyEffectivePr = poaModel.monthlyThermalFactor.map((tf) =>
    Math.min(0.93, Math.max(0.55, pr * (tf / 0.92)))
  );

  // Produtividade específica mensal (kWh/kWp/mês) exata por calendário (28/30/31 dias)
  const monthlySpecificYield = poaModel.monthlyPoa.map(
    (poa, idx) => poa * DAYS_IN_MONTH[idx] * monthlyEffectivePr[idx]
  );
  const annualSpecificYield = monthlySpecificYield.reduce((s, v) => s + v, 0); // kWh/kWp/ano
  const avgMonthlySpecificYield = annualSpecificYield / 12;

  // 3. Consumo efetivo mensal em kWh
  let effectiveMonthlyKwh;
  if (inputMode === 'bill') {
    effectiveMonthlyKwh = Math.max(80, Math.round((Number(monthlyBill) || 500) / safeTariff));
  } else {
    effectiveMonthlyKwh = Math.max(80, Math.round(Number(monthlyKwh) || 500));
  }

  const currentMonthlyBill = effectiveMonthlyKwh * safeTariff;

  // 4. Desconto do Custo de Disponibilidade (Grupo B) ou Demanda Contratada (Grupo A)
  const availabilityKwh = isGroupA ? 0 : phaseSpec.minKwh;
  const demandFixedCost = isGroupA ? safeDemandKw * safeDemandTariff : 0;
  const availabilityCost = isGroupA ? demandFixedCost : availabilityKwh * safeTariff;
  const compensableKwh = Math.max(50, effectiveMonthlyKwh - availabilityKwh);

  // 5. Dimensionamento de Potência (kWp) e Quantidade Exata de Módulos (arredondada para cima)
  const requiredKwp = compensableKwh / avgMonthlySpecificYield;
  const moduleCount = Math.max(2, Math.ceil((requiredKwp * 1000) / moduleSpec.powerW));
  const installedKwp = Number(((moduleCount * moduleSpec.powerW) / 1000).toFixed(2));

  // 6. Área de Telhado (m²), Peso Real por Tipo de Estrutura (kg) e Estimativa de Cabeamento CC/CA (NBR 16690)
  const netPanelAreaM2 = Number((moduleCount * moduleSpec.areaM2).toFixed(1));
  const roofAreaM2 = Number((netPanelAreaM2 * 1.15).toFixed(1));
  const totalWeightKg = Math.round(moduleCount * (moduleSpec.weightKg + roofTypeSpec.structureKgPerMod));
  const weightPerM2 = Number((totalWeightKg / netPanelAreaM2).toFixed(1));

  // Estimativa técnica de cabeamento CC (6mm² XLPE) e CA (Inversor -> QDC/Padrão) baseada na geometria do arranjo
  const numStrings = Math.max(1, Math.ceil(moduleCount / 14));
  const avgStringOneWayM = Math.round(0.65 * Math.sqrt(roofAreaM2) + 12);
  const totalCcCableM = Math.round(numStrings * avgStringOneWayM * 2 * 1.15); // Positivo + negativo + 15% folga
  const isManualCable = measuredCableM > 0;
  const caCableRunM = isManualCable ? measuredCableM : Math.round(0.35 * Math.sqrt(roofAreaM2) + 10);
  const cableSectionMm2 = avgStringOneWayM > 45 ? 10 : 6;
  const ccVoltageDropPct = Number((((2 * 0.0172 * avgStringOneWayM * 13.5) / (cableSectionMm2 * 540)) * 100).toFixed(2));
  const cabling = {
    numStrings,
    avgStringOneWayM,
    totalCcCableM,
    caCableRunM,
    cableSectionMm2,
    ccVoltageDropPct,
    isMeasuredOnMap: isManualCable,
    nbr16690Ok: ccVoltageDropPct <= 3.0,
  };

  // 7. Seleção do Inversor (FDI entre 115% e 130%)
  const inverter = selectInverter(installedKwp);

  // 8. Geração Mensal Real (Jan-Dez) usando POA + T2M + dias exatos de cada mês
  const monthlyData = MONTHS.map((month, idx) => {
    const generation = Math.round(installedKwp * monthlySpecificYield[idx]);
    return {
      month,
      consumption: effectiveMonthlyKwh,
      generation,
      ghi: monthlyGhi[idx],
      poa: Number(poaModel.monthlyPoa[idx].toFixed(2)),
      tempC: Number((monthlyTempC[idx] || 22).toFixed(1)),
    };
  });

  const annualGeneration = monthlyData.reduce((s, d) => s + d.generation, 0);
  const monthlyGenerationAvg = Math.round(annualGeneration / 12);

  // 9. Economia Mensal & Anual (Grupo B: Fio B | Grupo A: Ponta/Fora-Ponta + Demanda fixa)
  const usableGeneration = Math.min(monthlyGenerationAvg, compensableKwh);
  const injectedKwh = usableGeneration * (1 - simultaneousRatio);
  const fioBMonthlyCost = isGroupA
    ? injectedKwh * safeOffPeakTariff * 0.22 * 0.60
    : injectedKwh * safeTariff * 0.28 * 0.60;

  const energyBillBase = currentMonthlyBill + demandFixedCost;
  const monthlySavings = Math.max(0, usableGeneration * safeTariff - fioBMonthlyCost);
  const newEstimatedBill = Math.max(availabilityCost, energyBillBase - monthlySavings);
  const annualSavings = monthlySavings * 12;
  const savingsPercent = Math.min(95, Math.round((monthlySavings / Math.max(1, energyBillBase)) * 100));

  // 10. Investimento Turnkey Estimado e Financiamento Pronamp (8% a.a., 8 anos / 96 meses)
  const investment = estimateInvestment(installedKwp, includeSelfCleaning, customCostPerWp, caCableRunM);
  const annualRate = 0.08;
  const monthlyRate = annualRate / 12;
  const nMonths = 96;
  const pronampMonthlyInstallment = Math.round(
    (investment.mid * (monthlyRate * Math.pow(1 + monthlyRate, nMonths))) /
      (Math.pow(1 + monthlyRate, nMonths) - 1)
  );

  // 11. Projeção Financeira de 25 Anos (Inflação energética 6.5%/ano, degradação 0.55%/ano)
  const tariffInflation = 0.065;
  const annualDegradation = 0.0055;
  let cumulativeNet = -investment.mid;
  let paybackYearExact = null;
  let totalGrossSavings25y = 0;

  const projection25Years = [
    {
      year: 0,
      cumulativeNet: Math.round(cumulativeNet),
      annualSavings: 0,
    },
  ];

  for (let year = 1; year <= 25; year++) {
    const degradationFactor = Math.pow(1 - annualDegradation, year - 1);
    const inflationFactor = Math.pow(1 + tariffInflation, year - 1);
    const soilingFactor = includeSelfCleaning ? 1.0 : 0.93;
    const yearSavings = annualSavings * degradationFactor * inflationFactor * soilingFactor;

    const prevNet = cumulativeNet;
    cumulativeNet += yearSavings;
    totalGrossSavings25y += yearSavings;

    if (paybackYearExact === null && cumulativeNet >= 0) {
      const fraction = Math.abs(prevNet) / yearSavings;
      paybackYearExact = (year - 1) + fraction;
    }

    projection25Years.push({
      year,
      cumulativeNet: Math.round(cumulativeNet),
      annualSavings: Math.round(yearSavings),
    });
  }

  const paybackTotalMonths = paybackYearExact ? Math.round(paybackYearExact * 12) : 300;
  const paybackYears = Math.floor(paybackTotalMonths / 12);
  const paybackRemMonths = paybackTotalMonths % 12;
  const yearWord = paybackYears === 1 ? 'ano' : 'anos';
  const monthWord = paybackRemMonths === 1 ? 'mês' : 'meses';
  const paybackFormatted =
    paybackYears > 0 && paybackRemMonths > 0
      ? `${paybackYears} ${yearWord} e ${paybackRemMonths} ${monthWord}`
      : paybackYears > 0
      ? `${paybackYears} ${yearWord}`
      : `${paybackRemMonths} ${monthWord}`;

  const co2AvoidedTons25y = Number(((annualGeneration * 25 * 0.085) / 1000).toFixed(1));
  const dustLossAvoidedAnnualR = Math.round(annualSavings * 0.12);

  return {
    inputs: {
      inputMode,
      effectiveMonthlyKwh,
      currentMonthlyBill,
      tariff: safeTariff,
      location: {
        ...location,
        label: locationLabel || location.label,
      },
      lat: safeLat,
      lon: safeLon,
      tiltDeg: Number(tiltDeg),
      azimuthDeg: Number(azimuthDeg),
      azimuthLabel: getAzimuthLabel(azimuthDeg),
      hsp: Number(poaModel.annualGhi.toFixed(2)),
      phaseSpec,
      moduleSpec,
      performanceRatio: pr,
      basePr,
      includeSelfCleaning,
      simultaneousRatio,
      tariffGroup,
      peakTariff: safePeakTariff,
      offPeakTariff: safeOffPeakTariff,
      peakSharePct: Math.round(safePeakShare * 100),
      contractedDemandKw: safeDemandKw,
      demandTariffKw: safeDemandTariff,
      shadingEnabled: Boolean(shadingEnabled),
      shadingLossPct: safeShadingPct,
      cableDistanceM: caCableRunM,
      cableLossPct: Number(ccVoltageDropPct.toFixed(2)),
      roofTypeSpec,
    },
    solarGeo: {
      dataSource,
      isLiveNasa,
      annualGhi: poaModel.annualGhi,
      annualPoa: poaModel.annualPoa,
      transpositionGainPct: poaModel.transpositionGainPct,
      avgTempC: Number((monthlyTempC.reduce((s, v) => s + v, 0) / 12).toFixed(1)),
      avgThermalLossPct: poaModel.avgThermalLossPct,
      annualSpecificYield: Math.round(annualSpecificYield),
      avgEffectivePrPct: Number(
        ((monthlyEffectivePr.reduce((s, v) => s + v, 0) / 12) * 100).toFixed(1)
      ),
    },
    sizing: {
      requiredKwp: Number(requiredKwp.toFixed(2)),
      moduleCount,
      installedKwp,
      netPanelAreaM2,
      roofAreaM2,
      totalWeightKg,
      weightPerM2,
      inverter,
      cabling,
      roofTypeSpec,
    },
    generation: {
      monthlyGenerationAvg,
      annualGeneration,
      monthlyData,
    },
    financial: {
      availabilityKwh,
      availabilityCost,
      fioBMonthlyCost: Math.round(fioBMonthlyCost),
      monthlySavings: Math.round(monthlySavings),
      annualSavings: Math.round(annualSavings),
      newEstimatedBill: Math.round(newEstimatedBill),
      savingsPercent,
      investment,
      pronampMonthlyInstallment,
      paybackTotalMonths,
      paybackYears,
      paybackRemMonths,
      paybackFormatted,
      projection25Years,
      totalGrossSavings25y: Math.round(totalGrossSavings25y),
      netProfit25y: Math.round(cumulativeNet),
      dustLossAvoidedAnnualR,
      co2AvoidedTons25y,
    },
  };
}
