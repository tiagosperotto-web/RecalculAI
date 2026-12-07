import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api';
import { CommercialDocumentSheet } from './CommercialDocumentSheet';
import { formatBRDate } from '../../shared/dateUtils';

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

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <CommercialDocumentSheet
        docType="PROPOSTA"
        code={p.code}
        version={p.version}
        statusLabel={data.status}
        issuedAt={p.issuedAt}
        validUntil={p.validUntil}
        ruleVersion={p.ruleVersion}
        baseDate={p.baseDate}
        seller={p.seller}
        buyer={p.buyer}
        conditions={{
          validityDays: p.commercialConditions.validityDays,
          deliveryDays: p.commercialConditions.deliveryDays,
          paymentTerms: p.commercialConditions.paymentTerms,
          notes: p.commercialConditions.commercialNotes,
        }}
        items={p.items}
        total2027={p.total2027}
        total2026={ts.totalPurchase2026}
        show2026Comparison={Boolean(p.show2026Comparison)}
        taxesSummary={ts}
        premisesSummary={p.premisesSummary}
        statusInfoLine={`${p.statusLabel} · ${p.subtotalLabel}`}
        footerText={`Identificador: ${p.code}-v${p.version} (${p.proposalId}) — ${p.notices.pdfFooter}`}
      />
    </div>
  );
};

export const PublicSalesOrderView: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch(`/api/public/orders/${token}`)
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
    return <div className="py-16 text-center text-sm text-slate-500">Carregando pedido de venda...</div>;
  }

  const o = data.order;
  const ts = o.taxesSummary || {
    totalProducts2026: null,
    totalProducts2027: o.totalProducts2027 ?? o.total2027,
    totalPurchase2026: null,
    totalPurchase2027: o.total2027,
    taxes2026: null,
    taxes2027: { icms: 0, cbs: 0, ibs: 0, ipi: 0, difalFcp: 0 },
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <CommercialDocumentSheet
        docType="PV"
        code={o.code}
        statusLabel={data.status || o.status || 'Aguardando'}
        issuedAt={o.issuedAt}
        ruleVersion={o.ruleVersion}
        baseDate={o.baseDate}
        originProposal={{ code: o.proposalCode, version: o.proposalVersion }}
        buyerOrderRef={o.buyerOrderRef}
        seller={o.seller}
        buyer={o.buyer}
        conditions={{
          validityDays: o.commercialConditions.validityDays,
          deliveryDays: o.commercialConditions.deliveryDays,
          paymentTerms: o.commercialConditions.paymentTerms,
          notes: o.commercialConditions.notes,
        }}
        items={o.items}
        total2027={o.total2027}
        total2026={ts.totalPurchase2026}
        show2026Comparison={Boolean(o.show2026Comparison)}
        taxesSummary={ts}
        premisesSummary={o.premisesSummary}
        footerText={o.notices.pdfFooter.replace(o.ruleVersion, formatBRDate(o.ruleVersion))}
      />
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
          Acesso restrito para contador · Expira em {formatBRDate(data.expiresAt)}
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
