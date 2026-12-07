import PDFDocument from 'pdfkit';
import * as XLSX from 'xlsx';
import { formatNotice } from '../shared/legalTexts.js';
import { formatBRL, formatPct } from '../shared/taxEngine.js';
import { SimulationInput, SimulationResult } from '../shared/types.js';
import { formatBRDate } from '../shared/dateUtils.js';

export interface ProposalSnapshot {
  proposalId: string;
  code: string;
  version: number;
  issuedAt: string;
  validUntil: string;
  seller: {
    name: string;
    cnpj: string;
    uf: string;
    logoDataUrl?: string;
  };
  buyer: {
    name: string;
    cnpj: string;
    uf: string;
    municipio: string;
  };
  commercialConditions: {
    validityDays: number;
    deliveryDays: number;
    paymentTerms: string;
    commercialNotes: string;
  };
  show2026ComparisonInPdf: boolean;
  ruleVersion: string;
  formulaVersion: string;
  legalTextsVersion: string;
  confirmedPremisesBy: string;
  confirmedPremisesAt: string;
  input: SimulationInput;
  result: SimulationResult;
}

/**
 * PRIVACIDADE DO VENDEDOR (Seção 11.7 e 16.6):
 * Allowlist estrita usada pela API pública e pelo gerador de PDF comercial.
 * NUNCA expõe líquido-alvo, margem, custos, descontos internos, anotações privadas ou itens confidenciais.
 */
export function toPublicProposalPayload(snapshot: ProposalSnapshot) {
  const visibleItems = snapshot.result.items
    .filter(
      (it) =>
        !it.confidential &&
        (it.status === 'Calculado com parâmetros confirmados' || it.status === 'Simulação com premissas')
    )
    .map((it) => {
      const unitPrice2027 = it.manualOverrideUnitPrice2027 ?? it.recommendedUnitPrice2027;
      const vProd2027 =
        it.manualOverrideUnitPrice2027 != null
          ? Number((it.manualOverrideUnitPrice2027 * it.quantity).toFixed(2))
          : it.vProd2027;
      const total2027 =
        it.manualOverrideUnitPrice2027 != null
          ? Number((it.manualOverrideUnitPrice2027 * it.quantity + it.ipi2027 + it.cbs2027 + it.ibs2027).toFixed(2))
          : it.total2027;
      const difalFcp2027 = Number(((it.difal2027 || 0) + (it.fcp2027 || 0)).toFixed(2));
      return {
        code: it.code,
        description: it.description,
        ncm: it.ncm,
        cfop: it.cfop,
        unit: it.unit,
        quantity: it.quantity,
        unitPrice2027,
        vProd2027,
        total2027,
        priceDecimals: it.priceDecimals,
        taxes2027: {
          icmsRate: it.icmsEffectiveRate,
          icms: it.icms2027,
          cbsRate: it.cbsRate,
          cbs: it.cbs2027,
          ibsRate: it.ibsRate,
          ibs: it.ibs2027,
          ipiRate: it.ipi2027Rate,
          ipi: it.ipi2027,
          difalFcp: difalFcp2027,
        },
      };
    });

  const bc = snapshot.result.buyerCredits;
  const show2026 = snapshot.show2026ComparisonInPdf;
  const difalFcp2026 = Number((snapshot.result.totals.difalFcp2026 || 0).toFixed(2));
  const difalFcp2027 = Number((snapshot.result.totals.difalFcp2027 || 0).toFixed(2));
  const totalProducts2027 = Number(visibleItems.reduce((acc, it) => acc + it.vProd2027, 0).toFixed(2));

  return {
    proposalId: snapshot.proposalId,
    code: snapshot.code,
    version: snapshot.version,
    issuedAt: snapshot.issuedAt,
    validUntil: snapshot.validUntil,
    seller: {
      name: snapshot.seller.name,
      cnpj: snapshot.seller.cnpj,
      uf: snapshot.seller.uf,
      logoDataUrl: snapshot.seller.logoDataUrl || '',
    },
    buyer: {
      name: snapshot.buyer.name,
      cnpj: snapshot.buyer.cnpj,
      uf: snapshot.buyer.uf,
      municipio: snapshot.buyer.municipio,
    },
    commercialConditions: snapshot.commercialConditions,
    show2026Comparison: show2026,
    items: visibleItems,
    totalProducts2027,
    total2027: snapshot.result.totals.total2027,
    subtotalLabel: snapshot.result.subtotalLabel,
    statusLabel: snapshot.result.overallStatus,
    ruleVersion: snapshot.ruleVersion,
    baseDate: snapshot.result.baseDate,
    taxesSummary: {
      totalProducts2026: show2026 ? snapshot.result.totals.vProd2026 : null,
      totalProducts2027,
      totalPurchase2026: show2026 ? bc.totalPurchase2026 : null,
      totalPurchase2027: bc.totalPurchase2027,
      taxes2026: show2026
        ? {
            icms: bc.taxes2026.icms,
            ipi: bc.taxes2026.ipi,
            difalFcp: difalFcp2026,
          }
        : null,
      taxes2027: {
        icms: bc.taxes2027.icms,
        cbs: bc.taxes2027.cbs,
        ibs: bc.taxes2027.ibs,
        ipi: bc.taxes2027.ipi,
        difalFcp: difalFcp2027,
      },
    },
    premisesSummary: snapshot.result.provisionalPremisesList
      .filter((p) => !/\b(pis|cofins)\b/i.test(p.label))
      .map((p) => ({
        label: p.label,
        valueDisplay: p.valueDisplay,
        status: p.status,
      })),
    notices: {
      pdfFooter: formatNotice('AV-12', { versão: formatBRDate(snapshot.ruleVersion) }),
    },
  };
}

export interface SalesOrderSnapshot {
  orderId: string;
  code: string;
  status: string;
  issuedAt: string;
  proposalId: string;
  proposalCode: string;
  proposalVersion: number;
  buyerOrderRef: string;
  seller: {
    name: string;
    cnpj: string;
    uf: string;
    logoDataUrl?: string;
  };
  buyer: {
    name: string;
    cnpj: string;
    uf: string;
    municipio: string;
  };
  commercialConditions: {
    validityDays: number;
    deliveryDays: number;
    paymentTerms: string;
    notes: string;
  };
  show2026ComparisonInPdf: boolean;
  ruleVersion: string;
  formulaVersion: string;
  legalTextsVersion: string;
  baseDate: string;
  items: ReturnType<typeof toPublicProposalPayload>['items'];
  totalProducts2027: number;
  total2027: number;
  taxesSummary: ReturnType<typeof toPublicProposalPayload>['taxesSummary'];
  premisesSummary: ReturnType<typeof toPublicProposalPayload>['premisesSummary'];
  notices: {
    pdfFooter: string;
  };
}

export function buildSalesOrderSnapshot(params: {
  orderId: string;
  code: string;
  status: string;
  issuedAt: string;
  buyerOrderRef?: string;
  deliveryDays?: number;
  paymentTerms?: string;
  notes?: string;
  proposalSnapshot: ProposalSnapshot;
}): SalesOrderSnapshot {
  const pub = toPublicProposalPayload(params.proposalSnapshot);
  return {
    orderId: params.orderId,
    code: params.code,
    status: params.status,
    issuedAt: params.issuedAt,
    proposalId: params.proposalSnapshot.proposalId,
    proposalCode: params.proposalSnapshot.code,
    proposalVersion: params.proposalSnapshot.version,
    buyerOrderRef: params.buyerOrderRef || '',
    seller: pub.seller,
    buyer: pub.buyer,
    commercialConditions: {
      validityDays: pub.commercialConditions.validityDays,
      deliveryDays:
        Number(params.deliveryDays) > 0
          ? Number(params.deliveryDays)
          : pub.commercialConditions.deliveryDays,
      paymentTerms: params.paymentTerms || pub.commercialConditions.paymentTerms,
      notes: params.notes ?? pub.commercialConditions.commercialNotes ?? '',
    },
    show2026ComparisonInPdf: pub.show2026Comparison,
    ruleVersion: pub.ruleVersion,
    formulaVersion: params.proposalSnapshot.formulaVersion,
    legalTextsVersion: params.proposalSnapshot.legalTextsVersion,
    baseDate: pub.baseDate,
    items: pub.items,
    totalProducts2027: pub.totalProducts2027,
    total2027: pub.total2027,
    taxesSummary: pub.taxesSummary,
    premisesSummary: pub.premisesSummary,
    notices: pub.notices,
  };
}

export function toPublicSalesOrderPayload(snapshot: SalesOrderSnapshot) {
  return {
    orderId: snapshot.orderId,
    code: snapshot.code,
    status: snapshot.status,
    issuedAt: snapshot.issuedAt,
    proposalId: snapshot.proposalId,
    proposalCode: snapshot.proposalCode,
    proposalVersion: snapshot.proposalVersion,
    buyerOrderRef: snapshot.buyerOrderRef,
    seller: snapshot.seller,
    buyer: snapshot.buyer,
    commercialConditions: snapshot.commercialConditions,
    show2026Comparison: snapshot.show2026ComparisonInPdf,
    ruleVersion: snapshot.ruleVersion,
    baseDate: snapshot.baseDate,
    items: snapshot.items,
    totalProducts2027: snapshot.totalProducts2027,
    total2027: snapshot.total2027,
    taxesSummary: snapshot.taxesSummary,
    premisesSummary: snapshot.premisesSummary,
    notices: snapshot.notices,
  };
}

function decodeDataUrlImage(dataUrl?: string): Buffer | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:image\/(?:png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return null;
  try {
    return Buffer.from(m[1], 'base64');
  } catch {
    return null;
  }
}

function getPvStatusPdfColor(status: string): string {
  if (status === 'Aprovado') return '#047857';
  if (status === 'Reprovado') return '#B91C1C';
  if (status === 'Aguardando') return '#B45309';
  return '#0F172A';
}

function renderCommercialDocumentPdf(params: {
  docType: 'PROPOSTA' | 'PV';
  title: string;
  code: string;
  subtitleLine: string;
  metaRows: Array<{ label: string; value: string; color?: string }>;
  seller: { name: string; cnpj: string; uf: string; logoDataUrl?: string };
  buyer: { name: string; cnpj: string; uf: string; municipio: string };
  statusInfoLine?: string;
  items: ReturnType<typeof toPublicProposalPayload>['items'];
  total2027: number;
  totalBarLabel: string;
  conditionsLines: string[];
  taxesSummary: ReturnType<typeof toPublicProposalPayload>['taxesSummary'];
  show2026Comparison: boolean;
  totalSummaryLabel: string;
  premisesSummary: ReturnType<typeof toPublicProposalPayload>['premisesSummary'];
  footerText: string;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 80;
    const accentColor = params.docType === 'PV' ? '#0F766E' : '#0F172A';

    // Top executive accent bar
    doc.rect(40, 32, pageWidth * 0.72, 3).fill('#0F172A');
    doc.rect(40 + pageWidth * 0.72, 32, pageWidth * 0.28, 3).fill('#0F766E');

    // Header: Left document title (+ optional logo) + Right metadata summary card
    const headerTop = 44;
    const rightCardW = 175;
    const leftW = pageWidth - rightCardW - 14;

    let textStartY = headerTop;
    const logoBuf = decodeDataUrlImage(params.seller.logoDataUrl);
    if (logoBuf) {
      try {
        doc.image(logoBuf, 40, headerTop, { fit: [130, 34] });
        textStartY = headerTop + 40;
      } catch {
        // Ignore unsupported image buffer cleanly
      }
    }

    doc.font('Helvetica-Bold').fontSize(17).fillColor(accentColor).text(params.title, 40, textStartY, {
      width: leftW,
    });
    const titleH = doc.heightOfString(params.title, { width: leftW });
    doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(
      params.subtitleLine,
      40,
      textStartY + titleH + 7,
      { width: leftW }
    );
    const subtitleH = doc.heightOfString(params.subtitleLine, { width: leftW });

    let metaBodyH = 0;
    const metaRowHeights: number[] = [];
    doc.font('Helvetica-Bold').fontSize(7.5);
    for (const mr of params.metaRows) {
      const rh = Math.max(11, doc.heightOfString(mr.value, { width: rightCardW - 84 }) + 2);
      metaRowHeights.push(rh);
      metaBodyH += rh;
    }
    const metaCardH = 22 + metaBodyH + 6;
    const rightX = 40 + pageWidth - rightCardW;
    doc.rect(rightX, headerTop, rightCardW, metaCardH).fillAndStroke('#F8FAFC', '#CBD5E1');
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A').text(params.code, rightX + 8, headerTop + 6, {
      width: rightCardW - 16,
      align: 'right',
    });
    let my = headerTop + 21;
    for (let mIdx = 0; mIdx < params.metaRows.length; mIdx++) {
      const mr = params.metaRows[mIdx];
      doc.font('Helvetica').fontSize(7.5).fillColor('#64748B').text(mr.label, rightX + 8, my, { width: 68 });
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(mr.color || '#0F172A').text(mr.value, rightX + 76, my, {
        width: rightCardW - 84,
        align: 'right',
      });
      my += metaRowHeights[mIdx];
    }

    let y = Math.max(textStartY + 7 + titleH + subtitleH, headerTop + metaCardH) + 14;

    // Two-column party panels
    const colGap = 12;
    const colW = (pageWidth - colGap) / 2;
    const sellerSubText = `CNPJ: ${params.seller.cnpj || 'Não informado'}  ·  UF: ${params.seller.uf || '—'}`;
    const buyerSubText = `CNPJ: ${params.buyer.cnpj || 'Não informado'}  ·  Destino: ${params.buyer.municipio ? `${params.buyer.municipio}/` : ''}${params.buyer.uf || '—'}`;

    doc.font('Helvetica-Bold').fontSize(9.5);
    const sellerNameH = doc.heightOfString(params.seller.name || '', { width: colW - 20 });
    const buyerNameH = doc.heightOfString(params.buyer.name || '', { width: colW - 20 });
    doc.font('Helvetica').fontSize(8);
    const sellerSubH = doc.heightOfString(sellerSubText, { width: colW - 20 });
    const buyerSubH = doc.heightOfString(buyerSubText, { width: colW - 20 });
    const panelH = Math.max(sellerNameH + sellerSubH, buyerNameH + buyerSubH) + 34;

    doc.rect(40, y, colW, panelH).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.rect(40 + colW + colGap, y, colW, panelH).fillAndStroke('#F8FAFC', '#E2E8F0');

    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#64748B').text('FORNECEDOR / EMITENTE', 50, y + 8);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text(params.seller.name, 50, y + 20, {
      width: colW - 20,
    });
    doc.font('Helvetica').fontSize(8).fillColor('#475569').text(sellerSubText, 50, y + 23 + sellerNameH, {
      width: colW - 20,
    });

    const bx = 40 + colW + colGap;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#64748B').text('DESTINATÁRIO / CLIENTE', bx + 10, y + 8);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text(params.buyer.name, bx + 10, y + 20, {
      width: colW - 20,
    });
    doc.font('Helvetica').fontSize(8).fillColor('#475569').text(buyerSubText, bx + 10, y + 23 + buyerNameH, {
      width: colW - 20,
    });

    y += panelH + 10;
    if (params.statusInfoLine) {
      doc.font('Helvetica').fontSize(8).fillColor('#64748B').text(params.statusInfoLine, 40, y, { width: pageWidth });
      y += doc.heightOfString(params.statusInfoLine, { width: pageWidth }) + 6;
    }

    // Items Table Layout Constants (total width across 40 .. 40 + pageWidth)
    const colCodeX = 46;
    const colCodeW = 74;
    const colDescX = 132;
    const colDescW = 180;
    const colUnX = 322;
    const colUnW = 18;
    const colQtyX = 352;
    const colQtyW = 40;
    const colUnitX = 404;
    const colUnitW = 64;
    const colTotX = 480;
    const colTotW = pageWidth + 40 - colTotX - 6;
    const columnEdges = [40, 126, 318, 346, 398, 474, 40 + pageWidth];
    const taxLineX = colDescX;
    const taxLineW = colTotX + colTotW - taxLineX;

    y += 6;
    const drawTableHeader = (topY: number) => {
      doc.rect(40, topY, pageWidth, 22).fill('#0F172A');
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#FFFFFF');
      doc.text('Código', colCodeX, topY + 7, { width: colCodeW });
      doc.text('Descrição da Mercadoria', colDescX, topY + 7, { width: colDescW });
      doc.text('UN', colUnX, topY + 7, { width: colUnW, align: 'center' });
      doc.text('Qtd', colQtyX, topY + 7, { width: colQtyW, align: 'right' });
      doc.text('Unit. 2027', colUnitX, topY + 7, { width: colUnitW, align: 'right' });
      doc.text('Total 2027', colTotX, topY + 7, { width: colTotW, align: 'right' });
      doc.save().lineWidth(0.5).strokeColor('#475569');
      for (const x of columnEdges) doc.moveTo(x, topY).lineTo(x, topY + 22).stroke();
      doc.restore();
      return topY + 22;
    };

    y = drawTableHeader(y);

    for (let idx = 0; idx < params.items.length; idx++) {
      const item = params.items[idx];
      const t = item.taxes2027;
      const taxParts = [
        `ICMS (${formatPct(t.icmsRate)}): ${formatBRL(t.icms)}`,
        `CBS (${formatPct(t.cbsRate)}): ${formatBRL(t.cbs)}`,
        `IBS (${formatPct(t.ibsRate)}): ${formatBRL(t.ibs)}`,
        `IPI (${formatPct(t.ipiRate)}): ${formatBRL(t.ipi)}`,
      ];
      if (t.difalFcp > 0) {
        taxParts.push(`DIFAL/FCP: ${formatBRL(t.difalFcp)}`);
      }
      const taxLine = `${item.ncm ? `NCM ${item.ncm}  ·  ` : ''}Impostos: ${taxParts.join('  ·  ')}`;
      const displayDesc =
        item.description && item.description.trim() !== ''
          ? item.description
          : item.code || 'Mercadoria';

      doc.font('Helvetica-Bold').fontSize(7.8);
      const codeHeight = doc.heightOfString(item.code || '', { width: colCodeW });
      doc.font('Helvetica-Bold').fontSize(8.5);
      const descHeight = doc.heightOfString(displayDesc, { width: colDescW });
      doc.font('Helvetica').fontSize(7.5);
      const taxLineHeight = doc.heightOfString(taxLine, { width: taxLineW });
      doc.font('Helvetica').fontSize(8.5);
      const quantityHeight = doc.heightOfString(item.quantity.toLocaleString('pt-BR'), { width: colQtyW });
      const unitHeight = doc.heightOfString(formatBRL(item.unitPrice2027, item.priceDecimals), { width: colUnitW });
      doc.font('Helvetica-Bold');
      const totalHeight = doc.heightOfString(formatBRL(item.total2027, 2), { width: colTotW });

      const padTop = 8;
      const taxGap = 8;
      const padBottom = 8;
      const mainRowH = Math.max(13, codeHeight, descHeight, quantityHeight, unitHeight, totalHeight);
      const blockHeight = padTop + mainRowH + taxGap + taxLineHeight + padBottom;

      if (y + blockHeight > 760) {
        doc.addPage();
        y = 40;
        y = drawTableHeader(y);
      }

      doc.rect(40, y, pageWidth, blockHeight).fill(idx % 2 === 1 ? '#F1F5F9' : '#FFFFFF');
      const mainBottom = y + padTop + mainRowH + 4;
      doc.save().strokeColor('#94A3B8').lineWidth(0.65);
      doc.rect(40, y, pageWidth, blockHeight).stroke();
      for (const x of columnEdges.slice(1, -1)) doc.moveTo(x, y).lineTo(x, mainBottom).stroke();
      doc.moveTo(colCodeX + colCodeW + 6, mainBottom).lineTo(40 + pageWidth, mainBottom).strokeColor('#CBD5E1').stroke();
      doc.restore();

      const contentTop = y + padTop;
      doc.font('Helvetica-Bold').fontSize(7.8).fillColor('#334155').text(item.code || '—', colCodeX, contentTop, { width: colCodeW });
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text(displayDesc, colDescX, contentTop, { width: colDescW });
      doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(item.unit, colUnX, contentTop, { width: colUnW, align: 'center' });
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155').text(item.quantity.toLocaleString('pt-BR'), colQtyX, contentTop, { width: colQtyW, align: 'right' });
      doc.font('Helvetica').fontSize(8.5).fillColor('#0F172A').text(formatBRL(item.unitPrice2027, item.priceDecimals), colUnitX, contentTop, { width: colUnitW, align: 'right' });
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text(formatBRL(item.total2027, 2), colTotX, contentTop, { width: colTotW, align: 'right' });

      doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(
        taxLine,
        taxLineX,
        contentTop + mainRowH + taxGap,
        { width: taxLineW }
      );

      y += blockHeight;
    }

    // Grand total bar
    if (y > 680) {
      doc.addPage();
      y = 40;
    }
    y += 8;
    doc.rect(40, y, pageWidth, 26).fill('#0F172A');
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#FFFFFF');
    doc.text(params.totalBarLabel, 50, y + 8);
    doc.fontSize(11).text(formatBRL(params.total2027), 415, y + 7, { width: 130, align: 'right' });
    y += 38;

    // Commercial Conditions panel
    doc.font('Helvetica').fontSize(8.5);
    const condTextHeight = params.conditionsLines.reduce(
      (acc, line) => acc + doc.heightOfString(line, { width: pageWidth - 20 }) + 3,
      0
    );
    if (y + condTextHeight + 28 > 750) {
      doc.addPage();
      y = 40;
    }
    const condBoxH = condTextHeight + 26;
    doc.rect(40, y, pageWidth, condBoxH).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('CONDIÇÕES COMERCIAIS', 50, y + 8);
    let cy = y + 21;
    doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
    for (const line of params.conditionsLines) {
      doc.text(line, 50, cy, { width: pageWidth - 20 });
      cy += doc.heightOfString(line, { width: pageWidth - 20 }) + 3;
    }
    y += condBoxH + 14;

    // Taxes Summary Table
    if (y > 560) {
      doc.addPage();
      y = 40;
    }
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#0F172A').text('IMPOSTOS DA OPERAÇÃO (A PARTIR DE 01/01/2027)', 40, y);
    y += 14;

    const ts = params.taxesSummary;
    const taxRows: Array<{ label: string; col26: string; col27: string; bold?: boolean }> = [
      { label: 'Total dos produtos', col26: formatBRL(ts.totalProducts2026), col27: formatBRL(ts.totalProducts2027) },
      { label: 'ICMS', col26: formatBRL(ts.taxes2026?.icms), col27: formatBRL(ts.taxes2027.icms) },
      { label: 'CBS', col26: '—', col27: formatBRL(ts.taxes2027.cbs) },
      { label: 'IBS', col26: '—', col27: formatBRL(ts.taxes2027.ibs) },
      { label: 'IPI', col26: formatBRL(ts.taxes2026?.ipi), col27: formatBRL(ts.taxes2027.ipi) },
    ];
    if (ts.taxes2027.difalFcp > 0 || (ts.taxes2026?.difalFcp || 0) > 0) {
      taxRows.push({
        label: 'DIFAL / FCP',
        col26: formatBRL(ts.taxes2026?.difalFcp),
        col27: formatBRL(ts.taxes2027.difalFcp),
      });
    }
    taxRows.push({
      label: params.totalSummaryLabel,
      col26: formatBRL(ts.totalPurchase2026),
      col27: formatBRL(ts.totalPurchase2027),
      bold: true,
    });

    doc.rect(40, y, pageWidth, 19).fill('#E2E8F0');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#0F172A');
    if (params.show2026Comparison) {
      doc.text('Imposto / Componente', 48, y + 5.5, { width: 245 });
      doc.text('Cenário de 2026', 295, y + 5.5, { width: 120, align: 'right' });
      doc.text('A partir de 01/01/2027', 420, y + 5.5, { width: 125, align: 'right' });
    } else {
      doc.text('Imposto / Componente', 48, y + 5.5, { width: 360 });
      doc.text('A partir de 01/01/2027', 410, y + 5.5, { width: 135, align: 'right' });
    }
    y += 21;

    for (let idx = 0; idx < taxRows.length; idx++) {
      const row = taxRows[idx];
      if (row.bold) {
        doc.rect(40, y - 2, pageWidth, 17).fill('#F1F5F9');
      } else if (idx % 2 === 1) {
        doc.rect(40, y - 2, pageWidth, 15).fill('#F8FAFC');
      }
      doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor('#0F172A');
      if (params.show2026Comparison) {
        doc.text(row.label, 48, y, { width: 245 });
        doc.text(row.col26, 295, y, { width: 120, align: 'right' });
        doc.text(row.col27, 420, y, { width: 125, align: 'right' });
      } else {
        doc.text(row.label, 48, y, { width: 360 });
        doc.text(row.col27, 410, y, { width: 135, align: 'right' });
      }
      y += 16;
      doc.moveTo(40, y - 2).lineTo(40 + pageWidth, y - 2).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
    }
    y += 12;

    if (params.premisesSummary.length > 0) {
      if (y > 670) {
        doc.addPage();
        y = 40;
      }
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('PREMISSAS IDENTIFICADAS NESTA VERSÃO', 40, y);
      y += 12;
      doc.font('Helvetica').fontSize(8).fillColor('#475569');
      for (const p of params.premisesSummary) {
        doc.text(`• ${p.label}: ${p.valueDisplay} (${p.status})`, 46, y, { width: pageWidth - 12 });
        y += 11;
      }
      y += 8;
    }

    if (y > 700) {
      doc.addPage();
      y = 40;
    }
    doc.moveTo(40, y).lineTo(40 + pageWidth, y).strokeColor('#CBD5E1').lineWidth(0.6).stroke();
    y += 8;
    doc.font('Helvetica').fontSize(8).fillColor('#64748B').text(params.footerText, 40, y, { width: pageWidth });

    doc.end();
  });
}

export async function generateProposalPdfBuffer(snapshot: ProposalSnapshot): Promise<Buffer> {
  const pub = toPublicProposalPayload(snapshot);
  const conditionsLines = [
    `Validade: ${pub.commercialConditions.validityDays} dias (até ${formatBRDate(pub.validUntil)})  |  Prazo de entrega: ${pub.commercialConditions.deliveryDays} dias`,
    `Condição de pagamento: ${pub.commercialConditions.paymentTerms}`,
  ];
  if (pub.commercialConditions.commercialNotes) {
    conditionsLines.push(`Observações: ${pub.commercialConditions.commercialNotes}`);
  }

  return renderCommercialDocumentPdf({
    docType: 'PROPOSTA',
    title: 'PROPOSTA COMERCIAL',
    code: `${pub.code} (v${pub.version})`,
    subtitleLine: `Valores a partir de ${formatBRDate(pub.baseDate)}`,
    metaRows: [
      { label: 'Emissão', value: formatBRDate(pub.issuedAt) },
    ],
    seller: pub.seller,
    buyer: pub.buyer,
    statusInfoLine: `Status do cálculo: ${pub.statusLabel}  ·  ${pub.subtotalLabel}`,
    items: pub.items,
    total2027: pub.total2027,
    totalBarLabel: 'TOTAL DA PROPOSTA (A PARTIR DE 01/01/2027)',
    conditionsLines,
    taxesSummary: pub.taxesSummary,
    show2026Comparison: pub.show2026Comparison,
    totalSummaryLabel: 'Total da proposta',
    premisesSummary: pub.premisesSummary,
    footerText: `Identificador: ${pub.code}-v${pub.version} (${pub.proposalId}) — ${pub.notices.pdfFooter}`,
  });
}

export async function generateSalesOrderPdfBuffer(snapshot: SalesOrderSnapshot): Promise<Buffer> {
  const conditionsLines = [
    `Validade: ${snapshot.commercialConditions.validityDays} dias  |  Prazo de entrega: ${snapshot.commercialConditions.deliveryDays} dias`,
    `Condição de pagamento: ${snapshot.commercialConditions.paymentTerms}`,
  ];
  if (snapshot.commercialConditions.notes) {
    conditionsLines.push(`Observações do pedido: ${snapshot.commercialConditions.notes}`);
  }

  const metaRows: Array<{ label: string; value: string; color?: string }> = [
    { label: 'Emissão', value: formatBRDate(snapshot.issuedAt) },
    { label: 'Proposta orig.', value: `${snapshot.proposalCode} v${snapshot.proposalVersion}` },
    { label: 'Situação', value: snapshot.status || 'Aguardando', color: getPvStatusPdfColor(snapshot.status || 'Aguardando') },
  ];
  if (snapshot.buyerOrderRef) {
    metaRows.push({ label: 'OC Cliente', value: snapshot.buyerOrderRef });
  }

  return renderCommercialDocumentPdf({
    docType: 'PV',
    title: 'PEDIDO DE VENDA',
    code: snapshot.code,
    subtitleLine: `Valores a partir de ${formatBRDate(snapshot.baseDate)}`,
    metaRows,
    seller: snapshot.seller,
    buyer: snapshot.buyer,
    items: snapshot.items,
    total2027: snapshot.total2027,
    totalBarLabel: 'TOTAL DO PEDIDO DE VENDA (A PARTIR DE 01/01/2027)',
    conditionsLines,
    taxesSummary: snapshot.taxesSummary,
    show2026Comparison: snapshot.show2026ComparisonInPdf,
    totalSummaryLabel: 'Total do pedido de venda',
    premisesSummary: snapshot.premisesSummary,
    footerText: snapshot.notices.pdfFooter.replace(snapshot.ruleVersion, formatBRDate(snapshot.ruleVersion)),
  });
}

export async function generateInternalMemoryPdfBuffer(snapshot: ProposalSnapshot): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 80;
    doc.font('Helvetica-Bold').fontSize(14).fillColor('#0F172A').text('MEMÓRIA DE CÁLCULO INTERNA (USO RESTRITO AO VENDEDOR)', 40, 40);
    doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(
      `Proposta: ${snapshot.code} v${snapshot.version}  |  Regras: ${snapshot.ruleVersion}  |  Fórmula: ${snapshot.formulaVersion}  |  Textos Legais: ${snapshot.legalTextsVersion}`,
      40,
      60
    );
    doc.text(
      `Vigência: a partir de ${snapshot.result.baseDate}  |  Simulação: ${snapshot.result.simulationDate.slice(0, 10)}  |  Vigência regra: ${snapshot.result.ruleEffectiveDate}  |  Última conferência: ${snapshot.result.ruleLastReviewedAt}`,
      40,
      73
    );

    let y = 96;
    for (const it of snapshot.result.items) {
      if (y > 680) {
        doc.addPage();
        y = 40;
      }
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text(`${it.code} — ${it.description} (${it.status})`, 40, y);
      y += 14;
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
      doc.text(
        `2026: vProd ${formatBRL(it.vProd2026)} | ICMS (${it.icmsEffectiveDisplay}, exato ${it.icmsEffectiveRate}%) ${formatBRL(it.icms2026)} | PIS ${formatBRL(it.pis2026)} | Cofins ${formatBRL(it.cofins2026)} | Líquido exato: ${it.netValue2026Exact} (exibido ${formatBRL(it.netValue2026)}) | Total 2026: ${formatBRL(it.total2026)}`,
        45,
        y,
        { width: pageWidth - 10 }
      );
      y += 24;
      doc.text(
        `2027: Base ICMS ${formatBRL(it.baseIcms2027)} (CBS/IBS na base: ${it.cbsIbsInIcmsBase ? 'SIM' : 'NÃO'}) | ICMS ${formatBRL(it.icms2027)} | vProd ${formatBRL(it.vProd2027)} | CBS ${formatBRL(it.cbs2027)} | IBS ${formatBRL(it.ibs2027)} | IPI ${formatBRL(it.ipi2027)} | Total 2027: ${formatBRL(it.total2027)} | Líquido recomposto: ${formatBRL(it.recomposedNet2027)} (dif: ${it.recompositionDiff})`,
        45,
        y,
        { width: pageWidth - 10 }
      );
      y += 26;
      doc.text(
        `Origens: Preço [${it.origins.unitPrice2026 || '—'}] | ICMS [${it.origins.icmsEffectiveRate || '—'}] | PIS [${it.origins.pisRate || '—'}] | Cofins [${it.origins.cofinsRate || '—'}]`,
        45,
        y,
        { width: pageWidth - 10 }
      );
      y += 18;
    }

    y += 8;
    doc.font('Helvetica-Bold').fontSize(9).text(
      `Ajuste de arredondamento nos totais: ${formatBRL(snapshot.result.totals.roundingAdjustment)}`,
      40,
      y
    );

    doc.end();
  });
}

export function generateExcelBuffer(input: SimulationInput, result: SimulationResult): Buffer {
  const wb = XLSX.utils.book_new();

  const priceRows = result.items.map((it) => ({
    Código: it.code,
    Descrição: it.description,
    NCM: it.ncm,
    CFOP: it.cfop,
    Unidade: it.unit,
    Quantidade: it.quantity,
    Status: it.status,
    'Preço Unit. 2026 (sem IPI)': it.unitPrice2026,
    'Total 2026 (c/ IPI)': it.total2026,
    'Valor após Tributos (Líquido Comercial)': it.netValue2026,
    'Preço Unit. Recomendado 2027': it.manualOverrideUnitPrice2027 ?? it.recommendedUnitPrice2027,
    'vProd 2027': it.vProd2027,
    'Total 2027': it.total2027,
    'Variação (%)': `${formatPct(it.priceDiffPct)}`,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(priceRows), 'Tabela Preços 2027');

  const memoryRows = result.items.map((it) => ({
    Código: it.code,
    Status: it.status,
    'ICMS Efetivo (%)': it.icmsEffectiveRate,
    'ICMS 2026': it.icms2026,
    'PIS (%)': it.pisRate,
    'PIS 2026': it.pis2026,
    'Cofins (%)': it.cofinsRate,
    'Cofins 2026': it.cofins2026,
    'IPI 2026 (%)': it.ipi2026Rate,
    'Líquido Exato': it.netValue2026Exact,
    'CBS (%)': it.cbsRate,
    'CBS 2027': it.cbs2027,
    'IBS (%)': it.ibsRate,
    'IBS 2027': it.ibs2027,
    'CBS/IBS Base ICMS': it.cbsIbsInIcmsBase ? 'SIM' : 'NÃO',
    'Base ICMS 2027': it.baseIcms2027,
    'ICMS 2027': it.icms2027,
    'IPI 2027 (%)': it.ipi2027Rate,
    'IPI 2027': it.ipi2027,
    'DIFAL 2027': it.difal2027,
    'FCP 2027': it.fcp2027,
    'Líquido Recomposto': it.recomposedNet2027,
    'Origem Preço': it.origins.unitPrice2026 || '',
    'Origem ICMS': it.origins.icmsEffectiveRate || '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(memoryRows), 'Memória de Cálculo');

  const metaRows = [
    { Campo: 'Versão das Regras', Valor: result.ruleVersion },
    { Campo: 'Versão da Fórmula', Valor: result.formulaVersion },
    { Campo: 'Vigência do cenário', Valor: `A partir de ${result.baseDate}` },
    { Campo: 'Status Geral', Valor: result.overallStatus },
    { Campo: 'Contagem de Itens', Valor: result.subtotalLabel },
    { Campo: 'Ajuste de Arredondamento', Valor: result.totals.roundingAdjustment },
    { Campo: 'Regime Comprador', Valor: input.buyerRegime },
    { Campo: 'Finalidade Aquisição', Valor: input.purchasePurpose },
    { Campo: 'Créditos 2026', Valor: result.buyerCredits.credits2026.total ?? 'A confirmar' },
    { Campo: 'Créditos 2027', Valor: result.buyerCredits.credits2027.total ?? 'A confirmar' },
    { Campo: 'Aviso', Valor: formatNotice('AV-01') },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(metaRows), 'Resumo e Premissas');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
