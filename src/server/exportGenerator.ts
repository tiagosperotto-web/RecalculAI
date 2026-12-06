import PDFDocument from 'pdfkit';
import * as XLSX from 'xlsx';
import { formatNotice } from '../shared/legalTexts.js';
import { formatBRL, formatPct } from '../shared/taxEngine.js';
import { SimulationInput, SimulationResult } from '../shared/types.js';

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
      pdfFooter: formatNotice('AV-12', { versão: snapshot.ruleVersion }),
    },
  };
}

export async function generateProposalPdfBuffer(snapshot: ProposalSnapshot): Promise<Buffer> {
  const pub = toPublicProposalPayload(snapshot);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 80;

    // Header
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#0F172A').text('PROPOSTA COMERCIAL — A PARTIR DE 01/01/2027', 40, 40);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#475569')
      .text(
        `Proposta: ${pub.code} (v${pub.version})  |  Emissão: ${pub.issuedAt.slice(0, 10)}  |  Validade: ${pub.validUntil.slice(0, 10)}`,
        40,
        62
      );

    doc.moveTo(40, 78).lineTo(40 + pageWidth, 78).strokeColor('#CBD5E1').stroke();

    // Seller & Buyer info
    let y = 88;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text('FORNECEDOR / EMITENTE', 40, y);
    doc.font('Helvetica-Bold').fontSize(9.5).text('DESTINATÁRIO / CLIENTE', 305, y);
    y += 14;
    doc.font('Helvetica').fontSize(9).fillColor('#334155');
    const sellerNameHeight = doc.heightOfString(pub.seller.name || '', { width: 245 });
    const buyerNameHeight = doc.heightOfString(pub.buyer.name || '', { width: 245 });
    doc.text(`${pub.seller.name}`, 40, y, { width: 245 });
    doc.text(`${pub.buyer.name}`, 305, y, { width: 245 });
    y += Math.max(13, sellerNameHeight, buyerNameHeight) + 2;
    doc.text(`CNPJ: ${pub.seller.cnpj || 'Não informado'}  |  UF: ${pub.seller.uf || '—'}`, 40, y, { width: 245 });
    doc.text(
      `CNPJ: ${pub.buyer.cnpj || 'Não informado'}  |  Destino: ${pub.buyer.municipio ? `${pub.buyer.municipio}/` : ''}${pub.buyer.uf || '—'}`,
      305,
      y,
      { width: 245 }
    );

    y += 22;
    doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(`Status do cálculo: ${pub.statusLabel}  |  ${pub.subtotalLabel}`, 40, y);

    // Items Table Header
    y += 18;
    const drawTableHeader = (topY: number) => {
      doc.rect(40, topY, pageWidth, 20).fill('#F1F5F9');
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A');
      doc.text('Código', 45, topY + 6, { width: 65 });
      doc.text('Descrição da Mercadoria', 112, topY + 6, { width: 205 });
      doc.text('UN', 320, topY + 6, { width: 30 });
      doc.text('Qtd', 352, topY + 6, { width: 45, align: 'right' });
      doc.text('Unit. 2027', 402, topY + 6, { width: 70, align: 'right' });
      doc.text('Total 2027', 475, topY + 6, { width: 75, align: 'right' });
      return topY + 24;
    };

    y = drawTableHeader(y);

    for (const item of pub.items) {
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
      const taxLine = `${item.ncm ? `NCM ${item.ncm}  |  ` : ''}Impostos: ${taxParts.join('  ·  ')}`;

      doc.font('Helvetica').fontSize(8.5);
      const descHeight = doc.heightOfString(item.description, { width: 205 });
      doc.font('Helvetica').fontSize(7.5);
      const taxLineHeight = doc.heightOfString(taxLine, { width: pageWidth - 14 });
      const blockHeight = Math.max(14, descHeight + 2) + taxLineHeight + 9;

      if (y + blockHeight > 765) {
        doc.addPage();
        y = 40;
        y = drawTableHeader(y);
      }

      doc.font('Helvetica').fontSize(8.5).fillColor('#1E293B');
      const mainRowH = Math.max(14, descHeight + 2);
      doc.text(item.code, 45, y, { width: 65 });
      doc.text(item.description, 112, y, { width: 205 });
      doc.text(item.unit, 320, y, { width: 30 });
      doc.text(item.quantity.toLocaleString('pt-BR'), 352, y, { width: 45, align: 'right' });
      doc.text(formatBRL(item.unitPrice2027, item.priceDecimals), 402, y, { width: 70, align: 'right' });
      doc.text(formatBRL(item.total2027, 2), 475, y, { width: 75, align: 'right' });
      y += mainRowH + 1;

      // Compact single-line per-item tax strip
      const stripH = taxLineHeight + 4;
      doc.rect(44, y - 1, pageWidth - 8, stripH).fill('#F8FAFC');
      doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(taxLine, 48, y + 1, {
        width: pageWidth - 16,
      });
      y += stripH + 4;
      doc.moveTo(40, y - 2).lineTo(40 + pageWidth, y - 2).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
    }

    // Grand total bar
    if (y > 680) {
      doc.addPage();
      y = 40;
    }
    y += 8;
    doc.rect(40, y, pageWidth, 24).fill('#0F172A');
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#FFFFFF');
    doc.text('TOTAL DA PROPOSTA (A PARTIR DE 01/01/2027)', 48, y + 7);
    doc.text(formatBRL(pub.total2027), 420, y + 7, { width: 125, align: 'right' });
    y += 34;

    // Commercial Conditions
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text('CONDIÇÕES COMERCIAIS', 40, y);
    y += 13;
    doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
    doc.text(
      `Validade da proposta: ${pub.commercialConditions.validityDays} dias (até ${pub.validUntil.slice(0, 10)})  |  Prazo de entrega: ${pub.commercialConditions.deliveryDays} dias`,
      40,
      y
    );
    y += 12;
    doc.text(`Condição de pagamento: ${pub.commercialConditions.paymentTerms}`, 40, y);
    if (pub.commercialConditions.commercialNotes) {
      y += 12;
      doc.text(`Observações: ${pub.commercialConditions.commercialNotes}`, 40, y, { width: pageWidth });
      y += doc.heightOfString(pub.commercialConditions.commercialNotes, { width: pageWidth });
    }
    y += 16;

    // Taxes Summary Table (ONLY taxes and values, NO PIS/COFINS, NO Créditos estimados, NO 2026 column when hidden)
    if (y > 560) {
      doc.addPage();
      y = 40;
    }
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text('IMPOSTOS DA OPERAÇÃO (A PARTIR DE 01/01/2027)', 40, y);
    y += 14;

    const ts = pub.taxesSummary;
    const taxRows: Array<{ label: string; col26: string; col27: string; bold?: boolean }> = [
      {
        label: 'Total dos produtos',
        col26: formatBRL(ts.totalProducts2026),
        col27: formatBRL(ts.totalProducts2027),
      },
      {
        label: 'ICMS',
        col26: formatBRL(ts.taxes2026?.icms),
        col27: formatBRL(ts.taxes2027.icms),
      },
      {
        label: 'CBS',
        col26: '—',
        col27: formatBRL(ts.taxes2027.cbs),
      },
      {
        label: 'IBS',
        col26: '—',
        col27: formatBRL(ts.taxes2027.ibs),
      },
      {
        label: 'IPI',
        col26: formatBRL(ts.taxes2026?.ipi),
        col27: formatBRL(ts.taxes2027.ipi),
      },
    ];
    if (ts.taxes2027.difalFcp > 0 || (ts.taxes2026?.difalFcp || 0) > 0) {
      taxRows.push({
        label: 'DIFAL / FCP',
        col26: formatBRL(ts.taxes2026?.difalFcp),
        col27: formatBRL(ts.taxes2027.difalFcp),
      });
    }
    taxRows.push({
      label: 'Total da proposta',
      col26: formatBRL(ts.totalPurchase2026),
      col27: formatBRL(ts.totalPurchase2027),
      bold: true,
    });

    // Table header
    doc.rect(40, y, pageWidth, 18).fill('#E2E8F0');
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A');
    if (pub.show2026Comparison) {
      doc.text('Imposto / Componente', 45, y + 5, { width: 245 });
      doc.text('Cenário de 2026', 295, y + 5, { width: 120, align: 'right' });
      doc.text('A partir de 01/01/2027', 420, y + 5, { width: 125, align: 'right' });
    } else {
      doc.text('Imposto / Componente', 45, y + 5, { width: 360 });
      doc.text('A partir de 01/01/2027', 410, y + 5, { width: 135, align: 'right' });
    }
    y += 20;

    for (let idx = 0; idx < taxRows.length; idx++) {
      const row = taxRows[idx];
      if (row.bold) {
        doc.rect(40, y - 2, pageWidth, 16).fill('#F1F5F9');
      } else if (idx % 2 === 1) {
        doc.rect(40, y - 2, pageWidth, 15).fill('#F8FAFC');
      }
      doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor('#1E293B');
      if (pub.show2026Comparison) {
        doc.text(row.label, 45, y, { width: 245 });
        doc.text(row.col26, 295, y, { width: 120, align: 'right' });
        doc.text(row.col27, 420, y, { width: 125, align: 'right' });
      } else {
        doc.text(row.label, 45, y, { width: 360 });
        doc.text(row.col27, 410, y, { width: 135, align: 'right' });
      }
      y += 16;
      doc.moveTo(40, y - 2).lineTo(40 + pageWidth, y - 2).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
    }
    y += 10;

    // Premises used
    if (pub.premisesSummary.length > 0) {
      if (y > 670) {
        doc.addPage();
        y = 40;
      }
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#0F172A').text('PREMISSAS IDENTIFICADAS NESTA VERSÃO', 40, y);
      y += 13;
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
      for (const p of pub.premisesSummary) {
        doc.text(`• ${p.label}: ${p.valueDisplay} (${p.status})`, 45, y, { width: pageWidth - 10 });
        y += 12;
      }
      y += 8;
    }

    // AV-12 Footer
    if (y > 700) {
      doc.addPage();
      y = 40;
    }
    doc.moveTo(40, y).lineTo(40 + pageWidth, y).strokeColor('#CBD5E1').stroke();
    y += 8;
    doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(
      `Identificador: ${pub.code}-v${pub.version} (${pub.proposalId}) — ${pub.notices.pdfFooter}`,
      40,
      y,
      { width: pageWidth }
    );

    doc.end();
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
