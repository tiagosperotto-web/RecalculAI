import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileText,
  Link2,
  RefreshCw,
  ShoppingCart,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { formatBRL } from '../../shared/taxEngine';
import { formatBRDate } from '../../shared/dateUtils';
import { apiFetch, downloadAuthorizedFile } from '../api';
import {
  CommercialDocumentSheet,
  getPvStatusBadgeClass,
  PV_STATUS_OPTIONS,
  PvStatus,
} from './CommercialDocumentSheet';
import { NoticeBanner } from './NoticeBanner';

interface ProposalsViewProps {
  onOpenSimulation: (simulationId: string) => void;
}

export const ProposalsView: React.FC<ProposalsViewProps> = ({ onOpenSimulation }) => {
  const [proposals, setProposals] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [activeDocTab, setActiveDocTab] = useState<'propostas' | 'pvs'>('propostas');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Vigente' | 'Aprovada' | 'Vencida'>('all');
  const [pvStatusFilter, setPvStatusFilter] = useState<'all' | PvStatus>('all');
  const [loading, setLoading] = useState(true);
  const [updatingPvId, setUpdatingPvId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [diffModal, setDiffModal] = useState<any | null>(null);

  // Create PV from Proposal modal state
  const [createPvTarget, setCreatePvTarget] = useState<any | null>(null);
  const [pvForm, setPvForm] = useState({
    buyerOrderRef: '',
    deliveryDays: 60,
    paymentTerms: '',
    notes: '',
  });
  const [creatingPv, setCreatingPv] = useState(false);

  // Unified Proposal / PV Document Viewer modal
  const [docModal, setDocModal] = useState<{
    type: 'PROPOSTA' | 'PV';
    id: string;
    code: string;
    version?: number;
    status: string;
    publicToken?: string;
    snapshot: any;
  } | null>(null);
  const [modalLinkCopied, setModalLinkCopied] = useState(false);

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

  const openCreatePvModal = (proposal: any) => {
    setCreatePvTarget(proposal);
    setPvForm({
      buyerOrderRef: '',
      deliveryDays: proposal.deliveryDays || 60,
      paymentTerms: proposal.paymentTerms || '',
      notes: proposal.commercialNotes || '',
    });
  };

  const handleSubmitCreatePv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createPvTarget) return;
    setError(null);
    setCreatingPv(true);
    try {
      const resp = await apiFetch(`/api/proposals/${createPvTarget.id}/create-order`, {
        method: 'POST',
        body: JSON.stringify(pvForm),
      });
      setCreatePvTarget(null);
      setMessage(`Pedido de venda ${resp.code} criado a partir da proposta ${resp.proposalCode}.`);
      await loadAll();
      if (resp.snapshot) {
        setDocModal({
          type: 'PV',
          id: resp.id,
          code: resp.code,
          status: resp.status || resp.snapshot.status || 'Aguardando',
          publicToken: resp.publicToken,
          snapshot: resp.snapshot,
        });
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCreatingPv(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, nextStatus: PvStatus) => {
    setError(null);
    setUpdatingPvId(orderId);
    try {
      const resp = await apiFetch(`/api/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setOrders((prev) =>
        prev.map((ord) => (ord.id === orderId ? { ...ord, status: resp.status } : ord))
      );
      setProposals((prev) =>
        prev.map((prop) =>
          prop.linkedOrderId === orderId ? { ...prop, linkedOrderStatus: resp.status } : prop
        )
      );
      setDocModal((prev) =>
        prev && prev.type === 'PV' && prev.id === orderId
          ? {
              ...prev,
              status: resp.status,
              snapshot: resp.snapshot || { ...prev.snapshot, status: resp.status },
            }
          : prev
      );
      setMessage(`Status do PV atualizado para ${resp.status}.`);
    } catch (err: any) {
      setError(err.message || 'Erro ao atualizar status do PV.');
    } finally {
      setUpdatingPvId(null);
    }
  };

  const openProposalDocument = async (proposalId: string) => {
    setError(null);
    try {
      const resp = await apiFetch(`/api/proposals/${proposalId}`);
      setDocModal({
        type: 'PROPOSTA',
        id: resp.id,
        code: resp.snapshot.code,
        version: resp.snapshot.version,
        status: resp.status,
        publicToken: resp.publicToken,
        snapshot: resp.snapshot,
      });
    } catch (err: any) {
      setError(err.message);
    }
  };

  const openOrderDocument = async (orderId: string) => {
    setError(null);
    try {
      const resp = await apiFetch(`/api/orders/${orderId}`);
      setDocModal({
        type: 'PV',
        id: resp.id,
        code: resp.code,
        status: resp.status,
        publicToken: resp.publicToken,
        snapshot: resp.snapshot,
      });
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

  const filteredProposals = proposals.filter((p) => {
    const matchText =
      p.code.toLowerCase().includes(search.toLowerCase()) ||
      p.buyerName.toLowerCase().includes(search.toLowerCase()) ||
      (p.linkedOrderCode || '').toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'all' || p.status === statusFilter;
    return matchText && matchStatus;
  });

  const filteredOrders = orders.filter((o) => {
    const q = search.toLowerCase();
    const matchText =
      o.code.toLowerCase().includes(q) ||
      o.buyer_name.toLowerCase().includes(q) ||
      (o.proposal_code || '').toLowerCase().includes(q) ||
      (o.buyer_order_ref || '').toLowerCase().includes(q);
    const currentStatus = o.status || 'Aguardando';
    const matchStatus = pvStatusFilter === 'all' || currentStatus === pvStatusFilter;
    return matchText && matchStatus;
  });

  return (
    <div className="space-y-6">
      {/* Header & Document Type Switch */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-slate-950">
            Propostas e Pedidos de Venda (PV)
          </h1>
          <p className="text-xs text-slate-500">
            Propostas versionadas com geração direta de Pedido de Venda como novo documento.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setActiveDocTab('propostas')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                activeDocTab === 'propostas'
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Propostas ({proposals.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveDocTab('pvs')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                activeDocTab === 'pvs'
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pedidos de Venda · PV ({orders.length})
            </button>
          </div>

          <input
            type="search"
            placeholder="Buscar código, cliente ou OC..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />

          {activeDocTab === 'propostas' ? (
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['all', 'Vigente', 'Aprovada', 'Vencida'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'all' ? 'Todas' : st}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['all', ...PV_STATUS_OPTIONS] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setPvStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    pvStatusFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'all' ? 'Todos' : st}
                </button>
              ))}
            </div>
          )}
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
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Carregando documentos...
        </div>
      ) : activeDocTab === 'propostas' ? (
        filteredProposals.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Nenhuma proposta encontrada. Envie um arquivo na página inicial para gerar a primeira proposta.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredProposals.map((p) => (
              <div
                key={p.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors hover:border-slate-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-950">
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
                      <span>Emissão {formatBRDate(p.issuedAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Validade {formatBRDate(p.validUntil)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Regras {formatBRDate(p.ruleVersion)}</span>
                    </div>
                    <h3 className="text-base font-bold text-slate-950">
                      {p.buyerName} {p.buyerUf ? `(${p.buyerUf})` : ''}
                    </h3>
                    {p.linkedOrderCode && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                        <span>
                          PV gerado:{' '}
                          <span className="font-mono font-semibold text-teal-800">{p.linkedOrderCode}</span>
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${getPvStatusBadgeClass(p.linkedOrderStatus)}`}
                        >
                          {p.linkedOrderStatus || 'Aguardando'}
                        </span>
                        {p.linkedOrderId && (
                          <button
                            type="button"
                            onClick={() => void openOrderDocument(p.linkedOrderId)}
                            className="font-semibold text-teal-800 underline hover:text-teal-950"
                          >
                            Abrir documento PV
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 rounded-lg border border-slate-200/80 bg-slate-50 px-4 py-2.5 text-right tabular-nums">
                    <div className="text-[11px] font-medium text-slate-500">Total 2027</div>
                    <div className="text-lg font-bold tracking-tight text-slate-950">
                      {formatBRL(p.total2027)}
                    </div>
                  </div>
                </div>

                {p.affectedByNewerRule && (
                  <div className="px-5 pb-3">
                    <NoticeBanner
                      id="AV-10"
                      tone="warning"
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
                            Ver o que mudou / Recalcular
                          </button>
                        </>
                      }
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void openProposalDocument(p.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Visualizar proposta
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAuthorizedFile(
                          `/api/proposals/${p.id}/pdf`,
                          `${p.code}-v${p.version}.pdf`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Memória de Cálculo
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDuplicate(p.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Nova versão
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {p.status === 'Vigente' && (
                      <button
                        type="button"
                        onClick={() => handleApprove(p.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Aprovar
                      </button>
                    )}

                    {p.linkedOrderId ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void openOrderDocument(p.linkedOrderId)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                        >
                          <ShoppingCart className="h-3.5 w-3.5" />
                          Abrir {p.linkedOrderCode}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadAuthorizedFile(
                              `/api/orders/${p.linkedOrderId}/pdf`,
                              `${p.linkedOrderCode}.pdf`
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF do PV
                        </button>
                      </>
                    ) : (
                      p.status !== 'Vencida' && (
                        <button
                          type="button"
                          onClick={() => openCreatePvModal(p)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                        >
                          <ShoppingCart className="h-3.5 w-3.5" />
                          Gerar PV
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Nenhum Pedido de Venda (PV) emitido ainda. Abra uma proposta e clique em <strong>Gerar PV</strong>.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((o) => (
            <div
              key={o.id}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors hover:border-slate-300"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-teal-800">{o.code}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${getPvStatusBadgeClass(o.status)}`}
                    >
                      {o.status || 'Aguardando'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Originado de{' '}
                      <span className="font-mono font-medium text-slate-800">
                        {o.proposal_code} v{o.proposal_version}
                      </span>
                    </span>
                    {o.buyer_order_ref && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-700">OC {o.buyer_order_ref}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>Emissão {formatBRDate(o.created_at)}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-950">
                    {o.buyer_name} {o.buyer_uf ? `(${o.buyer_uf})` : ''}
                  </h3>
                  <div className="text-xs text-slate-500">
                    Entrega {o.delivery_days || 60} dias
                    {o.payment_terms ? ` · ${o.payment_terms}` : ''}
                  </div>
                </div>

                <div className="shrink-0 rounded-lg border border-slate-200/80 bg-slate-50 px-4 py-2.5 text-right tabular-nums">
                  <div className="text-[11px] font-medium text-slate-500">Total PV 2027</div>
                  <div className="text-lg font-bold tracking-tight text-slate-950">
                    {formatBRL(o.total_2027)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void openOrderDocument(o.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Abrir PV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthorizedFile(`/api/orders/${o.id}/pdf`, `${o.code}.pdf`)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Baixar PDF do PV
                  </button>
                  <button
                    type="button"
                    onClick={() => void openProposalDocument(o.proposal_id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Ver proposta de origem
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] font-medium text-slate-500">Status do PV:</span>
                  {PV_STATUS_OPTIONS.map((st) => {
                    const active = (o.status || 'Aguardando') === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={updatingPvId === o.id || active}
                        onClick={() => void handleUpdateOrderStatus(o.id, st)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          active
                            ? getPvStatusBadgeClass(st)
                            : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create PV Modal */}
      {createPvTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-teal-800">
                  Novo documento · Origem {createPvTarget.code} v{createPvTarget.version}
                </div>
                <h3 className="text-base font-bold text-slate-950">
                  Gerar Pedido de Venda (PV)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCreatePvTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-slate-600">
              Cliente: <strong className="text-slate-900">{createPvTarget.buyerName}</strong> · Total{' '}
              <strong className="tabular-nums text-slate-900">
                {formatBRL(createPvTarget.total2027)}
              </strong>
            </p>
            <form onSubmit={handleSubmitCreatePv} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Pedido / OC do cliente (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: OC-4501"
                  value={pvForm.buyerOrderRef}
                  onChange={(e) => setPvForm({ ...pvForm, buyerOrderRef: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Prazo de entrega (dias)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={pvForm.deliveryDays}
                    onChange={(e) =>
                      setPvForm({ ...pvForm, deliveryDays: Number(e.target.value) || 1 })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Condição de pagamento
                  </label>
                  <input
                    type="text"
                    value={pvForm.paymentTerms}
                    onChange={(e) => setPvForm({ ...pvForm, paymentTerms: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Observações do pedido (opcional)
                </label>
                <textarea
                  rows={2}
                  value={pvForm.notes}
                  onChange={(e) => setPvForm({ ...pvForm, notes: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreatePvTarget(null)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creatingPv}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <ShoppingCart className="h-3.5 w-3.5" />
                  {creatingPv ? 'Gerando...' : 'Emitir PV'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Proposal or PV Document Viewer Modal */}
      {docModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-4 sm:p-6">
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span>
                  {docModal.type === 'PV' ? 'Pedido de Venda' : 'Proposta Comercial'}:{' '}
                  <strong className="font-mono text-slate-950">
                    {docModal.code}
                    {docModal.version ? ` v${docModal.version}` : ''}
                  </strong>
                </span>
                {docModal.type === 'PV' && (
                  <div className="flex flex-wrap items-center gap-1 border-l border-slate-200 pl-2">
                    {PV_STATUS_OPTIONS.map((st) => {
                      const active = (docModal.status || 'Aguardando') === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          disabled={updatingPvId === docModal.id || active}
                          onClick={() => void handleUpdateOrderStatus(docModal.id, st)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                            active
                              ? getPvStatusBadgeClass(st)
                              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthorizedFile(
                      docModal.type === 'PV'
                        ? `/api/orders/${docModal.id}/pdf`
                        : `/api/proposals/${docModal.id}/pdf`,
                      docModal.type === 'PV'
                        ? `${docModal.code}.pdf`
                        : `${docModal.code}-v${docModal.version || 1}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar PDF
                </button>
                {docModal.publicToken && (
                  <button
                    type="button"
                    onClick={() => {
                      const pathPrefix = docModal.type === 'PV' ? '/pv/' : '/proposta/';
                      navigator.clipboard?.writeText(
                        `${window.location.origin}${pathPrefix}${docModal.publicToken}`
                      );
                      setModalLinkCopied(true);
                      setTimeout(() => setModalLinkCopied(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {modalLinkCopied ? (
                      <Check className="h-3.5 w-3.5 text-teal-700" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    {modalLinkCopied ? 'Link copiado' : 'Copiar link'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDocModal(null)}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {docModal.type === 'PV' ? (
              <CommercialDocumentSheet
                docType="PV"
                code={docModal.snapshot.code}
                statusLabel={docModal.status}
                issuedAt={docModal.snapshot.issuedAt}
                ruleVersion={docModal.snapshot.ruleVersion}
                baseDate={docModal.snapshot.baseDate}
                originProposal={{
                  code: docModal.snapshot.proposalCode,
                  version: docModal.snapshot.proposalVersion,
                }}
                buyerOrderRef={docModal.snapshot.buyerOrderRef}
                seller={docModal.snapshot.seller}
                buyer={docModal.snapshot.buyer}
                conditions={{
                  validityDays: docModal.snapshot.commercialConditions.validityDays,
                  deliveryDays: docModal.snapshot.commercialConditions.deliveryDays,
                  paymentTerms: docModal.snapshot.commercialConditions.paymentTerms,
                  notes: docModal.snapshot.commercialConditions.notes,
                }}
                items={docModal.snapshot.items}
                total2027={docModal.snapshot.total2027}
                total2026={docModal.snapshot.taxesSummary?.totalPurchase2026}
                show2026Comparison={Boolean(docModal.snapshot.show2026ComparisonInPdf)}
                taxesSummary={docModal.snapshot.taxesSummary}
                premisesSummary={docModal.snapshot.premisesSummary}
                footerText={docModal.snapshot.notices?.pdfFooter?.replace(docModal.snapshot.ruleVersion, formatBRDate(docModal.snapshot.ruleVersion)) || ''}
              />
            ) : (
              (() => {
                const snap = docModal.snapshot;
                const visibleItems = (snap.result?.items || [])
                  .filter(
                    (it: any) =>
                      !it.confidential &&
                      (it.status === 'Calculado com parâmetros confirmados' ||
                        it.status === 'Simulação com premissas')
                  )
                  .map((it: any) => {
                    const unitPrice2027 = it.manualOverrideUnitPrice2027 ?? it.recommendedUnitPrice2027;
                    const total2027 =
                      it.manualOverrideUnitPrice2027 != null
                        ? Number(
                            (
                              it.manualOverrideUnitPrice2027 * it.quantity +
                              it.ipi2027 +
                              it.cbs2027 +
                              it.ibs2027
                            ).toFixed(2)
                          )
                        : it.total2027;
                    return {
                      code: it.code,
                      description: it.description,
                      ncm: it.ncm,
                      unit: it.unit,
                      quantity: it.quantity,
                      unitPrice2027,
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
                        difalFcp: Number(((it.difal2027 || 0) + (it.fcp2027 || 0)).toFixed(2)),
                      },
                    };
                  });
                const show2026 = Boolean(snap.show2026ComparisonInPdf);
                const bc = snap.result?.buyerCredits;
                const totalProducts2027 = Number(
                  (snap.result?.items || [])
                    .filter(
                      (it: any) =>
                        !it.confidential &&
                        (it.status === 'Calculado com parâmetros confirmados' ||
                          it.status === 'Simulação com premissas')
                    )
                    .reduce(
                      (acc: number, it: any) =>
                        acc +
                        (it.manualOverrideUnitPrice2027 != null
                          ? it.manualOverrideUnitPrice2027 * it.quantity
                          : it.vProd2027),
                      0
                    )
                    .toFixed(2)
                );
                return (
                  <CommercialDocumentSheet
                    docType="PROPOSTA"
                    code={snap.code}
                    version={snap.version}
                    statusLabel={docModal.status}
                    issuedAt={snap.issuedAt}
                    validUntil={snap.validUntil}
                    ruleVersion={snap.ruleVersion}
                    baseDate={snap.result?.baseDate}
                    seller={snap.seller}
                    buyer={snap.buyer}
                    conditions={{
                      validityDays: snap.commercialConditions.validityDays,
                      deliveryDays: snap.commercialConditions.deliveryDays,
                      paymentTerms: snap.commercialConditions.paymentTerms,
                      notes: snap.commercialConditions.commercialNotes,
                    }}
                    items={visibleItems}
                    total2027={snap.result?.totals?.total2027 || 0}
                    total2026={show2026 ? bc?.totalPurchase2026 : null}
                    show2026Comparison={show2026}
                    taxesSummary={{
                      totalProducts2026: show2026 ? snap.result?.totals?.vProd2026 : null,
                      totalProducts2027,
                      totalPurchase2026: show2026 ? bc?.totalPurchase2026 : null,
                      totalPurchase2027: snap.result?.totals?.total2027 || 0,
                      taxes2026: show2026
                        ? {
                            icms: bc?.taxes2026?.icms || 0,
                            ipi: bc?.taxes2026?.ipi || 0,
                            difalFcp: snap.result?.totals?.difalFcp2026 || 0,
                          }
                        : null,
                      taxes2027: {
                        icms: bc?.taxes2027?.icms || 0,
                        cbs: bc?.taxes2027?.cbs || 0,
                        ibs: bc?.taxes2027?.ibs || 0,
                        ipi: bc?.taxes2027?.ipi || 0,
                        difalFcp: snap.result?.totals?.difalFcp2027 || 0,
                      },
                    }}
                    statusInfoLine={`${snap.result?.overallStatus || ''} · ${snap.result?.subtotalLabel || ''}`}
                  />
                );
              })()
            )}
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
