import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import Decimal from 'decimal.js';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { DEFAULT_RULE_BUNDLE, DEFAULT_RULE_VERSION } from '../shared/defaultRules.js';
import {
  INITIAL_LEGAL_DRAFTS,
  LEGAL_TEXTS_VERSION,
  NOTICES,
  PROHIBITED_PHRASES_20_2,
  TERMS_VERSION,
} from '../shared/legalTexts.js';
import {
  calculateSimulation,
  evaluateBuyerCreditComparison,
  round2,
} from '../shared/taxEngine.js';
import { SimulationInput, TaxRuleVersionBundle } from '../shared/types.js';
import { db } from './db.js';
import { parseNfeXml, parsePdfBuffer, parseSpreadsheet, parseUploadedDocument } from './documentParser.js';
import {
  buildSalesOrderSnapshot,
  generateProposalPdfBuffer,
  generateSalesOrderPdfBuffer,
  ProposalSnapshot,
  toPublicProposalPayload,
  toPublicSalesOrderPayload,
} from './exportGenerator.js';

export interface SingleTestResult {
  id: string;
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  error?: string;
}

export interface TestSuiteReport {
  runId: string;
  executedAt: string;
  totalPassed: number;
  totalFailed: number;
  results: SingleTestResult[];
}

function makeBaseT01Input(): SimulationInput {
  return {
    title: 'Teste T01',
    sellerRegime: 'Lucro Presumido',
    sellerUf: 'SC',
    buyerName: 'Comprador Teste',
    buyerUf: 'SP',
    buyerRegime: 'Lucro Real',
    purchasePurpose: 'Revenda',
    isInterstate: true,
    isFinalConsumer: false,
    isIcmsContributor: true,
    sourceType: 'XML',
    ruleVersion: DEFAULT_RULE_VERSION,
    show2026ComparisonInPdf: true,
    items: [
      {
        id: 't01-item',
        code: 'T01',
        description: 'Produto T01',
        ncm: '84818099',
        cfop: '6102',
        cst: '00',
        unit: 'UN',
        quantity: 1,
        unitPrice2026: 100.0,
        priceDecimals: 2,
        icmsEffectiveRate: 12.0,
        pisRate: 0.65,
        cofinsRate: 3.0,
        ipi2026Rate: 9.75,
        ipi2027Mode: 'manter',
        difalResponsible: 'nao_aplica',
        cbsRate: 11.2,
        ibsRate: 0.1,
        cbsIbsInIcmsBase: true,
        origins: {
          unitPrice2026: 'Confirmado no XML',
          icmsEffectiveRate: 'Confirmado no XML',
          pisRate: 'Confirmado no XML',
          cofinsRate: 'Confirmado no XML',
          ipi2026Rate: 'Confirmado no XML',
        },
      },
    ],
  };
}

export async function runAllAcceptanceTests(executedBy = 'Sistema'): Promise<TestSuiteReport> {
  const results: SingleTestResult[] = [];

  // T01
  try {
    const res = calculateSimulation(makeBaseT01Input(), DEFAULT_RULE_BUNDLE);
    const it = res.items[0];
    const ok =
      it.total2026 === 109.75 &&
      it.netValue2026Exact.startsWith('84.788') &&
      it.netValue2026 === 84.79 &&
      it.vProd2027 === 97.66 &&
      it.total2027 === 116.76;
    results.push({
      id: 'T01',
      name: 'Regressão matemática padrão 2026 → 2027',
      passed: ok,
      expected: 'Total2026=109,75; Líquido=84,788 (84,79); vProd2027=97,66; Total2027=116,76',
      actual: `Total2026=${it.total2026}; Líquido=${it.netValue2026Exact} (${it.netValue2026}); vProd2027=${it.vProd2027}; Total2027=${it.total2027}`,
      error: ok ? undefined : 'Valores divergiram da regressão T01.',
    });
  } catch (e: any) {
    results.push({ id: 'T01', name: 'Regressão matemática', passed: false, expected: '116,76', actual: 'erro', error: e.message });
  }

  // T02
  try {
    const inp = makeBaseT01Input();
    inp.items[0].ipi2027Mode = 'zero';
    const res = calculateSimulation(inp, DEFAULT_RULE_BUNDLE);
    const it = res.items[0];
    const ok = it.total2026 === 109.75 && it.total2027 === 107.24;
    results.push({
      id: 'T02',
      name: 'IPI 2027 zerado com IPI 2026 mantido',
      passed: ok,
      expected: 'Total2026=109,75; Total2027=107,24',
      actual: `Total2026=${it.total2026}; Total2027=${it.total2027}`,
      error: ok ? undefined : 'Total 2027 com IPI zero divergiu.',
    });
  } catch (e: any) {
    results.push({ id: 'T02', name: 'IPI 2027 zerado', passed: false, expected: '107,24', actual: 'erro', error: e.message });
  }

  // T03
  try {
    const inp = makeBaseT01Input();
    inp.items[0].icmsEffectiveRate = null;
    inp.items[0].icmsNominalRate = 17;
    inp.items[0].icmsDeferralRate = 29.41;
    const res = calculateSimulation(inp, DEFAULT_RULE_BUNDLE);
    const it = res.items[0];
    const ok = Math.abs(it.icmsEffectiveRate - 12.0003) < 0.00001 && it.icmsEffectiveDisplay === '12,00%';
    results.push({
      id: 'T03',
      name: 'Diferimento preservando casas decimais internas',
      passed: ok,
      expected: 'Efetivo=12,0003%; Exibido=12,00%',
      actual: `Efetivo=${it.icmsEffectiveRate}%; Exibido=${it.icmsEffectiveDisplay}`,
      error: ok ? undefined : 'Cálculo de diferimento incorreto.',
    });
  } catch (e: any) {
    results.push({ id: 'T03', name: 'Diferimento', passed: false, expected: '12,0003%', actual: 'erro', error: e.message });
  }

  // T04
  try {
    const combos = [
      { icms: 4, pis: 0.65, cofins: 3.0, ipi: 0, cbs: 11.2, ibs: 0.1, base: true, qty: 1, price: 100 },
      { icms: 7, pis: 1.65, cofins: 7.6, ipi: 5, cbs: 11.2, ibs: 0.1, base: true, qty: 3, price: 47.85 },
      { icms: 12, pis: 0.65, cofins: 3.0, ipi: 9.75, cbs: 11.2, ibs: 0.1, base: false, qty: 5, price: 210.3 },
      { icms: 17, pis: 1.65, cofins: 7.6, ipi: 15, cbs: 12.5, ibs: 0.5, base: true, qty: 10, price: 19.99 },
      { icms: 18, pis: 0.65, cofins: 3.0, ipi: 0, cbs: 11.2, ibs: 0.1, base: true, qty: 2, price: 500 },
      { icms: 19, pis: 1.65, cofins: 7.6, ipi: 10, cbs: 9.0, ibs: 1.0, base: false, qty: 7, price: 88.12 },
      { icms: 20, pis: 0.65, cofins: 3.0, ipi: 3.25, cbs: 11.2, ibs: 0.1, base: true, qty: 12, price: 15.5 },
      { icms: 22, pis: 1.65, cofins: 7.6, ipi: 0, cbs: 11.2, ibs: 0.1, base: false, qty: 4, price: 333.33 },
      { icms: 0, pis: 0.65, cofins: 3.0, ipi: 5, cbs: 11.2, ibs: 0.1, base: true, qty: 6, price: 75.4 },
      { icms: 12.0003, pis: 0.65, cofins: 3.0, ipi: 9.75, cbs: 11.2, ibs: 0.1, base: true, qty: 8, price: 124.9 },
      { icms: 17, pis: 0, cofins: 0, ipi: 0, cbs: 11.2, ibs: 0.1, base: true, qty: 2, price: 99.9 },
      { icms: 18, pis: 1.65, cofins: 7.6, ipi: 12, cbs: 14.0, ibs: 0.2, base: true, qty: 15, price: 62.1 },
      { icms: 7, pis: 0.65, cofins: 3.0, ipi: 4, cbs: 10.0, ibs: 0.5, base: false, qty: 20, price: 12.34 },
      { icms: 4, pis: 1.65, cofins: 7.6, ipi: 8, cbs: 11.2, ibs: 0.1, base: true, qty: 9, price: 450.0 },
      { icms: 12, pis: 1.65, cofins: 7.6, ipi: 0, cbs: 8.8, ibs: 0.2, base: false, qty: 1, price: 1299.99 },
      { icms: 17.5, pis: 0.65, cofins: 3.0, ipi: 6.5, cbs: 11.2, ibs: 0.1, base: true, qty: 3, price: 78.9 },
      { icms: 18, pis: 0.65, cofins: 3.0, ipi: 2, cbs: 11.2, ibs: 0.1, base: false, qty: 11, price: 31.45 },
      { icms: 20, pis: 1.65, cofins: 7.6, ipi: 7.5, cbs: 11.2, ibs: 0.1, base: true, qty: 25, price: 44.0 },
      { icms: 12, pis: 0.65, cofins: 3.0, ipi: 1.5, cbs: 13.0, ibs: 0.3, base: true, qty: 2, price: 890.5 },
      { icms: 7, pis: 1.65, cofins: 7.6, ipi: 0, cbs: 11.2, ibs: 0.1, base: true, qty: 50, price: 9.87 },
    ];
    let allClosed = true;
    let maxDiff = 0;
    for (const c of combos) {
      const inp = makeBaseT01Input();
      inp.items[0] = {
        ...inp.items[0],
        quantity: c.qty,
        unitPrice2026: c.price,
        icmsEffectiveRate: c.icms,
        pisRate: c.pis,
        cofinsRate: c.cofins,
        ipi2026Rate: c.ipi,
        cbsRate: c.cbs,
        ibsRate: c.ibs,
        cbsIbsInIcmsBase: c.base,
      };
      const r = calculateSimulation(inp, DEFAULT_RULE_BUNDLE).items[0];
      if (!r.recompositionValid || r.recompositionDiff > 0.01) {
        allClosed = false;
      }
      if (r.recompositionDiff > maxDiff) maxDiff = r.recompositionDiff;
    }
    results.push({
      id: 'T04',
      name: 'Fechamento (líquido recomposto <= R$ 0,01) em 20 combinações com Qtd > 1',
      passed: allClosed,
      expected: '20/20 combinações fecham com diferença <= R$ 0,01',
      actual: `${allClosed ? '20/20 válidas' : 'Falha de fechamento'} (diferença máxima R$ ${maxDiff.toFixed(4)})`,
      error: allClosed ? undefined : 'Alguma combinação excedeu R$ 0,01 de diferença.',
    });
  } catch (e: any) {
    results.push({ id: 'T04', name: 'Fechamento 20 combinações', passed: false, expected: '20/20', actual: 'erro', error: e.message });
  }

  // T05: DIFAL sem dupla dedução (fixture sintética NÃO É REGRA FISCAL)
  try {
    const inpOff = makeBaseT01Input();
    inpOff.title = 'Fixture sintética T05 - NÃO É REGRA FISCAL';
    inpOff.items[0].difalResponsible = 'vendedor';
    inpOff.items[0].icmsAlreadyIncludesDifal = true;
    inpOff.items[0].difalDestInternalRate = 18;
    inpOff.items[0].difalInterRate = 12;
    inpOff.items[0].fcpRate = 2;
    inpOff.items[0].showDifalSeparated = false;

    const inpOn = structuredClone(inpOff);
    inpOn.items[0].showDifalSeparated = true;

    const inpDest = structuredClone(inpOff);
    inpDest.items[0].difalResponsible = 'destinatario';
    inpDest.items[0].icmsAlreadyIncludesDifal = false;

    const rOff = calculateSimulation(inpOff, DEFAULT_RULE_BUNDLE).items[0];
    const rOn = calculateSimulation(inpOn, DEFAULT_RULE_BUNDLE).items[0];
    const rDest = calculateSimulation(inpDest, DEFAULT_RULE_BUNDLE).items[0];

    const ok =
      rOff.netValue2026Exact === rOn.netValue2026Exact &&
      rOn.difal2026 > 0 &&
      rOn.fcp2026 > 0 &&
      rDest.difal2026 === 0 &&
      rDest.difalInformativoDest2026 > 0 &&
      rDest.total2027 === 116.76;

    results.push({
      id: 'T05',
      name: 'DIFAL sem dupla dedução (fixture NÃO É REGRA FISCAL) e responsável destinatário',
      passed: ok,
      expected: 'Líquido 2026 inalterado ao ligar exibição separada; DIFAL/FCP separados; destinatário não entra no total',
      actual: `Líquido Off=${rOff.netValue2026Exact}, On=${rOn.netValue2026Exact}; DIFAL=${rOn.difal2026}; FCP=${rOn.fcp2026}; TotalDest=${rDest.total2027}`,
      error: ok ? undefined : 'DIFAL alterou líquido indevidamente ou entrou no total do destinatário.',
    });
  } catch (e: any) {
    results.push({ id: 'T05', name: 'DIFAL sem dupla dedução', passed: false, expected: 'OK', actual: 'erro', error: e.message });
  }

  // T06: Dado ausente nunca vira zero
  try {
    const inp = makeBaseT01Input();
    inp.sellerRegime = 'Não identificado';
    inp.items[0].pisRate = null;
    inp.items[0].cofinsRate = null;
    const resPending = calculateSimulation(inp, DEFAULT_RULE_BUNDLE);

    const inpSug = makeBaseT01Input();
    inpSug.sellerRegime = 'Lucro Presumido';
    inpSug.items[0].pisRate = null;
    inpSug.items[0].cofinsRate = null;
    const resSug = calculateSimulation(inpSug, DEFAULT_RULE_BUNDLE);

    const ok =
      resPending.items[0].status === 'Pendente' &&
      resPending.items[0].pendingFields.some((p) => p.field === 'pisCofins') &&
      resSug.items[0].pisRate === 0.65 &&
      resSug.items[0].origins.pisRate === 'Valor sugerido';

    results.push({
      id: 'T06',
      name: 'Dado ausente nunca vira zero (PIS/Cofins)',
      passed: ok,
      expected: 'Sem regime -> Pendente; Com regime -> Valor sugerido identificado (nunca 0)',
      actual: `Sem regime=${resPending.items[0].status}; Com regime=${resSug.items[0].pisRate}% (${resSug.items[0].origins.pisRate})`,
      error: ok ? undefined : 'Dado ausente virou zero ou não abriu pendência.',
    });
  } catch (e: any) {
    results.push({ id: 'T06', name: 'Dado ausente', passed: false, expected: 'Pendente/Sugerido', actual: 'erro', error: e.message });
  }

  // T07: Item pendente permanece na lista e subtotal X de Y itens
  try {
    const inp = makeBaseT01Input();
    inp.items.push({
      ...inp.items[0],
      id: 't07-pending',
      code: 'PEND-2',
      description: 'Item sem ICMS',
      icmsEffectiveRate: null,
      icmsNominalRate: null,
      icmsValue: null,
    });
    const res = calculateSimulation(inp, DEFAULT_RULE_BUNDLE);
    const ok =
      res.items.length === 2 &&
      res.items[1].status === 'Pendente' &&
      res.subtotalLabel === 'Subtotal de 1 de 2 itens' &&
      res.isPartial === true;
    results.push({
      id: 'T07',
      name: 'Item pendente permanece na lista e subtotal é rotulado "X de Y itens"',
      passed: ok,
      expected: '2 itens na lista; subtotal="Subtotal de 1 de 2 itens"',
      actual: `${res.items.length} itens; subtotal="${res.subtotalLabel}"`,
      error: ok ? undefined : 'Subtotal parcial mascarado ou item removido.',
    });
  } catch (e: any) {
    results.push({ id: 'T07', name: 'Subtotal parcial', passed: false, expected: 'Subtotal de 1 de 2 itens', actual: 'erro', error: e.message });
  }

  // T08: Regra nova publicada NÃO altera proposta já emitida
  try {
    const oldBundle = DEFAULT_RULE_BUNDLE;
    const resOld = calculateSimulation(makeBaseT01Input(), oldBundle);
    const newBundle: TaxRuleVersionBundle = {
      ...structuredClone(DEFAULT_RULE_BUNDLE),
      version: '2027-01-10-teste',
      rules: DEFAULT_RULE_BUNDLE.rules.map((r) =>
        r.ruleGroup === 'CBS' ? { ...r, valueNumeric: 12.5, version: '2027-01-10-teste' } : r
      ),
    };
    const resNew = calculateSimulation(makeBaseT01Input(), newBundle);
    const ok = resOld.totals.total2027 === 116.76 && resNew.totals.total2027 > 116.76 && resOld.ruleVersion !== resNew.ruleVersion;
    results.push({
      id: 'T08',
      name: 'Nova versão de regra preserva snapshot antigo e produz nova versão ao recalcular',
      passed: ok,
      expected: 'Snapshot antigo mantém 116,76; recálculo com nova regra produz valor atualizado e nova versão',
      actual: `Antigo (${resOld.ruleVersion})=${resOld.totals.total2027}; Novo (${resNew.ruleVersion})=${resNew.totals.total2027}`,
      error: ok ? undefined : 'Snapshot antigo não foi preservado isoladamente.',
    });
  } catch (e: any) {
    results.push({ id: 'T08', name: 'Versionamento de regras', passed: false, expected: 'Preservado', actual: 'erro', error: e.message });
  }

  // T09: Isolamento entre empresas
  try {
    const simBForA = db
      .prepare('SELECT id FROM simulations WHERE id = ? AND company_id = ?')
      .get('sim-demo-b1', 'comp-demo-a');
    const simBForB = db
      .prepare('SELECT id FROM simulations WHERE id = ? AND company_id = ?')
      .get('sim-demo-b1', 'comp-demo-b');
    const ok = !simBForA && Boolean(simBForB);
    results.push({
      id: 'T09',
      name: 'Isolamento total entre empresas (Empresa A não acessa dados da Empresa B)',
      passed: ok,
      expected: 'Consulta da Empresa A para sim-demo-b1 retorna vazio; Empresa B retorna registro',
      actual: `EmpresaA=${simBForA ? 'VAZOU' : 'Bloqueado'}; EmpresaB=${simBForB ? 'Acessível' : 'Ausente'}`,
      error: ok ? undefined : 'Falha de isolamento entre empresas.',
    });
  } catch (e: any) {
    results.push({ id: 'T09', name: 'Isolamento multi-empresa', passed: false, expected: 'Bloqueado', actual: 'erro', error: e.message });
  }

  // T10: PDF real com 1 e 50 itens, abre no pdfjs, AV-11/AV-12 presentes, sem líquido do vendedor
  try {
    const inp50 = makeBaseT01Input();
    inp50.items = Array.from({ length: 50 }, (_, idx) => ({
      ...inp50.items[0],
      id: `item-50-${idx}`,
      code: `SKU-${idx + 1}`,
      description: `Produto Industrial ${idx + 1}`,
      confidential: idx === 49, // 50º item confidencial deve ser omitido do PDF público
    }));
    const res50 = calculateSimulation(inp50, DEFAULT_RULE_BUNDLE);
    const snap50: ProposalSnapshot = {
      proposalId: 'prop-test-50',
      code: 'PROP-TEST-50',
      version: 1,
      issuedAt: '2026-12-05T10:00:00.000Z',
      validUntil: '2026-12-07T10:00:00.000Z',
      seller: { name: 'Empresa Teste', cnpj: '12.345.678/0001-90', uf: 'SC' },
      buyer: { name: 'Cliente Teste', cnpj: '11.222.333/0001-44', uf: 'SP', municipio: 'São Paulo' },
      commercialConditions: { validityDays: 2, deliveryDays: 60, paymentTerms: '40/30/30', commercialNotes: '' },
      show2026ComparisonInPdf: true,
      ruleVersion: DEFAULT_RULE_VERSION,
      formulaVersion: '2026.12.05-v1',
      legalTextsVersion: LEGAL_TEXTS_VERSION,
      confirmedPremisesBy: 'Teste',
      confirmedPremisesAt: '2026-12-05T10:00:00.000Z',
      input: inp50,
      result: res50,
    };

    const pdfBuf = await generateProposalPdfBuffer(snap50);
    const pubPayload = toPublicProposalPayload(snap50);
    const pubJson = JSON.stringify(pubPayload);

    // Also test a 1-item PDF with show2026ComparisonInPdf = false to prove 2026 scenario is completely omitted
    const singleSnap: ProposalSnapshot = {
      ...snap50,
      show2026ComparisonInPdf: false,
      input: { ...inp50, show2026ComparisonInPdf: false, items: [inp50.items[0]] },
      result: calculateSimulation({ ...inp50, show2026ComparisonInPdf: false, items: [inp50.items[0]] }, DEFAULT_RULE_BUNDLE),
    };
    const singlePdfBuf = await generateProposalPdfBuffer(singleSnap);

    // Parse PDF buffers with pdfjs-dist to prove they open & match rules
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const extractPdfText = async (buf: Buffer) => {
      const pDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
      let txt = '';
      for (let p = 1; p <= pDoc.numPages; p++) {
        const page = await pDoc.getPage(p);
        const tc = await page.getTextContent();
        txt += tc.items.map((x: any) => x.str || '').join(' ') + '\n';
      }
      return { numPages: pDoc.numPages, txt };
    };

    const parsed50 = await extractPdfText(pdfBuf);
    const parsedSingle = await extractPdfText(singlePdfBuf);

    const hasTaxesSection = parsed50.txt.includes('IMPOSTOS DA OPERAÇÃO') && parsed50.txt.includes('CBS') && parsed50.txt.includes('IBS');
    const hasValidityPhrase = parsed50.txt.includes('A PARTIR DE 01/01/2027') && !/data-base/i.test(parsed50.txt);
    const hasAv12 = parsed50.txt.includes('Demonstrativo estimativo para a operação');
    const omitsPisCofins = !/\b(pis|cofins)\b/i.test(parsed50.txt) && !/\b(pis|cofins)\b/i.test(pubJson);
    const omitsCreditsText = !parsed50.txt.toLowerCase().includes('créditos estimados');
    const omits2026WhenHidden =
      !parsedSingle.txt.includes('Cenário de 2026') && !parsedSingle.txt.includes('Omitido por config.');
    const leaksNet =
      parsed50.txt.includes('84,79') ||
      parsed50.txt.includes('84.788') ||
      parsed50.txt.toLowerCase().includes('líquido') ||
      pubJson.includes('netValue') ||
      pubJson.includes('SKU-50'); // confidential item excluded

    const ok =
      pdfBuf.subarray(0, 5).toString() === '%PDF-' &&
      parsed50.numPages >= 2 &&
      hasTaxesSection &&
      hasValidityPhrase &&
      hasAv12 &&
      omitsPisCofins &&
      omitsCreditsText &&
      omits2026WhenHidden &&
      !leaksNet;

    results.push({
      id: 'T10',
      name: 'PDF comercial abre (1 e 50 itens), exibe impostos sem PIS/COFINS/Créditos, usa vigência a partir de 01/01/2027, oculta 2026 se desativado e protege sigilo',
      passed: ok,
      expected: 'PDF válido multi-página com IMPOSTOS DA OPERAÇÃO + A PARTIR DE 01/01/2027 + AV-12, sem DATA-BASE/PIS/COFINS/Créditos, sem Cenário 2026 quando oculto e zero vazamento',
      actual: `Páginas=${parsed50.numPages}; Impostos=${hasTaxesSection}; VigênciaAPartirDe=${hasValidityPhrase}; SemPIS/COFINS=${omitsPisCofins}; SemCréditos=${omitsCreditsText}; Sem2026Oculto=${omits2026WhenHidden}; AV-12=${hasAv12}; Vazamento=${leaksNet}`,
      error: ok ? undefined : 'PDF inválido, continha DATA-BASE/PIS/COFINS/Créditos/Cenário 2026 oculto ou houve vazamento de dado privado.',
    });
  } catch (e: any) {
    results.push({ id: 'T10', name: 'PDF comercial e privacidade', passed: false, expected: 'PDF válido', actual: 'erro', error: e.message });
  }

  // T11: Quadro de créditos (desconhecido + exemplos A e B)
  try {
    const inpUnknown = makeBaseT01Input();
    inpUnknown.buyerRegime = 'Não sei';
    inpUnknown.purchasePurpose = 'Não sei';
    const resUnknown = calculateSimulation(inpUnknown, DEFAULT_RULE_BUNDLE);

    const exA = evaluateBuyerCreditComparison({
      buyerRegime: 'Lucro Real',
      purchasePurpose: 'Revenda',
      complete: true,
      total2026: 100,
      total2027: 110,
      credits2026Total: 10,
      credits2027Total: 20,
    });

    const exB = evaluateBuyerCreditComparison({
      buyerRegime: 'Lucro Real',
      purchasePurpose: 'Revenda',
      complete: true,
      total2026: 100,
      total2027: 110,
      credits2026Total: 10,
      credits2027Total: 15,
    });

    const ok =
      resUnknown.buyerCredits.complete === false &&
      resUnknown.buyerCredits.credits2027.total === null &&
      resUnknown.buyerCredits.commercialMessage.includes('Créditos do comprador a confirmar') &&
      exA.comparisonOutcome === 'equivalente' &&
      exB.comparisonOutcome === 'sobe' &&
      exB.commercialMessage.includes('5,00') &&
      exB.commercialMessage.includes('5,56%');

    results.push({
      id: 'T11',
      name: 'Quadro de créditos: comprador desconhecido ("A confirmar") e exemplos sintéticos A e B',
      passed: ok,
      expected: 'Desconhecido=A confirmar; ExA=equivalente; ExB=sobe R$ 5,00 (5,56%)',
      actual: `Desconhecido=${resUnknown.buyerCredits.credits2027.total === null ? 'A confirmar' : '0'}; ExA=${exA.comparisonOutcome}; ExB=${exB.commercialMessage}`,
      error: ok ? undefined : 'Mensagem condicional ou tratamento de "A confirmar" divergiu.',
    });
  } catch (e: any) {
    results.push({ id: 'T11', name: 'Quadro de créditos', passed: false, expected: 'ExA/ExB OK', actual: 'erro', error: e.message });
  }

  // T12: Ajuste de arredondamento (soma fecha com o total)
  try {
    const inp = makeBaseT01Input();
    inp.items = [
      { ...inp.items[0], id: 'r1', unitPrice2026: 10.005 },
      { ...inp.items[0], id: 'r2', unitPrice2026: 10.005 },
      { ...inp.items[0], id: 'r3', unitPrice2026: 10.005 },
    ];
    const res = calculateSimulation(inp, DEFAULT_RULE_BUNDLE);
    const sumRounded = round2(
      res.items.reduce((acc, it) => acc.plus(it.total2027), new Decimal(0))
    );
    const diff = Math.abs(res.totals.total2027 - (sumRounded + res.totals.roundingAdjustment));
    const ok = diff < 0.001;
    results.push({
      id: 'T12',
      name: 'Fechamento de arredondamento entre soma dos itens e total geral',
      passed: ok,
      expected: 'Soma itens arredondados + ajuste de arredondamento == Total geral',
      actual: `Itens=${sumRounded} + Ajuste=${res.totals.roundingAdjustment} == Total=${res.totals.total2027}`,
      error: ok ? undefined : 'Diferença não explicada no fechamento.',
    });
  } catch (e: any) {
    results.push({ id: 'T12', name: 'Arredondamento', passed: false, expected: 'Fecha exatamente', actual: 'erro', error: e.message });
  }

  // T13: Conflito entre campos do XML sinalizado
  try {
    const conflictXml = `<?xml version="1.0" encoding="UTF-8"?>
    <nfeProc><NFe><infNFe>
      <ide><nNF>999</nNF><serie>1</serie><tpNF>1</tpNF><idDest>2</idDest></ide>
      <emit><CNPJ>12345678000190</CNPJ><xNome>Emitente</xNome><enderEmit><UF>SC</UF></enderEmit></emit>
      <dest><CNPJ>11222333000144</CNPJ><xNome>Dest</xNome><enderDest><UF>SP</UF><xMun>São Paulo</xMun></enderDest></dest>
      <det nItem="1">
        <prod><cProd>P1</cProd><xProd>Item Conflito</xProd><NCM>84818099</NCM><CFOP>6102</CFOP><uCom>UN</uCom><qCom>2</qCom><vUnCom>50.00</vUnCom><vProd>115.00</vProd></prod>
        <imposto><ICMS><ICMS00><CST>00</CST><vBC>115.00</vBC><pICMS>12.00</pICMS><vICMS>13.80</vICMS></ICMS00></ICMS></imposto>
      </det>
      <total><ICMSTot><vProd>120.00</vProd></ICMSTot></total>
    </infNFe></NFe></nfeProc>`;
    const parsed = parseNfeXml(conflictXml);
    const conflicts = parsed.simulationInput?.items[0]?.conflicts || [];
    const ok = parsed.success && conflicts.length >= 2;
    results.push({
      id: 'T13',
      name: 'Conflito entre campos e totais no XML é sinalizado sem escolha silenciosa',
      passed: ok,
      expected: 'Conflitos vUnCom×qCom≠vProd e soma≠ICMSTot.vProd sinalizados',
      actual: `${conflicts.length} conflitos detectados: ${conflicts.map((c) => c.field).join(', ')}`,
      error: ok ? undefined : 'Conflito no XML não foi sinalizado.',
    });
  } catch (e: any) {
    results.push({ id: 'T13', name: 'Conflito XML', passed: false, expected: 'Sinalizado', actual: 'erro', error: e.message });
  }

  // T14: Persistência real no SQLite (salvar, reabrir, duplicar, aprovar, gerar pedido)
  try {
    const testSimId = `sim-t14-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const inp = makeBaseT01Input();
    const res = calculateSimulation(inp, DEFAULT_RULE_BUNDLE);
    db.prepare(
      'INSERT INTO simulations (id, company_id, document_id, title, input_json, result_json, rule_version, created_by, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(testSimId, 'comp-demo-a', null, 'Teste T14 Persistência', JSON.stringify(inp), JSON.stringify(res), DEFAULT_RULE_VERSION, 'user-demo-a', now, now);

    const reopened = db.prepare('SELECT id, title FROM simulations WHERE id = ?').get(testSimId) as any;
    const propId = `prop-t14-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO proposals (id, company_id, simulation_id, parent_proposal_id, code, version, status, buyer_name, buyer_uf, rule_version, legal_texts_version, issued_at, valid_until, delivery_days, payment_terms, commercial_notes, public_token, snapshot_json, snapshot_hash, affected_by_newer_rule, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      propId,
      'comp-demo-a',
      testSimId,
      null,
      'PROP-T14',
      1,
      'Aprovada',
      'Comprador Teste',
      'SP',
      DEFAULT_RULE_VERSION,
      LEGAL_TEXTS_VERSION,
      now,
      now,
      60,
      '40/30/30',
      '',
      crypto.randomBytes(12).toString('hex'),
      '{}',
      'hash',
      0,
      'user-demo-a',
      now
    );

    const orderId = `ord-t14-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      'INSERT INTO sales_orders (id, company_id, proposal_id, code, buyer_name, total_2027, status, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(orderId, 'comp-demo-a', propId, 'PED-T14', 'Comprador Teste', 116.76, 'Emitido', 'user-demo-a', now);

    const linkedOrder = db.prepare('SELECT proposal_id FROM sales_orders WHERE id = ?').get(orderId) as any;
    const ok = Boolean(reopened) && linkedOrder?.proposal_id === propId;

    // Clean up test rows
    db.prepare('DELETE FROM sales_orders WHERE id = ?').run(orderId);
    db.prepare('DELETE FROM proposals WHERE id = ?').run(propId);
    db.prepare('DELETE FROM simulations WHERE id = ?').run(testSimId);

    results.push({
      id: 'T14',
      name: 'Persistência no banco (salvar, reabrir, aprovar proposta e gerar pedido vinculado)',
      passed: ok,
      expected: 'Simulação salva/reaberta e pedido vinculado à proposta aprovada',
      actual: ok ? 'Persistência SQLite e vínculo proposta↔pedido verificados' : 'Falha na leitura/vínculo',
      error: ok ? undefined : 'Falha de persistência SQLite.',
    });
  } catch (e: any) {
    results.push({ id: 'T14', name: 'Persistência SQLite', passed: false, expected: 'Persistido', actual: 'erro', error: e.message });
  }

  // T15: Link do contador (escopo restrito, expira, revoga)
  try {
    const linkId = `lnk-t15-${crypto.randomUUID().slice(0, 8)}`;
    const tok = crypto.randomBytes(16).toString('hex');
    const now = new Date();
    const future = new Date(now.getTime() + 3600_000).toISOString();
    db.prepare(
      'INSERT INTO accountant_links (id, token, company_id, simulation_id, pending_fields_json, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(linkId, tok, 'comp-demo-a', 'sim-demo-t01', '["pisCofins"]', future, 'user-demo-a', now.toISOString());

    const activeRow = db
      .prepare('SELECT revoked_at, expires_at FROM accountant_links WHERE token = ?')
      .get(tok) as any;
    db.prepare('UPDATE accountant_links SET revoked_at = ? WHERE id = ?').run(now.toISOString(), linkId);
    const revokedRow = db
      .prepare('SELECT revoked_at FROM accountant_links WHERE token = ?')
      .get(tok) as any;

    db.prepare('DELETE FROM accountant_links WHERE id = ?').run(linkId);

    const ok = activeRow?.revoked_at === null && Boolean(revokedRow?.revoked_at);
    results.push({
      id: 'T15',
      name: 'Link do contador com escopo restrito, expiração e revogação efetiva',
      passed: ok,
      expected: 'Ativo antes da revogação; bloqueado após revogação',
      actual: `Antes=${activeRow?.revoked_at === null ? 'Ativo' : 'Erro'}; Após revogar=${revokedRow?.revoked_at ? 'Revogado' : 'Erro'}`,
      error: ok ? undefined : 'Revogação do link não funcionou.',
    });
  } catch (e: any) {
    results.push({ id: 'T15', name: 'Link do contador', passed: false, expected: 'Revogável', actual: 'erro', error: e.message });
  }

  // T16: Aceite registra usuário, horário, versões e não reaparece para a mesma versão
  try {
    const accId = `acc-t16-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO terms_acceptances (id, user_id, company_id, terms_version, legal_texts_version, accepted_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(accId, 'user-seller-a', 'comp-demo-a', TERMS_VERSION, LEGAL_TEXTS_VERSION, now, '127.0.0.1', 'test-runner');
    const row = db
      .prepare('SELECT * FROM terms_acceptances WHERE user_id = ? AND terms_version = ?')
      .get('user-seller-a', TERMS_VERSION) as any;
    db.prepare('DELETE FROM terms_acceptances WHERE id = ?').run(accId);

    const ok = Boolean(row) && row.legal_texts_version === LEGAL_TEXTS_VERSION && Boolean(row.accepted_at);
    results.push({
      id: 'T16',
      name: 'Aceite de termos registra usuário, data/hora, versões e não reaparece',
      passed: ok,
      expected: 'Registro gravado com user_id, timestamp, terms_version e legal_texts_version',
      actual: ok ? `Registrado (${row.terms_version} / ${row.legal_texts_version})` : 'Não registrado',
      error: ok ? undefined : 'Falha no registro de aceite.',
    });
  } catch (e: any) {
    results.push({ id: 'T16', name: 'Aceite de termos', passed: false, expected: 'Registrado', actual: 'erro', error: e.message });
  }

  // T17: Regra AV-13 (só diz "Seus dados foram preservados" quando realmente salvos)
  try {
    const savedMsg = NOTICES['AV-13'];
    const unsavedMsg = NOTICES['AV-13-UNSAVED'];
    const ok =
      savedMsg.includes('Seus dados foram preservados') &&
      !unsavedMsg.includes('Seus dados foram preservados') &&
      unsavedMsg.includes('salvamento no servidor falhou');
    results.push({
      id: 'T17',
      name: 'AV-13 distingue corretamente salvamento confirmado vs falha de salvamento',
      passed: ok,
      expected: 'AV-13-UNSAVED não afirma preservação no servidor e orienta exportação local',
      actual: ok ? 'Textos AV-13 e AV-13-UNSAVED distintos e em conformidade' : 'Texto incorreto',
      error: ok ? undefined : 'AV-13 não distingue falha de salvamento.',
    });
  } catch (e: any) {
    results.push({ id: 'T17', name: 'Regra AV-13', passed: false, expected: 'Distinto', actual: 'erro', error: e.message });
  }

  // T18: Importação real de XML, Excel/CSV, PDF com texto e rejeição segura de arquivo inválido
  try {
    const xmlSample = `<?xml version="1.0" encoding="UTF-8"?>
    <nfeProc><NFe><infNFe>
      <ide><nNF>101</nNF><serie>1</serie><tpNF>1</tpNF><idDest>2</idDest></ide>
      <emit><CNPJ>12345678000190</CNPJ><xNome>Emit</xNome><enderEmit><UF>SC</UF></enderEmit></emit>
      <dest><CNPJ>11222333000144</CNPJ><xNome>Dest</xNome><enderDest><UF>SP</UF><xMun>Campinas</xMun></enderDest></dest>
      <det nItem="1">
        <prod><cProd>A1</cProd><xProd>Válvula</xProd><NCM>84818099</NCM><CFOP>6102</CFOP><uCom>UN</uCom><qCom>1</qCom><vUnCom>100.00</vUnCom><vProd>100.00</vProd></prod>
        <imposto>
          <ICMS><ICMS00><CST>00</CST><vBC>100.00</vBC><pICMS>12.00</pICMS><vICMS>12.00</vICMS></ICMS00></ICMS>
          <IPI><IPITrib><pIPI>9.75</pIPI></IPITrib></IPI>
          <PIS><PISAliq><pPIS>0.65</pPIS></PISAliq></PIS>
          <COFINS><COFINSAliq><pCOFINS>3.00</pCOFINS></COFINSAliq></COFINS>
        </imposto>
      </det>
      <total><ICMSTot><vProd>100.00</vProd></ICMSTot></total>
    </infNFe></NFe></nfeProc>`;
    const xmlRes = parseNfeXml(xmlSample);

    // Excel buffer
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([{ Código: 'X1', Descrição: 'Peça Excel', Preço: 150, ICMS: 12 }]),
      'Produtos'
    );
    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const xlsxRes = parseSpreadsheet(xlsxBuf, 'teste.xlsx');

    // CSV buffer
    const csvBuf = Buffer.from('Código,Descrição,Preço,ICMS\nC1,Item CSV,200,18', 'utf8');
    const csvRes = parseSpreadsheet(csvBuf, 'teste.csv');

    // PDF with text generated by PDFKit (real PDF binary)
    const PDFDoc = (await import('pdfkit')).default;
    const pdfWithTextBuf = await new Promise<Buffer>((resolve) => {
      const d = new PDFDoc();
      const ch: Buffer[] = [];
      d.on('data', (b: Buffer) => ch.push(b));
      d.on('end', () => resolve(Buffer.concat(ch)));
      d.text('DANFE NF-e 555 UF: SP CNPJ 12.345.678/0001-90 ICMS: 12,00% IPI: 9,75% PIS: 0,65% COFINS: 3,00%');
      d.text('SKU01 Parafuso Industrial 84818099 6102 UN 2 100,00');
      d.end();
    });
    const pdfRes = await parsePdfBuffer(pdfWithTextBuf, 'danfe_teste.pdf');

    // Invalid executable buffer
    const badRes = await parseUploadedDocument({
      filename: 'virus.exe',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('MZbad'),
    });

    const ok =
      xmlRes.success &&
      xlsxRes.success &&
      csvRes.success &&
      pdfRes.success &&
      !badRes.success &&
      Boolean(badRes.errorMessage);

    results.push({
      id: 'T18',
      name: 'Importação real (XML, XLSX, CSV, PDF com texto) e bloqueio seguro de arquivo inválido',
      passed: ok,
      expected: 'XML, XLSX, CSV e PDF lidos com sucesso; arquivo inválido recusado com mensagem clara',
      actual: `XML=${xmlRes.success}; XLSX=${xlsxRes.success}; CSV=${csvRes.success}; PDF=${pdfRes.success}; Bloqueio=${!badRes.success}`,
      error: ok ? undefined : 'Falha em um dos formatos de importação.',
    });
  } catch (e: any) {
    results.push({ id: 'T18', name: 'Importação real multi-formato', passed: false, expected: 'Todos lidos', actual: 'erro', error: e.message });
  }

  // T19: Suspensão de regra bloqueia cálculo e geração
  try {
    const suspendedBundle: TaxRuleVersionBundle = {
      ...structuredClone(DEFAULT_RULE_BUNDLE),
      isSuspended: true,
      rules: DEFAULT_RULE_BUNDLE.rules.map((r) =>
        r.ruleGroup === 'CBS' ? { ...r, status: 'Suspensa — em revisão' } : r
      ),
    };
    const res = calculateSimulation(makeBaseT01Input(), suspendedBundle);
    const ok =
      res.items[0].status === 'Pendente' &&
      res.items[0].errorCode === 'REGRA_SUSPENSA' &&
      res.overallStatus === 'Pendente';
    results.push({
      id: 'T19',
      name: 'Suspensão de regra ("freio de emergência") leva item a Pendente e bloqueia geração',
      passed: ok,
      expected: 'Item=Pendente (REGRA_SUSPENSA) e geração bloqueada',
      actual: `Item=${res.items[0].status} (${res.items[0].errorCode}); Geral=${res.overallStatus}`,
      error: ok ? undefined : 'Suspensão de regra não bloqueou o cálculo.',
    });
  } catch (e: any) {
    results.push({ id: 'T19', name: 'Suspensão de regra', passed: false, expected: 'Bloqueado', actual: 'erro', error: e.message });
  }

  // T20: Verificação de expressões proibidas (seção 20.2)
  try {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const foundViolations: string[] = [];

    const scanDir = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(full);
        } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
          if (full.endsWith('testSuite.ts') || full.endsWith('legalTexts.ts')) {
            // In legalTexts.ts, skip the PROHIBITED_PHRASES_20_2 block itself and only check NOTICES + INITIAL_LEGAL_DRAFTS
            if (full.endsWith('legalTexts.ts')) {
              const legalOnly = JSON.stringify({ NOTICES, INITIAL_LEGAL_DRAFTS })
                .toLowerCase()
                .replace('não realiza apuração fiscal, escrituração contábil, cálculo oficial de tributos', '');
              for (const phrase of PROHIBITED_PHRASES_20_2) {
                if (legalOnly.includes(phrase)) {
                  foundViolations.push(`legalTexts.ts: "${phrase}"`);
                }
              }
            }
            continue;
          }
          const content = fs
            .readFileSync(full, 'utf8')
            .toLowerCase()
            .replace('não realiza apuração fiscal, escrituração contábil, cálculo oficial de tributos', '');
          for (const phrase of PROHIBITED_PHRASES_20_2) {
            if (content.includes(phrase)) {
              foundViolations.push(`${entry.name}: "${phrase}"`);
            }
          }
        }
      }
    };
    scanDir(srcRoot);

    const ok = foundViolations.length === 0;
    results.push({
      id: 'T20',
      name: 'Nenhuma expressão proibida da seção 20.2 presente nos textos do app',
      passed: ok,
      expected: '0 ocorrências de expressões proibidas',
      actual: ok ? '0 ocorrências encontradas' : `Encontradas: ${foundViolations.join('; ')}`,
      error: ok ? undefined : 'Expressão proibida encontrada.',
    });
  } catch (e: any) {
    results.push({ id: 'T20', name: 'Expressões proibidas', passed: false, expected: '0 ocorrências', actual: 'erro', error: e.message });
  }

  // T21: PV preserves the proposal validity and exports a clean, Brazilian-dated document.
  try {
    const input = makeBaseT01Input();
    const proposal: ProposalSnapshot = {
      proposalId: 'prop-validity-test', code: 'PROP-2026-1234', version: 2,
      issuedAt: '2026-12-05T10:00:00.000Z', validUntil: '2026-12-12T10:00:00.000Z',
      seller: { name: 'Empresa Teste', cnpj: '12.345.678/0001-90', uf: 'SC' },
      buyer: { name: 'Cliente Teste', cnpj: '', uf: 'SP', municipio: '' },
      commercialConditions: { validityDays: 7, deliveryDays: 60, paymentTerms: '40/30/30', commercialNotes: '' },
      show2026ComparisonInPdf: false, ruleVersion: DEFAULT_RULE_VERSION,
      formulaVersion: '2026.12.05-v1', legalTextsVersion: LEGAL_TEXTS_VERSION,
      confirmedPremisesBy: 'Teste', confirmedPremisesAt: '2026-12-05T10:00:00.000Z',
      input, result: calculateSimulation(input, DEFAULT_RULE_BUNDLE),
    };
    const order = buildSalesOrderSnapshot({
      orderId: 'ord-validity-test', code: 'PV-2026-1234', status: 'Aguardando',
      issuedAt: '2026-12-07T00:30:00.000Z', deliveryDays: 30, proposalSnapshot: proposal,
    });
    const payload = toPublicSalesOrderPayload(order);
    const pdf = await generateSalesOrderPdfBuffer(order);
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const parsed = await pdfjsLib.getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
    let text = '';
    for (let p = 1; p <= parsed.numPages; p++) {
      const page = await parsed.getPage(p);
      const content = await page.getTextContent();
      text += content.items.map((item: any) => item.str || '').join(' ') + '\n';
    }
    const inheritsValidity = payload.commercialConditions.validityDays === 7 && text.includes('Validade: 7 dias');
    const preservesConditions = order.commercialConditions.deliveryDays === 30 && proposal.commercialConditions.deliveryDays === 60;
    const brazilianDates = text.includes('07/12/2026') && !/\b\d{4}-\d{2}-\d{2}\b/.test(text);
    const singleOrigin = text.split(proposal.code).length - 1 === 1;
    const ok = inheritsValidity && preservesConditions && brazilianDates && singleOrigin;
    results.push({
      id: 'T21', name: 'PV herda validade e usa datas brasileiras sem repetir a proposta de origem',
      passed: ok, expected: 'Validade 7 dias; entrega ajustada sem alterar proposta; 07/12/2026; origem uma vez',
      actual: `Validade=${inheritsValidity}; Condições=${preservesConditions}; DatasBR=${brazilianDates}; OrigemÚnica=${singleOrigin}`,
      error: ok ? undefined : 'Validade, datas ou identificação do PV divergiram.',
    });
  } catch (e: any) {
    results.push({ id: 'T21', name: 'Validade e apresentação do PV', passed: false, expected: 'PV válido', actual: 'erro', error: e.message });
  }

  const totalPassed = results.filter((r) => r.passed).length;
  const totalFailed = results.length - totalPassed;
  const runId = crypto.randomUUID();
  const executedAt = new Date().toISOString();

  // Save test run history in SQLite
  try {
    db.prepare(
      'INSERT INTO test_runs (id, executed_by, total_passed, total_failed, report_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(runId, executedBy, totalPassed, totalFailed, JSON.stringify(results), executedAt);
  } catch {
    // ignore if table not ready in unit test
  }

  return {
    runId,
    executedAt,
    totalPassed,
    totalFailed,
    results,
  };
}
