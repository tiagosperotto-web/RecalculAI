import {
  CheckCircle2,
  Copy,
  Download,
  FileText,
  RefreshCw,
  ShoppingCart,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { formatBRL } from '../../shared/taxEngine';
import { apiFetch, downloadAuthorizedFile } from '../api';
import { NoticeBanner } from './NoticeBanner';

interface ProposalsViewProps {
  onOpenSimulation: (simulationId: string) => void;
}

export const ProposalsView: React.FC<ProposalsViewProps> = ({ onOpenSimulation }) => {
  const [proposals, setProposals] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Vigente' | 'Aprovada' | 'Vencida'>('all');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [diffModal, setDiffModal] = useState<any | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [pRes, oRes] = await Promise.all([
        apiFetch('/api/proposals'),
        apiFetch('/api/orders'),
      ]);
      setProposals(pRes.proposals || []);
      setOrders(oRes.orders || []);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleApprove = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/api/proposals/${id}/approve`, { method: 'POST' });
      setMessage('Proposta aprovada.');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleCreateOrder = async (id: string) => {
    setError(null);
    try {
      const resp = await apiFetch(`/api/proposals/${id}/create-order`, { method: 'POST' });
      setMessage(`Pedido ${resp.code} gerado e vinculado à proposta ${resp.proposalCode}.`);
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDuplicate = async (id: string) => {
    setError(null);
    try {
      const resp = await apiFetch(`/api/proposals/${id}/duplicate`, { method: 'POST' });
      onOpenSimulation(resp.simulationId);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRecalcNewRule = async (id: string) => {
    setError(null);
    try {
      const resp = await apiFetch(`/api/proposals/${id}/recalculate-new-rule`, {
        method: 'POST',
      });
      setDiffModal(resp);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const filtered = proposals.filter((p) => {
    const matchText =
      p.code.toLowerCase().includes(search.toLowerCase()) ||
      p.buyerName.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'all' || p.status === statusFilter;
    return matchText && matchStatus;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Propostas comerciais e pedidos</h1>
          <p className="text-xs text-slate-500">
            Histórico versionado com snapshots imutáveis. Mudanças de regra preservam os documentos já emitidos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            placeholder="Buscar por código ou cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['all', 'Vigente', 'Aprovada', 'Vencida'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? 'Todas' : st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {message && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-950">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-950">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Carregando propostas...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Nenhuma proposta encontrada. Gere sua primeira proposta a partir de uma simulação.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((p) => (
            <div key={p.id} className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-900">
                      {p.code} v{p.version}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        p.status === 'Aprovada'
                          ? 'font-semibold text-teal-800'
                          : p.status === 'Vencida'
                            ? 'font-semibold text-red-700'
                            : 'font-medium text-slate-700'
                      }
                    >
                      {p.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Emissão {p.issuedAt.slice(0, 10)}</span>
                    <span aria-hidden="true">·</span>
                    <span>Validade {p.validUntil.slice(0, 10)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">Regras {p.ruleVersion}</span>
                  </div>
                  <h3 className="mt-1 text-sm font-semibold text-slate-900">
                    {p.buyerName} {p.buyerUf ? `(${p.buyerUf})` : ''}
                  </h3>
                  {p.linkedOrderCode && (
                    <p className="mt-0.5 text-xs font-medium text-teal-800">
                      Pedido vinculado: {p.linkedOrderCode}
                    </p>
                  )}
                </div>

                <div className="text-right tabular-nums">
                  <div className="text-xs text-slate-500">Total 2027</div>
                  <div className="text-lg font-bold text-slate-900">
                    {formatBRL(p.total2027)}
                  </div>
                </div>
              </div>

              {p.affectedByNewerRule && (
                <NoticeBanner
                  id="AV-10"
                  tone="warning"
                  className="mt-3"
                  action={
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenSimulation(p.simulationId)}
                        className="rounded border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-950"
                      >
                        Manter versão original
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRecalcNewRule(p.id)}
                        className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Ver o que mudou / Recalcular com a versão atual
                      </button>
                    </>
                  }
                />
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthorizedFile(
                      `/api/proposals/${p.id}/pdf`,
                      `${p.code}-v${p.version}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  PDF Comercial
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthorizedFile(
                      `/api/proposals/${p.id}/memory-pdf`,
                      `memoria-${p.code}-v${p.version}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Memória de Cálculo
                </button>
                <button
                  type="button"
                  onClick={() => handleDuplicate(p.id)}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Duplicar / Nova versão
                </button>
                {p.status === 'Vigente' && (
                  <button
                    type="button"
                    onClick={() => handleApprove(p.id)}
                    className="inline-flex items-center gap-1.5 rounded border border-teal-300 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Aprovar
                  </button>
                )}
                {p.status !== 'Vencida' && !p.linkedOrderCode && (
                  <button
                    type="button"
                    onClick={() => handleCreateOrder(p.id)}
                    className="inline-flex items-center gap-1.5 rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <ShoppingCart className="h-3.5 w-3.5" />
                    Gerar pedido de venda
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Linked Sales Orders Table */}
      {orders.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-base font-semibold text-slate-900">
            Pedidos de venda vinculados
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left font-semibold text-slate-600">
                  <th className="py-2 pr-3">Pedido</th>
                  <th className="py-2 pr-3">Proposta de origem</th>
                  <th className="py-2 pr-3">Cliente</th>
                  <th className="py-2 pr-3 text-right">Total 2027</th>
                  <th className="py-2 text-right">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2 pr-3 font-mono font-semibold text-slate-900">{o.code}</td>
                    <td className="py-2 pr-3 font-mono text-slate-700">
                      {o.proposal_code} v{o.proposal_version}
                    </td>
                    <td className="py-2 pr-3 text-slate-800">{o.buyer_name}</td>
                    <td className="py-2 pr-3 text-right font-semibold text-slate-900">
                      {formatBRL(o.total_2027)}
                    </td>
                    <td className="py-2 text-right text-slate-500">{o.created_at.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Before / After Rule Change Comparison Modal */}
      {diffModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Comparativo com a nova versão de regra
            </h3>
            <div className="mt-3 space-y-2 rounded-md bg-slate-50 p-3 text-xs tabular-nums">
              <div className="flex justify-between">
                <span>Versão anterior ({diffModal.comparison.oldRuleVersion}):</span>
                <strong>{formatBRL(diffModal.comparison.oldTotal2027)}</strong>
              </div>
              <div className="flex justify-between">
                <span>Versão atual ({diffModal.comparison.newRuleVersion}):</span>
                <strong className="text-teal-800">
                  {formatBRL(diffModal.comparison.newTotal2027)}
                </strong>
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-600">
              Uma nova simulação foi criada com a versão atual, preservando a proposta original intacta.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDiffModal(null)}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => {
                  const sid = diffModal.simulationId;
                  setDiffModal(null);
                  onOpenSimulation(sid);
                }}
                className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Abrir nova simulação
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
