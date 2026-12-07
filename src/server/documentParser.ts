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

const PDF_UNITS =
  '(?:UN|UND|UNID|PC|PÇ|PCS|KG|GR|G|CJ|CONJ|CX|MT|M|M2|M3|M²|M³|CM|MM|L|LT|ML|PAR|KIT|JG|RL|FD|TON|PCT|SC|BD|GL|HR|SV|BL|FR|TB)\\.?';

const BR_UFS =
  'AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO';

function parseBrNumber(raw: string): number | null {
  if (!raw) return null;
  let s = raw.replace(/[R$\s%]/g, '').trim();
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function isIgnoredSummaryLine(line: string): boolean {
  return /^(?:total|subtotal|valor\s+total|frete|seguro|desconto|outras\s+despesas|base\s+de\s+c[aá]lculo|imposto\b|ipi\b|pis\b|cofins\b|icms\b|cbs\b|ibs\b|cr[eé]ditos?\b|custo\s+estimado|c[oó]digo\s|descri[cç][aã]o\s|#\s+item|parcela\b|duplicata\b|vencimento\b|fatura\b|pagamento\b|condi[cç][õo]es\b|observa[cç][õo]es\b|dados\s+adicionais|validade\b|prazo\b)/i.test(
    line.trim()
  );
}

function cleanPdfDescription(text: string): string {
  return text
    .replace(/\bC[oó]digo\s+externo\s*:.*$/i, '')
    .replace(/\bC[oó]d\.?\s*Ext\.?\s*:.*$/i, '')
    .replace(/\bRefer[eê]ncia\s*:.*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—·:\s]+|[-–—·:\s]+$/g, '')
    .trim();
}

function isPdfMetadataNoiseLine(text: string): boolean {
  const t = text.trim();
  if (!t || t.length < 3) return true;
  if (/^[\d.,%\sR$/#\-–—]+$/.test(t)) return true;
  if (/^(?:c[oó]digo(?:\s+externo)?|c[oó]d\.?\s*ext\.?|ncm|cfop|cst|csosn|entrega|prazo|observa[cç][õo]es?|icms(?:\s+diferido)?|ipi|pis|cofins|base\s+de\s+c[aá]lculo|valor\s+total|subtotal|totais?)\b/i.test(t)) {
    return true;
  }
  return !/[A-Za-zÀ-ÿ]{3,}/.test(t);
}

function sanitizeExtractedPartyName(raw: string): string {
  return raw
    .replace(/\s+(?:CNPJ|CPF|I\.?E\.?|Inscri[cç][aã]o\s+Estadual|UF|Fone|Tel(?:efone)?|E-?mail|CEP|End(?:ere[cç]o)?|Emiss[ãa]o|Data|Validade)\s*:?.*$/i, '')
    .replace(/\s*\(\s*\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}.*$/i, '')
    .replace(/^[:\s\-–—]+|[:\s\-–—]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNonBuyerPartyCandidate(raw: string): boolean {
  const t = raw.trim();
  if (!t || t.length < 3) return true;
  if (!/[A-Za-zÀ-ÿ]{3,}/.test(t)) return true;
  if (/^\s*(?:emiss[ãa]o|emitido|data|validade|vencimento|n[uú]mero|n[º°]|pedido|proposta|or[cç]amento|p[áa]gina|p[áa]g\.?|cnpj|cpf|ie|i\.?e\.?|inscri[cç][aã]o|endere[cç]o|end\.?|rua|av\.?|avenida|rodovia|estrada|bairro|cep|cidade|munic[ií]pio|destino|uf|fone|tel|telefone|cel|whatsapp|e-?mail|site|entrega|prazo|pagamento|condi[cç][õo]es?|regras?|status|situa[cç][ãa]o|vendedor|representante|fornecedor|emitente|item|c[oó]digo|descri[cç][aã]o|empresa|cliente|destinat[áa]rio|comprador|sacado|tomador|dados\s+do|prazo|vista|combinar|partir|seguir)\b/i.test(t)) {
    return true;
  }
  // Reject standalone date strings or short strings dominated by dates/numbers (e.g. "02/12/26", "Emissão 02/12/26")
  if (/\d{1,2}\/\d{1,2}\/\d{2,4}/.test(t)) {
    const withoutDates = t.replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, '').replace(/[^A-Za-zÀ-ÿ]+/g, ' ').trim();
    if (withoutDates.length < 6 || /^(?:emiss[ãa]o|data|validade|vencimento|entrega|prazo)$/i.test(withoutDates)) {
      return true;
    }
  }
  return false;
}

async function extractPdfHeaderPartyWithGemini(
  headerText: string,
  companyCnpj?: string
): Promise<{
  buyerName?: string;
  buyerCnpj?: string;
  buyerUf?: string;
  buyerMunicipio?: string;
  sellerCnpj?: string;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || !headerText.trim()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: 7000, headers: { 'User-Agent': 'aistudio-build' } },
    });
    const prompt = [
      'Extraia APENAS os dados do DESTINATÁRIO / CLIENTE (comprador) e do emitente deste cabeçalho de proposta/pedido/nota fiscal brasileira.',
      companyCnpj ? `O CNPJ da empresa emitente (vendedora) é ${companyCnpj} — NÃO retorne o emitente como comprador.` : '',
      'Nunca retorne datas (ex: Emissão 02/12/26), números de proposta ou rótulos como buyerName. Se não encontrar, retorne string vazia.',
      '',
      headerText.slice(0, 4500),
    ]
      .filter(Boolean)
      .join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: [{ text: prompt }],
      config: {
        abortSignal: controller.signal,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            buyerName: { type: Type.STRING },
            buyerCnpj: { type: Type.STRING },
            buyerUf: { type: Type.STRING },
            buyerMunicipio: { type: Type.STRING },
            sellerCnpj: { type: Type.STRING },
          },
        },
      },
    });
    const parsed = JSON.parse((response.text || '{}').trim());
    return parsed || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function parsePdfBuffer(
  buffer: Buffer,
  filename: string,
  companyCnpj?: string
): Promise<ParseDocumentResult> {
  const rows: string[] = [];
  const rowTokensList: Array<Array<{ x: number; str: string }>> = [];
  try {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const uint8 = new Uint8Array(buffer);
    const loadingTask = pdfjsLib.getDocument({ data: uint8, verbosity: 0 });
    const pdfDoc = await loadingTask.promise;
    for (let p = 1; p <= Math.min(pdfDoc.numPages, 15); p++) {
      const page = await pdfDoc.getPage(p);
      const content = await page.getTextContent();
      const rawItems: Array<{ x: number; y: number; str: string }> = [];
      for (const it of content.items as any[]) {
        const str = String(it.str || '').trim();
        if (!str) continue;
        rawItems.push({
          x: Number(it.transform?.[4] ?? 0),
          y: Number(it.transform?.[5] ?? 0),
          str,
        });
      }
      rawItems.sort((a, b) => b.y - a.y || a.x - b.x);
      const clusters: Array<{ anchorY: number; tokens: Array<{ x: number; str: string }> }> = [];
      for (const item of rawItems) {
        const last = clusters[clusters.length - 1];
        if (last && Math.abs(last.anchorY - item.y) <= 4.2) {
          last.tokens.push({ x: item.x, str: item.str });
        } else {
          clusters.push({ anchorY: item.y, tokens: [{ x: item.x, str: item.str }] });
        }
      }
      for (const cluster of clusters) {
        cluster.tokens.sort((a, b) => a.x - b.x);
        const line = cluster.tokens.map((c) => c.str).join(' ').replace(/\s+/g, ' ').trim();
        if (line) {
          rows.push(line);
          rowTokensList.push(cluster.tokens);
        }
      }
    }
  } catch {
    rows.length = 0;
    rowTokensList.length = 0;
  }

  const extractedText = rows.join('\n').trim();

  // If scanned PDF (very little selectable text), route to OCR
  if (extractedText.replace(/\s+/g, '').length < 40) {
    return runOcrWithGemini(buffer, 'application/pdf', filename);
  }

  // Extract buyer/seller metadata from header rows (column-aware across common Brazilian ERP layouts)
  const cleanCompanyCnpj = (companyCnpj || '').replace(/\D/g, '');
  const cnpjEntries: Array<{ formatted: string; digits: string; rowIdx: number }> = [];
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const matches = rows[rIdx].match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g) || [];
    for (const m of matches) {
      const digits = m.replace(/\D/g, '');
      if (!cnpjEntries.some((e) => e.digits === digits)) {
        cnpjEntries.push({ formatted: m, digits, rowIdx: rIdx });
      }
    }
  }

  const pickTokensInColumn = (
    tokens: Array<{ x: number; str: string }>,
    anchorX: number | undefined,
    fallbackRow: string
  ): string => {
    if (anchorX === undefined || tokens.length === 0) return fallbackRow;
    if (anchorX >= 200) {
      const right = tokens.filter((t) => t.x >= anchorX - 45).map((t) => t.str).join(' ').trim();
      return right || fallbackRow;
    }
    const hasRightColumn = tokens.some((t) => t.x >= 280);
    if (hasRightColumn) {
      const left = tokens.filter((t) => t.x < 280).map((t) => t.str).join(' ').trim();
      if (left) return left;
    }
    return fallbackRow;
  };

  const headerScanLimit = Math.min(rows.length, 65);
  const buyerHeaderLabelsRe =
    /(?:DESTINAT[ÁA]RIO\s*\/\s*CLIENTE|DADOS\s+DO\s+(?:CLIENTE|DESTINAT[ÁA]RIO|COMPRADOR)|DESTINAT[ÁA]RIO|CLIENTE|COMPRADOR|SACADO|TOMADOR|PROPOSTA\s+PARA|OR[ÇC]AMENTO\s+PARA|RAZ[ÃA]O\s+SOCIAL\s+DO\s+CLIENTE|A\/C)\s*:?\s*(.*)/i;

  let buyerName = '';
  let buyerRowIdx = -1;

  for (let i = 0; i < headerScanLimit; i++) {
    const row = rows[i];
    const rowTokens = rowTokensList[i] || [];

    // Stop scanning party headers once the product table begins
    if (/^(?:item|c[oó]d(?:igo)?)\s+.*(?:descri[cç][aã]o|produto|ncm|qtd|qtde)/i.test(row)) {
      break;
    }

    // Pattern 1: "À" or "A:" standalone or as a column token (Bling / 3P Projetos / ERP quotes)
    const aToken = rowTokens.find((t) => /^[ÀA]:?$/.test(t.str.trim()));
    const startsWithNonPartyA = /^A\s+(?:prazo|vista|combinar|partir|seguir|\d)/i.test(row);
    if ((/^[ÀA]:?$/.test(row) || aToken) && !startsWithNonPartyA) {
      if (aToken && !/^[ÀA]:?$/.test(row)) {
        const sameRowRight = rowTokens
          .filter((t) => t.x > aToken.x + 2 && (aToken.x >= 200 || t.x < 300))
          .map((t) => t.str)
          .join(' ')
          .trim();
        const cleanedSame = sanitizeExtractedPartyName(sameRowRight);
        if (cleanedSame && !isNonBuyerPartyCandidate(cleanedSame)) {
          buyerName = cleanedSame;
          buyerRowIdx = i;
          break;
        }
      }
      for (let ahead = 1; ahead <= 4 && i + ahead < rows.length; ahead++) {
        const nextTokens = rowTokensList[i + ahead] || [];
        const candRaw = pickTokensInColumn(nextTokens, aToken?.x, rows[i + ahead]);
        const cleanedNext = sanitizeExtractedPartyName(candRaw);
        if (cleanedNext && !isNonBuyerPartyCandidate(cleanedNext)) {
          buyerName = cleanedNext;
          buyerRowIdx = i + ahead;
          break;
        }
      }
      if (buyerName) break;
    }

    // Pattern 2: "À EMPRESA..." directly on the same line
    const directARe = row.match(/^[ÀA]\s+([A-ZÀ-Ÿ0-9][A-Za-zÀ-ÿ0-9\s.&,\-/]{3,90})$/);
    if (directARe && !/^a\s+(?:partir|vista|prazo|combinar|seguir)\b/i.test(row)) {
      const cleaned = sanitizeExtractedPartyName(directARe[1]);
      if (cleaned && !isNonBuyerPartyCandidate(cleaned)) {
        buyerName = cleaned;
        buyerRowIdx = i;
        break;
      }
    }

    // Pattern 3: Explicit buyer labels (Cliente:, Destinatário:, Dados do Cliente, etc.)
    const labelMatch = row.match(buyerHeaderLabelsRe);
    if (labelMatch) {
      if (/fornecedor|emitente/i.test(row) && !/destinat[áa]rio|cliente/i.test(row)) {
        continue;
      }
      const labelToken = rowTokens.find((t) =>
        /(?:DESTINAT[ÁA]RIO|CLIENTE|COMPRADOR|SACADO|TOMADOR|PARA)/i.test(t.str)
      );
      let candidate = sanitizeExtractedPartyName(labelMatch[1] || '');
      candidate = candidate
        .replace(/^(?:Nome\s*\/?\s*)?Raz[ãa]o\s+Social\s*:?\s*/i, '')
        .replace(/^Nome\s*:?\s*/i, '')
        .trim();

      if (candidate && !isNonBuyerPartyCandidate(candidate)) {
        buyerName = candidate;
        buyerRowIdx = i;
        break;
      }

      for (let ahead = 1; ahead <= 4 && i + ahead < rows.length; ahead++) {
        const nextTokens = rowTokensList[i + ahead] || [];
        const rawNext = pickTokensInColumn(nextTokens, labelToken?.x, rows[i + ahead]);
        const cleanedNext = sanitizeExtractedPartyName(
          rawNext.replace(/^(?:Nome\s*\/?\s*)?(?:Raz[ãa]o\s+Social|Nome|Fantasia)\s*:?\s*/i, '')
        );
        if (cleanedNext && !isNonBuyerPartyCandidate(cleanedNext)) {
          buyerName = cleanedNext;
          buyerRowIdx = i + ahead;
          break;
        }
      }
      if (buyerName) break;
    }
  }

  // Resolve sellerCnpj vs buyerCnpj using companyCnpj & buyerRowIdx proximity
  const buyerCnpjFromNear =
    buyerRowIdx >= 0
      ? cnpjEntries.find(
          (e) =>
            e.digits !== cleanCompanyCnpj &&
            e.rowIdx >= Math.max(0, buyerRowIdx - 1) &&
            e.rowIdx <= buyerRowIdx + 8
        )
      : undefined;

  const sellerEntry =
    (cleanCompanyCnpj ? cnpjEntries.find((e) => e.digits === cleanCompanyCnpj) : undefined) ||
    cnpjEntries.find((e) => e.digits !== buyerCnpjFromNear?.digits);
  let sellerCnpj = sellerEntry?.formatted || '';

  const buyerEntry =
    buyerCnpjFromNear ||
    cnpjEntries.find((e) => e.digits !== cleanCompanyCnpj && e.digits !== sellerEntry?.digits);
  let buyerCnpj = buyerEntry?.formatted || '';

  // Pattern 4 Fallback: If buyerName is still empty, infer from the line immediately preceding/containing buyerCnpj
  if (!buyerName && buyerEntry) {
    const cRow = rows[buyerEntry.rowIdx] || '';
    const beforeCnpj = sanitizeExtractedPartyName(cRow.split(/\bCNPJ\b|\d{2}\.\d{3}\.\d{3}/i)[0] || '');
    if (beforeCnpj.length >= 4 && !isNonBuyerPartyCandidate(beforeCnpj)) {
      buyerName = beforeCnpj;
      buyerRowIdx = buyerEntry.rowIdx;
    } else if (buyerEntry.rowIdx > 0) {
      for (let back = 1; back <= 2 && buyerEntry.rowIdx - back >= 0; back++) {
        const prevRow = sanitizeExtractedPartyName(rows[buyerEntry.rowIdx - back]);
        if (prevRow.length >= 4 && !isNonBuyerPartyCandidate(prevRow)) {
          buyerName = prevRow;
          buyerRowIdx = buyerEntry.rowIdx - back;
          break;
        }
      }
    }
  }

  // Pattern 5 Fallback: Check lines directly above a City - UF row in header (e.g. "Curitiba - PR" or "Curitiba/PR")
  const cityUfRowIdx = rows
    .slice(0, headerScanLimit)
    .findIndex((r, idx) => idx > 1 && new RegExp(`[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .]{1,38}\\s*[-–/]\\s*(${BR_UFS})\\b`).test(r));
  if (!buyerName && cityUfRowIdx >= 2) {
    const cityToken = rowTokensList[cityUfRowIdx]?.[0];
    for (let back = 1; back <= 4 && cityUfRowIdx - back >= 1; back++) {
      const rIdx = cityUfRowIdx - back;
      const candRaw = pickTokensInColumn(rowTokensList[rIdx] || [], cityToken?.x, rows[rIdx]);
      const cleaned = sanitizeExtractedPartyName(candRaw);
      if (cleaned && !isNonBuyerPartyCandidate(cleaned)) {
        buyerName = cleaned;
        buyerRowIdx = rIdx;
        break;
      }
    }
  }

  const buyerBlockText =
    buyerRowIdx >= 0
      ? rows.slice(Math.max(0, buyerRowIdx - 1), Math.min(rows.length, buyerRowIdx + 8)).join('\n')
      : extractedText;

  const destinoUfMatch = extractedText.match(new RegExp(`\\bDestino[:\\s]+(?:[A-Za-zÀ-ÿ .-]+\\/)?(${BR_UFS})\\b`, 'i'));
  const buyerCityUfMatch = buyerBlockText.match(
    new RegExp(`([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .]{1,38})\\s*[-–/]\\s*(${BR_UFS})\\b`)
  );
  const buyerUfLabelMatch = buyerBlockText.match(new RegExp(`\\bUF[:\\s]+(${BR_UFS})\\b`, 'i'));
  const ufLabelMatch = extractedText.match(new RegExp(`\\bUF[:\\s]+(${BR_UFS})\\b`, 'i'));
  const cityUfMatch = extractedText.match(
    new RegExp(`([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .]{1,38})\\s*[-–/]\\s*(${BR_UFS})\\b`)
  );
  let detectedBuyerUf = (
    destinoUfMatch?.[1] ||
    buyerCityUfMatch?.[2] ||
    buyerUfLabelMatch?.[1] ||
    cityUfMatch?.[2] ||
    ufLabelMatch?.[1] ||
    ''
  ).toUpperCase();
  const rawCityCandidate = (buyerCityUfMatch?.[1] || cityUfMatch?.[1] || '')
    .replace(/^(?:CEP[:\s\d.-]+|Cidade[:\s]+|Munic[ií]pio[:\s]+|Endere[cç]o[:\s]+|.*,\s*)/i, '')
    .trim();
  let detectedBuyerMunicipio =
    rawCityCandidate.length >= 2 &&
    rawCityCandidate.length <= 40 &&
    !/^(?:cnpj|cpf|destino|uf|fone|tel|cep|cliente|fornecedor|emiss[ãa]o|data)/i.test(rawCityCandidate)
      ? rawCityCandidate
      : '';

  // Optional fast AI header-party fallback ONLY when buyerName or buyerCnpj is still missing (never alters deterministic items)
  if (!buyerName || !buyerCnpj) {
    const headerSlice = rows.slice(0, headerScanLimit).join('\n');
    const aiParty = await extractPdfHeaderPartyWithGemini(headerSlice, companyCnpj);
    if (aiParty) {
      const cleanedAiName = sanitizeExtractedPartyName(aiParty.buyerName || '');
      if (!buyerName && cleanedAiName && !isNonBuyerPartyCandidate(cleanedAiName)) {
        buyerName = cleanedAiName;
      }
      if (!buyerCnpj && aiParty.buyerCnpj) {
        const aiDigits = aiParty.buyerCnpj.replace(/\D/g, '');
        if (aiDigits.length === 14 && aiDigits !== cleanCompanyCnpj) {
          buyerCnpj = aiParty.buyerCnpj.trim();
        }
      }
      if (!detectedBuyerUf && aiParty.buyerUf && new RegExp(`^(${BR_UFS})$`, 'i').test(aiParty.buyerUf.trim())) {
        detectedBuyerUf = aiParty.buyerUf.trim().toUpperCase();
      }
      if (!detectedBuyerMunicipio && aiParty.buyerMunicipio && !isNonBuyerPartyCandidate(aiParty.buyerMunicipio)) {
        detectedBuyerMunicipio = aiParty.buyerMunicipio.trim();
      }
      if (!sellerCnpj && aiParty.sellerCnpj) {
        sellerCnpj = aiParty.sellerCnpj.trim();
      }
    }
  }

  // Extract document-wide summary taxes (strictly ignoring ICMS diferido / ST / desonerado / retido)
  let summaryIcmsBase: number | null = null;
  let summaryIcmsValue: number | null = null;
  let summaryIcmsNominalPct: number | null = null;
  const summaryHasDeferral = /icms\s+diferido/i.test(extractedText);
  let summaryIpiRate: number | null = null;
  let summaryPisRate: number | null = null;
  let summaryCofinsRate: number | null = null;

  for (const row of rows) {
    if (/\bICMS\b/i.test(row) && !/\bICMS\s+(?:diferido|st|desonerado|retido|fcp)\b/i.test(row)) {
      const baseVal = row.match(/\bICMS\b\s+(?:R\$\s*)?(\d[\d.]*,\d{2})\s+(?:R\$\s*)?(\d[\d.]*,\d{2})/i);
      if (baseVal) {
        const b = parseBrNumber(baseVal[1]);
        const v = parseBrNumber(baseVal[2]);
        if (b && v !== null) {
          summaryIcmsBase = b;
          summaryIcmsValue = v;
        }
      }
      const pct = row.match(/\bICMS\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
      if (pct && summaryIcmsNominalPct === null) {
        summaryIcmsNominalPct = parseBrNumber(pct[1]);
      }
    }
    if (/\bIPI\b/i.test(row)) {
      const baseVal = row.match(/\bIPI\b\s+(?:R\$\s*)?(\d[\d.]*,\d{2})\s+(?:R\$\s*)?(\d[\d.]*,\d{2})/i);
      const pct = row.match(/\bIPI\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
      if (baseVal) {
        const r = calcRateFromBaseAndValue(parseBrNumber(baseVal[1]), parseBrNumber(baseVal[2]));
        if (r !== null) summaryIpiRate = r;
      } else if (pct && summaryIpiRate === null) {
        summaryIpiRate = parseBrNumber(pct[1]);
      }
    }
    if (/\bPIS\b/i.test(row)) {
      const baseVal = row.match(/\bPIS\b\s+(?:R\$\s*)?(\d[\d.]*,\d{2})\s+(?:R\$\s*)?(\d[\d.]*,\d{2})/i);
      const pct = row.match(/\bPIS\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
      if (baseVal) {
        const r = calcRateFromBaseAndValue(parseBrNumber(baseVal[1]), parseBrNumber(baseVal[2]));
        if (r !== null) summaryPisRate = r;
      } else if (pct && summaryPisRate === null) {
        summaryPisRate = parseBrNumber(pct[1]);
      }
    }
    if (/\bCOFINS\b/i.test(row)) {
      const baseVal = row.match(/\bCOFINS\b\s+(?:R\$\s*)?(\d[\d.]*,\d{2})\s+(?:R\$\s*)?(\d[\d.]*,\d{2})/i);
      const pct = row.match(/\bCOFINS\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
      if (baseVal) {
        const r = calcRateFromBaseAndValue(parseBrNumber(baseVal[1]), parseBrNumber(baseVal[2]));
        if (r !== null) summaryCofinsRate = r;
      } else if (pct && summaryCofinsRate === null) {
        summaryCofinsRate = parseBrNumber(pct[1]);
      }
    }
  }

  const detectedIcmsRate =
    calcRateFromBaseAndValue(summaryIcmsBase, summaryIcmsValue) ??
    (!summaryHasDeferral ? summaryIcmsNominalPct : null);

  const items: SimulationItemInput[] = [];

  // Extractor 1: Brazilian ERP Quote/Order rows (e.g. "1 CHI-CTEC-P001-3 39269090 5101 45 dias 20.000,0000 PC 9,00 0,00 180.000,00")
  const erpRowRe = new RegExp(
    `^(?:(\\d+)\\s+)?([A-Z0-9._/-]{2,28})\\s+(\\d{8}|\\d{4}\\.\\d{2}\\.\\d{2})\\s+(\\d{4})\\s+(?:(?:\\d+\\s*(?:dias?(?:\\s+[uú]teis)?|d)|imediata|imediato|a\\s+combinar|\\d{2}\\/\\d{2}(?:\\/\\d{2,4})?)\\s+)?(\\d[\\d.]*(?:,\\d+)?)\\s+(${PDF_UNITS})\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6})(?:\\s+(?:R\\$\\s*)?\\d[\\d.]*,\\d{2,6})?(?:\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6}))?`,
    'i'
  );

  for (let i = 0; i < rows.length; i++) {
    const m = rows[i].match(erpRowRe);
    if (!m) continue;
    const code = m[2].trim();
    const ncm = m[3].replace(/\./g, '');
    const cfop = m[4];
    const qty = parseBrNumber(m[5]) ?? 1;
    const unit = m[6].replace(/\.$/, '').toUpperCase();
    const unitPrice = parseBrNumber(m[7]) ?? 0;
    const parsedLineTotal = m[8] ? parseBrNumber(m[8]) : null;
    const itemTotal = parsedLineTotal && parsedLineTotal > 0 ? parsedLineTotal : Number((qty * unitPrice).toFixed(2));
    if (qty <= 0 || unitPrice <= 0) continue;

    // Look ahead up to 8 rows for description and per-item taxes
    let desc = '';
    let itIcmsVal: number | null = null;
    let itIcmsPct: number | null = null;
    let itHasDeferral = summaryHasDeferral;
    let itIpiPct: number | null = null;
    let itPisPct: number | null = null;
    let itCofinsPct: number | null = null;

    for (let j = i + 1; j < Math.min(rows.length, i + 9); j++) {
      const sub = rows[j];
      if (erpRowRe.test(sub) || /^totais\b|^valor total dos produtos\b/i.test(sub)) break;

      if (/\bICMS\s+diferido\b/i.test(sub)) {
        itHasDeferral = true;
      }
      const icmsSub = sub.match(/\bICMS\b(?!\s+(?:diferido|st|desonerado|retido|fcp))\s+(\d{1,2}[.,]\d{1,2})\s*%\s+(?:R\$\s*)?(\d[\d.]*,\d{2})/i);
      if (icmsSub) {
        itIcmsPct = parseBrNumber(icmsSub[1]);
        itIcmsVal = parseBrNumber(icmsSub[2]);
      }
      const ipiSub = sub.match(/\bIPI\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
      if (ipiSub) {
        itIpiPct = parseBrNumber(ipiSub[1]);
      }
      const pisSub = sub.match(/\bPIS\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
      if (pisSub) {
        itPisPct = parseBrNumber(pisSub[1]);
      }
      const cofinsSub = sub.match(/\bCOFINS\b[:\s]+(\d{1,2}[.,]\d{1,2})\s*%/i);
      if (cofinsSub) {
        itCofinsPct = parseBrNumber(cofinsSub[1]);
      }

      // Extract description even if taxes or external code appear on the same line
      const strippedSub = cleanPdfDescription(
        sub.replace(/\b(?:IPI|PIS|COFINS|ICMS(?:\s+diferido)?)\b.*$/i, '')
      );
      if (!desc && strippedSub && !isPdfMetadataNoiseLine(strippedSub) && strippedSub.toUpperCase() !== code.toUpperCase()) {
        desc = strippedSub;
      }
    }

    // Fallback: look immediately above the item row if description precedes the numeric row
    if (!desc && i > 0) {
      for (let back = 1; back <= 2 && i - back >= 0; back++) {
        const prevRow = rows[i - back];
        if (
          erpRowRe.test(prevRow) ||
          isIgnoredSummaryLine(prevRow) ||
          /^(?:item|c[oó]d(?:igo)?)\s+.*(?:descri[cç][aã]o|ncm|qtd|qtde)/i.test(prevRow)
        ) {
          break;
        }
        const cleanedPrev = cleanPdfDescription(prevRow);
        if (cleanedPrev && !isPdfMetadataNoiseLine(cleanedPrev) && cleanedPrev.toUpperCase() !== code.toUpperCase()) {
          desc = cleanedPrev;
          break;
        }
      }
    }

    const itIcmsFromVal = calcRateFromBaseAndValue(itemTotal, itIcmsVal);
    const resolvedIcms =
      itIcmsFromVal ??
      (itHasDeferral && detectedIcmsRate !== null ? detectedIcmsRate : itIcmsPct ?? detectedIcmsRate);

    items.push({
      id: crypto.randomUUID(),
      code,
      description: desc || code,
      ncm,
      cfop,
      cst: '00',
      unit,
      quantity: qty,
      unitPrice2026: unitPrice,
      priceDecimals: countDecimals(m[7]),
      icmsBase: itemTotal,
      icmsValue: itIcmsVal,
      icmsEffectiveRate: resolvedIcms,
      pisRate: itPisPct ?? summaryPisRate,
      cofinsRate: itCofinsPct ?? summaryCofinsRate,
      ipi2026Rate: itIpiPct ?? summaryIpiRate ?? 0,
      ipi2027Mode: 'manter',
      difalResponsible: 'nao_aplica',
      cbsRate: 11.2,
      ibsRate: 0.1,
      cbsIbsInIcmsBase: true,
      origins: {
        unitPrice2026: 'Encontrado no PDF',
        icmsEffectiveRate: resolvedIcms !== null ? 'Encontrado no PDF' : 'Precisa conferir',
        pisRate: (itPisPct ?? summaryPisRate) !== null ? 'Encontrado no PDF' : 'Não localizado',
        cofinsRate: (itCofinsPct ?? summaryCofinsRate) !== null ? 'Encontrado no PDF' : 'Não localizado',
        ipi2026Rate: (itIpiPct ?? summaryIpiRate) !== null ? 'Encontrado no PDF' : 'Não localizado',
      },
    });
  }

  // Extractor 2: DANFE rows (CODE DESC NCM(8) [CST(3-4)] CFOP(4) UN QTY UNIT_PRICE TOTAL ...)
  if (items.length === 0) {
    const danfeRe = new RegExp(
      `^([A-Z0-9._/-]{1,24})\\s+(.{3,90}?)\\s+(\\d{8}|\\d{4}\\.\\d{2}\\.\\d{2})\\s+(?:\\d{3,4}\\s+)?(\\d{4})\\s+(${PDF_UNITS})\\s+(\\d[\\d.]*(?:,\\d+)?)\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6})\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6})(.*)$`,
      'i'
    );
    for (const row of rows) {
      const m = row.match(danfeRe);
      if (!m) continue;
      const qty = parseBrNumber(m[6]) ?? 1;
      const price = parseBrNumber(m[7]) ?? 0;
      const total = parseBrNumber(m[8]) ?? qty * price;
      if (qty <= 0 || price <= 0) continue;

      const tailNums = (m[9].match(/\d[\d.]*,\d{2}/g) || []).map((x) => parseBrNumber(x));
      let rowIcms = detectedIcmsRate;
      let rowIpi = summaryIpiRate ?? 0;
      if (tailNums.length >= 2 && tailNums[0] && tailNums[1] !== null && tailNums[0] > 0) {
        const calcIcms = calcRateFromBaseAndValue(tailNums[0], tailNums[1]);
        if (calcIcms !== null && calcIcms <= 35) rowIcms = calcIcms;
      }
      if (tailNums.length >= 5 && tailNums[4] !== null && tailNums[4] <= 50) {
        rowIpi = tailNums[4];
      } else if (tailNums.length >= 3 && tailNums[2] !== null && total > 0) {
        const calcIpi = calcRateFromBaseAndValue(total, tailNums[2]);
        if (calcIpi !== null && calcIpi <= 50) rowIpi = calcIpi;
      }

      items.push({
        id: crypto.randomUUID(),
        code: m[1].trim(),
        description: cleanPdfDescription(m[2]),
        ncm: m[3].replace(/\./g, ''),
        cfop: m[4],
        cst: '00',
        unit: m[5].replace(/\.$/, '').toUpperCase(),
        quantity: qty,
        unitPrice2026: price,
        priceDecimals: countDecimals(m[7]),
        icmsBase: total,
        icmsEffectiveRate: rowIcms,
        pisRate: summaryPisRate,
        cofinsRate: summaryCofinsRate,
        ipi2026Rate: rowIpi,
        ipi2027Mode: 'manter',
        difalResponsible: 'nao_aplica',
        cbsRate: 11.2,
        ibsRate: 0.1,
        cbsIbsInIcmsBase: true,
        origins: {
          unitPrice2026: 'Encontrado no PDF',
          icmsEffectiveRate: rowIcms !== null ? 'Encontrado no PDF' : 'Precisa conferir',
          pisRate: summaryPisRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          cofinsRate: summaryCofinsRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          ipi2026Rate: rowIpi > 0 ? 'Encontrado no PDF' : 'Não localizado',
        },
      });
    }
  }

  // Extractor 3: Commercial Quote / Proposal table rows (DESC UN QTY PRICE [TOTAL] or DESC QTY UN PRICE [TOTAL] or DESC QTY PRICE TOTAL)
  if (items.length === 0) {
    const quoteUnFirstRe = new RegExp(
      `^(.{3,110}?)\\s+(${PDF_UNITS})\\s+(\\d[\\d.]*(?:,\\d+)?)\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6})(?:\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6}))?$`,
      'i'
    );
    const quoteQtyFirstRe = new RegExp(
      `^(.{3,110}?)\\s+(\\d[\\d.]*(?:,\\d+)?)\\s+(${PDF_UNITS})\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6})(?:\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6}))?$`,
      'i'
    );
    const quoteNoUnitRe = new RegExp(
      `^(.{3,110}?)\\s+(\\d[\\d.]*(?:,\\d+)?)\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6})\\s+(?:R\\$\\s*)?(\\d[\\d.]*,\\d{2,6})$`,
      'i'
    );

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (isIgnoredSummaryLine(row)) continue;

      let rawDesc = '';
      let unit = 'UN';
      let qty: number | null = null;
      let price: number | null = null;
      let priceRaw = '';

      const m1 = row.match(quoteUnFirstRe);
      const m2 = !m1 ? row.match(quoteQtyFirstRe) : null;
      const m3 = !m1 && !m2 ? row.match(quoteNoUnitRe) : null;

      if (m1) {
        rawDesc = m1[1].trim();
        unit = m1[2].replace(/\.$/, '').toUpperCase();
        qty = parseBrNumber(m1[3]);
        priceRaw = m1[4];
        price = parseBrNumber(m1[4]);
      } else if (m2) {
        rawDesc = m2[1].trim();
        qty = parseBrNumber(m2[2]);
        unit = m2[3].replace(/\.$/, '').toUpperCase();
        priceRaw = m2[4];
        price = parseBrNumber(m2[4]);
      } else if (m3) {
        const qCand = parseBrNumber(m3[2]);
        const pCand = parseBrNumber(m3[3]);
        const tCand = parseBrNumber(m3[4]);
        if (qCand && pCand && tCand && Math.abs(qCand * pCand - tCand) <= Math.max(1.5, tCand * 0.03)) {
          rawDesc = m3[1].trim();
          qty = qCand;
          priceRaw = m3[3];
          price = pCand;
        }
      }

      if (!rawDesc || !qty || qty <= 0 || !price || price <= 0) continue;

      const cleanedRaw = cleanPdfDescription(rawDesc);
      const codeMatch = cleanedRaw.match(/^([A-Z0-9._/-]{2,22})\s+(.+)$/);
      const code = codeMatch ? codeMatch[1] : `PDF-${items.length + 1}`;
      const desc = cleanPdfDescription(codeMatch ? codeMatch[2] : cleanedRaw);
      if (!desc) continue;

      items.push({
        id: crypto.randomUUID(),
        code,
        description: desc,
        ncm: (row.match(/\b\d{8}\b/) || [''])[0],
        cfop: (row.match(/\b[56]\d{3}\b/) || [''])[0],
        cst: '00',
        unit,
        quantity: qty,
        unitPrice2026: price,
        priceDecimals: countDecimals(priceRaw),
        icmsBase: Number((qty * price).toFixed(2)),
        icmsEffectiveRate: detectedIcmsRate,
        pisRate: summaryPisRate,
        cofinsRate: summaryCofinsRate,
        ipi2026Rate: summaryIpiRate ?? 0,
        ipi2027Mode: 'manter',
        difalResponsible: 'nao_aplica',
        cbsRate: 11.2,
        ibsRate: 0.1,
        cbsIbsInIcmsBase: true,
        origins: {
          unitPrice2026: 'Encontrado no PDF',
          icmsEffectiveRate: detectedIcmsRate !== null ? 'Encontrado no PDF' : 'Precisa conferir',
          pisRate: summaryPisRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          cofinsRate: summaryCofinsRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          ipi2026Rate: summaryIpiRate !== null ? 'Encontrado no PDF' : 'Não localizado',
        },
      });
    }
  }

  // Extractor 4: General line-item heuristic (qty * unitPrice ≈ total, tolerating optional discount/middle column and adjacent-row description)
  if (items.length === 0) {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (isIgnoredSummaryLine(row)) continue;
      const numTokens = Array.from(row.matchAll(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,6})|\d+(?:,\d{1,6})?)/g));
      if (numTokens.length < 3) continue;

      let matched = false;
      for (let k = 0; k <= numTokens.length - 3 && !matched; k++) {
        const q = parseBrNumber(numTokens[k][1]);
        const p = parseBrNumber(numTokens[k + 1][1]);
        if (!q || !p || q <= 0 || p <= 0) continue;

        for (const totalOffset of [2, 3]) {
          if (k + totalOffset >= numTokens.length) continue;
          const t = parseBrNumber(numTokens[k + totalOffset][1]);
          if (!t || t <= 0) continue;
          const discountVal = totalOffset === 3 ? (parseBrNumber(numTokens[k + 2][1]) ?? 0) : 0;
          const matchesDirect = Math.abs(q * p - t) <= Math.max(1.5, t * 0.03);
          const matchesWithDiscount =
            totalOffset === 3 && Math.abs(q * p - discountVal - t) <= Math.max(1.5, t * 0.03);

          if (matchesDirect || matchesWithDiscount) {
            let leadText = cleanPdfDescription(row.slice(0, numTokens[k].index));
            if ((leadText.length < 3 || /^[\d.,\s/#-]+$/.test(leadText)) && i > 0) {
              for (let back = 1; back <= 2 && i - back >= 0; back++) {
                const prev = rows[i - back];
                if (!isIgnoredSummaryLine(prev) && /[A-Za-zÀ-ÿ]{3,}/.test(prev) && !/R\$\s*\d/.test(prev)) {
                  leadText = cleanPdfDescription(prev);
                  break;
                }
              }
            }
            if (leadText.length >= 3 && !/^[\d.,\s/#-]+$/.test(leadText)) {
              const unitMatch = row.match(new RegExp(`\\b(${PDF_UNITS})\\b`, 'i'));
              const codeMatch = leadText.match(/^([A-Z0-9._/-]{2,22})\s+(.+)$/);
              items.push({
                id: crypto.randomUUID(),
                code: codeMatch ? codeMatch[1] : `PDF-${items.length + 1}`,
                description: (codeMatch ? codeMatch[2] : leadText).slice(0, 140),
                ncm: (row.match(/\b\d{8}\b/) || [''])[0],
                cfop: (row.match(/\b[56]\d{3}\b/) || [''])[0],
                cst: '00',
                unit: unitMatch ? unitMatch[1].replace(/\.$/, '').toUpperCase() : 'UN',
                quantity: q,
                unitPrice2026: p,
                priceDecimals: countDecimals(numTokens[k + 1][1]),
                icmsBase: t,
                icmsEffectiveRate: detectedIcmsRate,
                pisRate: summaryPisRate,
                cofinsRate: summaryCofinsRate,
                ipi2026Rate: summaryIpiRate ?? 0,
                ipi2027Mode: 'manter',
                difalResponsible: 'nao_aplica',
                cbsRate: 11.2,
                ibsRate: 0.1,
                cbsIbsInIcmsBase: true,
                origins: {
                  unitPrice2026: 'Encontrado no PDF',
                  icmsEffectiveRate: detectedIcmsRate !== null ? 'Encontrado no PDF' : 'Precisa conferir',
                  pisRate: summaryPisRate !== null ? 'Encontrado no PDF' : 'Não localizado',
                  cofinsRate: summaryCofinsRate !== null ? 'Encontrado no PDF' : 'Não localizado',
                  ipi2026Rate: summaryIpiRate !== null ? 'Encontrado no PDF' : 'Não localizado',
                },
              });
              matched = true;
              break;
            }
          }
        }
      }
    }
  }

  // Optional Gemini fallback if still 0 items and GEMINI_API_KEY is available
  if (items.length === 0) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
      const ocrFallback = await runOcrWithGemini(buffer, 'application/pdf', filename, extractedText);
      if (ocrFallback.success) {
        return ocrFallback;
      }
    }
  }

  // Extractor 5: Line-by-line R$ price fallback (handles simple price tables without Qty/Total columns)
  if (items.length === 0) {
    for (const row of rows) {
      if (isIgnoredSummaryLine(row)) continue;
      const m = row.match(/^(.{3,110}?)\s+R\$\s*(\d+(?:\.\d{3})*,\d{2,4})\b/);
      if (!m) continue;
      const desc = cleanPdfDescription(m[1]);
      const price = parseBrNumber(m[2]);
      if (!desc || !price || price <= 0 || /^[\d.,\s/#-]+$/.test(desc)) continue;
      items.push({
        id: crypto.randomUUID(),
        code: `PDF-${items.length + 1}`,
        description: desc,
        ncm: (row.match(/\b\d{8}\b/) || [''])[0],
        cfop: (row.match(/\b[56]\d{3}\b/) || [''])[0],
        cst: '00',
        unit: 'UN',
        quantity: 1,
        unitPrice2026: price,
        priceDecimals: countDecimals(m[2]),
        icmsBase: price,
        icmsValue: null,
        icmsEffectiveRate: detectedIcmsRate,
        pisRate: summaryPisRate,
        cofinsRate: summaryCofinsRate,
        ipi2026Rate: summaryIpiRate ?? 0,
        ipi2027Mode: 'manter',
        difalResponsible: 'nao_aplica',
        cbsRate: 11.2,
        ibsRate: 0.1,
        cbsIbsInIcmsBase: true,
        origins: {
          unitPrice2026: 'Encontrado no PDF',
          icmsEffectiveRate: detectedIcmsRate !== null ? 'Encontrado no PDF' : 'Precisa conferir',
          pisRate: summaryPisRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          cofinsRate: summaryCofinsRate !== null ? 'Encontrado no PDF' : 'Não localizado',
          ipi2026Rate: summaryIpiRate !== null ? 'Encontrado no PDF' : 'Não localizado',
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
      sellerCnpj,
      sellerUf: '',
      buyerName: buyerName || 'Cliente extraído do PDF (conferir)',
      buyerCnpj,
      buyerUf: detectedBuyerUf,
      buyerMunicipio: detectedBuyerMunicipio,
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
    return parsePdfBuffer(params.buffer, params.filename, params.companyCnpj);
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
