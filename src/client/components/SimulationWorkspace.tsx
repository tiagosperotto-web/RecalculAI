import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Plus,
  Share2,
  ShoppingCart,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { APP_CONFIG } from '../../shared/config';
import { DEFAULT_RULE_BUNDLE } from '../../shared/defaultRules';
import { calculateSimulation, formatBRL, formatPct } from '../../shared/taxEngine';
import {
  BuyerRegime,
  Ipi2027Mode,
  PurchasePurpose,
  SimulationInput,
  SimulationItemInput,
  SimulationResult,
} from '../../shared/types';
import { apiFetch, downloadAuthorizedFile } from '../api';
import {
  CommercialDocumentSheet,
  getPvStatusBadgeClass,
  PV_STATUS_OPTIONS,
  PvStatus,
} from './CommercialDocumentSheet';
import { NoticeBanner } from './NoticeBanner';

export interface GeneratedProposalInfo {
  id: string;
  code: string;
  version: number;
  publicToken: string;
  publicPayload?: any;
  linkedOrderId?: string | null;
  linkedOrderCode?: string | null;
  linkedOrderPublicToken?: string | null;
}

interface SimulationWorkspaceProps {
  initialInput: SimulationInput;
  initialSimulationId?: string;
  initialProposal?: GeneratedProposalInfo | null;
  importBanner?: {
    sourceType: string;
    summaryMessage: string;
    warnings: string[];
    ocrUsed: boolean;
  } | null;
  companyDefaults?: {
    name?: string;
    cnpj?: string;
    uf?: string;
    logoDataUrl?: string;
    defaultRegime?: string;
    validityDays: number;
    deliveryDays: number;
    paymentTerms: string;
    commercialNotes: string;
    show2026Comparison: boolean;
  };
  onBackHome?: () => void;
  onGoToProposals: () => void;
  onSavedSimulation?: (id: string) => void;
  onProposalCreated?: () => void;
  onDeleteSimulation?: (id: string) => Promise<void>;
  onReplaceFile?: (file: File, replaceSimId?: string) => Promise<void>;
}

const UFS = [
  'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG',
  'PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO',
];

export const SimulationWorkspace: React.FC<SimulationWorkspaceProps> = ({
  initialInput,
  initialSimulationId,
  initialProposal = null,
  importBanner,
  companyDefaults,
  onBackHome,
  onGoToProposals,
  onSavedSimulation,
  onProposalCreated,
  onDeleteSimulation,
  onReplaceFile,
}) => {
  const [input, setInput] = useState<SimulationInput>(initialInput);
  const [undoInput, setUndoInput] = useState<SimulationInput | null>(null);
  const [simulationId, setSimulationId] = useState<string | undefined>(
    initialSimulationId || initialInput.id
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [replacingFile, setReplacingFile] = useState(false);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);

  const [showOptionalBuyer, setShowOptionalBuyer] = useState(false);
  const [showCommercialTerms, setShowCommercialTerms] = useState(false);

  // Accountant sharing state (used only if pending fields exist)
  const [accountantLinks, setAccountantLinks] = useState<any[]>([]);
  const [showShareModal, setShowShareModal] = useState(false);
  const [newShareUrl, setNewShareUrl] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);

  // Proposal generation state
  const [validityDays, setValidityDays] = useState(companyDefaults?.validityDays ?? 2);
  const [deliveryDays, setDeliveryDays] = useState(companyDefaults?.deliveryDays ?? 60);
  const [paymentTerms, setPaymentTerms] = useState(
    companyDefaults?.paymentTerms ?? APP_CONFIG.defaultCommercialConditions.paymentTerms
  );
  const [commercialNotes, setCommercialNotes] = useState(companyDefaults?.commercialNotes ?? '');
  const [allowPartial, setAllowPartial] = useState(false);
  const [generatingProp, setGeneratingProp] = useState(false);
  const [generatedProp, setGeneratedProp] = useState<GeneratedProposalInfo | null>(
    initialProposal
  );
  const [parentProposalId, setParentProposalId] = useState<string | null>(
    initialProposal?.id || null
  );
  const [propError, setPropError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);

  // PV (Sales Order) creation & viewer state
  const [createdPv, setCreatedPv] = useState<{
    id: string;
    code: string;
    status?: string;
    publicToken?: string;
    snapshot?: any;
  } | null>(
    initialProposal?.linkedOrderId && initialProposal?.linkedOrderCode
      ? {
          id: initialProposal.linkedOrderId,
          code: initialProposal.linkedOrderCode,
          publicToken: initialProposal.linkedOrderPublicToken || undefined,
        }
      : null
  );
  const [showCreatePvModal, setShowCreatePvModal] = useState(false);
  const [pvBuyerOrderRef, setPvBuyerOrderRef] = useState('');
  const [pvNotes, setPvNotes] = useState('');
  const [creatingPv, setCreatingPv] = useState(false);
  const [updatingPvStatus, setUpdatingPvStatus] = useState(false);
  const [showPvDocumentModal, setShowPvDocumentModal] = useState(false);
  const [pvLinkCopied, setPvLinkCopied] = useState(false);

  // Live deterministic calculation via shared engine
  const result: SimulationResult = useMemo(
    () => calculateSimulation(input, DEFAULT_RULE_BUNDLE),
    [input]
  );

  const pendingItemsCount = result.items.filter((i) => i.status === 'Pendente').length;
  const hasConflicts = result.items.some((i) => i.conflicts.length > 0);
  const [viewMode, setViewMode] = useState<'proposta' | 'editar'>(
    pendingItemsCount > 0 || hasConflicts ? 'editar' : 'proposta'
  );

  // Sync if parent loads another simulation or upload
  useEffect(() => {
    setInput(initialInput);
    setSimulationId(initialSimulationId || initialInput.id);
    setGeneratedProp(initialProposal || null);
    setParentProposalId(initialProposal?.id || null);
    setCreatedPv(
      initialProposal?.linkedOrderId && initialProposal?.linkedOrderCode
        ? {
            id: initialProposal.linkedOrderId,
            code: initialProposal.linkedOrderCode,
            publicToken: initialProposal.linkedOrderPublicToken || undefined,
          }
        : null
    );
    setShowCreatePvModal(false);
    setShowPvDocumentModal(false);
    setPropError(null);
    setConfirmDelete(false);
    const nextRes = calculateSimulation(initialInput, DEFAULT_RULE_BUNDLE);
    const nextPending = nextRes.items.some((i) => i.status === 'Pendente' || i.conflicts.length > 0);
    setViewMode(nextPending ? 'editar' : 'proposta');
  }, [initialInput, initialSimulationId, initialProposal]);

  useEffect(() => {
    if (companyDefaults) {
      setValidityDays(companyDefaults.validityDays ?? 2);
      setDeliveryDays(companyDefaults.deliveryDays ?? 60);
      setPaymentTerms(
        companyDefaults.paymentTerms ?? APP_CONFIG.defaultCommercialConditions.paymentTerms
      );
      setCommercialNotes(companyDefaults.commercialNotes ?? '');
    }
  }, [companyDefaults]);

  const persistSimulation = async (
    nextInput: SimulationInput,
    reason?: string
  ): Promise<string | undefined> => {
    setSaving(true);
    setSaveError(null);
    try {
      const resp = await apiFetch('/api/simulations', {
        method: 'POST',
        body: JSON.stringify({ id: simulationId, input: nextInput, auditReason: reason }),
      });
      setSimulationId(resp.id);
      if (onSavedSimulation) onSavedSimulation(resp.id);
      return resp.id;
    } catch (err: any) {
      setSaveError(err.message || 'Falha ao salvar alterações.');
      return undefined;
    } finally {
      setSaving(false);
    }
  };

  const updateInput = (updater: (prev: SimulationInput) => SimulationInput) => {
    setUndoInput(input);
    const next = updater(input);
    setInput(next);
    setGeneratedProp(null);
  };

  const updateItem = (itemId: string, patch: Partial<SimulationItemInput>) => {
    updateInput((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    }));
  };

  const handleUndo = () => {
    if (!undoInput) return;
    setInput(undoInput);
    setUndoInput(null);
    setGeneratedProp(null);
  };

  const handleAddItem = () => {
    const newItem: SimulationItemInput = {
      id: `item-${crypto.randomUUID().slice(0, 8)}`,
      code: `ITEM-${input.items.length + 1}`,
      description: 'Novo produto',
      ncm: '',
      cfop: input.isInterstate ? '6102' : '5102',
      cst: '00',
      unit: 'UN',
      quantity: 1,
      unitPrice2026: 100,
      priceDecimals: 2,
      icmsEffectiveRate: null,
      pisRate: null,
      cofinsRate: null,
      ipi2026Rate: 0,
      ipi2027Mode: 'manter',
      difalResponsible: 'nao_aplica',
      cbsRate: 11.2,
      ibsRate: 0.1,
      cbsIbsInIcmsBase: true,
      origins: {
        unitPrice2026: 'Informado por você',
        icmsEffectiveRate: 'Não localizado',
        pisRate: 'Não localizado',
        cofinsRate: 'Não localizado',
      },
    };
    updateInput((prev) => ({ ...prev, items: [...prev.items, newItem] }));
  };

  const ensureProposal = async (downloadPdf: boolean): Promise<GeneratedProposalInfo | null> => {
    if (generatedProp) {
      if (downloadPdf) {
        await downloadAuthorizedFile(
          `/api/proposals/${generatedProp.id}/pdf`,
          `${generatedProp.code}-v${generatedProp.version}.pdf`
        );
      }
      return generatedProp;
    }

    setPropError(null);
    setGeneratingProp(true);
    try {
      const persistedId = (await persistSimulation(input, 'Geração de proposta')) || simulationId || input.id;
      const resp = await apiFetch('/api/proposals', {
        method: 'POST',
        body: JSON.stringify({
          simulationId: persistedId,
          parentProposalId: parentProposalId || undefined,
          validityDays,
          deliveryDays,
          paymentTerms,
          commercialNotes,
          allowPartialExcludingPending: allowPartial,
          acknowledgedProvisionalPremises: true,
        }),
      });
      setGeneratedProp(resp);
      setParentProposalId(resp.id);
      if (onProposalCreated) onProposalCreated();
      if (downloadPdf) {
        await downloadAuthorizedFile(
          `/api/proposals/${resp.id}/pdf`,
          `${resp.code}-v${resp.version}.pdf`
        );
      }
      return resp;
    } catch (err: any) {
      setPropError(err.message || 'Erro ao gerar proposta.');
      return null;
    } finally {
      setGeneratingProp(false);
    }
  };

  const handleApplyChangesAndViewProposal = async () => {
    if (pendingItemsCount === 0 || allowPartial) {
      const prop = await ensureProposal(false);
      if (prop) setViewMode('proposta');
    } else {
      await persistSimulation(input, 'Atualização manual de itens');
    }
  };

  const handleOpenPvFlow = async () => {
    if (createdPv) {
      if (!createdPv.snapshot) {
        const orderRes = await apiFetch(`/api/orders/${createdPv.id}`).catch(() => null);
        if (orderRes?.snapshot) {
          setCreatedPv({
            id: createdPv.id,
            code: createdPv.code,
            status: orderRes.status || orderRes.snapshot.status || 'Aguardando',
            publicToken: orderRes.publicToken,
            snapshot: orderRes.snapshot,
          });
        }
      }
      setShowPvDocumentModal(true);
      return;
    }
    setPvBuyerOrderRef('');
    setPvNotes(commercialNotes || '');
    setShowCreatePvModal(true);
  };

  const handleConfirmCreatePv = async (e: React.FormEvent) => {
    e.preventDefault();
    setPropError(null);
    setCreatingPv(true);
    try {
      const prop = await ensureProposal(false);
      if (!prop) return;
      const pvResp = await apiFetch(`/api/proposals/${prop.id}/create-order`, {
        method: 'POST',
        body: JSON.stringify({
          buyerOrderRef: pvBuyerOrderRef,
          deliveryDays,
          paymentTerms,
          notes: pvNotes,
        }),
      });
      setCreatedPv({
        id: pvResp.id,
        code: pvResp.code,
        status: pvResp.status || pvResp.snapshot?.status || 'Aguardando',
        publicToken: pvResp.publicToken,
        snapshot: pvResp.snapshot,
      });
      setShowCreatePvModal(false);
      setShowPvDocumentModal(true);
      if (onProposalCreated) onProposalCreated();
    } catch (err: any) {
      setPropError(err.message || 'Erro ao gerar pedido de venda (PV).');
    } finally {
      setCreatingPv(false);
    }
  };

  const handleUpdatePvStatus = async (nextStatus: PvStatus) => {
    if (!createdPv) return;
    setPropError(null);
    setUpdatingPvStatus(true);
    try {
      const resp = await apiFetch(`/api/orders/${createdPv.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setCreatedPv((prev) =>
        prev
          ? {
              ...prev,
              status: resp.status,
              snapshot: resp.snapshot || { ...prev.snapshot, status: resp.status },
            }
          : prev
      );
      if (onProposalCreated) onProposalCreated();
    } catch (err: any) {
      setPropError(err.message || 'Erro ao atualizar status do PV.');
    } finally {
      setUpdatingPvStatus(false);
    }
  };

  const openShareAccountant = async () => {
    const activeSimId = simulationId || (await persistSimulation(input, 'Link para contador'));
    if (!activeSimId) return;
    setShowShareModal(true);
    setNewShareUrl(null);
    try {
      const list = await apiFetch(`/api/simulations/${activeSimId}/accountant-links`);
      setAccountantLinks(list.links || []);
    } catch {
      // ignore
    }
  };

  const createAccountantLink = async () => {
    const idToUse = simulationId || input.id;
    if (!idToUse) return;
    const resp = await apiFetch(`/api/simulations/${idToUse}/accountant-link`, {
      method: 'POST',
      body: JSON.stringify({ expiresInHours: 72 }),
    });
    setNewShareUrl(`${window.location.origin}${resp.urlPath}`);
    const list = await apiFetch(`/api/simulations/${idToUse}/accountant-links`);
    setAccountantLinks(list.links || []);
  };

  const revokeAccountantLink = async (linkId: string) => {
    await apiFetch(`/api/accountant-links/${linkId}/revoke`, { method: 'POST' });
    const idToUse = simulationId || input.id;
    if (idToUse) {
      const list = await apiFetch(`/api/simulations/${idToUse}/accountant-links`);
      setAccountantLinks(list.links || []);
    }
  };

  // Visible proposal items (excluding confidential & pending)
  const visibleProposalItems = result.items.filter(
    (it) =>
      !it.confidential &&
      (it.status === 'Calculado com parâmetros confirmados' || it.status === 'Simulação com premissas')
  );
  const hiddenConfidentialCount = result.items.filter((it) => it.confidential).length;
  const totalProducts2027 = Number(
    visibleProposalItems.reduce((acc, it) => acc + it.vProd2027, 0).toFixed(2)
  );
  const show2026 = Boolean(input.show2026ComparisonInPdf);
  const difalFcp2026 = Number((result.totals.difalFcp2026 || 0).toFixed(2));
  const difalFcp2027 = Number((result.totals.difalFcp2027 || 0).toFixed(2));

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Compact App Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBackHome && (
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar
            </button>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold text-slate-900">
              {input.buyerName || input.title}
            </h1>
            {generatedProp && (
              <div className="text-xs font-mono text-slate-500">
                {generatedProp.code} · v{generatedProp.version}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={replaceFileInputRef}
            type="file"
            accept=".xml,.pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f || !onReplaceFile) return;
              setReplacingFile(true);
              setSaveError(null);
              try {
                await onReplaceFile(f, simulationId);
              } catch (err: any) {
                setSaveError(err.message || 'Não foi possível substituir o arquivo.');
              } finally {
                setReplacingFile(false);
              }
            }}
          />

          {onReplaceFile && (
            <button
              type="button"
              disabled={replacingFile}
              onClick={() => replaceFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Upload className="h-3.5 w-3.5" />
              {replacingFile ? 'Enviando...' : 'Trocar arquivo'}
            </button>
          )}

          {onDeleteSimulation && simulationId && (
            confirmDelete ? (
              <div className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs">
                <span className="font-medium text-red-900">Excluir?</span>
                <button
                  type="button"
                  onClick={() => void onDeleteSimulation(simulationId)}
                  className="rounded bg-red-700 px-2 py-0.5 font-semibold text-white hover:bg-red-800"
                >
                  Sim
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-slate-700"
                >
                  Não
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Excluir"
                title="Excluir"
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )
          )}

          <div className="flex items-center rounded-lg bg-slate-200/70 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setViewMode('proposta')}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                viewMode === 'proposta'
                  ? 'bg-white font-semibold text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Proposta
            </button>
            <button
              type="button"
              onClick={() => setViewMode('editar')}
              className={`rounded-md px-3 py-1.5 transition-colors ${
                viewMode === 'editar'
                  ? 'bg-white font-semibold text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Editar
            </button>
          </div>

          <button
            type="button"
            onClick={() => void ensureProposal(true)}
            disabled={generatingProp || (pendingItemsCount > 0 && !allowPartial)}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {generatingProp ? 'Gerando PDF...' : 'Baixar PDF'}
          </button>
        </div>
      </div>

      {(saveError || propError) && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900">
          {saveError || propError}
        </div>
      )}

      {/* === MODE 1: PROPOSTA PRONTA (Layout executivo e geração direta de PV) === */}
      {viewMode === 'proposta' && (
        <CommercialDocumentSheet
          docType="PROPOSTA"
          code={generatedProp?.code}
          version={generatedProp?.version}
          statusLabel={result.overallStatus}
          ruleVersion={input.ruleVersion}
          baseDate={result.baseDate}
          seller={{
            name: companyDefaults?.name || 'Sua empresa',
            cnpj: input.sellerCnpj || companyDefaults?.cnpj || '',
            uf: input.sellerUf || companyDefaults?.uf || '',
            logoDataUrl: companyDefaults?.logoDataUrl || '',
          }}
          buyer={{
            name: input.buyerName || 'Cliente a confirmar',
            cnpj: input.buyerCnpj || '',
            uf: input.buyerUf || '',
            municipio: input.buyerMunicipio || '',
          }}
          conditions={{
            validityDays,
            deliveryDays,
            paymentTerms,
            notes: commercialNotes,
          }}
          items={visibleProposalItems.map((it) => {
            const unitPrice = it.manualOverrideUnitPrice2027 ?? it.recommendedUnitPrice2027;
            const itemTotal =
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
            const difalFcp = Number(((it.difal2027 || 0) + (it.fcp2027 || 0)).toFixed(2));
            return {
              code: it.code,
              description: it.description,
              ncm: it.ncm,
              unit: it.unit,
              quantity: it.quantity,
              unitPrice2027: unitPrice,
              total2027: itemTotal,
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
                difalFcp,
              },
            };
          })}
          total2027={result.totals.total2027}
          total2026={result.buyerCredits.totalPurchase2026}
          show2026Comparison={show2026}
          taxesSummary={{
            totalProducts2026: show2026 ? result.totals.vProd2026 : null,
            totalProducts2027,
            totalPurchase2026: show2026 ? result.buyerCredits.totalPurchase2026 : null,
            totalPurchase2027: result.totals.total2027,
            taxes2026: show2026
              ? {
                  icms: result.buyerCredits.taxes2026.icms ?? 0,
                  ipi: result.buyerCredits.taxes2026.ipi ?? 0,
                  difalFcp: difalFcp2026,
                }
              : null,
            taxes2027: {
              icms: result.buyerCredits.taxes2027.icms,
              cbs: result.buyerCredits.taxes2027.cbs,
              ibs: result.buyerCredits.taxes2027.ibs,
              ipi: result.buyerCredits.taxes2027.ipi,
              difalFcp: difalFcp2027,
            },
          }}
          statusInfoLine={result.subtotalLabel}
          hiddenItemsNotice={
            hiddenConfidentialCount > 0
              ? `${hiddenConfidentialCount} item(ns) ocultado(s) desta proposta.`
              : null
          }
          pendingAlert={
            pendingItemsCount > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-xs text-amber-950">
                <span>
                  Há {pendingItemsCount} item(ns) com informações pendentes fora desta prévia.
                </span>
                <button
                  type="button"
                  onClick={() => setViewMode('editar')}
                  className="font-semibold underline"
                >
                  Completar em Editar
                </button>
              </div>
            ) : undefined
          }
          actionsBar={
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-6 py-4 sm:px-8">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void ensureProposal(true)}
                  disabled={generatingProp || (pendingItemsCount > 0 && !allowPartial)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {generatingProp ? 'Gerando...' : 'Baixar PDF'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleOpenPvFlow()}
                  disabled={generatingProp || creatingPv || (pendingItemsCount > 0 && !allowPartial)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  <ShoppingCart className="h-3.5 w-3.5" />
                  {createdPv ? `Abrir PV (${createdPv.code})` : 'Gerar PV'}
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    const p = await ensureProposal(false);
                    if (p) {
                      await downloadAuthorizedFile(
                        `/api/proposals/${p.id}/memory-pdf`,
                        `memoria-${p.code}-v${p.version}.pdf`
                      );
                    }
                  }}
                  disabled={generatingProp || (pendingItemsCount > 0 && !allowPartial)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Memória PDF
                </button>

                {simulationId && (
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthorizedFile(
                        `/api/simulations/${simulationId}/excel`,
                        `proposta-2027-${simulationId}.xlsx`
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
                    Excel
                  </button>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    const p = await ensureProposal(false);
                    if (p) {
                      const url = `${window.location.origin}/proposta/${p.publicToken}`;
                      navigator.clipboard?.writeText(url);
                      setLinkCopied(true);
                      setTimeout(() => setLinkCopied(false), 2000);
                    }
                  }}
                  disabled={generatingProp || (pendingItemsCount > 0 && !allowPartial)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {linkCopied ? <Check className="h-3.5 w-3.5 text-teal-700" /> : <Link2 className="h-3.5 w-3.5" />}
                  {linkCopied ? 'Link copiado' : 'Copiar link'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const text =
                      `Proposta ${generatedProp ? `${generatedProp.code} v${generatedProp.version}` : '2027'}\n` +
                      `Cliente: ${input.buyerName || 'A confirmar'}${input.buyerUf ? ` (${input.buyerUf})` : ''}\n` +
                      `Total a partir de 01/01/2027: ${formatBRL(result.totals.total2027)}\n` +
                      `ICMS ${formatBRL(result.buyerCredits.taxes2027.icms)} · CBS ${formatBRL(result.buyerCredits.taxes2027.cbs)} · IBS ${formatBRL(result.buyerCredits.taxes2027.ibs)} · IPI ${formatBRL(result.buyerCredits.taxes2027.ipi)}`;
                    navigator.clipboard?.writeText(text);
                    setSummaryCopied(true);
                    setTimeout(() => setSummaryCopied(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {summaryCopied ? <Check className="h-3.5 w-3.5 text-teal-700" /> : <Copy className="h-3.5 w-3.5" />}
                  {summaryCopied ? 'Copiado' : 'Resumo'}
                </button>
              </div>

              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode('editar')}
                  className="font-medium text-slate-600 hover:text-slate-900"
                >
                  Editar itens ou condições
                </button>
                <button
                  type="button"
                  onClick={onGoToProposals}
                  className="font-medium text-teal-800 hover:underline"
                >
                  Histórico
                </button>
              </div>
            </div>
          }
        />
      )}

      {/* Modal: Create new PV document from this Proposal */}
      {showCreatePvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-teal-800">Novo documento</div>
                <h3 className="text-base font-bold text-slate-950">
                  Gerar Pedido de Venda (PV)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreatePvModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Será emitido um novo Pedido de Venda vinculado a esta proposta, com todos os itens e impostos calculados para 01/01/2027.
            </p>
            <form onSubmit={handleConfirmCreatePv} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Pedido / OC do cliente (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: OC-4501"
                  value={pvBuyerOrderRef}
                  onChange={(e) => setPvBuyerOrderRef(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Observações do PV (opcional)
                </label>
                <textarea
                  rows={2}
                  value={pvNotes}
                  onChange={(e) => setPvNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePvModal(false)}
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
                  {creatingPv ? 'Gerando PV...' : 'Emitir Pedido de Venda'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: View newly created PV document */}
      {showPvDocumentModal && createdPv?.snapshot && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-4 sm:p-6">
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span>
                  Documento gerado: <strong className="font-mono text-slate-950">{createdPv.code}</strong>
                </span>
                <div className="flex flex-wrap items-center gap-1 border-l border-slate-200 pl-2">
                  {PV_STATUS_OPTIONS.map((st) => {
                    const current = createdPv.status || createdPv.snapshot?.status || 'Aguardando';
                    const active = current === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={updatingPvStatus || active}
                        onClick={() => void handleUpdatePvStatus(st)}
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
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthorizedFile(`/api/orders/${createdPv.id}/pdf`, `${createdPv.code}.pdf`)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar PDF do PV
                </button>
                {createdPv.publicToken && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`${window.location.origin}/pv/${createdPv.publicToken}`);
                      setPvLinkCopied(true);
                      setTimeout(() => setPvLinkCopied(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {pvLinkCopied ? <Check className="h-3.5 w-3.5 text-teal-700" /> : <Link2 className="h-3.5 w-3.5" />}
                    {pvLinkCopied ? 'Link do PV copiado' : 'Copiar link do PV'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onGoToProposals}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Ver todos os PVs
                </button>
                <button
                  type="button"
                  onClick={() => setShowPvDocumentModal(false)}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <CommercialDocumentSheet
              docType="PV"
              code={createdPv.snapshot.code}
              statusLabel={createdPv.status || createdPv.snapshot.status || 'Aguardando'}
              issuedAt={createdPv.snapshot.issuedAt}
              ruleVersion={createdPv.snapshot.ruleVersion}
              baseDate={createdPv.snapshot.baseDate}
              originProposal={{
                code: createdPv.snapshot.proposalCode,
                version: createdPv.snapshot.proposalVersion,
              }}
              buyerOrderRef={createdPv.snapshot.buyerOrderRef}
              seller={{
                ...createdPv.snapshot.seller,
                logoDataUrl: createdPv.snapshot.seller?.logoDataUrl || companyDefaults?.logoDataUrl || '',
              }}
              buyer={createdPv.snapshot.buyer}
              conditions={{
                deliveryDays: createdPv.snapshot.commercialConditions.deliveryDays,
                paymentTerms: createdPv.snapshot.commercialConditions.paymentTerms,
                notes: createdPv.snapshot.commercialConditions.notes,
              }}
              items={createdPv.snapshot.items}
              total2027={createdPv.snapshot.total2027}
              total2026={createdPv.snapshot.taxesSummary?.totalPurchase2026}
              show2026Comparison={Boolean(createdPv.snapshot.show2026ComparisonInPdf)}
              taxesSummary={createdPv.snapshot.taxesSummary}
              premisesSummary={createdPv.snapshot.premisesSummary}
              footerText={`Identificador PV: ${createdPv.snapshot.code} (${createdPv.snapshot.orderId}) · Origem: ${createdPv.snapshot.proposalCode}-v${createdPv.snapshot.proposalVersion} — ${createdPv.snapshot.notices?.pdfFooter || ''}`}
            />
          </div>
        </div>
      )}

      {/* === MODE 2: EDITAR (Somente quando o usuário clica em Editar ou há campos pendentes) === */}
      {viewMode === 'editar' && (
        <div className="space-y-4">
          {importBanner && importBanner.warnings?.length > 0 && pendingItemsCount > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
              {importBanner.warnings[0]}
            </div>
          )}

          {input.sellerRegime === 'Simples Nacional' && (
            <NoticeBanner
              id="AV-15"
              vars={{
                particularidade: 'empresas do Simples Nacional',
                instrução:
                  'Esta versão atende apenas Lucro Real e Lucro Presumido. Consulte sua contabilidade.',
              }}
              tone="warning"
            />
          )}

          {/* Client / Destination */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Cliente</label>
                <input
                  type="text"
                  value={input.buyerName || ''}
                  onChange={(e) => updateInput((p) => ({ ...p, buyerName: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">UF de destino</label>
                <select
                  value={input.buyerUf || ''}
                  onChange={(e) => {
                    updateInput((p) => {
                      const buyerUf = e.target.value;
                      return {
                        ...p,
                        buyerUf,
                        isInterstate: Boolean(p.sellerUf && buyerUf && p.sellerUf !== buyerUf),
                      };
                    });
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="">Selecionar UF</option>
                  {UFS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowOptionalBuyer(!showOptionalBuyer)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                {showOptionalBuyer ? 'Ocultar dados opcionais' : 'Dados opcionais (município, regime)'}
              </button>
              {showOptionalBuyer && (
                <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Município</label>
                    <input
                      type="text"
                      value={input.buyerMunicipio || ''}
                      onChange={(e) =>
                        updateInput((p) => ({ ...p, buyerMunicipio: e.target.value }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Regime</label>
                    <select
                      value={input.buyerRegime}
                      onChange={(e) =>
                        updateInput((p) => ({ ...p, buyerRegime: e.target.value as BuyerRegime }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="Não sei">Não informar</option>
                      <option value="Lucro Real">Lucro Real</option>
                      <option value="Lucro Presumido">Lucro Presumido</option>
                      <option value="Simples Nacional">Simples Nacional</option>
                      <option value="Consumidor Final">Consumidor Final</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Finalidade</label>
                    <select
                      value={input.purchasePurpose}
                      onChange={(e) =>
                        updateInput((p) => ({
                          ...p,
                          purchasePurpose: e.target.value as PurchasePurpose,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="Não sei">Não informar</option>
                      <option value="Revenda">Revenda</option>
                      <option value="Insumo">Insumo industrial</option>
                      <option value="Ativo imobilizado">Ativo imobilizado</option>
                      <option value="Uso e consumo">Uso e consumo</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Items Editor */}
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Itens ({input.items.length})</h2>
            <div className="flex items-center gap-2">
              {undoInput && (
                <button
                  type="button"
                  onClick={handleUndo}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  Desfazer
                </button>
              )}
              {pendingItemsCount > 0 && (
                <button
                  type="button"
                  onClick={openShareAccountant}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Enviar ao contador
                </button>
              )}
              <button
                type="button"
                onClick={handleAddItem}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar item
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {input.items.map((item, idx) => {
              const resItem = result.items[idx];
              const isMissing = resItem?.status === 'Pendente';

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border bg-white p-4 ${
                    isMissing ? 'border-amber-300' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-2.5">
                    <div className="min-w-0 flex-1 flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-400">{item.code}</span>
                      <input
                        type="text"
                        value={item.description}
                        onChange={(e) => updateItem(item.id, { description: e.target.value })}
                        className="min-w-[180px] flex-1 border-0 p-0 text-sm font-semibold text-slate-900 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-3 shrink-0 tabular-nums">
                      <span className="text-xs font-semibold text-slate-900">
                        {isMissing
                          ? 'Pendente'
                          : formatBRL(resItem?.recommendedUnitPrice2027 || 0, item.priceDecimals)}
                      </span>
                      {input.items.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateInput((p) => ({
                              ...p,
                              items: p.items.filter((x) => x.id !== item.id),
                            }))
                          }
                          aria-label="Remover item"
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Conflicts */}
                  {item.conflicts && item.conflicts.length > 0 && (
                    <div className="mt-3 space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-950">
                      <p className="font-semibold">Conflito detectado — escolha o valor correto:</p>
                      {item.conflicts.map((c, cIdx) => (
                        <div key={cIdx} className="flex flex-wrap items-center justify-between gap-2">
                          <span>{c.description}</span>
                          <div className="flex flex-wrap gap-1.5">
                            {c.values.map((v, vIdx) => (
                              <button
                                key={vIdx}
                                type="button"
                                onClick={() => {
                                  const numVal = Number(v.value);
                                  const nextConflicts = item.conflicts?.filter((_, i) => i !== cIdx);
                                  if (c.field === 'unitPrice2026') {
                                    updateItem(item.id, {
                                      unitPrice2026: numVal,
                                      conflicts: nextConflicts,
                                      origins: { ...item.origins, unitPrice2026: 'Informado por você' },
                                    });
                                  } else if (c.field === 'icmsEffectiveRate') {
                                    updateItem(item.id, {
                                      icmsEffectiveRate: numVal,
                                      conflicts: nextConflicts,
                                      origins: {
                                        ...item.origins,
                                        icmsEffectiveRate: 'Informado por você',
                                      },
                                    });
                                  } else {
                                    updateItem(item.id, { conflicts: nextConflicts });
                                  }
                                }}
                                className="rounded border border-red-300 bg-white px-2 py-1 font-medium text-red-900 hover:bg-red-100"
                              >
                                Usar {v.source}: {v.value}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Preço base 2026
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={item.unitPrice2026}
                        onChange={(e) =>
                          updateItem(item.id, {
                            unitPrice2026: Number(e.target.value),
                            origins: { ...item.origins, unitPrice2026: 'Informado por você' },
                          })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Quantidade ({item.unit})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={item.quantity}
                        onChange={(e) =>
                          updateItem(item.id, { quantity: Number(e.target.value) || 1 })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        ICMS (%)
                      </label>
                      <input
                        type="number"
                        step="0.0001"
                        placeholder="Obrigatório"
                        value={
                          item.icmsEffectiveRate !== null && item.icmsEffectiveRate !== undefined
                            ? item.icmsEffectiveRate
                            : resItem?.icmsEffectiveRate ?? ''
                        }
                        onChange={(e) => {
                          const v = e.target.value === '' ? null : Number(e.target.value);
                          updateItem(item.id, {
                            icmsEffectiveRate: v,
                            origins: { ...item.origins, icmsEffectiveRate: 'Informado por você' },
                          });
                        }}
                        className={`mt-1 w-full rounded-lg border px-2.5 py-1.5 text-sm tabular-nums ${
                          item.icmsEffectiveRate === null && resItem?.icmsEffectiveRate === null
                            ? 'border-amber-400 bg-amber-50'
                            : 'border-slate-300'
                        }`}
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        IPI 2026 (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={item.ipi2026Rate ?? 0}
                        onChange={(e) =>
                          updateItem(item.id, {
                            ipi2026Rate: Number(e.target.value),
                            origins: { ...item.origins, ipi2026Rate: 'Informado por você' },
                          })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        IPI 2027
                      </label>
                      <select
                        value={item.ipi2027Mode}
                        onChange={(e) =>
                          updateItem(item.id, { ipi2027Mode: e.target.value as Ipi2027Mode })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="manter">Manter</option>
                        <option value="zero">Zerar (0%)</option>
                        <option value="manual">Manual</option>
                      </select>
                      {item.ipi2027Mode === 'manual' && (
                        <input
                          type="number"
                          step="0.01"
                          placeholder="% IPI 2027"
                          value={item.ipi2027ManualRate ?? ''}
                          onChange={(e) =>
                            updateItem(item.id, {
                              ipi2027ManualRate:
                                e.target.value === '' ? null : Number(e.target.value),
                            })
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs tabular-nums"
                        />
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-400">
                    <span>NCM {item.ncm || '—'}</span>
                    <label className="inline-flex items-center gap-1.5 text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(item.confidential)}
                        onChange={(e) => updateItem(item.id, { confidential: e.target.checked })}
                      />
                      Ocultar item na proposta
                    </label>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Conditions + Update Proposal Footer */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            {pendingItemsCount > 0 && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <input
                  type="checkbox"
                  checked={allowPartial}
                  onChange={(e) => setAllowPartial(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Gerar proposta somente com os itens válidos ({result.calculatedItemCount} de{' '}
                  {result.totalItemCount}).
                </span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
                <button
                  type="button"
                  onClick={() => setShowCommercialTerms(!showCommercialTerms)}
                  className="font-medium text-slate-700 underline"
                >
                  {showCommercialTerms ? 'Ocultar condições' : 'Condições comerciais'}
                </button>
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(input.show2026ComparisonInPdf)}
                    onChange={(e) =>
                      updateInput((p) => ({
                        ...p,
                        show2026ComparisonInPdf: e.target.checked,
                      }))
                    }
                  />
                  Mostrar comparativo 2026
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={input.items[0]?.cbsIbsInIcmsBase ?? true}
                    onChange={(e) => {
                      const val = e.target.checked;
                      updateInput((p) => ({
                        ...p,
                        items: p.items.map((x) => ({
                          ...x,
                          cbsIbsInIcmsBase: val,
                          origins: { ...x.origins, cbsIbsInIcmsBase: 'Informado por você' },
                        })),
                      }));
                    }}
                  />
                  CBS/IBS na base do ICMS
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleApplyChangesAndViewProposal()}
                  disabled={saving || generatingProp || (pendingItemsCount > 0 && !allowPartial)}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {generatingProp || saving ? 'Atualizando...' : 'Ver nova proposta'}
                </button>
              </div>
            </div>

            {showCommercialTerms && (
              <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Validade (dias)</label>
                  <input
                    type="number"
                    min={1}
                    value={validityDays}
                    onChange={(e) => {
                      setValidityDays(Number(e.target.value) || 2);
                      setGeneratedProp(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Entrega (dias)</label>
                  <input
                    type="number"
                    min={0}
                    value={deliveryDays}
                    onChange={(e) => {
                      setDeliveryDays(Number(e.target.value) || 60);
                      setGeneratedProp(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600">Pagamento</label>
                  <input
                    type="text"
                    value={paymentTerms}
                    onChange={(e) => {
                      setPaymentTerms(e.target.value);
                      setGeneratedProp(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-slate-600">Observações</label>
                  <textarea
                    rows={2}
                    value={commercialNotes}
                    onChange={(e) => {
                      setCommercialNotes(e.target.value);
                      setGeneratedProp(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Accountant Share Modal */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-semibold text-slate-900">
                Compartilhar pendências com contador
              </h3>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                Fechar
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-600 leading-relaxed">
              O link privado dá acesso restrito apenas aos campos pendentes desta operação e expira em 72 horas.
            </p>
            <div className="mt-4">
              <button
                type="button"
                onClick={createAccountantLink}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Gerar link privado (72h)
              </button>
            </div>

            {newShareUrl && (
              <div className="mt-3 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs">
                <div className="font-semibold text-teal-900">Link gerado:</div>
                <div className="mt-1 break-all font-mono text-slate-800">{newShareUrl}</div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(newShareUrl);
                    setShareCopied(true);
                    setTimeout(() => setShareCopied(false), 2000);
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-teal-300 bg-white px-2.5 py-1 font-medium text-teal-900"
                >
                  <Copy className="h-3 w-3" />
                  {shareCopied ? 'Copiado!' : 'Copiar link'}
                </button>
              </div>
            )}

            {accountantLinks.length > 0 && (
              <div className="mt-4 border-t border-slate-200 pt-3">
                <ul className="max-h-40 space-y-2 overflow-y-auto text-xs">
                  {accountantLinks.map((lnk) => (
                    <li
                      key={lnk.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2"
                    >
                      <div>
                        <div className="font-mono text-[11px] text-slate-700">
                          ...{lnk.token.slice(-10)}
                        </div>
                        <div className="text-slate-500">
                          {lnk.revoked_at
                            ? 'Revogado'
                            : lnk.completed_at
                              ? `Concluído por ${lnk.completed_by_name}`
                              : `Expira em ${lnk.expires_at.slice(0, 10)}`}
                        </div>
                      </div>
                      {!lnk.revoked_at && (
                        <button
                          type="button"
                          onClick={() => revokeAccountantLink(lnk.id)}
                          className="rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                        >
                          Revogar
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
