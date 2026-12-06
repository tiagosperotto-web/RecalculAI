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
  Trash2,
  Undo2,
  Upload,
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
import { NoticeBanner } from './NoticeBanner';

export interface GeneratedProposalInfo {
  id: string;
  code: string;
  version: number;
  publicToken: string;
  publicPayload?: any;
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

      {/* === MODE 1: PROPOSTA PRONTA (Direto ao ponto) === */}
      {viewMode === 'proposta' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          {/* Proposal Header Summary */}
          <div className="flex flex-wrap items-start justify-between gap-6 border-b border-slate-200 px-6 py-5">
            <div className="space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Proposta comercial · a partir de 01/01/2027
              </div>
              <h2 className="text-xl font-bold text-slate-900">
                {input.buyerName || 'Cliente a confirmar'}
              </h2>
              <div className="text-xs text-slate-500">
                {input.buyerCnpj ? `${input.buyerCnpj} · ` : ''}
                {input.buyerUf ? `Destino: ${input.buyerUf} · ` : ''}
                Validade {validityDays}d · Entrega {deliveryDays}d · {paymentTerms}
              </div>
            </div>

            <div className="text-right tabular-nums">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Total da proposta
              </div>
              <div className="text-3xl font-bold tracking-tight text-slate-900">
                {formatBRL(result.totals.total2027)}
              </div>
              {show2026 && (
                <div className="mt-0.5 text-xs text-slate-500">
                  2026: {formatBRL(result.totals.total2026)}
                </div>
              )}
            </div>
          </div>

          {pendingItemsCount > 0 && (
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
          )}

          {/* Proposal Items Table (mirroring clean PDF format) */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-600">
                  <th className="px-6 py-3">Mercadoria / Impostos</th>
                  <th className="px-3 py-3 text-right">Qtd</th>
                  <th className="px-3 py-3 text-right">Unit. 2027</th>
                  <th className="px-6 py-3 text-right">Total 2027</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {visibleProposalItems.map((it) => {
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
                  const taxParts = [
                    it.ncm ? `NCM ${it.ncm}` : null,
                    `ICMS (${formatPct(it.icmsEffectiveRate)}): ${formatBRL(it.icms2027)}`,
                    `CBS (${formatPct(it.cbsRate)}): ${formatBRL(it.cbs2027)}`,
                    `IBS (${formatPct(it.ibsRate)}): ${formatBRL(it.ibs2027)}`,
                    `IPI (${formatPct(it.ipi2027Rate)}): ${formatBRL(it.ipi2027)}`,
                    difalFcp > 0 ? `DIFAL/FCP: ${formatBRL(difalFcp)}` : null,
                  ].filter(Boolean);

                  return (
                    <tr key={it.id} className="hover:bg-slate-50/50">
                      <td className="px-6 py-3.5">
                        <div className="font-semibold text-slate-900">
                          {it.code ? (
                            <span className="mr-2 font-mono text-xs font-normal text-slate-400">
                              {it.code}
                            </span>
                          ) : null}
                          {it.description}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {taxParts.join(' · ')}
                        </div>
                      </td>
                      <td className="px-3 py-3.5 text-right text-slate-700 whitespace-nowrap">
                        {it.quantity} {it.unit}
                      </td>
                      <td className="px-3 py-3.5 text-right font-medium text-slate-900 whitespace-nowrap">
                        {formatBRL(unitPrice, it.priceDecimals)}
                      </td>
                      <td className="px-6 py-3.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                        {formatBRL(itemTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {hiddenConfidentialCount > 0 && (
            <div className="border-t border-slate-100 px-6 py-2 text-xs text-slate-400">
              {hiddenConfidentialCount} item(ns) ocultado(s) desta proposta.
            </div>
          )}

          {/* Impostos da operação Summary Table */}
          <div className="border-t border-slate-200 bg-slate-50/60 px-6 py-5">
            <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Impostos da operação
            </div>
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <table className="w-full border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-600">
                    <th className="px-4 py-2">Componente</th>
                    {show2026 && <th className="px-4 py-2 text-right">Cenário de 2026</th>}
                    <th className="px-4 py-2 text-right">A partir de 01/01/2027</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="px-4 py-2 text-slate-700">Total dos produtos</td>
                    {show2026 && (
                      <td className="px-4 py-2 text-right text-slate-600">
                        {formatBRL(result.totals.vProd2026)}
                      </td>
                    )}
                    <td className="px-4 py-2 text-right font-medium text-slate-900">
                      {formatBRL(totalProducts2027)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2 text-slate-700">ICMS</td>
                    {show2026 && (
                      <td className="px-4 py-2 text-right text-slate-600">
                        {formatBRL(result.buyerCredits.taxes2026.icms)}
                      </td>
                    )}
                    <td className="px-4 py-2 text-right text-slate-800">
                      {formatBRL(result.buyerCredits.taxes2027.icms)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2 text-slate-700">CBS</td>
                    {show2026 && <td className="px-4 py-2 text-right text-slate-400">—</td>}
                    <td className="px-4 py-2 text-right text-slate-800">
                      {formatBRL(result.buyerCredits.taxes2027.cbs)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2 text-slate-700">IBS</td>
                    {show2026 && <td className="px-4 py-2 text-right text-slate-400">—</td>}
                    <td className="px-4 py-2 text-right text-slate-800">
                      {formatBRL(result.buyerCredits.taxes2027.ibs)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2 text-slate-700">IPI</td>
                    {show2026 && (
                      <td className="px-4 py-2 text-right text-slate-600">
                        {formatBRL(result.buyerCredits.taxes2026.ipi)}
                      </td>
                    )}
                    <td className="px-4 py-2 text-right text-slate-800">
                      {formatBRL(result.buyerCredits.taxes2027.ipi)}
                    </td>
                  </tr>
                  {(difalFcp2027 > 0 || (show2026 && difalFcp2026 > 0)) && (
                    <tr>
                      <td className="px-4 py-2 text-slate-700">DIFAL / FCP</td>
                      {show2026 && (
                        <td className="px-4 py-2 text-right text-slate-600">
                          {difalFcp2026 > 0 ? formatBRL(difalFcp2026) : '—'}
                        </td>
                      )}
                      <td className="px-4 py-2 text-right text-slate-800">
                        {difalFcp2027 > 0 ? formatBRL(difalFcp2027) : '—'}
                      </td>
                    </tr>
                  )}
                  <tr className="bg-slate-50 font-semibold text-slate-900">
                    <td className="px-4 py-2.5">Total da proposta</td>
                    {show2026 && (
                      <td className="px-4 py-2.5 text-right">
                        {formatBRL(result.buyerCredits.totalPurchase2026)}
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-right text-sm">
                      {formatBRL(result.totals.total2027)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Bottom Clean Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-6 py-4">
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
