export type OriginLabel =
  | 'Confirmado no XML'
  | 'Encontrado no PDF'
  | 'Encontrado na planilha'
  | 'Extraído por OCR'
  | 'Calculado pelo sistema'
  | 'Valor sugerido'
  | 'Informado por você'
  | 'Precisa conferir'
  | 'Não localizado';

export type ResultStatus =
  | 'Calculado com parâmetros confirmados'
  | 'Simulação com premissas'
  | 'Pendente'
  | 'Regra ainda não suportada';

export type ConfidenceLevel = 'Alta' | 'Média' | 'Baixa';

export type SellerRegime = 'Lucro Real' | 'Lucro Presumido' | 'Simples Nacional' | 'Não identificado';

export type BuyerRegime =
  | 'Lucro Real'
  | 'Lucro Presumido'
  | 'Simples Nacional'
  | 'Consumidor Final'
  | 'Não sei';

export type PurchasePurpose =
  | 'Revenda'
  | 'Insumo'
  | 'Uso e consumo'
  | 'Ativo imobilizado'
  | 'Não sei';

export type DifalResponsible = 'vendedor' | 'destinatario' | 'nao_aplica';
export type DifalMethod = 'simples' | 'por_dentro';
export type Ipi2027Mode = 'manter' | 'zero' | 'manual';

export interface FieldWithOrigin<T = number | string | boolean | null> {
  value: T;
  origin: OriginLabel;
  confirmedBy?: string | null;
  confirmedAt?: string | null;
  needsReview?: boolean;
  originalValue?: T;
}

export interface ItemConflict {
  field: string;
  description: string;
  values: Array<{ source: string; value: string | number }>;
}

export interface SimulationItemInput {
  id: string;
  code: string;
  description: string;
  ncm: string;
  cfop: string;
  cst: string;
  csosn?: string;
  unit: string;
  quantity: number;
  unitPrice2026: number; // preço unitário atual sem IPI
  priceDecimals?: number; // 2..4
  discount?: number;
  freightOther?: number;

  // ICMS 2026
  icmsBase?: number | null;
  icmsNominalRate?: number | null; // % humano (ex: 17)
  icmsDeferralRate?: number | null; // % humano (ex: 29.41)
  icmsEffectiveRate?: number | null; // % humano (ex: 12.0003)
  icmsValue?: number | null;

  // PIS / Cofins 2026
  pisRate?: number | null; // % humano (ex: 0.65)
  cofinsRate?: number | null; // % humano (ex: 3.00)

  // IPI 2026 & 2027 (separados!)
  ipi2026Rate?: number | null; // % humano (ex: 9.75)
  ipi2027Mode: Ipi2027Mode;
  ipi2027ManualRate?: number | null;

  // DIFAL / FCP
  difalResponsible: DifalResponsible;
  difalMethod?: DifalMethod;
  difalDestInternalRate?: number | null;
  difalInterRate?: number | null;
  fcpRate?: number | null;
  difalValueDoc?: number | null;
  fcpValueDoc?: number | null;
  icmsAlreadyIncludesDifal?: boolean;
  showDifalSeparated?: boolean;

  // CBS / IBS (premissas editáveis por item ou operação)
  cbsRate?: number | null; // padrão premissa 11.20
  ibsRate?: number | null; // padrão premissa 0.10
  cbsIbsInIcmsBase?: boolean; // padrão premissa true

  // Flags de escopo não suportado (seção 8.9)
  isServiceIss?: boolean;
  hasIcmsSt?: boolean;
  isMonofasico?: boolean;
  hasUnsupportedBenefit?: boolean;
  isExport?: boolean;

  // Preço editado manualmente em 2027 (seção 8.8)
  manualOverrideUnitPrice2027?: number | null;
  confidential?: boolean;

  // Origens por campo
  origins: Record<string, OriginLabel>;
  conflicts?: ItemConflict[];
  confirmedFields?: Record<string, { by: string; at: string }>;
}

export interface SimulationItemResult {
  id: string;
  code: string;
  description: string;
  ncm: string;
  cfop: string;
  cst: string;
  unit: string;
  quantity: number;
  priceDecimals: number;
  confidential: boolean;

  status: ResultStatus;
  unsupportedReason?: string;
  unsupportedNextStep?: string;
  pendingFields: Array<{ field: string; label: string; reason: string }>;
  errorCode?: string;

  // 2026 breakdown (exact internal decimals serialized as strings + display numbers)
  unitPrice2026: number;
  vProd2026: number;
  icmsEffectiveRate: number; // preserved exact (e.g. 12.0003)
  icmsEffectiveDisplay: string; // e.g. "12,00%"
  icms2026: number;
  basePisCofins2026: number;
  pisRate: number;
  pis2026: number;
  cofinsRate: number;
  cofins2026: number;
  netValue2026Exact: string; // e.g. "84.788" (unrounded)
  netValue2026: number; // displayed rounded e.g. 84.79
  ipi2026Rate: number;
  ipi2026: number;
  difal2026: number;
  fcp2026: number;
  difalInformativoDest2026: number;
  total2026: number;

  // 2027 breakdown
  cbsRate: number;
  ibsRate: number;
  cbs2027: number;
  ibs2027: number;
  cbsIbsInIcmsBase: boolean;
  baseIcms2027: number;
  icms2027: number;
  vProd2027Exact: string;
  vProd2027: number;
  recommendedUnitPrice2027: number;
  ipi2027Rate: number;
  ipi2027: number;
  difal2027: number;
  fcp2027: number;
  difalInformativoDest2027: number;
  total2027: number;
  alternativeNoCbsIbsInIcmsBaseTotal2027: number;
  alternativeDiffReais: number;

  // Recomposition verification (Section 8.5)
  recomposedNet2027: number;
  recompositionDiff: number;
  recompositionValid: boolean;

  // Price variation
  priceDiffReais: number;
  priceDiffPct: number;

  // Manual price override effect (Section 8.8)
  manualOverrideUnitPrice2027?: number | null;
  manualOverrideNet2027?: number | null;
  manualOverrideNetDiff?: number | null;

  // Premises & alerts
  premisesUsed: Array<{
    key: string;
    label: string;
    valueDisplay: string;
    status: 'Provisório' | 'Sugerido' | 'Confirmado';
    source: string;
    confirmedBy?: string;
    confirmedAt?: string;
  }>;
  alerts: string[];
  origins: Record<string, OriginLabel>;
  conflicts: ItemConflict[];
}

export interface BuyerCreditSummary {
  buyerRegime: BuyerRegime;
  purchasePurpose: PurchasePurpose;
  complete: boolean;
  missingReason?: string;
  totalPurchase2026: number | null;
  totalPurchase2027: number;
  taxes2026: {
    icms: number | null;
    pis: number | null;
    cofins: number | null;
    ipi: number | null;
    difalFcp: number | null;
  };
  taxes2027: {
    icms: number;
    cbs: number;
    ibs: number;
    ipi: number;
    difalFcp: number;
  };
  credits2026: {
    icms: number | null;
    pis: number | null;
    cofins: number | null;
    ipi: number | null;
    total: number | null;
  };
  credits2027: {
    icms: number | null;
    cbs: number | null;
    ibs: number | null;
    ipi: number | null;
    total: number | null;
  };
  netCostAfterCredits2026: number | null;
  netCostAfterCredits2027: number | null;
  commercialMessage: string;
  comparisonOutcome: 'cai' | 'equivalente' | 'sobe' | 'incompleto';
}

export interface SimulationInput {
  id?: string;
  title: string;
  sellerRegime: SellerRegime;
  sellerCnpj?: string;
  sellerUf?: string;
  buyerName?: string;
  buyerCnpj?: string;
  buyerUf?: string;
  buyerMunicipio?: string;
  buyerRegime: BuyerRegime;
  purchasePurpose: PurchasePurpose;
  isInterstate: boolean;
  isFinalConsumer: boolean;
  isIcmsContributor: boolean;
  isPurchaseDocument?: boolean; // nota de compra do próprio emitente (4.5)
  documentNumber?: string;
  documentSeries?: string;
  documentDate?: string;
  sourceType: 'XML' | 'PDF' | 'PLANILHA' | 'OCR' | 'MANUAL' | 'RAPIDA';
  ruleVersion: string;
  items: SimulationItemInput[];
  show2026ComparisonInPdf: boolean;
}

export interface SimulationResult {
  ruleVersion: string;
  formulaVersion: string;
  baseDate: string;
  simulationDate: string;
  ruleEffectiveDate: string;
  ruleLastReviewedAt: string;
  overallStatus: ResultStatus;
  confidence: ConfidenceLevel;
  confidenceReason: string;
  calculatedItemCount: number;
  totalItemCount: number;
  isPartial: boolean;
  subtotalLabel: string; // e.g., "Subtotal de 8 de 12 itens" or "Total de 12 de 12 itens"
  totals: {
    vProd2026: number;
    total2026: number;
    net2026: number;
    vProd2027: number;
    total2027: number;
    icms2026: number;
    pis2026: number;
    cofins2026: number;
    ipi2026: number;
    difalFcp2026: number;
    icms2027: number;
    cbs2027: number;
    ibs2027: number;
    ipi2027: number;
    difalFcp2027: number;
    roundingAdjustment: number;
    priceDiffReais: number;
    priceDiffPct: number;
  };
  items: SimulationItemResult[];
  buyerCredits: BuyerCreditSummary;
  alerts: string[];
  hasProvisionalPremises: boolean;
  provisionalPremisesList: Array<{ key: string; label: string; valueDisplay: string; status: string }>;
}

export type TaxRuleStatus = 'Provisório' | 'Conferido' | 'Rascunho' | 'Suspensa — em revisão';

export interface TaxRuleRecord {
  id: string;
  ruleGroup: 'CBS' | 'IBS' | 'ICMS_BASE_UF' | 'DIFAL_UF' | 'IPI_NCM' | 'CREDITO';
  name: string;
  scopeUf: string; // 'BR' or 'SP', 'RJ', etc.
  scopeNcm: string; // '*' or NCM code
  scopeOperation: string; // 'Mercadorias - Regime Normal'
  valueNumeric: number | null;
  valueBoolean: boolean | null;
  valueJson: string | null;
  effectiveYear: number;
  validFrom: string;
  validTo: string | null;
  officialSourceUrl: string;
  officialSourceLabel: string;
  status: TaxRuleStatus;
  reviewerName: string | null;
  reviewedAt: string | null;
  version: string;
  notes: string;
}

export interface TaxRuleVersionBundle {
  version: string;
  publishedAt: string | null;
  effectiveDate: string;
  lastReviewedAt: string | null;
  isSuspended: boolean;
  rules: TaxRuleRecord[];
}

export interface ProviderConfig {
  legalName: string;
  cnpj: string;
  address: string;
  supportEmail: string;
  supportChannel: string;
  lgpdDpoContact: string;
  retentionPolicyText: string;
  infrastructureProviders: string;
  legalReviewDone: boolean;
  fiscalReviewDone: boolean;
  productionRulesReviewedAt: string;
}

export interface ProposalSummary {
  id: string;
  code: string;
  version: number;
  simulationId: string;
  parentProposalId: string | null;
  buyerName: string;
  buyerUf: string;
  status: 'Vigente' | 'Aprovada' | 'Vencida' | 'Substituída';
  ruleVersion: string;
  legalTextsVersion: string;
  issuedAt: string;
  validUntil: string;
  deliveryDays: number;
  paymentTerms: string;
  commercialNotes: string;
  total2027: number;
  hasProvisionalPremises: boolean;
  affectedByNewerRule: boolean;
  linkedOrderCode?: string | null;
}
