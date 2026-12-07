import React from 'react';
import { formatBRL, formatPct } from '../../shared/taxEngine';

export interface CommercialDocItem {
  code?: string;
  description: string;
  ncm?: string;
  unit: string;
  quantity: number;
  unitPrice2027: number;
  total2027: number;
  priceDecimals?: number;
  taxes2027?: {
    icmsRate: number | null;
    icms: number;
    cbsRate: number;
    cbs: number;
    ibsRate: number;
    ibs: number;
    ipiRate: number;
    ipi: number;
    difalFcp: number;
  };
}

export interface CommercialDocTaxesSummary {
  totalProducts2026: number | null;
  totalProducts2027: number;
  totalPurchase2026: number | null;
  totalPurchase2027: number;
  taxes2026: { icms: number; ipi: number; difalFcp: number } | null;
  taxes2027: { icms: number; cbs: number; ibs: number; ipi: number; difalFcp: number };
}

export const PV_STATUS_OPTIONS = ['Aguardando', 'Aprovado', 'Reprovado'] as const;
export type PvStatus = (typeof PV_STATUS_OPTIONS)[number];

export function getPvStatusBadgeClass(status?: string | null): string {
  const s = String(status || 'Aguardando').trim();
  if (s === 'Aprovado' || s === 'Confirmado') {
    return 'border border-emerald-300 bg-emerald-50 text-emerald-800';
  }
  if (s === 'Reprovado') {
    return 'border border-red-300 bg-red-50 text-red-800';
  }
  return 'border border-amber-300 bg-amber-50 text-amber-800';
}

interface CommercialDocumentSheetProps {
  docType: 'PROPOSTA' | 'PV';
  code?: string;
  version?: number;
  statusLabel?: string;
  issuedAt?: string;
  validUntil?: string;
  ruleVersion?: string;
  baseDate?: string;
  originProposal?: { code: string; version: number } | null;
  buyerOrderRef?: string;
  seller: {
    name?: string;
    cnpj?: string;
    uf?: string;
    logoDataUrl?: string;
  };
  buyer: {
    name?: string;
    cnpj?: string;
    uf?: string;
    municipio?: string;
  };
  conditions: {
    validityDays?: number;
    deliveryDays: number;
    paymentTerms: string;
    notes?: string;
  };
  items: CommercialDocItem[];
  total2027: number;
  total2026?: number | null;
  show2026Comparison: boolean;
  taxesSummary: CommercialDocTaxesSummary;
  premisesSummary?: Array<{ label: string; valueDisplay: string; status: string }>;
  footerText?: string;
  statusInfoLine?: string;
  hiddenItemsNotice?: string | null;
  pendingAlert?: React.ReactNode;
  actionsBar?: React.ReactNode;
}

export const CommercialDocumentSheet: React.FC<CommercialDocumentSheetProps> = ({
  docType,
  code,
  version,
  statusLabel,
  issuedAt,
  validUntil,
  ruleVersion,
  baseDate = '01/01/2027',
  originProposal,
  buyerOrderRef,
  seller,
  buyer,
  conditions,
  items,
  total2027,
  total2026,
  show2026Comparison,
  taxesSummary,
  premisesSummary,
  footerText,
  statusInfoLine,
  hiddenItemsNotice,
  pendingAlert,
  actionsBar,
}) => {
  const isPv = docType === 'PV';
  const docKicker = isPv
    ? `Pedido de Venda (PV) · a partir de ${baseDate}`
    : `Proposta Comercial · a partir de ${baseDate}`;
  const totalSummaryLabel = isPv ? 'Total do pedido de venda' : 'Total da proposta';
  const grandTotalBarLabel = isPv
    ? `Total do Pedido de Venda (a partir de ${baseDate})`
    : `Total da Proposta (a partir de ${baseDate})`;

  const taxRows: Array<{ label: string; col26: string; col27: string; bold?: boolean }> = [
    {
      label: 'Total dos produtos',
      col26: formatBRL(taxesSummary.totalProducts2026),
      col27: formatBRL(taxesSummary.totalProducts2027),
    },
    {
      label: 'ICMS',
      col26: formatBRL(taxesSummary.taxes2026?.icms),
      col27: formatBRL(taxesSummary.taxes2027.icms),
    },
    {
      label: 'CBS',
      col26: '—',
      col27: formatBRL(taxesSummary.taxes2027.cbs),
    },
    {
      label: 'IBS',
      col26: '—',
      col27: formatBRL(taxesSummary.taxes2027.ibs),
    },
    {
      label: 'IPI',
      col26: formatBRL(taxesSummary.taxes2026?.ipi),
      col27: formatBRL(taxesSummary.taxes2027.ipi),
    },
  ];
  if (
    (taxesSummary.taxes2027.difalFcp || 0) > 0 ||
    (taxesSummary.taxes2026?.difalFcp || 0) > 0
  ) {
    taxRows.push({
      label: 'DIFAL / FCP',
      col26: formatBRL(taxesSummary.taxes2026?.difalFcp),
      col27: formatBRL(taxesSummary.taxes2027.difalFcp),
    });
  }
  taxRows.push({
    label: totalSummaryLabel,
    col26: formatBRL(taxesSummary.totalPurchase2026),
    col27: formatBRL(taxesSummary.totalPurchase2027),
    bold: true,
  });

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      {/* Executive Accent Strip */}
      <div
        className={`h-1 w-full ${
          isPv
            ? 'bg-gradient-to-r from-teal-800 via-teal-700 to-slate-900'
            : 'bg-gradient-to-r from-slate-950 via-slate-800 to-teal-700'
        }`}
      />

      {/* Document Header */}
      <div className="border-b border-slate-200 px-6 py-6 sm:px-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="min-w-0 flex-1 space-y-1.5">
            {seller?.logoDataUrl && (
              <img
                src={seller.logoDataUrl}
                alt={seller.name || 'Logotipo da empresa'}
                className="mb-2 max-h-12 max-w-[180px] object-contain"
              />
            )}
            <div
              className={`text-xs font-semibold ${
                isPv ? 'text-teal-800' : 'text-slate-600'
              }`}
            >
              {docKicker}
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-950 [text-wrap:balance]">
              {buyer.name || 'Cliente a confirmar'}
            </h2>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
              {code && (
                <span className="font-mono font-semibold text-slate-900">
                  {code}
                  {version ? ` · v${version}` : ''}
                </span>
              )}
              {originProposal && (
                <>
                  {code && <span aria-hidden="true">·</span>}
                  <span>
                    Origem:{' '}
                    <span className="font-mono font-medium text-slate-800">
                      {originProposal.code} v{originProposal.version}
                    </span>
                  </span>
                </>
              )}
              {statusLabel && (
                <>
                  {(code || originProposal) && <span aria-hidden="true">·</span>}
                  {isPv ? (
                    <span
                      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${getPvStatusBadgeClass(statusLabel)}`}
                    >
                      {statusLabel}
                    </span>
                  ) : (
                    <span
                      className={
                        statusLabel === 'Aprovada' || statusLabel === 'Confirmado'
                          ? 'font-semibold text-teal-800'
                          : statusLabel === 'Vencida'
                            ? 'font-semibold text-red-700'
                            : 'font-medium text-slate-700'
                      }
                    >
                      {statusLabel}
                    </span>
                  )}
                </>
              )}
              {issuedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Emissão {issuedAt.slice(0, 10)}</span>
                </>
              )}
              {validUntil && !isPv && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Validade {validUntil.slice(0, 10)}</span>
                </>
              )}
              {buyerOrderRef && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">OC {buyerOrderRef}</span>
                </>
              )}
              {ruleVersion && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">Regras {ruleVersion}</span>
                </>
              )}
            </div>
          </div>

          <div className="shrink-0 rounded-lg border border-slate-200/90 bg-slate-50 px-5 py-3.5 text-right tabular-nums">
            <div className="text-xs font-medium text-slate-500">
              {totalSummaryLabel}
            </div>
            <div className="mt-0.5 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
              {formatBRL(total2027)}
            </div>
            {show2026Comparison && total2026 != null && (
              <div className="mt-0.5 text-xs text-slate-500">
                Cenário 2026: {formatBRL(total2026)}
              </div>
            )}
          </div>
        </div>

        {/* Party Grid & Commercial Conditions */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-4 py-3 text-xs">
            <div className="font-semibold text-slate-500">Fornecedor / Emitente</div>
            <div className="mt-1 font-semibold text-slate-900">
              {seller.name || 'Sua empresa'}
            </div>
            <div className="mt-0.5 text-slate-600">
              CNPJ: {seller.cnpj || 'Não informado'} · UF: {seller.uf || '—'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-4 py-3 text-xs">
            <div className="font-semibold text-slate-500">Destinatário / Cliente</div>
            <div className="mt-1 font-semibold text-slate-900">
              {buyer.name || 'A confirmar'}
            </div>
            <div className="mt-0.5 text-slate-600">
              CNPJ: {buyer.cnpj || 'Não informado'} · Destino:{' '}
              {buyer.municipio ? `${buyer.municipio}/` : ''}
              {buyer.uf || '—'}
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-4 py-2.5 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {!isPv && conditions.validityDays != null && (
              <span>
                <strong className="font-medium text-slate-900">Validade:</strong>{' '}
                {conditions.validityDays} dias
                {validUntil ? ` (até ${validUntil.slice(0, 10)})` : ''}
              </span>
            )}
            <span>
              <strong className="font-medium text-slate-900">Entrega:</strong>{' '}
              {conditions.deliveryDays} dias
            </span>
            <span>
              <strong className="font-medium text-slate-900">Pagamento:</strong>{' '}
              {conditions.paymentTerms}
            </span>
          </div>
          {statusInfoLine && <span className="text-slate-500">{statusInfoLine}</span>}
        </div>

        {conditions.notes && (
          <div className="mt-2.5 text-xs text-slate-600">
            <strong className="font-medium text-slate-800">Observações:</strong>{' '}
            {conditions.notes}
          </div>
        )}
      </div>

      {pendingAlert}

      {/* Items Table */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-900 text-left text-xs font-semibold text-white">
              <th className="px-6 py-3">Mercadoria / Tributação</th>
              <th className="px-3 py-3 text-right">Qtd / UN</th>
              <th className="px-3 py-3 text-right">Unit. 2027</th>
              <th className="px-6 py-3 text-right">Total 2027</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {items.map((it, idx) => {
              const t = it.taxes2027;
              const taxParts = t
                ? [
                    it.ncm ? `NCM ${it.ncm}` : null,
                    `ICMS (${formatPct(t.icmsRate)}): ${formatBRL(t.icms)}`,
                    `CBS (${formatPct(t.cbsRate)}): ${formatBRL(t.cbs)}`,
                    `IBS (${formatPct(t.ibsRate)}): ${formatBRL(t.ibs)}`,
                    `IPI (${formatPct(t.ipiRate)}): ${formatBRL(t.ipi)}`,
                    t.difalFcp > 0 ? `DIFAL/FCP: ${formatBRL(t.difalFcp)}` : null,
                  ].filter(Boolean)
                : [];

              return (
                <tr key={`${it.code || idx}-${idx}`} className="hover:bg-slate-50/70">
                  <td className="px-6 py-3.5 align-top">
                    <div className="font-semibold text-slate-950">
                      {it.code && it.description !== it.code ? (
                        <span className="mr-2 font-mono text-xs font-medium text-slate-500">
                          {it.code}
                        </span>
                      ) : null}
                      {it.description || it.code}
                    </div>
                    {taxParts.length > 0 && (
                      <div className="mt-1 text-xs text-slate-500">
                        {taxParts.join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3.5 text-right align-top text-slate-700 whitespace-nowrap">
                    {Number(it.quantity).toLocaleString('pt-BR')} {it.unit}
                  </td>
                  <td className="px-3 py-3.5 text-right align-top font-medium text-slate-900 whitespace-nowrap">
                    {formatBRL(it.unitPrice2027, it.priceDecimals)}
                  </td>
                  <td className="px-6 py-3.5 text-right align-top font-semibold text-slate-950 whitespace-nowrap">
                    {formatBRL(it.total2027)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Executive Grand Total Band */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-6 py-3.5 text-sm font-semibold text-white tabular-nums">
        <span>{grandTotalBarLabel}</span>
        <span className="text-base font-bold">{formatBRL(total2027)}</span>
      </div>

      {hiddenItemsNotice && (
        <div className="border-t border-slate-100 px-6 py-2 text-xs text-slate-500">
          {hiddenItemsNotice}
        </div>
      )}

      {/* Operation Taxes Summary */}
      <div className="border-t border-slate-200 bg-slate-50/60 px-6 py-5 sm:px-8">
        <div className="mb-2.5 text-xs font-semibold text-slate-700">
          Impostos da operação (a partir de {baseDate})
        </div>
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <table className="w-full border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-600">
                <th className="px-4 py-2.5">Componente</th>
                {show2026Comparison && <th className="px-4 py-2.5 text-right">Cenário de 2026</th>}
                <th className="px-4 py-2.5 text-right">A partir de {baseDate}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {taxRows.map((row) => (
                <tr key={row.label} className={row.bold ? 'bg-slate-50 font-semibold text-slate-950' : ''}>
                  <td className={`px-4 py-2 ${row.bold ? 'py-2.5' : 'text-slate-700'}`}>
                    {row.label}
                  </td>
                  {show2026Comparison && (
                    <td className={`px-4 py-2 text-right ${row.bold ? 'py-2.5' : 'text-slate-600'}`}>
                      {row.col26}
                    </td>
                  )}
                  <td className={`px-4 py-2 text-right ${row.bold ? 'py-2.5 text-sm' : 'text-slate-900'}`}>
                    {row.col27}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {Array.isArray(premisesSummary) && premisesSummary.length > 0 && (
          <div className="mt-4 space-y-1 text-xs text-slate-600">
            <div className="font-semibold text-slate-800">Premissas identificadas nesta versão</div>
            <ul className="space-y-0.5">
              {premisesSummary.map((pr, idx) => (
                <li key={idx}>
                  · {pr.label}: {pr.valueDisplay} ({pr.status})
                </li>
              ))}
            </ul>
          </div>
        )}

        {footerText && (
          <div className="mt-4 border-t border-slate-200 pt-3 text-xs leading-relaxed text-slate-500">
            {footerText}
          </div>
        )}
      </div>

      {actionsBar}
    </div>
  );
};
