import Decimal from 'decimal.js';
import { APP_CONFIG } from './config.js';
import { DEFAULT_RULE_BUNDLE } from './defaultRules.js';
import { formatNotice } from './legalTexts.js';
import {
  BuyerCreditSummary,
  ConfidenceLevel,
  DifalMethod,
  OriginLabel,
  ResultStatus,
  SimulationInput,
  SimulationItemInput,
  SimulationItemResult,
  SimulationResult,
  TaxRuleRecord,
  TaxRuleVersionBundle,
} from './types.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export function roundN(value: Decimal, decimals: number): Decimal {
  return value.toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
}

export function round2(value: Decimal): number {
  return roundN(value, 2).toNumber();
}

export function formatBRL(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return 'A confirmar';
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatPct(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${value.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}%`;
}

function findRule(
  bundle: TaxRuleVersionBundle,
  group: TaxRuleRecord['ruleGroup'],
  uf = 'BR',
  ncm = '*'
): TaxRuleRecord | undefined {
  const candidates = bundle.rules.filter((r) => r.ruleGroup === group);
  return (
    candidates.find((r) => r.scopeUf === uf && r.scopeNcm === ncm) ||
    candidates.find((r) => r.scopeUf === uf && r.scopeNcm === '*') ||
    candidates.find((r) => r.scopeUf === 'BR' && r.scopeNcm === ncm) ||
    candidates.find((r) => r.scopeUf === 'BR' && r.scopeNcm === '*') ||
    candidates[0]
  );
}

export function resolveEffectiveIcmsRate(item: SimulationItemInput): {
  rate: Decimal | null;
  origin: OriginLabel;
  methodUsed: string;
} {
  if (item.icmsEffectiveRate !== undefined && item.icmsEffectiveRate !== null) {
    return {
      rate: new Decimal(item.icmsEffectiveRate),
      origin: item.origins.icmsEffectiveRate || 'Informado por você',
      methodUsed: 'Alíquota efetiva informada',
    };
  }
  if (
    item.icmsValue !== undefined &&
    item.icmsValue !== null &&
    item.icmsBase !== undefined &&
    item.icmsBase !== null &&
    item.icmsBase > 0
  ) {
    const rate = new Decimal(item.icmsValue).div(item.icmsBase).times(100);
    return {
      rate,
      origin: 'Calculado pelo sistema',
      methodUsed: 'Valor do ICMS ÷ Base do ICMS × 100',
    };
  }
  if (
    item.icmsNominalRate !== undefined &&
    item.icmsNominalRate !== null &&
    item.icmsDeferralRate !== undefined &&
    item.icmsDeferralRate !== null
  ) {
    const factor = new Decimal(1).minus(new Decimal(item.icmsDeferralRate).div(100));
    const rate = new Decimal(item.icmsNominalRate).times(factor);
    return {
      rate,
      origin: 'Calculado pelo sistema',
      methodUsed: 'Alíquota nominal × (1 − % de diferimento)',
    };
  }
  if (item.icmsNominalRate !== undefined && item.icmsNominalRate !== null) {
    return {
      rate: new Decimal(item.icmsNominalRate),
      origin: item.origins.icmsNominalRate || 'Informado por você',
      methodUsed: 'Alíquota nominal',
    };
  }
  return {
    rate: null,
    origin: 'Não localizado',
    methodUsed: 'Não localizado',
  };
}

function getDifalFactors(
  method: DifalMethod,
  icmsEffectiveDec: Decimal,
  destInternalPct: Decimal,
  interPct: Decimal,
  fcpPct: Decimal
): { dRate: Decimal; fRate: Decimal; valid: boolean } {
  const destDec = destInternalPct.div(100);
  const interDec = interPct.div(100);
  const fcpDec = fcpPct.div(100);

  if (method === 'simples') {
    const dRate = Decimal.max(0, destDec.minus(interDec));
    return { dRate, fRate: fcpDec, valid: true };
  }

  // Base dupla ("por dentro" - LC 190/2022)
  const denom = new Decimal(1).minus(destDec).minus(fcpDec);
  if (denom.lte(0)) {
    return { dRate: new Decimal(0), fRate: new Decimal(0), valid: false };
  }
  const baseFactor = new Decimal(1).minus(icmsEffectiveDec).div(denom);
  const dRate = Decimal.max(0, baseFactor.times(destDec).minus(icmsEffectiveDec));
  const fRate = baseFactor.times(fcpDec);
  return { dRate, fRate, valid: true };
}

export function evaluateBuyerCreditComparison(params: {
  buyerRegime: SimulationInput['buyerRegime'];
  purchasePurpose: SimulationInput['purchasePurpose'];
  complete: boolean;
  total2026: number | null;
  total2027: number;
  credits2026Total: number | null;
  credits2027Total: number | null;
}): {
  netCostAfterCredits2026: number | null;
  netCostAfterCredits2027: number | null;
  commercialMessage: string;
  comparisonOutcome: BuyerCreditSummary['comparisonOutcome'];
} {
  const { buyerRegime, purchasePurpose, complete, total2026, total2027, credits2026Total, credits2027Total } = params;

  if (!complete || total2026 === null || credits2026Total === null || credits2027Total === null) {
    return {
      netCostAfterCredits2026: null,
      netCostAfterCredits2027: null,
      commercialMessage:
        'Créditos do comprador a confirmar. O custo após créditos será apresentado após completar as informações necessárias.',
      comparisonOutcome: 'incompleto',
    };
  }

  const c2026 = new Decimal(total2026).minus(credits2026Total);
  const c2027 = new Decimal(total2027).minus(credits2027Total);
  const cost2026 = round2(c2026);
  const cost2027 = round2(c2027);
  const diff = c2027.minus(c2026);
  const absDiff = diff.abs();

  if (buyerRegime === 'Consumidor Final' || purchasePurpose === 'Uso e consumo') {
    if (absDiff.lte(new Decimal('0.01'))) {
      return {
        netCostAfterCredits2026: cost2026,
        netCostAfterCredits2027: cost2027,
        commercialMessage:
          total2027 > total2026
            ? 'O valor inicial da compra é maior, mas o custo estimado após créditos permanece equivalente ao cenário de 2026.'
            : 'O custo estimado após créditos permanece equivalente ao cenário de 2026.',
        comparisonOutcome: 'equivalente',
      };
    }
  }

  if (absDiff.lte(new Decimal('0.01'))) {
    return {
      netCostAfterCredits2026: cost2026,
      netCostAfterCredits2027: cost2027,
      commercialMessage:
        'O valor inicial da compra é maior, mas o custo estimado após créditos permanece equivalente ao cenário de 2026.',
      comparisonOutcome: 'equivalente',
    };
  }

  if (diff.lt(0)) {
    const pct = c2026.gt(0) ? absDiff.div(c2026).times(100) : new Decimal(0);
    return {
      netCostAfterCredits2026: cost2026,
      netCostAfterCredits2027: cost2027,
      commercialMessage: `O valor inicial da compra é maior, mas o custo estimado após créditos é ${formatBRL(round2(absDiff))} menor (${formatPct(round2(pct))}) em relação ao cenário de 2026.`,
      comparisonOutcome: 'cai',
    };
  }

  // diff > 0 (custo sobe)
  const pct = c2026.gt(0) ? diff.div(c2026).times(100) : new Decimal(0);
  return {
    netCostAfterCredits2026: cost2026,
    netCostAfterCredits2027: cost2027,
    commercialMessage: `Os créditos estimados reduzem o custo de ${formatBRL(total2027)} para ${formatBRL(cost2027)}. A diferença estimada em relação a 2026 é de ${formatBRL(round2(diff))} (${formatPct(round2(pct))}).`,
    comparisonOutcome: 'sobe',
  };
}

function checkUnsupportedOperation(input: SimulationInput, item: SimulationItemInput): {
  unsupported: boolean;
  reason?: string;
  nextStep?: string;
} {
  if (input.sellerRegime === 'Simples Nacional' || (item.csosn && item.csosn.trim() !== '')) {
    return {
      unsupported: true,
      reason: 'Simples Nacional (CSOSN)',
      nextStep: 'Esta versão atende apenas o Regime Normal (Lucro Real e Lucro Presumido). Consulte seu contador para avaliação específica.',
    };
  }
  if (item.isServiceIss || item.cfop === '5933' || item.cfop === '6933') {
    return {
      unsupported: true,
      reason: 'Serviços e ISSQN',
      nextStep: 'Separe os itens de serviço e faça o enquadramento de ISSQN com sua contabilidade.',
    };
  }
  if (item.hasIcmsSt || ['10', '30', '60', '70'].includes(item.cst)) {
    return {
      unsupported: true,
      reason: 'Substituição Tributária (ICMS-ST)',
      nextStep: 'Itens sujeitos a ICMS-ST exigem parametrização estadual própria antes da conversão.',
    };
  }
  if (item.isMonofasico) {
    return {
      unsupported: true,
      reason: 'Regime monofásico de PIS/Cofins',
      nextStep: 'Valide a tributação monofásica do NCM com seu responsável fiscal.',
    };
  }
  if (item.hasUnsupportedBenefit) {
    return {
      unsupported: true,
      reason: 'Benefício fiscal ou redução de base não parametrizado',
      nextStep: 'Informe os parâmetros confirmados ou valide o benefício estadual com seu contador.',
    };
  }
  if (item.isExport || (item.cfop && item.cfop.startsWith('7'))) {
    return {
      unsupported: true,
      reason: 'Operação de exportação',
      nextStep: 'Operações de exportação possuem imunidade/desoneração específica e não são convertidas nesta versão.',
    };
  }
  return { unsupported: false };
}

export function calculateSimulation(
  input: SimulationInput,
  ruleBundle: TaxRuleVersionBundle = DEFAULT_RULE_BUNDLE
): SimulationResult {
  const cbsRule = findRule(ruleBundle, 'CBS');
  const ibsRule = findRule(ruleBundle, 'IBS');
  const icmsBaseRule = findRule(ruleBundle, 'ICMS_BASE_UF', input.buyerUf || 'BR');
  const difalRule = input.buyerUf ? findRule(ruleBundle, 'DIFAL_UF', input.buyerUf) : undefined;
  const creditRule = findRule(ruleBundle, 'CREDITO');

  const globalAlerts: string[] = [];
  if (input.isPurchaseDocument) {
    globalAlerts.push(
      'Documento identificado como COMPRA (emitente é o próprio comprador). A tributação do fornecedor não foi convertida em tributação de venda.'
    );
  }
  if (input.isInterstate && input.sellerUf && input.buyerUf && input.sellerUf === input.buyerUf) {
    globalAlerts.push(
      `UF de origem (${input.sellerUf}) igual à UF de destino (${input.buyerUf}) em operação marcada como interestadual.`
    );
  }
  if (ruleBundle.isSuspended) {
    globalAlerts.push('Uma ou mais regras desta versão estão suspensas para revisão fiscal. Novos cálculos estão bloqueados.');
  }

  // Check rule expiration or unreviewed status
  const nowIso = new Date().toISOString().slice(0, 10);
  const expiredOrUnreviewed = ruleBundle.rules.some(
    (r) => (r.validTo && r.validTo < nowIso) || !r.reviewedAt
  );
  if (expiredOrUnreviewed) {
    globalAlerts.push(
      'Tabela de regras contém parâmetros provisórios ou sem conferência fiscal recente. Valide as premissas antes de faturar.'
    );
  }

  const itemResults: SimulationItemResult[] = [];
  let exactGrandTotal2027 = new Decimal(0);
  let sumRoundedItemTotal2027 = new Decimal(0);
  let exactGrandVProd2026 = new Decimal(0);
  let exactGrandTotal2026 = new Decimal(0);
  let exactGrandNet2026 = new Decimal(0);
  let exactGrandVProd2027 = new Decimal(0);
  let sumIcms2026 = new Decimal(0);
  let sumPis2026 = new Decimal(0);
  let sumCofins2026 = new Decimal(0);
  let sumIpi2026 = new Decimal(0);
  let sumDifalFcp2026 = new Decimal(0);
  let sumIcms2027 = new Decimal(0);
  let sumCbs2027 = new Decimal(0);
  let sumIbs2027 = new Decimal(0);
  let sumIpi2027 = new Decimal(0);
  let sumDifalFcp2027 = new Decimal(0);

  for (const item of input.items) {
    const priceDecimals = Math.min(4, Math.max(2, item.priceDecimals ?? 2));
    const pendingFields: SimulationItemResult['pendingFields'] = [];
    const alerts: string[] = [];
    const premisesUsed: SimulationItemResult['premisesUsed'] = [];

    // 1. Check unsupported operations (Section 8.9)
    const unsupportedCheck = checkUnsupportedOperation(input, item);
    if (unsupportedCheck.unsupported) {
      itemResults.push({
        id: item.id,
        code: item.code,
        description: item.description,
        ncm: item.ncm,
        cfop: item.cfop,
        cst: item.cst,
        unit: item.unit,
        quantity: item.quantity,
        priceDecimals,
        confidential: Boolean(item.confidential),
        status: 'Regra ainda não suportada',
        unsupportedReason: unsupportedCheck.reason,
        unsupportedNextStep: unsupportedCheck.nextStep,
        pendingFields: [],
        unitPrice2026: item.unitPrice2026,
        vProd2026: round2(new Decimal(item.unitPrice2026).times(item.quantity)),
        icmsEffectiveRate: 0,
        icmsEffectiveDisplay: '—',
        icms2026: 0,
        basePisCofins2026: 0,
        pisRate: 0,
        pis2026: 0,
        cofinsRate: 0,
        cofins2026: 0,
        netValue2026Exact: '0',
        netValue2026: 0,
        ipi2026Rate: 0,
        ipi2026: 0,
        difal2026: 0,
        fcp2026: 0,
        difalInformativoDest2026: 0,
        total2026: 0,
        cbsRate: 0,
        ibsRate: 0,
        cbs2027: 0,
        ibs2027: 0,
        cbsIbsInIcmsBase: true,
        baseIcms2027: 0,
        icms2027: 0,
        vProd2027Exact: '0',
        vProd2027: 0,
        recommendedUnitPrice2027: 0,
        ipi2027Rate: 0,
        ipi2027: 0,
        difal2027: 0,
        fcp2027: 0,
        difalInformativoDest2027: 0,
        total2027: 0,
        alternativeNoCbsIbsInIcmsBaseTotal2027: 0,
        alternativeDiffReais: 0,
        recomposedNet2027: 0,
        recompositionDiff: 0,
        recompositionValid: false,
        priceDiffReais: 0,
        priceDiffPct: 0,
        premisesUsed: [],
        alerts: [
          formatNotice('AV-15', {
            particularidade: unsupportedCheck.reason || 'esta operação',
            instrução: unsupportedCheck.nextStep || 'Consulte seu contador.',
          }),
        ],
        origins: item.origins,
        conflicts: item.conflicts || [],
      });
      continue;
    }

    // 2. Check suspended rules (Section 15.5 & T19)
    const itemSuspendedRule = [cbsRule, ibsRule, icmsBaseRule, difalRule].find(
      (r) => r && r.status === 'Suspensa — em revisão'
    );
    if (ruleBundle.isSuspended || itemSuspendedRule) {
      pendingFields.push({
        field: 'rule_suspended',
        label: `Regra suspensa: ${itemSuspendedRule?.name || 'Tabela de regras'}`,
        reason: 'Regra marcada como "Suspensa — em revisão". Geração de proposta bloqueada até nova publicação.',
      });
    }

    // 3. Purchase document block (Section 4.5)
    if (input.isPurchaseDocument) {
      pendingFields.push({
        field: 'purchase_doc',
        label: 'Nota de compra do fornecedor',
        reason: 'Tributação de compra não pode ser usada como tributação de venda. Vincule uma nota de venda ou perfil fiscal conferido.',
      });
    }

    // 4. Validate base/quantity/price
    if (item.unitPrice2026 < 0 || item.quantity <= 0) {
      pendingFields.push({
        field: 'unitPrice2026',
        label: 'Preço unitário ou quantidade inválida',
        reason: 'Base negativa ou quantidade menor/igual a zero bloqueada sem confirmação explícita.',
      });
    }

    // 5. ICMS effective resolution (Section 8.3)
    const icmsResolved = resolveEffectiveIcmsRate(item);
    if (!icmsResolved.rate) {
      pendingFields.push({
        field: 'icmsEffectiveRate',
        label: 'Alíquota efetiva de ICMS',
        reason: formatNotice('AV-05', { informação: 'a alíquota de ICMS' }),
      });
    } else if (icmsResolved.rate.lt(0) || icmsResolved.rate.gte(100)) {
      pendingFields.push({
        field: 'icmsEffectiveRate',
        label: 'Alíquota de ICMS fora de 0%–100%',
        reason: 'Percentual de ICMS deve estar entre 0% e menor que 100%.',
      });
    }

    // 6. PIS & Cofins resolution (Section 8.4 & T06)
    let pisRateNum = item.pisRate ?? null;
    let cofinsRateNum = item.cofinsRate ?? null;
    let pisOrigin: OriginLabel = item.origins.pisRate || 'Não localizado';
    let cofinsOrigin: OriginLabel = item.origins.cofinsRate || 'Não localizado';
    let pisCofinsSuggested = false;

    if (pisRateNum === null || cofinsRateNum === null) {
      if (input.sellerRegime === 'Lucro Presumido') {
        pisRateNum = pisRateNum ?? 0.65;
        cofinsRateNum = cofinsRateNum ?? 3.0;
        pisOrigin = item.pisRate != null ? pisOrigin : 'Valor sugerido';
        cofinsOrigin = item.cofinsRate != null ? cofinsOrigin : 'Valor sugerido';
        pisCofinsSuggested = true;
      } else if (input.sellerRegime === 'Lucro Real') {
        pisRateNum = pisRateNum ?? 1.65;
        cofinsRateNum = cofinsRateNum ?? 7.6;
        pisOrigin = item.pisRate != null ? pisOrigin : 'Valor sugerido';
        cofinsOrigin = item.cofinsRate != null ? cofinsOrigin : 'Valor sugerido';
        pisCofinsSuggested = true;
      } else {
        pendingFields.push({
          field: 'pisCofins',
          label: 'PIS / Cofins e regime tributário (Lucro Real ou Presumido)',
          reason: formatNotice('AV-05', { informação: 'PIS e Cofins (nem o regime da empresa)' }),
        });
      }
    }

    if (pisCofinsSuggested) {
      alerts.push(
        `${formatNotice('AV-06')} Confira se o produto tem alíquota zero, regime monofásico, substituição tributária ou benefício.`
      );
      premisesUsed.push({
        key: 'pis_cofins',
        label: `PIS ${formatPct(pisRateNum)} / Cofins ${formatPct(cofinsRateNum)} (${input.sellerRegime})`,
        valueDisplay: `${formatPct(pisRateNum)} / ${formatPct(cofinsRateNum)}`,
        status: 'Sugerido',
        source: 'Regime informado pelo usuário (sugestão editável)',
      });
    }

    if (
      (pisRateNum !== null && (pisRateNum < 0 || pisRateNum > 100)) ||
      (cofinsRateNum !== null && (cofinsRateNum < 0 || cofinsRateNum > 100))
    ) {
      pendingFields.push({
        field: 'pisCofins',
        label: 'Alíquota PIS/Cofins fora do intervalo 0%–100%',
        reason: 'Percentuais devem estar entre 0% e 100%.',
      });
    }

    // 7. IPI 2026 & 2027 (Section 8.6)
    const ipi2026RateNum = item.ipi2026Rate ?? 0;
    let ipi2027RateNum = ipi2026RateNum;
    if (item.ipi2027Mode === 'zero') {
      ipi2027RateNum = 0;
    } else if (item.ipi2027Mode === 'manual') {
      if (item.ipi2027ManualRate === undefined || item.ipi2027ManualRate === null) {
        pendingFields.push({
          field: 'ipi2027ManualRate',
          label: 'Alíquota manual de IPI para 2027',
          reason: 'Modo manual de IPI 2027 selecionado sem informar alíquota.',
        });
      } else {
        ipi2027RateNum = item.ipi2027ManualRate;
      }
    }

    const ipiConfirmed = Boolean(item.confirmedFields?.ipi2027);
    if (!ipiConfirmed) {
      premisesUsed.push({
        key: 'ipi2027',
        label: 'IPI 2027',
        valueDisplay:
          item.ipi2027Mode === 'zero'
            ? '0,00% (zerado pelo usuário)'
            : item.ipi2027Mode === 'manual'
              ? `${formatPct(ipi2027RateNum)} (manual)`
              : `${formatPct(ipi2027RateNum)} (mantido de 2026)`,
        status: 'Provisório',
        source: 'Premissa de janeiro editável por item',
      });
    }

    // 8. CBS / IBS & CBS/IBS in ICMS base (Section 8.6 & 9.1)
    const cbsRateNum =
      item.origins?.cbsRate === 'Informado por você' && item.cbsRate != null
        ? item.cbsRate
        : (cbsRule?.valueNumeric ?? item.cbsRate ?? 11.2);
    const ibsRateNum =
      item.origins?.ibsRate === 'Informado por você' && item.ibsRate != null
        ? item.ibsRate
        : (ibsRule?.valueNumeric ?? item.ibsRate ?? 0.1);
    const cbsIbsInIcmsBase =
      item.origins?.cbsIbsInIcmsBase === 'Informado por você' && item.cbsIbsInIcmsBase !== undefined
        ? item.cbsIbsInIcmsBase
        : (icmsBaseRule?.valueBoolean ?? item.cbsIbsInIcmsBase ?? true);

    const cbsConfirmed = Boolean(item.confirmedFields?.cbsRate) && cbsRule?.status === 'Conferido';
    premisesUsed.push({
      key: 'cbs_ibs',
      label: 'CBS e IBS de referência 2027',
      valueDisplay: `CBS ${formatPct(cbsRateNum)} / IBS ${formatPct(ibsRateNum)}`,
      status: cbsConfirmed ? 'Confirmado' : 'Provisório',
      source: cbsRule?.officialSourceLabel || 'Parâmetro de referência matemática',
      confirmedBy: item.confirmedFields?.cbsRate?.by,
      confirmedAt: item.confirmedFields?.cbsRate?.at,
    });

    const icmsBaseConfirmed =
      Boolean(item.confirmedFields?.cbsIbsInIcmsBase) && icmsBaseRule?.status === 'Conferido';
    premisesUsed.push({
      key: 'cbs_ibs_base_icms',
      label: 'CBS e IBS na base do ICMS (2027)',
      valueDisplay: cbsIbsInIcmsBase ? 'SIM (premissa conservadora)' : 'NÃO',
      status: icmsBaseConfirmed ? 'Confirmado' : 'Provisório',
      source: icmsBaseRule?.officialSourceLabel || 'Premissa por UF',
      confirmedBy: item.confirmedFields?.cbsIbsInIcmsBase?.by,
      confirmedAt: item.confirmedFields?.cbsIbsInIcmsBase?.at,
    });

    // 9. DIFAL check (Section 8.7)
    if (item.difalResponsible === 'vendedor' && !input.buyerUf && !item.difalDestInternalRate) {
      alerts.push('DIFAL informado sem UF de destino identificada.');
      pendingFields.push({
        field: 'buyerUf',
        label: 'UF de destino para cálculo de DIFAL',
        reason: formatNotice('AV-05', { informação: 'a UF de destino para o DIFAL' }),
      });
    }

    // Check conflicts
    if (item.conflicts && item.conflicts.length > 0) {
      for (const c of item.conflicts) {
        alerts.push(`Conflito no campo "${c.field}": ${c.description}`);
      }
    }

    // If any pending field blocks calculation, return Pendente state preserving partial data
    if (pendingFields.length > 0 || !icmsResolved.rate || pisRateNum === null || cofinsRateNum === null) {
      itemResults.push({
        id: item.id,
        code: item.code,
        description: item.description,
        ncm: item.ncm,
        cfop: item.cfop,
        cst: item.cst,
        unit: item.unit,
        quantity: item.quantity,
        priceDecimals,
        confidential: Boolean(item.confidential),
        status: 'Pendente',
        pendingFields,
        errorCode: pendingFields.find((p) => p.field === 'rule_suspended') ? 'REGRA_SUSPENSA' : 'DADOS_PENDENTES',
        unitPrice2026: item.unitPrice2026,
        vProd2026: round2(new Decimal(item.unitPrice2026).times(item.quantity)),
        icmsEffectiveRate: icmsResolved.rate ? icmsResolved.rate.toNumber() : 0,
        icmsEffectiveDisplay: icmsResolved.rate ? formatPct(round2(icmsResolved.rate)) : 'Não localizado',
        icms2026: 0,
        basePisCofins2026: 0,
        pisRate: pisRateNum ?? 0,
        pis2026: 0,
        cofinsRate: cofinsRateNum ?? 0,
        cofins2026: 0,
        netValue2026Exact: '0',
        netValue2026: 0,
        ipi2026Rate: ipi2026RateNum,
        ipi2026: 0,
        difal2026: 0,
        fcp2026: 0,
        difalInformativoDest2026: 0,
        total2026: 0,
        cbsRate: cbsRateNum,
        ibsRate: ibsRateNum,
        cbs2027: 0,
        ibs2027: 0,
        cbsIbsInIcmsBase,
        baseIcms2027: 0,
        icms2027: 0,
        vProd2027Exact: '0',
        vProd2027: 0,
        recommendedUnitPrice2027: 0,
        ipi2027Rate: ipi2027RateNum,
        ipi2027: 0,
        difal2027: 0,
        fcp2027: 0,
        difalInformativoDest2027: 0,
        total2027: 0,
        alternativeNoCbsIbsInIcmsBaseTotal2027: 0,
        alternativeDiffReais: 0,
        recomposedNet2027: 0,
        recompositionDiff: 0,
        recompositionValid: false,
        priceDiffReais: 0,
        priceDiffPct: 0,
        premisesUsed,
        alerts,
        origins: {
          ...item.origins,
          pisRate: pisOrigin,
          cofinsRate: cofinsOrigin,
        },
        conflicts: item.conflicts || [],
      });
      continue;
    }

    // === EXACT DECIMAL CALCULATION ===
    const qtyDec = new Decimal(item.quantity);
    const vProd2026Dec = new Decimal(item.unitPrice2026).times(qtyDec);
    const icmsRateDec = icmsResolved.rate.div(100);
    const icms2026Dec = vProd2026Dec.times(icmsRateDec);
    const basePisCofinsDec = vProd2026Dec.minus(icms2026Dec);
    const pis2026Dec = basePisCofinsDec.times(new Decimal(pisRateNum).div(100));
    const cofins2026Dec = basePisCofinsDec.times(new Decimal(cofinsRateNum).div(100));
    const ipi2026Dec = vProd2026Dec.times(new Decimal(ipi2026RateNum).div(100));

    // DIFAL/FCP handling (Section 8.7 & T05)
    let difalRateFactor = new Decimal(0);
    let fcpRateFactor = new Decimal(0);
    let difal2026Dec = new Decimal(0);
    let fcp2026Dec = new Decimal(0);
    let difalInfoDest2026Dec = new Decimal(0);
    let difalInfoDest2027Dec = new Decimal(0);

    const difalRuleJson = difalRule?.valueJson ? JSON.parse(difalRule.valueJson) : null;
    const destInternalPct = new Decimal(item.difalDestInternalRate ?? difalRuleJson?.internalRate ?? 18);
    const interPct = new Decimal(item.difalInterRate ?? icmsResolved.rate);
    const fcpPct = new Decimal(item.fcpRate ?? difalRuleJson?.fcpRate ?? 0);
    const difalMethod: DifalMethod = item.difalMethod || difalRuleJson?.method || 'simples';

    if (item.difalResponsible === 'vendedor') {
      const factors = getDifalFactors(difalMethod, icmsRateDec, destInternalPct, interPct, fcpPct);
      if (!factors.valid) {
        pendingFields.push({
          field: 'difal',
          label: 'Parâmetros de DIFAL/FCP inválidos',
          reason: 'Alíquota interna + FCP >= 100% inviabiliza o cálculo por dentro.',
        });
      }
      if (item.icmsAlreadyIncludesDifal) {
        // T05: Document's total ICMS already includes DIFAL!
        // Never double-deduct DIFAL from net2026. If showDifalSeparated is on, break out for display only.
        difal2026Dec = item.difalValueDoc != null ? new Decimal(item.difalValueDoc) : vProd2026Dec.times(factors.dRate);
        fcp2026Dec = item.fcpValueDoc != null ? new Decimal(item.fcpValueDoc) : vProd2026Dec.times(factors.fRate);
        // Do NOT set difalRateFactor/fcpRateFactor on 2027 because icmsEffectiveRate already carries it
      } else {
        difalRateFactor = factors.dRate;
        fcpRateFactor = factors.fRate;
        difal2026Dec = item.difalValueDoc != null ? new Decimal(item.difalValueDoc) : vProd2026Dec.times(difalRateFactor);
        fcp2026Dec = item.fcpValueDoc != null ? new Decimal(item.fcpValueDoc) : vProd2026Dec.times(fcpRateFactor);
      }
    } else if (item.difalResponsible === 'destinatario') {
      const factors = getDifalFactors(difalMethod, icmsRateDec, destInternalPct, interPct, fcpPct);
      difalInfoDest2026Dec =
        item.difalValueDoc != null
          ? new Decimal(item.difalValueDoc).plus(item.fcpValueDoc ?? 0)
          : vProd2026Dec.times(factors.dRate.plus(factors.fRate));
    }

    // Net 2026 (unrounded!)
    let net2026Dec = basePisCofinsDec.minus(pis2026Dec).minus(cofins2026Dec);
    if (item.difalResponsible === 'vendedor' && !item.icmsAlreadyIncludesDifal) {
      net2026Dec = net2026Dec.minus(difal2026Dec).minus(fcp2026Dec);
    }

    const total2026Dec = vProd2026Dec.plus(ipi2026Dec);

    // === 2027 CALCULATION ===
    const cbsDec = net2026Dec.times(new Decimal(cbsRateNum).div(100));
    const ibsDec = net2026Dec.times(new Decimal(ibsRateNum).div(100));

    const computeScenario2027 = (includeCbsIbsInIcmsBase: boolean) => {
      const denom = new Decimal(1).minus(icmsRateDec).minus(difalRateFactor).minus(fcpRateFactor);
      if (denom.lte(0)) {
        return null;
      }
      let vProd2027Dec: Decimal;
      let baseIcms2027Dec: Decimal;
      let icms2027Dec: Decimal;

      if (includeCbsIbsInIcmsBase) {
        if (difalRateFactor.eq(0) && fcpRateFactor.eq(0)) {
          baseIcms2027Dec = net2026Dec.plus(cbsDec).plus(ibsDec).div(new Decimal(1).minus(icmsRateDec));
          icms2027Dec = baseIcms2027Dec.times(icmsRateDec);
          vProd2027Dec = net2026Dec.plus(icms2027Dec);
        } else {
          vProd2027Dec = net2026Dec
            .plus(cbsDec.plus(ibsDec).times(icmsRateDec))
            .div(denom);
          baseIcms2027Dec = vProd2027Dec.plus(cbsDec).plus(ibsDec);
          icms2027Dec = baseIcms2027Dec.times(icmsRateDec);
        }
      } else {
        if (difalRateFactor.eq(0) && fcpRateFactor.eq(0)) {
          baseIcms2027Dec = net2026Dec.div(new Decimal(1).minus(icmsRateDec));
          icms2027Dec = baseIcms2027Dec.times(icmsRateDec);
          vProd2027Dec = net2026Dec.plus(icms2027Dec);
        } else {
          vProd2027Dec = net2026Dec.div(denom);
          baseIcms2027Dec = vProd2027Dec;
          icms2027Dec = baseIcms2027Dec.times(icmsRateDec);
        }
      }

      const difal2027Dec =
        item.difalResponsible === 'vendedor'
          ? item.icmsAlreadyIncludesDifal
            ? vProd2027Dec.times(
                getDifalFactors(difalMethod, icmsRateDec, destInternalPct, interPct, fcpPct).dRate
              )
            : vProd2027Dec.times(difalRateFactor)
          : new Decimal(0);
      const fcp2027Dec =
        item.difalResponsible === 'vendedor'
          ? item.icmsAlreadyIncludesDifal
            ? vProd2027Dec.times(
                getDifalFactors(difalMethod, icmsRateDec, destInternalPct, interPct, fcpPct).fRate
              )
            : vProd2027Dec.times(fcpRateFactor)
          : new Decimal(0);

      const ipi2027Dec = vProd2027Dec.times(new Decimal(ipi2027RateNum).div(100));
      const total2027Dec = vProd2027Dec.plus(ipi2027Dec).plus(cbsDec).plus(ibsDec);
      return {
        vProd2027Dec,
        baseIcms2027Dec,
        icms2027Dec,
        difal2027Dec,
        fcp2027Dec,
        ipi2027Dec,
        total2027Dec,
      };
    };

    const primary2027 = computeScenario2027(cbsIbsInIcmsBase);
    const alt2027 = computeScenario2027(!cbsIbsInIcmsBase);

    if (!primary2027) {
      itemResults.push({
        id: item.id,
        code: item.code,
        description: item.description,
        ncm: item.ncm,
        cfop: item.cfop,
        cst: item.cst,
        unit: item.unit,
        quantity: item.quantity,
        priceDecimals,
        confidential: Boolean(item.confidential),
        status: 'Pendente',
        pendingFields: [
          {
            field: 'rates',
            label: 'Soma de alíquotas >= 100%',
            reason: 'A soma de ICMS + DIFAL + FCP impede o cálculo por dentro.',
          },
        ],
        errorCode: 'ALIQUOTAS_INVALIDAS',
        unitPrice2026: item.unitPrice2026,
        vProd2026: round2(vProd2026Dec),
        icmsEffectiveRate: icmsResolved.rate.toNumber(),
        icmsEffectiveDisplay: formatPct(round2(icmsResolved.rate)),
        icms2026: round2(icms2026Dec),
        basePisCofins2026: round2(basePisCofinsDec),
        pisRate: pisRateNum,
        pis2026: round2(pis2026Dec),
        cofinsRate: cofinsRateNum,
        cofins2026: round2(cofins2026Dec),
        netValue2026Exact: net2026Dec.toString(),
        netValue2026: round2(net2026Dec),
        ipi2026Rate: ipi2026RateNum,
        ipi2026: round2(ipi2026Dec),
        difal2026: round2(difal2026Dec),
        fcp2026: round2(fcp2026Dec),
        difalInformativoDest2026: round2(difalInfoDest2026Dec),
        total2026: round2(total2026Dec),
        cbsRate: cbsRateNum,
        ibsRate: ibsRateNum,
        cbs2027: round2(cbsDec),
        ibs2027: round2(ibsDec),
        cbsIbsInIcmsBase,
        baseIcms2027: 0,
        icms2027: 0,
        vProd2027Exact: '0',
        vProd2027: 0,
        recommendedUnitPrice2027: 0,
        ipi2027Rate: ipi2027RateNum,
        ipi2027: 0,
        difal2027: 0,
        fcp2027: 0,
        difalInformativoDest2027: 0,
        total2027: 0,
        alternativeNoCbsIbsInIcmsBaseTotal2027: 0,
        alternativeDiffReais: 0,
        recomposedNet2027: 0,
        recompositionDiff: 0,
        recompositionValid: false,
        priceDiffReais: 0,
        priceDiffPct: 0,
        premisesUsed,
        alerts,
        origins: item.origins,
        conflicts: item.conflicts || [],
      });
      continue;
    }

    if (item.difalResponsible === 'destinatario') {
      const factors = getDifalFactors(difalMethod, icmsRateDec, destInternalPct, interPct, fcpPct);
      difalInfoDest2027Dec = primary2027.vProd2027Dec.times(factors.dRate.plus(factors.fRate));
    }

    // Recomposition check (Section 8.5 & T04)
    const vProdRoundedDec = roundN(primary2027.vProd2027Dec, 2);
    const icmsRecompDec = cbsIbsInIcmsBase
      ? vProdRoundedDec.plus(cbsDec).plus(ibsDec).times(icmsRateDec)
      : vProdRoundedDec.times(icmsRateDec);
    const difalRecompDec = vProdRoundedDec.times(difalRateFactor);
    const fcpRecompDec = vProdRoundedDec.times(fcpRateFactor);
    const recomposedNetDec = vProdRoundedDec.minus(icmsRecompDec).minus(difalRecompDec).minus(fcpRecompDec);
    const recompositionDiffDec = recomposedNetDec.minus(net2026Dec).abs();
    const recompositionValid = recompositionDiffDec.lte(new Decimal('0.01'));

    if (!recompositionValid) {
      itemResults.push({
        id: item.id,
        code: item.code,
        description: item.description,
        ncm: item.ncm,
        cfop: item.cfop,
        cst: item.cst,
        unit: item.unit,
        quantity: item.quantity,
        priceDecimals,
        confidential: Boolean(item.confidential),
        status: 'Pendente',
        pendingFields: [
          {
            field: 'recomposition',
            label: 'Falha no fechamento do líquido recomposto',
            reason: `Diferença de ${formatBRL(round2(recompositionDiffDec))} excede R$ 0,01. Verifique as alíquotas informadas.`,
          },
        ],
        errorCode: 'ERRO_FECHAMENTO_2027',
        unitPrice2026: item.unitPrice2026,
        vProd2026: round2(vProd2026Dec),
        icmsEffectiveRate: icmsResolved.rate.toNumber(),
        icmsEffectiveDisplay: formatPct(round2(icmsResolved.rate)),
        icms2026: round2(icms2026Dec),
        basePisCofins2026: round2(basePisCofinsDec),
        pisRate: pisRateNum,
        pis2026: round2(pis2026Dec),
        cofinsRate: cofinsRateNum,
        cofins2026: round2(cofins2026Dec),
        netValue2026Exact: net2026Dec.toString(),
        netValue2026: round2(net2026Dec),
        ipi2026Rate: ipi2026RateNum,
        ipi2026: round2(ipi2026Dec),
        difal2026: round2(difal2026Dec),
        fcp2026: round2(fcp2026Dec),
        difalInformativoDest2026: round2(difalInfoDest2026Dec),
        total2026: round2(total2026Dec),
        cbsRate: cbsRateNum,
        ibsRate: ibsRateNum,
        cbs2027: round2(cbsDec),
        ibs2027: round2(ibsDec),
        cbsIbsInIcmsBase,
        baseIcms2027: round2(primary2027.baseIcms2027Dec),
        icms2027: round2(primary2027.icms2027Dec),
        vProd2027Exact: primary2027.vProd2027Dec.toString(),
        vProd2027: round2(primary2027.vProd2027Dec),
        recommendedUnitPrice2027: roundN(primary2027.vProd2027Dec.div(qtyDec), priceDecimals).toNumber(),
        ipi2027Rate: ipi2027RateNum,
        ipi2027: round2(primary2027.ipi2027Dec),
        difal2027: round2(primary2027.difal2027Dec),
        fcp2027: round2(primary2027.fcp2027Dec),
        difalInformativoDest2027: round2(difalInfoDest2027Dec),
        total2027: round2(primary2027.total2027Dec),
        alternativeNoCbsIbsInIcmsBaseTotal2027: alt2027 ? round2(alt2027.total2027Dec) : 0,
        alternativeDiffReais: alt2027
          ? round2(primary2027.total2027Dec.minus(alt2027.total2027Dec))
          : 0,
        recomposedNet2027: round2(recomposedNetDec),
        recompositionDiff: roundN(recompositionDiffDec, 4).toNumber(),
        recompositionValid: false,
        priceDiffReais: 0,
        priceDiffPct: 0,
        premisesUsed,
        alerts,
        origins: item.origins,
        conflicts: item.conflicts || [],
      });
      continue;
    }

    // Manual unit price override effect (Section 8.8)
    let manualOverrideNet2027: number | null = null;
    let manualOverrideNetDiff: number | null = null;
    if (item.manualOverrideUnitPrice2027 !== undefined && item.manualOverrideUnitPrice2027 !== null) {
      const vProdManual = new Decimal(item.manualOverrideUnitPrice2027).times(qtyDec);
      const icmsManual = cbsIbsInIcmsBase
        ? vProdManual.plus(cbsDec).plus(ibsDec).times(icmsRateDec)
        : vProdManual.times(icmsRateDec);
      const difalManual = vProdManual.times(difalRateFactor);
      const fcpManual = vProdManual.times(fcpRateFactor);
      const netManual = vProdManual.minus(icmsManual).minus(difalManual).minus(fcpManual);
      manualOverrideNet2027 = round2(netManual);
      manualOverrideNetDiff = round2(netManual.minus(net2026Dec));
    }

    const recommendedUnitDec = primary2027.vProd2027Dec.div(qtyDec);
    const recommendedUnitRounded = roundN(recommendedUnitDec, priceDecimals).toNumber();
    const altTotal2027 = alt2027 ? round2(alt2027.total2027Dec) : round2(primary2027.total2027Dec);
    const altDiff = round2(primary2027.total2027Dec.minus(alt2027 ? alt2027.total2027Dec : primary2027.total2027Dec));

    // Determine item status (Section 7)
    const allConfirmed =
      Boolean(item.confirmedFields?.icms) &&
      Boolean(item.confirmedFields?.pisCofins) &&
      Boolean(item.confirmedFields?.ipi2027) &&
      Boolean(item.confirmedFields?.cbsRate) &&
      Boolean(item.confirmedFields?.cbsIbsInIcmsBase) &&
      cbsRule?.status === 'Conferido' &&
      icmsBaseRule?.status === 'Conferido';

    const status: ResultStatus = allConfirmed
      ? 'Calculado com parâmetros confirmados'
      : 'Simulação com premissas';

    const priceDiffReaisDec = primary2027.total2027Dec.minus(total2026Dec);
    const priceDiffPctDec = total2026Dec.gt(0) ? priceDiffReaisDec.div(total2026Dec).times(100) : new Decimal(0);

    // Aggregate totals
    exactGrandVProd2026 = exactGrandVProd2026.plus(vProd2026Dec);
    exactGrandTotal2026 = exactGrandTotal2026.plus(total2026Dec);
    exactGrandNet2026 = exactGrandNet2026.plus(net2026Dec);
    exactGrandVProd2027 = exactGrandVProd2027.plus(primary2027.vProd2027Dec);
    exactGrandTotal2027 = exactGrandTotal2027.plus(primary2027.total2027Dec);
    sumRoundedItemTotal2027 = sumRoundedItemTotal2027.plus(roundN(primary2027.total2027Dec, 2));

    sumIcms2026 = sumIcms2026.plus(icms2026Dec);
    sumPis2026 = sumPis2026.plus(pis2026Dec);
    sumCofins2026 = sumCofins2026.plus(cofins2026Dec);
    sumIpi2026 = sumIpi2026.plus(ipi2026Dec);
    sumDifalFcp2026 = sumDifalFcp2026.plus(difal2026Dec).plus(fcp2026Dec);

    sumIcms2027 = sumIcms2027.plus(primary2027.icms2027Dec);
    sumCbs2027 = sumCbs2027.plus(cbsDec);
    sumIbs2027 = sumIbs2027.plus(ibsDec);
    sumIpi2027 = sumIpi2027.plus(primary2027.ipi2027Dec);
    sumDifalFcp2027 = sumDifalFcp2027.plus(primary2027.difal2027Dec).plus(primary2027.fcp2027Dec);

    itemResults.push({
      id: item.id,
      code: item.code,
      description: item.description,
      ncm: item.ncm,
      cfop: item.cfop,
      cst: item.cst,
      unit: item.unit,
      quantity: item.quantity,
      priceDecimals,
      confidential: Boolean(item.confidential),
      status,
      pendingFields: [],
      unitPrice2026: item.unitPrice2026,
      vProd2026: round2(vProd2026Dec),
      icmsEffectiveRate: icmsResolved.rate.toNumber(),
      icmsEffectiveDisplay: formatPct(round2(icmsResolved.rate)),
      icms2026: round2(icms2026Dec),
      basePisCofins2026: round2(basePisCofinsDec),
      pisRate: pisRateNum,
      pis2026: round2(pis2026Dec),
      cofinsRate: cofinsRateNum,
      cofins2026: round2(cofins2026Dec),
      netValue2026Exact: net2026Dec.toString(),
      netValue2026: round2(net2026Dec),
      ipi2026Rate: ipi2026RateNum,
      ipi2026: round2(ipi2026Dec),
      difal2026: round2(difal2026Dec),
      fcp2026: round2(fcp2026Dec),
      difalInformativoDest2026: round2(difalInfoDest2026Dec),
      total2026: round2(total2026Dec),
      cbsRate: cbsRateNum,
      ibsRate: ibsRateNum,
      cbs2027: round2(cbsDec),
      ibs2027: round2(ibsDec),
      cbsIbsInIcmsBase,
      baseIcms2027: round2(primary2027.baseIcms2027Dec),
      icms2027: round2(primary2027.icms2027Dec),
      vProd2027Exact: primary2027.vProd2027Dec.toString(),
      vProd2027: round2(primary2027.vProd2027Dec),
      recommendedUnitPrice2027: recommendedUnitRounded,
      ipi2027Rate: ipi2027RateNum,
      ipi2027: round2(primary2027.ipi2027Dec),
      difal2027: round2(primary2027.difal2027Dec),
      fcp2027: round2(primary2027.fcp2027Dec),
      difalInformativoDest2027: round2(difalInfoDest2027Dec),
      total2027: round2(primary2027.total2027Dec),
      alternativeNoCbsIbsInIcmsBaseTotal2027: altTotal2027,
      alternativeDiffReais: altDiff,
      recomposedNet2027: round2(recomposedNetDec),
      recompositionDiff: roundN(recompositionDiffDec, 4).toNumber(),
      recompositionValid,
      priceDiffReais: round2(priceDiffReaisDec),
      priceDiffPct: round2(priceDiffPctDec),
      manualOverrideUnitPrice2027: item.manualOverrideUnitPrice2027 ?? null,
      manualOverrideNet2027,
      manualOverrideNetDiff,
      premisesUsed,
      alerts,
      origins: {
        ...item.origins,
        icmsEffectiveRate: icmsResolved.origin,
        pisRate: pisOrigin,
        cofinsRate: cofinsOrigin,
      },
      conflicts: item.conflicts || [],
    });
  }

  // Overall status & subtotal label (Section 2.8, Section 7, T07)
  const calculatedItems = itemResults.filter(
    (it) => it.status === 'Calculado com parâmetros confirmados' || it.status === 'Simulação com premissas'
  );
  const pendingItems = itemResults.filter((it) => it.status === 'Pendente');
  const unsupportedItems = itemResults.filter((it) => it.status === 'Regra ainda não suportada');

  const calculatedCount = calculatedItems.length;
  const totalCount = itemResults.length;
  const isPartial = calculatedCount < totalCount;
  const subtotalLabel = isPartial
    ? `Subtotal de ${calculatedCount} de ${totalCount} ${totalCount === 1 ? 'item' : 'itens'}`
    : `Total de ${calculatedCount} de ${totalCount} ${totalCount === 1 ? 'item' : 'itens'}`;

  let overallStatus: ResultStatus = 'Simulação com premissas';
  if (totalCount === 0 || (pendingItems.length > 0 && calculatedCount === 0)) {
    overallStatus = 'Pendente';
  } else if (unsupportedItems.length === totalCount) {
    overallStatus = 'Regra ainda não suportada';
  } else if (
    calculatedCount === totalCount &&
    calculatedItems.every((it) => it.status === 'Calculado com parâmetros confirmados')
  ) {
    overallStatus = 'Calculado com parâmetros confirmados';
  } else if (pendingItems.length > 0) {
    overallStatus = 'Pendente';
  }

  // Confidence badge (Section 7)
  let confidence: ConfidenceLevel = 'Alta';
  let confidenceReason = 'XML completo, destino identificado, sem conflitos e premissas conferidas.';
  const hasConflicts = itemResults.some((i) => i.conflicts.length > 0);
  const hasSuggestedOrEditable = itemResults.some((i) =>
    i.premisesUsed.some((p) => p.status === 'Provisório' || p.status === 'Sugerido')
  );
  if (
    input.sourceType === 'OCR' ||
    pendingItems.length > 0 ||
    hasConflicts ||
    !input.buyerUf ||
    ruleBundle.isSuspended
  ) {
    confidence = 'Baixa';
    const reasons: string[] = [];
    if (input.sourceType === 'OCR') reasons.push('origem OCR/imagem');
    if (pendingItems.length > 0) reasons.push(`${pendingItems.length} item(ns) pendente(s)`);
    if (hasConflicts) reasons.push('conflitos entre campos detectados');
    if (!input.buyerUf) reasons.push('destino não identificado');
    if (ruleBundle.isSuspended) reasons.push('regra em revisão');
    confidenceReason = `Confiança baixa: ${reasons.join(', ')}.`;
  } else if (input.sourceType !== 'XML' || hasSuggestedOrEditable || expiredOrUnreviewed) {
    confidence = 'Média';
    confidenceReason =
      'Confiança média: cálculo utiliza premissas editáveis para 01/01/2027 ou valores sugeridos que aguardam confirmação.';
  }

  // Buyer Credits Table (Section 11)
  const grandTotal2026Num = round2(exactGrandTotal2026);
  const grandTotal2027Num = round2(exactGrandTotal2027);
  const roundingAdjustment = round2(new Decimal(grandTotal2027Num).minus(sumRoundedItemTotal2027));

  const icms2026Total = round2(sumIcms2026);
  const pis2026Total = round2(sumPis2026);
  const cofins2026Total = round2(sumCofins2026);
  const ipi2026Total = round2(sumIpi2026);
  const difalFcp2026Total = round2(sumDifalFcp2026);

  const icms2027Total = round2(sumIcms2027);
  const cbs2027Total = round2(sumCbs2027);
  const ibs2027Total = round2(sumIbs2027);
  const ipi2027Total = round2(sumIpi2027);
  const difalFcp2027Total = round2(sumDifalFcp2027);

  let creditsComplete =
    input.buyerRegime !== 'Não sei' &&
    input.purchasePurpose !== 'Não sei' &&
    input.buyerRegime !== 'Simples Nacional' &&
    calculatedCount > 0;

  let credits2026: BuyerCreditSummary['credits2026'] = {
    icms: null,
    pis: null,
    cofins: null,
    ipi: null,
    total: null,
  };
  let credits2027: BuyerCreditSummary['credits2027'] = {
    icms: null,
    cbs: null,
    ibs: null,
    ipi: null,
    total: null,
  };
  let missingCreditReason: string | undefined;

  if (input.buyerRegime === 'Simples Nacional') {
    creditsComplete = false;
    missingCreditReason = 'Comprador no Simples Nacional: aproveitamento de créditos depende de opção específica na LC 214/2025. A confirmar.';
  } else if (input.buyerRegime === 'Não sei' || input.purchasePurpose === 'Não sei') {
    creditsComplete = false;
    missingCreditReason = 'Regime do comprador ou finalidade da aquisição não confirmados.';
  } else if (creditsComplete) {
    const ruleMatrix = creditRule?.valueJson ? JSON.parse(creditRule.valueJson) : {};
    const regimeRules = ruleMatrix[input.buyerRegime]?.[input.purchasePurpose] || { c2026: [], c2027: [] };
    const allow2026: string[] = regimeRules.c2026 || [];
    const allow2027: string[] = regimeRules.c2027 || [];

    const c26Icms = allow2026.includes('icms') ? icms2026Total : 0;
    const c26Pis = allow2026.includes('pis') ? pis2026Total : 0;
    const c26Cofins = allow2026.includes('cofins') ? cofins2026Total : 0;
    const c26Ipi = allow2026.includes('ipi') ? ipi2026Total : 0;
    const c26Sum = round2(new Decimal(c26Icms).plus(c26Pis).plus(c26Cofins).plus(c26Ipi));

    const c27Icms = allow2027.includes('icms') ? icms2027Total : 0;
    const c27Cbs = allow2027.includes('cbs') ? cbs2027Total : 0;
    const c27Ibs = allow2027.includes('ibs') ? ibs2027Total : 0;
    const c27Ipi = allow2027.includes('ipi') ? ipi2027Total : 0;
    const c27Sum = round2(new Decimal(c27Icms).plus(c27Cbs).plus(c27Ibs).plus(c27Ipi));

    credits2026 = { icms: c26Icms, pis: c26Pis, cofins: c26Cofins, ipi: c26Ipi, total: c26Sum };
    credits2027 = { icms: c27Icms, cbs: c27Cbs, ibs: c27Ibs, ipi: c27Ipi, total: c27Sum };
  }

  const creditEval = evaluateBuyerCreditComparison({
    buyerRegime: input.buyerRegime,
    purchasePurpose: input.purchasePurpose,
    complete: creditsComplete,
    total2026: grandTotal2026Num,
    total2027: grandTotal2027Num,
    credits2026Total: credits2026.total,
    credits2027Total: credits2027.total,
  });

  const buyerCredits: BuyerCreditSummary = {
    buyerRegime: input.buyerRegime,
    purchasePurpose: input.purchasePurpose,
    complete: creditsComplete,
    missingReason: missingCreditReason,
    totalPurchase2026: grandTotal2026Num,
    totalPurchase2027: grandTotal2027Num,
    taxes2026: {
      icms: icms2026Total,
      pis: pis2026Total,
      cofins: cofins2026Total,
      ipi: ipi2026Total,
      difalFcp: difalFcp2026Total,
    },
    taxes2027: {
      icms: icms2027Total,
      cbs: cbs2027Total,
      ibs: ibs2027Total,
      ipi: ipi2027Total,
      difalFcp: difalFcp2027Total,
    },
    credits2026,
    credits2027,
    netCostAfterCredits2026: creditEval.netCostAfterCredits2026,
    netCostAfterCredits2027: creditEval.netCostAfterCredits2027,
    commercialMessage: creditEval.commercialMessage,
    comparisonOutcome: creditEval.comparisonOutcome,
  };

  // Collect provisional premises list
  const provisionalMap = new Map<string, { key: string; label: string; valueDisplay: string; status: string }>();
  for (const it of itemResults) {
    for (const p of it.premisesUsed) {
      if (p.status !== 'Confirmado') {
        provisionalMap.set(p.key, {
          key: p.key,
          label: p.label,
          valueDisplay: p.valueDisplay,
          status: p.status,
        });
      }
    }
  }

  const totalPriceDiffReais = round2(exactGrandTotal2027.minus(exactGrandTotal2026));
  const totalPriceDiffPct = exactGrandTotal2026.gt(0)
    ? round2(exactGrandTotal2027.minus(exactGrandTotal2026).div(exactGrandTotal2026).times(100))
    : 0;

  return {
    ruleVersion: ruleBundle.version,
    formulaVersion: APP_CONFIG.formulaVersion,
    baseDate: APP_CONFIG.baseDate2027,
    simulationDate: new Date().toISOString(),
    ruleEffectiveDate: ruleBundle.effectiveDate,
    ruleLastReviewedAt: ruleBundle.lastReviewedAt || 'Não conferida (provisória)',
    overallStatus,
    confidence,
    confidenceReason,
    calculatedItemCount: calculatedCount,
    totalItemCount: totalCount,
    isPartial,
    subtotalLabel,
    totals: {
      vProd2026: round2(exactGrandVProd2026),
      total2026: grandTotal2026Num,
      net2026: round2(exactGrandNet2026),
      vProd2027: round2(exactGrandVProd2027),
      total2027: grandTotal2027Num,
      icms2026: icms2026Total,
      pis2026: pis2026Total,
      cofins2026: cofins2026Total,
      ipi2026: ipi2026Total,
      difalFcp2026: difalFcp2026Total,
      icms2027: icms2027Total,
      cbs2027: cbs2027Total,
      ibs2027: ibs2027Total,
      ipi2027: ipi2027Total,
      difalFcp2027: difalFcp2027Total,
      roundingAdjustment,
      priceDiffReais: totalPriceDiffReais,
      priceDiffPct: totalPriceDiffPct,
    },
    items: itemResults,
    buyerCredits,
    alerts: [...globalAlerts],
    hasProvisionalPremises: provisionalMap.size > 0,
    provisionalPremisesList: Array.from(provisionalMap.values()),
  };
}
