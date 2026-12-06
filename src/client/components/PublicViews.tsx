import React, { useEffect, useState } from 'react';
import { formatBRL, formatPct } from '../../shared/taxEngine';
import { apiFetch } from '../api';

export const PublicProposalView: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch(`/api/public/proposals/${token}`)
      .then(setData)
      .catch((err: any) => setError(err.message));
  }, [token]);

  if (error) {
    return (
      <div className="mx-auto max-w-xl py-16 px-4 text-center">
        <div className="rounded-lg border border-red-200 bg-white p-6 text-sm text-red-800">
          {error}
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="py-16 text-center text-sm text-slate-500">Carregando proposta...</div>;
  }

  const p = data.proposal;
  const ts = p.taxesSummary || {
    totalProducts2026: null,
    totalProducts2027: p.totalProducts2027 ?? p.total2027,
    totalPurchase2026: null,
    totalPurchase2027: p.total2027,
    taxes2026: null,
    taxes2027: { icms: 0, cbs: 0, ibs: 0, ipi: 0, difalFcp: 0 },
  };
  const show2026 = Boolean(p.show2026Comparison);

  const taxRows: Array<{ label: string; col26: string; col27: string; bold?: boolean }> = [
    {
      label: 'Total dos produtos',
      col26: formatBRL(ts.totalProducts2026),
      col27: formatBRL(ts.totalProducts2027 ?? p.totalProducts2027),
    },
    {
      label: 'ICMS',
      col26: formatBRL(ts.taxes2026?.icms),
      col27: formatBRL(ts.taxes2027?.icms),
    },
    {
      label: 'CBS',
      col26: '—',
      col27: formatBRL(ts.taxes2027?.cbs),
    },
    {
      label: 'IBS',
      col26: '—',
      col27: formatBRL(ts.taxes2027?.ibs),
    },
    {
      label: 'IPI',
      col26: formatBRL(ts.taxes2026?.ipi),
      col27: formatBRL(ts.taxes2027?.ipi),
    },
  ];
  if ((ts.taxes2027?.difalFcp || 0) > 0 || (ts.taxes2026?.difalFcp || 0) > 0) {
    taxRows.push({
      label: 'DIFAL / FCP',
      col26: formatBRL(ts.taxes2026?.difalFcp),
      col27: formatBRL(ts.taxes2027?.difalFcp),
    });
  }
  taxRows.push({
    label: 'Total da proposta',
    col26: formatBRL(ts.totalPurchase2026),
    col27: formatBRL(ts.totalPurchase2027),
    bold: true,
  });

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="rounded-lg border border-slate-200 bg-white p-6 sm:p-10 space-y-6 shadow-sm">
        {/* Header matching PDF layout */}
        <div className="border-b border-slate-300 pb-4">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            PROPOSTA COMERCIAL — A PARTIR DE {p.baseDate}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span>
              Proposta: <strong className="text-slate-900">{p.code}</strong> (v{p.version})
            </span>
            <span aria-hidden="true">|</span>
            <span>Emissão: {p.issuedAt.slice(0, 10)}</span>
            <span aria-hidden="true">|</span>
            <span>Validade: {p.validUntil.slice(0, 10)}</span>
            <span aria-hidden="true">|</span>
            <span>Situação: {data.status}</span>
          </div>
        </div>

        {/* Supplier & Buyer */}
        <div className="grid grid-cols-1 gap-6 text-xs sm:grid-cols-2">
          <div>
            <div className="font-bold uppercase tracking-wide text-slate-900">
              FORNECEDOR / EMITENTE
            </div>
            <div className="mt-1 font-medium text-slate-800">{p.seller.name}</div>
            <div className="mt-0.5 text-slate-600">
              CNPJ: {p.seller.cnpj || 'Não informado'} | UF: {p.seller.uf || '—'}
            </div>
          </div>
          <div>
            <div className="font-bold uppercase tracking-wide text-slate-900">
              DESTINATÁRIO / CLIENTE
            </div>
            <div className="mt-1 font-medium text-slate-800">{p.buyer.name}</div>
            <div className="mt-0.5 text-slate-600">
              CNPJ: {p.buyer.cnpj || 'Não informado'} | Destino:{' '}
              {p.buyer.municipio ? `${p.buyer.municipio}/` : ''}
              {p.buyer.uf || '—'}
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-500">
          Status do cálculo: {p.statusLabel} | {p.subtotalLabel}
        </div>

        {/* Items Table with compact per-item tax discrimination */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-100 text-left text-xs font-bold text-slate-900">
                <th className="p-2.5">Código</th>
                <th className="p-2.5">Descrição da Mercadoria</th>
                <th className="p-2.5">UN</th>
                <th className="p-2.5 text-right">Qtd</th>
                <th className="p-2.5 text-right">Unit. 2027</th>
                <th className="p-2.5 text-right">Total 2027</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 tabular-nums">
              {p.items.map((it: any, i: number) => (
                <tr key={i}>
                  <td className="p-2.5 align-top font-mono text-xs text-slate-700">{it.code}</td>
                  <td className="p-2.5 align-top text-slate-900">
                    <div>{it.description}</div>
                    {it.taxes2027 && (
                      <div className="mt-1 rounded bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600">
                        {it.ncm ? `NCM ${it.ncm} | ` : ''}
                        Impostos: ICMS ({formatPct(it.taxes2027.icmsRate)}): {formatBRL(it.taxes2027.icms)} ·{' '}
                        CBS ({formatPct(it.taxes2027.cbsRate)}): {formatBRL(it.taxes2027.cbs)} ·{' '}
                        IBS ({formatPct(it.taxes2027.ibsRate)}): {formatBRL(it.taxes2027.ibs)} ·{' '}
                        IPI ({formatPct(it.taxes2027.ipiRate)}): {formatBRL(it.taxes2027.ipi)}
                        {it.taxes2027.difalFcp > 0 ? ` · DIFAL/FCP: ${formatBRL(it.taxes2027.difalFcp)}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="p-2.5 align-top text-slate-700">{it.unit}</td>
                  <td className="p-2.5 align-top text-right text-slate-800">
                    {Number(it.quantity).toLocaleString('pt-BR')}
                  </td>
                  <td className="p-2.5 align-top text-right text-slate-800">
                    {formatBRL(it.unitPrice2027, it.priceDecimals)}
                  </td>
                  <td className="p-2.5 align-top text-right font-semibold text-slate-900">
                    {formatBRL(it.total2027)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Grand Total Bar */}
        <div className="flex items-center justify-between bg-slate-900 px-4 py-3 text-sm font-bold text-white tabular-nums">
          <span>TOTAL DA PROPOSTA (A PARTIR DE 01/01/2027)</span>
          <span>{formatBRL(p.total2027)}</span>
        </div>

        {/* Commercial Conditions */}
        <div className="space-y-1 text-xs text-slate-700">
          <h2 className="font-bold uppercase tracking-wide text-slate-900">
            CONDIÇÕES COMERCIAIS
          </h2>
          <div>
            Validade da proposta: {p.commercialConditions.validityDays} dias (até{' '}
            {p.validUntil.slice(0, 10)}) | Prazo de entrega:{' '}
            {p.commercialConditions.deliveryDays} dias
          </div>
          <div>Condição de pagamento: {p.commercialConditions.paymentTerms}</div>
          {p.commercialConditions.commercialNotes && (
            <div>Observações: {p.commercialConditions.commercialNotes}</div>
          )}
        </div>

        {/* Taxes Summary (ONLY taxes & values) */}
        <div className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wide text-slate-900">
            IMPOSTOS DA OPERAÇÃO (A PARTIR DE 01/01/2027)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-200 text-left text-xs font-bold text-slate-900">
                  <th className="px-3 py-2">Imposto / Componente</th>
                  {show2026 && <th className="px-3 py-2 text-right">Cenário de 2026</th>}
                  <th className="px-3 py-2 text-right">A partir de 01/01/2027</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums">
                {taxRows.map((row, idx) => (
                  <tr key={row.label} className={idx % 2 === 1 ? 'bg-slate-50' : ''}>
                    <td className={`px-3 py-2 ${row.bold ? 'font-bold text-slate-900' : 'text-slate-800'}`}>
                      {row.label}
                    </td>
                    {show2026 && (
                      <td className={`px-3 py-2 text-right ${row.bold ? 'font-bold text-slate-900' : 'text-slate-700'}`}>
                        {row.col26}
                      </td>
                    )}
                    <td className={`px-3 py-2 text-right ${row.bold ? 'font-bold text-slate-900' : 'text-slate-900'}`}>
                      {row.col27}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Premises */}
        {Array.isArray(p.premisesSummary) && p.premisesSummary.length > 0 && (
          <div className="space-y-1 text-xs text-slate-700">
            <h2 className="font-bold uppercase tracking-wide text-slate-900">
              PREMISSAS IDENTIFICADAS NESTA VERSÃO
            </h2>
            <ul className="space-y-0.5 pl-1">
              {p.premisesSummary.map((pr: any, i: number) => (
                <li key={i}>
                  • {pr.label}: {pr.valueDisplay} ({pr.status})
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Footer */}
        <div className="border-t border-slate-300 pt-3 text-xs leading-relaxed text-slate-600">
          Identificador: {p.code}-v{p.version} ({p.proposalId}) — {p.notices.pdfFooter}
        </div>
      </div>
    </div>
  );
};

export const PublicAccountantView: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [accountantName, setAccountantName] = useState('');
  const [sellerRegime, setSellerRegime] = useState('Lucro Presumido');
  const [items, setItems] = useState<any[]>([]);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch(`/api/public/accountant/${token}`)
      .then((d) => {
        setData(d);
        setSellerRegime(d.sellerRegime !== 'Não identificado' ? d.sellerRegime : 'Lucro Presumido');
        setItems(d.items || []);
      })
      .catch((err: any) => setError(err.message));
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const resp = await apiFetch(`/api/public/accountant/${token}`, {
        method: 'POST',
        body: JSON.stringify({
          accountantName,
          sellerRegime,
          updates: items.map((it) => ({
            id: it.id,
            icmsEffectiveRate: it.icmsEffectiveRate !== '' && it.icmsEffectiveRate !== null ? Number(it.icmsEffectiveRate) : undefined,
            pisRate: it.pisRate !== '' && it.pisRate !== null ? Number(it.pisRate) : undefined,
            cofinsRate: it.cofinsRate !== '' && it.cofinsRate !== null ? Number(it.cofinsRate) : undefined,
            cbsIbsInIcmsBase: it.cbsIbsInIcmsBase,
          })),
        }),
      });
      setSavedAt(resp.completedAt);
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (error) {
    return (
      <div className="mx-auto max-w-xl py-16 px-4 text-center">
        <div className="rounded-lg border border-red-200 bg-white p-6 text-sm text-red-800">
          {error}
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="py-16 text-center text-sm text-slate-500">Carregando pendências...</div>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="text-xs text-slate-500">
          Acesso restrito para contador · Expira em {data.expiresAt.slice(0, 10)}
        </div>
        <h1 className="mt-1 text-lg font-bold text-slate-900">
          Conferência de parâmetros fiscais — {data.simulationTitle}
        </h1>
        <p className="mt-1 text-xs text-slate-600">
          Origem {data.sellerUf || '—'} → Destino {data.buyerUf || '—'}. Apenas os campos fiscais desta operação estão visíveis aqui.
        </p>

        {savedAt ? (
          <div className="mt-6 rounded-lg border border-teal-200 bg-teal-50 p-4 text-sm text-teal-900">
            Dados fiscais registrados com sucesso por <strong>{accountantName}</strong> em {savedAt.slice(0, 19)}. A empresa já pode gerar a proposta com estes parâmetros.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  Seu nome completo / CRC (responsável pela conferência)
                </label>
                <input
                  type="text"
                  required
                  value={accountantName}
                  onChange={(e) => setAccountantName(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">
                  Regime tributário da vendedora
                </label>
                <select
                  value={sellerRegime}
                  onChange={(e) => setSellerRegime(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="Lucro Presumido">Lucro Presumido</option>
                  <option value="Lucro Real">Lucro Real</option>
                </select>
              </div>
            </div>

            <div className="space-y-3">
              {items.map((it, idx) => (
                <div key={it.id} className="rounded border border-slate-200 p-4 text-xs space-y-3">
                  <div className="font-semibold text-slate-900">
                    {it.code} — {it.description} (NCM {it.ncm || '—'} · CFOP {it.cfop || '—'})
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="block text-slate-600">ICMS efetivo (%)</label>
                      <input
                        type="number"
                        step="0.0001"
                        value={it.icmsEffectiveRate ?? ''}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx].icmsEffectiveRate = e.target.value;
                          setItems(next);
                        }}
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600">PIS (%)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={it.pisRate ?? ''}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx].pisRate = e.target.value;
                          setItems(next);
                        }}
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600">Cofins (%)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={it.cofinsRate ?? ''}
                        onChange={(e) => {
                          const next = [...items];
                          next[idx].cofinsRate = e.target.value;
                          setItems(next);
                        }}
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm tabular-nums"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-1.5 font-medium text-slate-800">
                        <input
                          type="checkbox"
                          checked={it.cbsIbsInIcmsBase ?? true}
                          onChange={(e) => {
                            const next = [...items];
                            next[idx].cbsIbsInIcmsBase = e.target.checked;
                            setItems(next);
                          }}
                        />
                        CBS/IBS na base ICMS
                      </label>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Registrar conferência na operação
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
