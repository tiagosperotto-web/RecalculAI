import React from 'react';
import { formatBRL } from '../../shared/taxEngine';
import { BuyerCreditSummary } from '../../shared/types';

interface CreditsTableProps {
  credits: BuyerCreditSummary;
  show2026Comparison?: boolean;
}

export const CreditsTable: React.FC<CreditsTableProps> = ({
  credits,
  show2026Comparison = false,
}) => {
  const hasDifal = (credits.taxes2027.difalFcp || 0) > 0 || (credits.taxes2026.difalFcp || 0) > 0;

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-900">
          Impostos da operação
        </h3>
        <span className="text-xs text-slate-500">
          Valores destacados calculados conforme as alíquotas da simulação
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
              <th className="px-3 py-2.5">Componente da operação</th>
              {show2026Comparison && (
                <th className="px-3 py-2.5 text-right">Cenário de 2026</th>
              )}
              <th className="px-3 py-2.5 text-right">A partir de 01/01/2027</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            <tr>
              <td className="px-3 py-2 font-medium text-slate-800">Total da operação (a pagar)</td>
              {show2026Comparison && (
                <td className="px-3 py-2 text-right text-slate-700">
                  {formatBRL(credits.totalPurchase2026)}
                </td>
              )}
              <td className="px-3 py-2 text-right font-semibold text-slate-900">
                {formatBRL(credits.totalPurchase2027)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-2 text-slate-600">ICMS</td>
              {show2026Comparison && (
                <td className="px-3 py-2 text-right text-slate-600">
                  {formatBRL(credits.taxes2026.icms)}
                </td>
              )}
              <td className="px-3 py-2 text-right text-slate-700">
                {formatBRL(credits.taxes2027.icms)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-2 text-slate-600">
                {show2026Comparison ? 'PIS / Cofins (2026) | CBS (2027)' : 'CBS'}
              </td>
              {show2026Comparison && (
                <td className="px-3 py-2 text-right text-slate-600">
                  {formatBRL((credits.taxes2026.pis || 0) + (credits.taxes2026.cofins || 0))}
                </td>
              )}
              <td className="px-3 py-2 text-right text-slate-700">
                {formatBRL(credits.taxes2027.cbs)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-2 text-slate-600">IBS</td>
              {show2026Comparison && (
                <td className="px-3 py-2 text-right text-slate-400">—</td>
              )}
              <td className="px-3 py-2 text-right text-slate-700">
                {formatBRL(credits.taxes2027.ibs)}
              </td>
            </tr>
            <tr>
              <td className="px-3 py-2 text-slate-600">IPI</td>
              {show2026Comparison && (
                <td className="px-3 py-2 text-right text-slate-600">
                  {formatBRL(credits.taxes2026.ipi)}
                </td>
              )}
              <td className="px-3 py-2 text-right text-slate-700">
                {formatBRL(credits.taxes2027.ipi)}
              </td>
            </tr>
            {hasDifal && (
              <tr>
                <td className="px-3 py-2 text-slate-600">DIFAL / FCP</td>
                {show2026Comparison && (
                  <td className="px-3 py-2 text-right text-slate-600">
                    {formatBRL(credits.taxes2026.difalFcp)}
                  </td>
                )}
                <td className="px-3 py-2 text-right text-slate-700">
                  {formatBRL(credits.taxes2027.difalFcp)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
