import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'crypto';
import { XMLParser } from 'fast-xml-parser';
import path from 'path';
import * as XLSX from 'xlsx';
import { APP_CONFIG } from '../shared/config.js';
import { DEFAULT_RULE_VERSION } from '../shared/defaultRules.js';
import {
  ItemConflict,
  OriginLabel,
  SellerRegime,
  SimulationInput,
  SimulationItemInput,
} from '../shared/types.js';

export interface ParseDocumentResult {
  success: boolean;
  sourceType: 'XML' | 'PDF' | 'PLANILHA' | 'OCR';
  simulationInput?: SimulationInput;
  summaryMessage: string;
  confidentCount: number;
  reviewCount: number;
  warnings: string[];
  ocrUsed: boolean;
  errorMessage?: string;
}

function validateFileSecurity(filename: string, buffer: Buffer): string | null {
  if (!buffer || buffer.length === 0) {
    return 'O arquivo enviado está vazio.';
  }
  if (buffer.length > APP_CONFIG.maxUploadBytes) {
    return `O arquivo excede o limite de ${(APP_CONFIG.maxUploadBytes / (1024 * 1024)).toFixed(0)} MB.`;
  }
  const ext = path.extname(filename).toLowerCase();
  if (!(APP_CONFIG.acceptedExtensions as readonly string[]).includes(ext)) {
    return `Formato não suportado (${ext || 'desconhecido'}). Formatos aceitos: XML, PDF, XLSX, XLS, CSV, PNG, JPG, WEBP.`;
  }
  // Block executable / script signatures
  const headStr = buffer.subarray(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return 'Arquivo bloqueado por segurança (executável não permitido).';
  }
  if (headStr.startsWith('#!') || headStr.toLowerCase().includes('<script')) {
    return 'Conteúdo bloqueado por segurança (scripts não são permitidos).';
  }
  if (ext === '.pdf' && !headStr.startsWith('%PDF-')) {
    return 'O arquivo tem extensão .pdf, mas a assinatura interna não corresponde a um PDF válido.';
  }
  if ((ext === '.xlsx') && !(buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    return 'O arquivo .xlsx não possui estrutura ZIP/OpenXML válida.';
  }
  if (ext === '.xml' && !headStr.includes('<')) {
    return 'O arquivo .xml não contém marcação XML válida.';
  }
  return null;
}

function numOrNull(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const cleaned = String(v)
    .replace(/[R$\s%]/g, '')
    .replace(/\.(?=\d{3}(?:,|$))/g, '')
    .replace(',', '.');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function countDecimals(v: unknown): number {
  if (v === undefined || v === null) return 2;
  const s = String(v).replace(',', '.');
  const dot = s.indexOf('.');
  if (dot === -1) return 2;
  const dec = s.slice(dot + 1).replace(/0+$/, '').length;
  return Math.min(4, Math.max(2, dec));
}

function calcRateFromBaseAndValue(base: number | null, val: number | null): number | null {
  if (base === null || val === null || base <= 0 || val < 0) return null;
  const raw = (val / base) * 100;
  const rounded2 = Math.round(raw * 100) / 100;
  if (Math.abs(raw - rounded2) <= 0.002) {
    return rounded2;
  }
  return Number(raw.toFixed(4));
}

function asArray<T>(val: T | T[] | undefined): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

export function parseNfeXml(xmlText: string, companyCnpj?: string): ParseDocumentResult {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
  });
  let doc: Record<string, any>;
  try {
    doc = parser.parse(xmlText);
  } catch {
    return {
      success: false,
      sourceType: 'XML',
      summaryMessage: 'Não foi possível ler o XML.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: false,
      errorMessage: 'O arquivo XML está malformado ou corrompido.',
    };
  }

  const infNFe =
    doc?.nfeProc?.NFe?.infNFe ||
    doc?.NFe?.infNFe ||
    doc?.infNFe ||
    doc?.enviNFe?.NFe?.infNFe;

  if (!infNFe) {
    return {
      success: false,
      sourceType: 'XML',
      summaryMessage: 'XML sem estrutura de NF-e/NFC-e.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: false,
      errorMessage: 'Não encontramos a tag <infNFe> de NF-e/NFC-e neste XML.',
    };
  }

  const ide = infNFe.ide || {};
  const emit = infNFe.emit || {};
  const dest = infNFe.dest || {};
  const totalXml = infNFe.total?.ICMSTot || {};
  const detList = asArray<Record<string, any>>(infNFe.det);

  if (detList.length === 0) {
    return {
      success: false,
      sourceType: 'XML',
      summaryMessage: 'XML sem itens (<det>).',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: false,
      errorMessage: 'A nota fiscal XML não possui itens de mercadoria.',
    };
  }

  const emitCnpj = String(emit.CNPJ || emit.CPF || '').replace(/\D/g, '');
  const destCnpj = String(dest.CNPJ || dest.CPF || '').replace(/\D/g, '');
  const cleanCompanyCnpj = (companyCnpj || '').replace(/\D/g, '');
  const tpNF = String(ide.tpNF ?? '1');
  const isPurchaseDocument =
    tpNF === '0' || (Boolean(cleanCompanyCnpj) && destCnpj === cleanCompanyCnpj && emitCnpj !== cleanCompanyCnpj);

  const sellerUf = String(emit.enderEmit?.UF || '');
  const buyerUf = String(dest.enderDest?.UF || '');
  const isInterstate = String(ide.idDest || '') === '2' || (Boolean(sellerUf) && Boolean(buyerUf) && sellerUf !== buyerUf);
  const isFinalConsumer = String(ide.indFinal || '0') === '1';
  const isIcmsContributor = String(dest.indIEDest || '1') === '1';

  const warnings: string[] = [];
  if (isPurchaseDocument) {
    warnings.push(
      'Este XML aparenta ser uma nota de COMPRA (emitida por fornecedor). Aproveitamos os itens, mas a tributação de venda precisa de conferência.'
    );
  }

  let sumItemVProd = 0;
  let reviewCount = 0;
  let confidentCount = 0;
  let hasAnyCsosn = false;
  const items: SimulationItemInput[] = [];

  for (let i = 0; i < detList.length; i++) {
    const det = detList[i];
    const prod = det.prod || {};
    const imp = det.imposto || {};
    const conflicts: ItemConflict[] = [];
    const origins: Record<string, OriginLabel> = {};

    const qty = numOrNull(prod.qCom) ?? 1;
    const unitPriceRaw = numOrNull(prod.vUnCom);
    const vProdRaw = numOrNull(prod.vProd);
    const discount = numOrNull(prod.vDesc) ?? 0;
    const freightOther = (numOrNull(prod.vFrete) ?? 0) + (numOrNull(prod.vSeg) ?? 0) + (numOrNull(prod.vOutro) ?? 0);

    let unitPrice2026 = unitPriceRaw ?? (vProdRaw !== null && qty > 0 ? vProdRaw / qty : 0);
    if (unitPriceRaw !== null && vProdRaw !== null && qty > 0) {
      const calcTotal = unitPriceRaw * qty;
      if (Math.abs(calcTotal - vProdRaw) > 0.02) {
        conflicts.push({
          field: 'unitPrice2026',
          description: `vUnCom × qCom (${calcTotal.toFixed(2)}) diverge de vProd (${vProdRaw.toFixed(2)}) no XML.`,
          values: [
            { source: 'vUnCom × qCom', value: Number((calcTotal / qty).toFixed(4)) },
            { source: 'vProd ÷ qCom', value: Number((vProdRaw / qty).toFixed(4)) },
          ],
        });
      }
    }
    sumItemVProd += vProdRaw ?? unitPrice2026 * qty;
    origins.unitPrice2026 = unitPriceRaw !== null ? 'Confirmado no XML' : 'Precisa conferir';

    // ICMS extraction
    const icmsGroup = imp.ICMS || {};
    const icmsKey = Object.keys(icmsGroup)[0];
    const icmsNode = icmsKey ? icmsGroup[icmsKey] : {};
    const cst = String(icmsNode?.CST ?? '');
    const csosn = String(icmsNode?.CSOSN ?? '');
    if (csosn) hasAnyCsosn = true;

    const icmsBase = numOrNull(icmsNode?.vBC);
    const icmsNominalRate = numOrNull(icmsNode?.pICMS);
    const icmsDeferralRate = numOrNull(icmsNode?.pDif);
    const icmsValue = numOrNull(icmsNode?.vICMS);
    const vIcmsSt = numOrNull(icmsNode?.vICMSST) ?? 0;
    const hasIcmsSt = vIcmsSt > 0 || ['10', '30', '60', '70'].includes(cst);

    if (icmsBase !== null && icmsNominalRate !== null && icmsValue !== null && icmsDeferralRate === null) {
      const expectedIcms = (icmsBase * icmsNominalRate) / 100;
      if (Math.abs(expectedIcms - icmsValue) > 0.05) {
        conflicts.push({
          field: 'icmsEffectiveRate',
          description: `vBC × pICMS (${expectedIcms.toFixed(2)}) diverge de vICMS (${icmsValue.toFixed(2)}).`,
          values: [
            { source: 'pICMS nominal', value: icmsNominalRate },
            { source: 'vICMS ÷ vBC', value: icmsBase > 0 ? Number(((icmsValue / icmsBase) * 100).toFixed(4)) : 0 },
          ],
        });
      }
    }

    if (icmsNominalRate !== null) origins.icmsNominalRate = 'Confirmado no XML';
    if (icmsValue !== null && icmsBase !== null) origins.icmsEffectiveRate = 'Confirmado no XML';
    else if (icmsNominalRate !== null) origins.icmsEffectiveRate = 'Confirmado no XML';
    else origins.icmsEffectiveRate = 'Não localizado';

    // DIFAL / FCP XML tags (Section 4.3)
    const ufDest = imp.ICMSUFDest || {};
    const vICMSUFDest = numOrNull(ufDest.vICMSUFDest);
    const pICMSUFDest = numOrNull(ufDest.pICMSUFDest);
    const pICMSInter = numOrNull(ufDest.pICMSInter);
    const pFCPUFDest = numOrNull(ufDest.pFCPUFDest);
    const vFCPUFDest = numOrNull(ufDest.vFCPUFDest);
    const hasDifalNode = Boolean(imp.ICMSUFDest) && (vICMSUFDest !== null || pICMSUFDest !== null);

    // IPI
    const ipiNode = imp.IPI?.IPITrib || imp.IPI?.IPINT || {};
    const ipiRate = numOrNull(ipiNode?.pIPI) ?? (imp.IPI?.IPINT ? 0 : null);
    if (ipiRate !== null) origins.ipi2026Rate = 'Confirmado no XML';

    // PIS
    const pisGroup = imp.PIS || {};
    const pisKey = Object.keys(pisGroup)[0];
    const pisNode = pisKey ? pisGroup[pisKey] : {};
    const pisCst = String(pisNode?.CST ?? '');
    const pisRate = numOrNull(pisNode?.pPIS);
    if (pisRate !== null) origins.pisRate = 'Confirmado no XML';

    // COFINS
    const cofinsGroup = imp.COFINS || {};
    const cofinsKey = Object.keys(cofinsGroup)[0];
    const cofinsNode = cofinsKey ? cofinsGroup[cofinsKey] : {};
    const cofinsRate = numOrNull(cofinsNode?.pCOFINS);
    if (cofinsRate !== null) origins.cofinsRate = 'Confirmado no XML';

    // CBS / IBS if already present in XML
    const cbsNode = imp.IBSCBS?.gIBSCBS?.gCBS || imp.CBS || {};
    const ibsNode = imp.IBSCBS?.gIBSCBS?.gIBSUF || imp.IBS || {};
    const cbsXml = numOrNull(cbsNode?.pCBS);
    const ibsXml = numOrNull(ibsNode?.pIBSUF);

    const isMonofasico = ['02', '04', '05'].includes(pisCst);
    const isServiceIss = Boolean(imp.ISSQN);

    const needsAttention =
      conflicts.length > 0 ||
      origins.icmsEffectiveRate === 'Não localizado' ||
      pisRate === null ||
      cofinsRate === null ||
      hasAnyCsosn ||
      hasIcmsSt ||
      isServiceIss;

    if (needsAttention) reviewCount++;
    else confidentCount++;

    items.push({
      id: crypto.randomUUID(),
      code: String(prod.cProd || `ITEM-${i + 1}`),
      description: String(prod.xProd || `Item ${i + 1}`),
      ncm: String(prod.NCM || ''),
      cfop: String(prod.CFOP || ''),
      cst: cst || '00',
      csosn: csosn || undefined,
      unit: String(prod.uCom || 'UN'),
      quantity: qty,
      unitPrice2026,
      priceDecimals: countDecimals(prod.vUnCom ?? unitPrice2026),
      discount,
      freightOther,
      icmsBase,
      icmsNominalRate,
      icmsDeferralRate,
      icmsValue,
      icmsEffectiveRate: null, // calculated from exact order in taxEngine
      pisRate,
      cofinsRate,
      ipi2026Rate: ipiRate ?? 0,
      ipi2027Mode: 'manter',
      difalResponsible: hasDifalNode ? 'vendedor' : 'nao_aplica',
      difalDestInternalRate: pICMSUFDest,
      difalInterRate: pICMSInter,
      fcpRate: pFCPUFDest,
      difalValueDoc: vICMSUFDest,
      fcpValueDoc: vFCPUFDest,
      cbsRate: cbsXml ?? 11.2,
      ibsRate: ibsXml ?? 0.1,
      cbsIbsInIcmsBase: true,
      isServiceIss,
      hasIcmsSt,
      isMonofasico,
      isExport: String(prod.CFOP || '').startsWith('7'),
      origins,
      conflicts,
    });
  }

  // Document-level total check (Section 4.4)
  const docTotalVProd = numOrNull(totalXml.vProd);
  if (docTotalVProd !== null && Math.abs(docTotalVProd - sumItemVProd) > 0.05) {
    warnings.push(
      `Conflito de totais no XML: soma dos itens (R$ ${sumItemVProd.toFixed(2)}) diverge do total vProd informado no cabeçalho (R$ ${docTotalVProd.toFixed(2)}).`
    );
    if (items[0]) {
      items[0].conflicts = items[0].conflicts || [];
      items[0].conflicts.push({
        field: 'vProdTotal',
        description: `Soma dos itens (${sumItemVProd.toFixed(2)}) ≠ total da nota (${docTotalVProd.toFixed(2)}).`,
        values: [
          { source: 'Soma dos itens', value: Number(sumItemVProd.toFixed(2)) },
          { source: 'ICMSTot.vProd', value: docTotalVProd },
        ],
      });
    }
  }

  let sellerRegime: SellerRegime = 'Não identificado';
  if (hasAnyCsosn) {
    sellerRegime = 'Simples Nacional';
  } else if (items.some((it) => it.pisRate === 0.65 && it.cofinsRate === 3.0)) {
    sellerRegime = 'Lucro Presumido';
  } else if (items.some((it) => it.pisRate === 1.65 && it.cofinsRate === 7.6)) {
    sellerRegime = 'Lucro Real';
  }

  const simulationInput: SimulationInput = {
    title: `NF-e ${ide.nNF || 'Importada'} — ${dest.xNome || 'Cliente'}`,
    sellerRegime,
    sellerCnpj: String(emit.CNPJ || ''),
    sellerUf,
    buyerName: String(dest.xNome || 'Cliente a confirmar'),
    buyerCnpj: String(dest.CNPJ || dest.CPF || ''),
    buyerUf,
    buyerMunicipio: String(dest.enderDest?.xMun || ''),
    buyerRegime: isFinalConsumer && !isIcmsContributor ? 'Consumidor Final' : 'Não sei',
    purchasePurpose: 'Não sei',
    isInterstate,
    isFinalConsumer,
    isIcmsContributor,
    isPurchaseDocument,
    documentNumber: String(ide.nNF || ''),
    documentSeries: String(ide.serie || ''),
    documentDate: String(ide.dhEmi || ide.dEmi || '').slice(0, 10),
    sourceType: 'XML',
    ruleVersion: DEFAULT_RULE_VERSION,
    items,
    show2026ComparisonInPdf: false,
  };

  return {
    success: true,
    sourceType: 'XML',
    simulationInput,
    summaryMessage: `Encontramos ${items.length} ${items.length === 1 ? 'item' : 'itens'}. ${confidentCount} ${confidentCount === 1 ? 'foi identificado' : 'foram identificados'} com segurança. ${reviewCount} ${reviewCount === 1 ? 'precisa' : 'precisam'} de conferência.`,
    confidentCount,
    reviewCount,
    warnings,
    ocrUsed: false,
  };
}

export function parseSpreadsheet(buffer: Buffer, filename: string): ParseDocumentResult {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer' });
  } catch {
    return {
      success: false,
      sourceType: 'PLANILHA',
      summaryMessage: 'Não foi possível abrir a planilha.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: false,
      errorMessage: 'Arquivo de planilha inválido ou corrompido.',
    };
  }

  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) {
    return {
      success: false,
      sourceType: 'PLANILHA',
      summaryMessage: 'Planilha vazia.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: false,
      errorMessage: 'A planilha não contém abas legíveis.',
    };
  }

  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(workbook.Sheets[firstSheet], { defval: '' });
  if (rows.length === 0) {
    return {
      success: false,
      sourceType: 'PLANILHA',
      summaryMessage: 'Nenhuma linha encontrada.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: false,
      errorMessage: 'A primeira aba da planilha está sem linhas de produtos.',
    };
  }

  const findCol = (row: Record<string, any>, aliases: string[], excludeAliases: string[] = []): unknown => {
    const keys = Object.keys(row);
    for (const alias of aliases) {
      const hit = keys.find((k) => {
        const lower = k.toLowerCase().trim();
        if (!lower.includes(alias)) return false;
        return !excludeAliases.some((ex) => lower.includes(ex));
      });
      if (hit !== undefined && row[hit] !== '') return row[hit];
    }
    return undefined;
  };

  const items: SimulationItemInput[] = [];
  let confidentCount = 0;
  let reviewCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const desc = String(findCol(row, ['descri', 'produto', 'item', 'nome']) || `Item ${i + 1}`);
    const code = String(findCol(row, ['cód', 'cod', 'sku', 'ref']) || `PLAN-${i + 1}`);
    const ncm = String(findCol(row, ['ncm']) || '');
    const cfop = String(findCol(row, ['cfop']) || '');
    const cst = String(findCol(row, ['cst']) || '00');
    const unit = String(findCol(row, ['unid', 'un', 'ucom']) || 'UN');
    const qty = numOrNull(findCol(row, ['qtd', 'quant'])) ?? 1;
    const price = numOrNull(findCol(row, ['preço', 'preco', 'valor unit', 'vun', 'unit'])) ?? 0;
    const icms = numOrNull(
      findCol(row, ['alíquota icms', 'aliquota icms', 'icms %', 'picms', 'icms'], ['diferid', 'dif', 'st', 'desoner', 'retid', 'base', 'vbc'])
    );
    const ipi = numOrNull(findCol(row, ['alíquota ipi', 'aliquota ipi', 'ipi %', 'pipi', 'ipi'], ['base', 'vbc']));
    const pis = numOrNull(findCol(row, ['alíquota pis', 'aliquota pis', 'pis %', 'ppis', 'pis'], ['base', 'vbc', 'cofins']));
    const cofins = numOrNull(findCol(row, ['alíquota cofins', 'aliquota cofins', 'cofins %', 'pcofins', 'cofins'], ['base', 'vbc']));

    const origins: Record<string, OriginLabel> = {
      unitPrice2026: price > 0 ? 'Encontrado na planilha' : 'Precisa conferir',
      icmsEffectiveRate: icms !== null ? 'Encontrado na planilha' : 'Não localizado',
      pisRate: pis !== null ? 'Encontrado na planilha' : 'Não localizado',
      cofinsRate: cofins !== null ? 'Encontrado na planilha' : 'Não localizado',
      ipi2026Rate: ipi !== null ? 'Encontrado na planilha' : 'Não localizado',
    };

    const hasAll = price > 0 && icms !== null && pis !== null && cofins !== null;
    if (hasAll) confidentCount++;
    else reviewCount++;

    items.push({
      id: crypto.randomUUID(),
      code,
      description: desc,
      ncm,
      cfop,
      cst,
      unit,
      quantity: qty,
      unitPrice2026: price,
      priceDecimals: 2,
      icmsEffectiveRate: icms,
      pisRate: pis,
      cofinsRate: cofins,
      ipi2026Rate: ipi ?? 0,
      ipi2027Mode: 'manter',
      difalResponsible: 'nao_aplica',
      cbsRate: 11.2,
      ibsRate: 0.1,
      cbsIbsInIcmsBase: true,
      origins,
    });
  }

  const warnings: string[] = [];
  if (items.some((it) => it.icmsEffectiveRate === null || it.pisRate === null)) {
    warnings.push(
      'Esta planilha não contém todas as alíquotas fiscais. Não inventamos impostos: informe o perfil fiscal ou vincule uma nota fiscal de venda complementar.'
    );
  }

  return {
    success: true,
    sourceType: 'PLANILHA',
    simulationInput: {
      title: `Planilha ${filename}`,
      sellerRegime: 'Não identificado',
      buyerName: 'Cliente a confirmar',
      buyerUf: '',
      buyerRegime: 'Não sei',
      purchasePurpose: 'Não sei',
      isInterstate: false,
      isFinalConsumer: false,
      isIcmsContributor: true,
      sourceType: 'PLANILHA',
      ruleVersion: DEFAULT_RULE_VERSION,
      items,
      show2026ComparisonInPdf: false,
    },
    summaryMessage: `Encontramos ${items.length} ${items.length === 1 ? 'item' : 'itens'} na planilha (${confidentCount} completos, ${reviewCount} pendentes).`,
    confidentCount,
    reviewCount,
    warnings,
    ocrUsed: false,
  };
}

async function runOcrWithGemini(
  buffer: Buffer,
  mimeType: string,
  filename: string,
  extractedText?: string
): Promise<ParseDocumentResult> {
  const hasExtractedText = Boolean(extractedText && extractedText.replace(/\s+/g, '').length >= 40);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      success: false,
      sourceType: hasExtractedText ? 'PDF' : 'OCR',
      summaryMessage: 'Leitura automática de imagem/PDF digitalizado indisponível no momento.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [
        'O serviço externo de OCR (chave GEMINI_API_KEY) não está configurado neste ambiente. O arquivo foi preservado, mas é necessário enviar XML/PDF com texto/planilha ou preencher manualmente.',
      ],
      ocrUsed: false,
      errorMessage:
        'OCR não configurado neste ambiente (GEMINI_API_KEY ausente). Envie um XML da NF-e, PDF com texto, planilha ou preencha manualmente.',
    };
  }

  const controller = new AbortController();
  const timeoutMs = 30000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const promptText = [
      'Extraia os dados fiscais e comerciais desta nota fiscal, pedido de venda ou proposta comercial brasileira em JSON estrito.',
      'Nunca invente valores ausentes: retorne null se não estiver legível.',
      'REGRA CRÍTICA SOBRE ICMS E ICMS DIFERIDO (DIFERIMENTO PARCIAL):',
      '- Para icmsBase e icmsValue, use EXCLUSIVAMENTE a linha/campo "ICMS" (nunca "ICMS diferido", ICMS ST, ICMS desonerado ou ICMS retido).',
      '- Se houver "ICMS diferido", coloque o valor da coluna Valor do "ICMS diferido" apenas em icmsDiferidoValue (e NUNCA use a Base de cálculo do ICMS diferido como icmsValue!).',
      '- ATENÇÃO: Muitos pedidos/propostas exibem na linha do item "ICMS | 17,00% | 21.599,99" e logo abaixo "ICMS diferido | 29,41% | 9.000,01" sobre um item de 180.000,00. Nesse caso, 17,00% é apenas a alíquota nominal; o ICMS efetivo da operação é 21.599,99 (12,00%).',
      '- Sempre preencha icmsBase do item com a base de cálculo do ICMS do item (ou o valor total do produto do item quando não houver outra base) e icmsValue com o Valor efetivo destacado na linha "ICMS" (ex: 21.599,99 no item; 40.223,98 no quadro de totais).',
      '- Exemplo nos totais: se o quadro mostrar "ICMS | Base 335.200,00 | Valor 40.223,98" e "ICMS diferido | Base 56.984,00 | Valor 16.760,02", extraia taxSummary.icmsBase=335200, taxSummary.icmsValue=40223.98, taxSummary.icmsDiferidoValue=16760.02 (NUNCA 56984!).',
      '- Se o documento trouxer quadro resumo de impostos com Base de cálculo e Valor, extraia base e valor no objeto taxSummary (e nos itens, quando aplicável).',
    ].join('\n');

    const parts: any[] = hasExtractedText
      ? [
          {
            text: `${promptText}\n\nTEXTO EXTRAÍDO DO DOCUMENTO (${filename}):\n${extractedText!.slice(0, 25000)}`,
          },
        ]
      : [
          {
            inlineData: {
              mimeType,
              data: buffer.toString('base64'),
            },
          },
          {
            text: promptText,
          },
        ];

    const generationPromise = ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: { parts },
      config: {
        abortSignal: controller.signal,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            sellerCnpj: { type: Type.STRING },
            sellerUf: { type: Type.STRING },
            buyerName: { type: Type.STRING },
            buyerCnpj: { type: Type.STRING },
            buyerUf: { type: Type.STRING },
            documentNumber: { type: Type.STRING },
            taxSummary: {
              type: Type.OBJECT,
              properties: {
                icmsBase: { type: Type.NUMBER },
                icmsValue: { type: Type.NUMBER },
                icmsRate: { type: Type.NUMBER },
                icmsDiferidoValue: { type: Type.NUMBER },
                ipiBase: { type: Type.NUMBER },
                ipiValue: { type: Type.NUMBER },
                ipiRate: { type: Type.NUMBER },
                pisBase: { type: Type.NUMBER },
                pisValue: { type: Type.NUMBER },
                pisRate: { type: Type.NUMBER },
                cofinsBase: { type: Type.NUMBER },
                cofinsValue: { type: Type.NUMBER },
                cofinsRate: { type: Type.NUMBER },
              },
            },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  code: { type: Type.STRING },
                  description: { type: Type.STRING },
                  ncm: { type: Type.STRING },
                  cfop: { type: Type.STRING },
                  unit: { type: Type.STRING },
                  quantity: { type: Type.NUMBER },
                  unitPrice2026: { type: Type.NUMBER },
                  icmsBase: { type: Type.NUMBER },
                  icmsValue: { type: Type.NUMBER },
                  icmsRate: { type: Type.NUMBER },
                  icmsDiferidoValue: { type: Type.NUMBER },
                  ipiBase: { type: Type.NUMBER },
                  ipiValue: { type: Type.NUMBER },
                  ipiRate: { type: Type.NUMBER },
                  pisBase: { type: Type.NUMBER },
                  pisValue: { type: Type.NUMBER },
                  pisRate: { type: Type.NUMBER },
                  cofinsBase: { type: Type.NUMBER },
                  cofinsValue: { type: Type.NUMBER },
                  cofinsRate: { type: Type.NUMBER },
                },
              },
            },
          },
        },
      },
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => {
        reject(new Error('Tempo limite excedido ao ler o documento.'));
      });
    });

    const response = await Promise.race([generationPromise, timeoutPromise]);

    const parsed = JSON.parse((response.text || '{}').trim());
    const rawItems: any[] = Array.isArray(parsed.items) ? parsed.items : [];
    if (rawItems.length === 0) {
      return {
        success: false,
        sourceType: hasExtractedText ? 'PDF' : 'OCR',
        summaryMessage: 'Leitura automática não identificou itens legíveis.',
        confidentCount: 0,
        reviewCount: 0,
        warnings: ['O documento não apresentou tabela de itens legível.'],
        ocrUsed: !hasExtractedText,
        errorMessage: 'Não foi possível identificar itens legíveis no documento. Tente um arquivo mais nítido ou preencha manualmente.',
      };
    }

    const summary = parsed.taxSummary || {};
    const summaryIcmsBase = numOrNull(summary.icmsBase);
    let summaryIcmsValue = numOrNull(summary.icmsValue);
    const summaryIcmsDiferido = numOrNull(summary.icmsDiferidoValue) ?? 0;

    // Guard against Gemini picking nominal ICMS (base * nominalRate = total nominal) as icmsValue when deferral is present
    if (
      summaryIcmsBase !== null &&
      summaryIcmsBase > 0 &&
      summaryIcmsValue !== null &&
      summaryIcmsDiferido > 0 &&
      typeof summary.icmsRate === 'number' &&
      summary.icmsRate > 0
    ) {
      const expectedNominal = (summaryIcmsBase * summary.icmsRate) / 100;
      if (Math.abs(summaryIcmsValue - expectedNominal) <= 1.0 && summaryIcmsValue > summaryIcmsDiferido) {
        summaryIcmsValue = Number((summaryIcmsValue - summaryIcmsDiferido).toFixed(2));
      }
    }

    const summaryIcmsFromBaseVal = calcRateFromBaseAndValue(summaryIcmsBase, summaryIcmsValue);
    const summaryIcms =
      summaryIcmsFromBaseVal ??
      (typeof summary.icmsRate === 'number' ? summary.icmsRate : null);
    const summaryPis =
      calcRateFromBaseAndValue(numOrNull(summary.pisBase), numOrNull(summary.pisValue)) ??
      (typeof summary.pisRate === 'number' ? summary.pisRate : null);
    const summaryCofins =
      calcRateFromBaseAndValue(numOrNull(summary.cofinsBase), numOrNull(summary.cofinsValue)) ??
      (typeof summary.cofinsRate === 'number' ? summary.cofinsRate : null);
    const summaryIpi =
      calcRateFromBaseAndValue(numOrNull(summary.ipiBase), numOrNull(summary.ipiValue)) ??
      (typeof summary.ipiRate === 'number' ? summary.ipiRate : null);

    const originLabel = hasExtractedText ? 'Encontrado no PDF' : 'Extraído por OCR';
    const items: SimulationItemInput[] = rawItems.map((it, idx) => {
      const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
      const unitPrice = Number(it.unitPrice2026) || 0;
      const itemTotal = qty * unitPrice;

      const itIcmsBase = numOrNull(it.icmsBase);
      let itIcmsValue = numOrNull(it.icmsValue);
      const itIcmsDiferido = numOrNull(it.icmsDiferidoValue) ?? 0;

      // Resolve effective item ICMS base (explicit icmsBase, or itemTotal when icmsValue is present)
      const effectiveItemBase =
        itIcmsBase !== null && itIcmsBase > 0
          ? itIcmsBase
          : itIcmsValue !== null && itemTotal > 0
            ? itemTotal
            : null;

      if (
        effectiveItemBase !== null &&
        effectiveItemBase > 0 &&
        itIcmsValue !== null &&
        itIcmsDiferido > 0 &&
        typeof it.icmsRate === 'number' &&
        it.icmsRate > 0
      ) {
        const expectedNominal = (effectiveItemBase * it.icmsRate) / 100;
        if (Math.abs(itIcmsValue - expectedNominal) <= 1.0 && itIcmsValue > itIcmsDiferido) {
          itIcmsValue = Number((itIcmsValue - itIcmsDiferido).toFixed(2));
        }
      }

      const itRateFromVal = calcRateFromBaseAndValue(effectiveItemBase, itIcmsValue);
      const hasDeferral = itIcmsDiferido > 0 || summaryIcmsDiferido > 0;

      // Always prefer effective Valor/Base rate over nominal printed % whenever deferral or discrepancy exists
      const icmsRate =
        itRateFromVal ??
        (hasDeferral && summaryIcmsFromBaseVal !== null
          ? summaryIcmsFromBaseVal
          : typeof it.icmsRate === 'number'
            ? summaryIcmsFromBaseVal !== null && Math.abs(it.icmsRate - summaryIcmsFromBaseVal) > 0.05
              ? summaryIcmsFromBaseVal
              : it.icmsRate
            : summaryIcms);

      const pisRate =
        (typeof it.pisRate === 'number' ? it.pisRate : null) ??
        calcRateFromBaseAndValue(numOrNull(it.pisBase), numOrNull(it.pisValue)) ??
        summaryPis;
      const cofinsRate =
        (typeof it.cofinsRate === 'number' ? it.cofinsRate : null) ??
        calcRateFromBaseAndValue(numOrNull(it.cofinsBase), numOrNull(it.cofinsValue)) ??
        summaryCofins;
      const ipiRate =
        calcRateFromBaseAndValue(numOrNull(it.ipiBase), numOrNull(it.ipiValue)) ??
        (typeof it.ipiRate === 'number' ? it.ipiRate : summaryIpi);

      return {
        id: crypto.randomUUID(),
        code: String(it.code || `${hasExtractedText ? 'PDF' : 'OCR'}-${idx + 1}`),
        description: String(it.description || `Item extraído ${idx + 1}`),
        ncm: String(it.ncm || ''),
        cfop: String(it.cfop || ''),
        cst: '00',
        unit: String(it.unit || 'UN'),
        quantity: qty,
        unitPrice2026: unitPrice,
        priceDecimals: 2,
        icmsBase: itIcmsBase ?? (itIcmsValue !== null && itemTotal > 0 ? itemTotal : null),
        icmsValue: itIcmsValue,
        icmsEffectiveRate: icmsRate,
        pisRate,
        cofinsRate,
        ipi2026Rate: ipiRate ?? 0,
        ipi2027Mode: 'manter',
        difalResponsible: 'nao_aplica',
        cbsRate: 11.2,
        ibsRate: 0.1,
        cbsIbsInIcmsBase: true,
        origins: {
          unitPrice2026: originLabel,
          icmsEffectiveRate: icmsRate !== null ? originLabel : 'Não localizado',
          pisRate: pisRate !== null ? originLabel : 'Não localizado',
          cofinsRate: cofinsRate !== null ? originLabel : 'Não localizado',
          ipi2026Rate: ipiRate !== null ? originLabel : 'Não localizado',
        },
      };
    });

    return {
      success: true,
      sourceType: hasExtractedText ? 'PDF' : 'OCR',
      simulationInput: {
        title: `${hasExtractedText ? 'PDF' : 'OCR'} — ${filename}`,
        sellerRegime: 'Não identificado',
        sellerCnpj: parsed.sellerCnpj || '',
        sellerUf: parsed.sellerUf || '',
        buyerName: parsed.buyerName || 'Cliente a confirmar',
        buyerCnpj: parsed.buyerCnpj || '',
        buyerUf: parsed.buyerUf || '',
        buyerRegime: 'Não sei',
        purchasePurpose: 'Não sei',
        isInterstate: Boolean(parsed.sellerUf && parsed.buyerUf && parsed.sellerUf !== parsed.buyerUf),
        isFinalConsumer: false,
        isIcmsContributor: true,
        documentNumber: parsed.documentNumber || '',
        sourceType: hasExtractedText ? 'PDF' : 'OCR',
        ruleVersion: DEFAULT_RULE_VERSION,
        items,
        show2026ComparisonInPdf: false,
      },
      summaryMessage: hasExtractedText
        ? `Encontramos ${items.length} ${items.length === 1 ? 'item' : 'itens'} no PDF. Confira os campos extraídos antes de calcular.`
        : `Encontramos ${items.length} ${items.length === 1 ? 'item' : 'itens'} na imagem. Confira os campos extraídos antes de calcular.`,
      confidentCount: 0,
      reviewCount: items.length,
      warnings: [],
      ocrUsed: !hasExtractedText,
    };
  } catch (err: any) {
    return {
      success: false,
      sourceType: hasExtractedText ? 'PDF' : 'OCR',
      summaryMessage: 'Falha ao executar leitura automática.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: !hasExtractedText,
      errorMessage: `Erro na leitura automática: ${err?.message || 'falha de leitura'}. Você pode preencher os dados manualmente.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function parsePdfBuffer(buffer: Buffer, filename: string): Promise<ParseDocumentResult> {
  let extractedText = '';
  try {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const uint8 = new Uint8Array(buffer);
    const loadingTask = pdfjsLib.getDocument({ data: uint8, verbosity: 0 });
    const pdfDoc = await loadingTask.promise;
    const pages: string[] = [];
    for (let p = 1; p <= Math.min(pdfDoc.numPages, 15); p++) {
      const page = await pdfDoc.getPage(p);
      const content = await page.getTextContent();
      const strings = content.items.map((it: any) => it.str || '');
      pages.push(strings.join(' '));
    }
    extractedText = pages.join('\n').trim();
  } catch {
    extractedText = '';
  }

  // If scanned PDF (very little selectable text), route to OCR
  if (extractedText.replace(/\s+/g, '').length < 40) {
    return runOcrWithGemini(buffer, 'application/pdf', filename);
  }

  // Extract structured fields from PDF text (ignoring ICMS diferido / ST / desonerado)
  const cnpjMatches = extractedText.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g) || [];
  const ufMatch = extractedText.match(/\bUF[:\s]+([A-Z]{2})\b/i);
  const icmsPctMatch = extractedText.match(
    /\bICMS\b(?![^\n\r]{0,25}(?:diferido|st|desonerado|retido))[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i
  );
  const ipiPctMatch = extractedText.match(/\bIPI\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
  const pisPctMatch = extractedText.match(/\bPIS\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
  const cofinsPctMatch = extractedText.match(/\bCOFINS\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);

  // Extract Base de cálculo + Valor rows (e.g. "ICMS 12.935,01 1.552,20", never "ICMS diferido 2.198,95 646,75")
  const icmsTableMatch = extractedText.match(
    /\bICMS\b(?!\s*(?:diferido|st|desonerado|retido))[:|\-\s]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})[\s|]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/i
  );
  const ipiTableMatch = extractedText.match(
    /\bIPI\b[:|\-\s]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})[\s|]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/i
  );
  const pisTableMatch = extractedText.match(
    /\bPIS\b[:|\-\s]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})[\s|]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/i
  );
  const cofinsTableMatch = extractedText.match(
    /\bCOFINS\b[:|\-\s]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})[\s|]+(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/i
  );

  const detectedIcmsBase = icmsTableMatch ? numOrNull(icmsTableMatch[1]) : null;
  const detectedIcmsValue = icmsTableMatch ? numOrNull(icmsTableMatch[2]) : null;
  const detectedIcmsRate =
    calcRateFromBaseAndValue(detectedIcmsBase, detectedIcmsValue) ??
    (icmsPctMatch ? numOrNull(icmsPctMatch[1]) : null);
  const detectedIpiRate =
    (ipiPctMatch ? numOrNull(ipiPctMatch[1]) : null) ??
    (ipiTableMatch ? calcRateFromBaseAndValue(numOrNull(ipiTableMatch[1]), numOrNull(ipiTableMatch[2])) : null);
  const detectedPisRate =
    (pisPctMatch ? numOrNull(pisPctMatch[1]) : null) ??
    (pisTableMatch ? calcRateFromBaseAndValue(numOrNull(pisTableMatch[1]), numOrNull(pisTableMatch[2])) : null);
  const detectedCofinsRate =
    (cofinsPctMatch ? numOrNull(cofinsPctMatch[1]) : null) ??
    (cofinsTableMatch ? calcRateFromBaseAndValue(numOrNull(cofinsTableMatch[1]), numOrNull(cofinsTableMatch[2])) : null);

  // Extract line items matching common patterns: CODE DESCRIPTION NCM CFOP UN QTY UNIT_PRICE
  const lines = extractedText.split(/\n+/);
  const items: SimulationItemInput[] = [];

  // Pattern for NCM + CFOP + numeric values
  const itemRegex = /([A-Z0-9_-]{2,20})\s+(.{4,60}?)\s+(\d{8})\s+(\d{4})\s+([A-Z]{1,4})\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d{2,4}))/g;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(extractedText)) !== null) {
    const qty = numOrNull(m[6]) ?? 1;
    const price = numOrNull(m[7]) ?? 0;

    items.push({
      id: crypto.randomUUID(),
      code: m[1].trim(),
      description: m[2].trim(),
      ncm: m[3],
      cfop: m[4],
      cst: '00',
      unit: m[5],
      quantity: qty,
      unitPrice2026: price,
      priceDecimals: 2,
      icmsBase: detectedIcmsBase,
      icmsValue: detectedIcmsValue,
      icmsEffectiveRate: detectedIcmsRate,
      pisRate: detectedPisRate,
      cofinsRate: detectedCofinsRate,
      ipi2026Rate: detectedIpiRate ?? 0,
      ipi2027Mode: 'manter',
      difalResponsible: 'nao_aplica',
      cbsRate: 11.2,
      ibsRate: 0.1,
      cbsIbsInIcmsBase: true,
      origins: {
        unitPrice2026: 'Encontrado no PDF',
        icmsEffectiveRate: detectedIcmsRate !== null ? 'Encontrado no PDF' : 'Precisa conferir',
        pisRate: detectedPisRate !== null ? 'Encontrado no PDF' : 'Não localizado',
        cofinsRate: detectedCofinsRate !== null ? 'Encontrado no PDF' : 'Não localizado',
        ipi2026Rate: detectedIpiRate !== null ? 'Encontrado no PDF' : 'Não localizado',
      },
    });
  }

  // If structured NCM+CFOP lines weren't found and GEMINI_API_KEY is available, extract from already-parsed PDF text using fast flash-lite
  if (items.length === 0) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
      const ocrFallback = await runOcrWithGemini(buffer, 'application/pdf', filename, extractedText);
      if (ocrFallback.success) {
        return ocrFallback;
      }
    }
  }

  // Fallback for simpler PDF quote with "R$ X,XX"
  if (items.length === 0) {
    const priceMatches = extractedText.match(/R\$\s*(\d+(?:\.\d{3})*,\d{2})/g) || [];
    const firstPrice = priceMatches[0] ? numOrNull(priceMatches[0]) : null;
    if (firstPrice !== null && firstPrice > 0) {
      items.push({
        id: crypto.randomUUID(),
        code: 'PDF-1',
        description: lines[0]?.slice(0, 80) || `Item extraído de ${filename}`,
        ncm: (extractedText.match(/\b\d{8}\b/) || [''])[0],
        cfop: (extractedText.match(/\b[56]\d{3}\b/) || [''])[0],
        cst: '00',
        unit: 'UN',
        quantity: 1,
        unitPrice2026: firstPrice,
        priceDecimals: 2,
        icmsBase: detectedIcmsBase,
        icmsValue: detectedIcmsValue,
        icmsEffectiveRate: detectedIcmsRate,
        pisRate: detectedPisRate,
        cofinsRate: detectedCofinsRate,
        ipi2026Rate: detectedIpiRate ?? 0,
        ipi2027Mode: 'manter',
        difalResponsible: 'nao_aplica',
        cbsRate: 11.2,
        ibsRate: 0.1,
        cbsIbsInIcmsBase: true,
        origins: {
          unitPrice2026: 'Encontrado no PDF',
          icmsEffectiveRate: detectedIcmsRate !== null ? 'Encontrado no PDF' : 'Precisa conferir',
          pisRate: detectedPisRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          cofinsRate: detectedCofinsRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          ipi2026Rate: detectedIpiRate !== null ? 'Encontrado no PDF' : 'Não localizado',
        },
      });
    }
  }

  if (items.length === 0) {
    return {
      success: false,
      sourceType: 'PDF',
      summaryMessage: 'PDF com texto lido, mas sem itens estruturados identificáveis.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: ['O texto do PDF não continha preços ou itens em padrão reconhecível.'],
      ocrUsed: false,
      errorMessage:
        'Lemos o texto do PDF, mas não encontramos itens com preço unitário identificável. Envie o XML da NF-e, uma planilha ou preencha manualmente.',
    };
  }

  return {
    success: true,
    sourceType: 'PDF',
    simulationInput: {
      title: `PDF — ${filename}`,
      sellerRegime: 'Não identificado',
      sellerCnpj: cnpjMatches[0] || '',
      sellerUf: ufMatch ? ufMatch[1].toUpperCase() : '',
      buyerName: 'Cliente extraído do PDF (conferir)',
      buyerCnpj: cnpjMatches[1] || '',
      buyerUf: '',
      buyerRegime: 'Não sei',
      purchasePurpose: 'Não sei',
      isInterstate: false,
      isFinalConsumer: false,
      isIcmsContributor: true,
      sourceType: 'PDF',
      ruleVersion: DEFAULT_RULE_VERSION,
      items,
      show2026ComparisonInPdf: false,
    },
    summaryMessage: `Encontramos ${items.length} ${items.length === 1 ? 'item' : 'itens'} no PDF. Confira os campos extraídos antes de calcular.`,
    confidentCount: 0,
    reviewCount: items.length,
    warnings: [],
    ocrUsed: false,
  };
}

export async function parseUploadedDocument(params: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
  companyCnpj?: string;
}): Promise<ParseDocumentResult> {
  const securityError = validateFileSecurity(params.filename, params.buffer);
  if (securityError) {
    return {
      success: false,
      sourceType: 'PLANILHA',
      summaryMessage: 'Arquivo recusado na validação.',
      confidentCount: 0,
      reviewCount: 0,
      warnings: [],
      ocrUsed: false,
      errorMessage: securityError,
    };
  }

  const ext = path.extname(params.filename).toLowerCase();
  if (ext === '.xml') {
    return parseNfeXml(params.buffer.toString('utf8'), params.companyCnpj);
  }
  if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
    return parseSpreadsheet(params.buffer, params.filename);
  }
  if (ext === '.pdf') {
    return parsePdfBuffer(params.buffer, params.filename);
  }
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/jpeg';
    return runOcrWithGemini(params.buffer, mime, params.filename);
  }

  return {
    success: false,
    sourceType: 'PLANILHA',
    summaryMessage: 'Formato não reconhecido.',
    confidentCount: 0,
    reviewCount: 0,
    warnings: [],
    ocrUsed: false,
    errorMessage: 'Formato de arquivo não suportado.',
  };
}
