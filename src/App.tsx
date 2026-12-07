import {
  ArrowRight,
  Download,
  FileText,
  Loader2,
  LogOut,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { APP_CONFIG } from './shared/config';
import { DEFAULT_RULE_VERSION } from './shared/defaultRules';
import { formatBRL } from './shared/taxEngine';
import { SimulationInput } from './shared/types';
import { apiFetch, downloadAuthorizedFile, setAuthToken } from './client/api';
import { CompanySettingsView } from './client/components/CompanySettingsView';
import { FiscalAdminPortal } from './client/components/FiscalAdminPortal';
import { LegalAndSupportView } from './client/components/LegalAndSupportView';
import { NoticeBanner } from './client/components/NoticeBanner';
import { ProposalsView } from './client/components/ProposalsView';
import {
  PublicAccountantView,
  PublicProposalView,
  PublicSalesOrderView,
} from './client/components/PublicViews';
import { GeneratedProposalInfo, SimulationWorkspace } from './client/components/SimulationWorkspace';

type PageId =
  | 'inicio'
  | 'simulacao'
  | 'simulacoes'
  | 'propostas'
  | 'metodologia'
  | 'termos'
  | 'privacidade'
  | 'suporte'
  | 'configuracoes'
  | 'admin';

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  if (pathname.startsWith('/proposta/')) {
    const tok = pathname.replace('/proposta/', '').split('/')[0];
    return <PublicProposalView token={tok} />;
  }
  if (pathname.startsWith('/pv/')) {
    const tok = pathname.replace('/pv/', '').split('/')[0];
    return <PublicSalesOrderView token={tok} />;
  }
  if (pathname.startsWith('/contador/')) {
    const tok = pathname.replace('/contador/', '').split('/')[0];
    return <PublicAccountantView token={tok} />;
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [me, setMe] = useState<any>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regForm, setRegForm] = useState({
    companyName: '',
    companyCnpj: '',
    companyUf: 'SP',
    defaultRegime: 'Lucro Presumido',
    name: '',
    email: '',
    password: '',
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // Terms acceptance gate
  const [termsChecked, setTermsChecked] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);

  // Navigation & Workspace
  const [page, setPage] = useState<PageId>('inicio');
  const [simulations, setSimulations] = useState<any[]>([]);
  const [proposals, setProposals] = useState<any[]>([]);
  const [activeSimInput, setActiveSimInput] = useState<SimulationInput | null>(null);
  const [activeSimId, setActiveSimId] = useState<string | undefined>(undefined);
  const [activeProposal, setActiveProposal] = useState<GeneratedProposalInfo | null>(null);
  const [importBanner, setImportBanner] = useState<any>(null);

  // Upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNeedsReload, setUploadNeedsReload] = useState(false);
  const [uploadWarnings, setUploadWarnings] = useState<string[]>([]);

  const [dismissedBanners, setDismissedBanners] = useState<string[]>([]);
  const [confirmDeleteSimId, setConfirmDeleteSimId] = useState<string | null>(null);
  const [deletingSimId, setDeletingSimId] = useState<string | null>(null);

  const refreshLists = async () => {
    const [simResp, propResp] = await Promise.all([
      apiFetch('/api/simulations'),
      apiFetch('/api/proposals').catch(() => ({ proposals: [] })),
    ]);
    setSimulations(simResp.simulations || []);
    setProposals(propResp.proposals || []);
  };

  const refreshMeAndData = async () => {
    const meResp = await apiFetch('/api/auth/me');
    setMe(meResp);
    if (meResp.user.role === 'platform_fiscal_admin') {
      setPage('admin');
    } else {
      await refreshLists();
    }
  };

  const handleLogin = async (email: string, password: string) => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const resp = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(resp.token);
      await refreshMeAndData();
    } catch (err: any) {
      setAuthError(err.message || 'Falha ao entrar.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const resp = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(regForm),
      });
      setAuthToken(resp.token);
      await refreshMeAndData();
    } catch (err: any) {
      setAuthError(err.message || 'Erro ao criar conta.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setMe(null);
    setActiveSimInput(null);
    setActiveSimId(undefined);
    setActiveProposal(null);
    setSimulations([]);
    setProposals([]);
    setPage('inicio');
  };

  const handleAcceptTerms = async () => {
    if (!termsChecked) {
      setTermsError('Marque a caixa confirmando que leu os Termos de Uso.');
      return;
    }
    setTermsError(null);
    await apiFetch('/api/auth/accept-terms', { method: 'POST' });
    setTermsChecked(false);
    await refreshMeAndData();
  };

  const tryAutoCreateProposal = async (
    simulationId: string,
    result: any
  ): Promise<GeneratedProposalInfo | null> => {
    const hasPending = Boolean(result?.items?.some((i: any) => i.status === 'Pendente'));
    const hasCalculated = (result?.calculatedItemCount || 0) > 0;
    if (!hasCalculated || hasPending || me?.rulesSuspended) {
      return null;
    }
    try {
      const propResp = await apiFetch('/api/proposals', {
        method: 'POST',
        body: JSON.stringify({
          simulationId,
          validityDays: me?.company?.validityDays ?? 2,
          deliveryDays: me?.company?.deliveryDays ?? 60,
          paymentTerms:
            me?.company?.paymentTerms ?? APP_CONFIG.defaultCommercialConditions.paymentTerms,
          commercialNotes: me?.company?.commercialNotes ?? '',
          allowPartialExcludingPending: false,
          acknowledgedProvisionalPremises: true,
        }),
      });
      return propResp;
    } catch {
      return null;
    }
  };

  const compressImageIfNeeded = async (file: File): Promise<File> => {
    if (!file.type.startsWith('image/') || file.size <= 600_000) {
      return file;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const maxEdge = 2200;
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(bitmap, 0, 0, w, h);
      const blob: Blob | null = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.86)
      );
      if (!blob || blob.size >= file.size) return file;
      const baseName = file.name.replace(/\.[^.]+$/, '');
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
    } catch {
      return file;
    }
  };

  const bytesToBase64 = (bytes: Uint8Array): string => {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };

  const uploadWithRecovery = async (rawFile: File, _useJsonFallback = false) => {
    const file = await compressImageIfNeeded(rawFile);
    const buffer = new Uint8Array(await file.arrayBuffer());
    const mimeType = file.type || 'application/octet-stream';
    const chunkByteSize = 350 * 1024;

    if (buffer.length <= chunkByteSize) {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 45000);
      try {
        return await apiFetch('/api/documents/upload', {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            mimeType,
            contentBase64: bytesToBase64(buffer),
          }),
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeoutId);
      }
    }

    const uploadId = `up-${crypto.randomUUID().slice(0, 12)}`;
    const totalChunks = Math.ceil(buffer.length / chunkByteSize);
    for (let i = 0; i < totalChunks; i++) {
      const slice = buffer.subarray(i * chunkByteSize, (i + 1) * chunkByteSize);
      await apiFetch('/api/documents/upload-chunk', {
        method: 'POST',
        body: JSON.stringify({
          uploadId,
          index: i,
          totalChunks,
          dataBase64: bytesToBase64(slice),
        }),
      });
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);
    try {
      return await apiFetch('/api/documents/upload-commit', {
        method: 'POST',
        body: JSON.stringify({
          uploadId,
          filename: file.name,
          mimeType,
        }),
        signal: controller.signal,
      });
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const handleFileUpload = async (file: File) => {
    setUploading(true);
    setUploadError(null);
    setUploadNeedsReload(false);
    setUploadWarnings([]);
    const previousIds = new Set(simulations.map((s) => s.id));
    try {
      let resp: any;
      try {
        resp = await uploadWithRecovery(file, false);
      } catch (firstErr: any) {
        const isTransient =
          firstErr?.isTimeout ||
          (firstErr?.isHtmlResponse && !firstErr?.isProxySessionExpired) ||
          firstErr?.status === 502 ||
          firstErr?.status === 503 ||
          firstErr?.status === 504;

        if (!isTransient) {
          throw firstErr;
        }

        // First check if the server actually completed saving the upload before the gateway hiccup
        try {
          const simResp = await apiFetch('/api/simulations');
          const updatedList = simResp.simulations || [];
          setSimulations(updatedList);
          const newlyCreated = updatedList.find((s: any) => !previousIds.has(s.id));
          if (newlyCreated) {
            const simDetail = await apiFetch(`/api/simulations/${newlyCreated.id}`);
            const autoProposal = await tryAutoCreateProposal(newlyCreated.id, simDetail.result);
            setActiveSimInput(simDetail.input);
            setActiveSimId(newlyCreated.id);
            setActiveProposal(autoProposal);
            setImportBanner(null);
            setPage('simulacao');
            void refreshLists().catch(() => {});
            return;
          }
        } catch {
          // ignore list lookup failure
        }

        // Retry once via JSON base64 in case the reverse proxy rejected multipart/form-data
        if (!firstErr?.isTimeout) {
          resp = await uploadWithRecovery(file, true);
        } else {
          throw firstErr;
        }
      }

      const autoProposal = await tryAutoCreateProposal(resp.simulationId, resp.result);

      setActiveSimInput(resp.input);
      setActiveSimId(resp.simulationId);
      setActiveProposal(autoProposal);
      setImportBanner({
        sourceType: resp.sourceType,
        summaryMessage: resp.summaryMessage,
        warnings: resp.warnings || [],
        ocrUsed: resp.ocrUsed,
      });
      setPage('simulacao');
      void refreshLists().catch(() => {});
    } catch (err: any) {
      setUploadNeedsReload(Boolean(err?.isProxySessionExpired));
      setUploadError(err.message || 'Não foi possível ler o arquivo enviado.');
      setUploadWarnings(err.details?.warnings || []);
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteSimulation = async (id: string) => {
    setDeletingSimId(id);
    try {
      await apiFetch(`/api/simulations/${id}`, { method: 'DELETE' });
      setSimulations((prev) => prev.filter((s) => s.id !== id));
      setProposals((prev) => prev.filter((p) => p.simulationId !== id));
      setConfirmDeleteSimId(null);
      if (activeSimId === id) {
        setActiveSimInput(null);
        setActiveSimId(undefined);
        setActiveProposal(null);
        setImportBanner(null);
        setPage('inicio');
      }
    } finally {
      setDeletingSimId(null);
    }
  };

  const handleReplaceFile = async (file: File, replaceSimId?: string) => {
    let resp: any;
    try {
      resp = await uploadWithRecovery(file, false);
    } catch (firstErr: any) {
      const canRetry =
        (firstErr?.isHtmlResponse && !firstErr?.isProxySessionExpired) ||
        firstErr?.status === 502 ||
        firstErr?.status === 503 ||
        firstErr?.status === 504;
      if (!canRetry) throw firstErr;
      resp = await uploadWithRecovery(file, true);
    }
    if (replaceSimId && replaceSimId !== resp.simulationId) {
      void apiFetch(`/api/simulations/${replaceSimId}`, { method: 'DELETE' }).catch(() => {});
    }
    const autoProposal = await tryAutoCreateProposal(resp.simulationId, resp.result);

    setActiveSimInput(resp.input);
    setActiveSimId(resp.simulationId);
    setActiveProposal(autoProposal);
    setImportBanner({
      sourceType: resp.sourceType,
      summaryMessage: resp.summaryMessage,
      warnings: resp.warnings || [],
      ocrUsed: resp.ocrUsed,
    });
    setPage('simulacao');
    void refreshLists().catch(() => {});
  };

  const handleOpenSimulation = async (id: string) => {
    const data = await apiFetch(`/api/simulations/${id}`);
    const linked = proposals.find((p) => p.simulationId === id && p.status !== 'Substituída');
    setActiveSimInput(data.input);
    setActiveSimId(data.id);
    setActiveProposal(
      linked
        ? {
            id: linked.id,
            code: linked.code,
            version: linked.version,
            publicToken: linked.publicToken,
            publicPayload: null,
            linkedOrderId: linked.linkedOrderId || null,
            linkedOrderCode: linked.linkedOrderCode || null,
            linkedOrderPublicToken: linked.linkedOrderPublicToken || null,
          }
        : null
    );
    setImportBanner(null);
    setPage('simulacao');
  };

  const handleStartManual = () => {
    const manualInput: SimulationInput = {
      title: 'Nova proposta manual',
      sellerRegime: me?.company?.defaultRegime || 'Lucro Presumido',
      sellerCnpj: me?.company?.cnpj || '',
      sellerUf: me?.company?.uf || 'SP',
      buyerName: '',
      buyerUf: '',
      buyerRegime: 'Não sei',
      purchasePurpose: 'Não sei',
      isInterstate: false,
      isFinalConsumer: false,
      isIcmsContributor: true,
      sourceType: 'MANUAL',
      ruleVersion: me?.latestRuleVersion || DEFAULT_RULE_VERSION,
      show2026ComparisonInPdf: me?.company?.show2026Comparison ?? false,
      items: [
        {
          id: `item-${Date.now()}`,
          code: 'PROD-01',
          description: 'Produto',
          ncm: '',
          cfop: '5102',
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
        },
      ],
    };
    setActiveSimInput(manualInput);
    setActiveSimId(undefined);
    setActiveProposal(null);
    setImportBanner(null);
    setPage('simulacao');
  };

  // === UNAUTHENTICATED LOGIN / REGISTER ===
  if (!me) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between">
        <header className="border-b border-slate-200 bg-white px-6 py-4">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-6">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              {APP_CONFIG.appName}
            </span>
            <span className="text-xs text-slate-500 hidden sm:inline">
              Propostas comerciais a partir de 01/01/2027
            </span>
          </div>
        </header>

        <main className="mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-10 px-6 py-12 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-6">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
              Gere sua proposta comercial para 2027 em segundos.
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
              Envie seu pedido ou nota fiscal (XML, PDF, planilha ou foto) e receba a nova proposta com os preços atualizados a partir de 01/01/2027.
            </p>
            <NoticeBanner id="AV-16" tone="neutral" />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
            <div className="mb-5 flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className={`w-1/2 rounded-md py-1.5 text-xs font-semibold ${
                  authMode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('register')}
                className={`w-1/2 rounded-md py-1.5 text-xs font-semibold ${
                  authMode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Criar conta
              </button>
            </div>

            {authError && (
              <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                {authError}
              </div>
            )}

            {authMode === 'login' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleLogin(loginEmail, loginPassword);
                }}
                className="space-y-4"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-700">E-mail</label>
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="voce@suaempresa.com.br"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Senha</label>
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  {authLoading ? 'Entrando...' : 'Entrar'}
                </button>

                <div className="border-t border-slate-100 pt-4">
                  <div className="mb-2 text-[11px] font-medium text-slate-500">
                    Contas de acesso rápido:
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <button
                      type="button"
                      onClick={() => void handleLogin('vendedor@empresat01.com.br', 'Virada2027!')}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      Empresa A (T01)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLogin('gestor@empresab.com.br', 'Virada2027!')}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      Empresa B
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLogin('fiscal@plataforma.local', 'Fiscal2027!')}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      Painel Fiscal
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700">Razão Social da empresa</label>
                    <input
                      type="text"
                      required
                      value={regForm.companyName}
                      onChange={(e) => setRegForm({ ...regForm, companyName: e.target.value })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">CNPJ</label>
                    <input
                      type="text"
                      value={regForm.companyCnpj}
                      onChange={(e) => setRegForm({ ...regForm, companyCnpj: e.target.value })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">UF da empresa</label>
                    <select
                      value={regForm.companyUf}
                      onChange={(e) => setRegForm({ ...regForm, companyUf: e.target.value })}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      {['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'].map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Regime tributário</label>
                    <select
                      value={regForm.defaultRegime}
                      onChange={(e) => setRegForm({ ...regForm, defaultRegime: e.target.value })}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      <option value="Lucro Presumido">Lucro Presumido</option>
                      <option value="Lucro Real">Lucro Real</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Seu nome</label>
                    <input
                      type="text"
                      required
                      value={regForm.name}
                      onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">E-mail</label>
                    <input
                      type="email"
                      required
                      value={regForm.email}
                      onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Senha (mín. 6)</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={regForm.password}
                      onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  {authLoading ? 'Criando...' : 'Criar conta e continuar'}
                </button>
              </form>
            )}
          </div>
        </main>

        <footer className="border-t border-slate-200 bg-white px-6 py-4 text-center text-xs text-slate-500">
          {APP_CONFIG.appName}
        </footer>
      </div>
    );
  }

  // === FIRST-USE TERMS ACCEPTANCE GATE (Section 14.1, AV-16, T16) ===
  if (!me.termsAccepted && me.user.role !== 'platform_fiscal_admin') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <div>
            <div className="text-xs text-slate-500">
              {me.company?.name} · Versão {me.termsVersion}
            </div>
            <h1 className="mt-1 text-xl font-bold text-slate-900">
              Ciência inicial de escopo e premissas
            </h1>
          </div>

          <NoticeBanner id="AV-16" tone="info" />
          <NoticeBanner id="AV-03" tone="neutral" />

          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-900 cursor-pointer">
            <input
              type="checkbox"
              checked={termsChecked}
              onChange={(e) => setTermsChecked(e.target.checked)}
              className="mt-1"
            />
            <span>Li os Termos de Uso e estou ciente do escopo e das premissas dos cálculos.</span>
          </label>

          {termsError && (
            <div className="text-xs font-medium text-red-700">{termsError}</div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={handleLogout}
              className="text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Sair da conta
            </button>
            <button
              type="button"
              onClick={handleAcceptTerms}
              className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Confirmar e acessar aplicativo
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isFiscalAdmin = me.user.role === 'platform_fiscal_admin';
  const isCompanyAdmin = me.user.role === 'company_admin';

  // Helper: latest active proposal for a simulation
  const getProposalForSim = (simId: string) =>
    proposals.find((p) => p.simulationId === simId && p.status !== 'Substituída') ||
    proposals.find((p) => p.simulationId === simId);

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Minimal 3-Zone App Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white px-6 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setPage(isFiscalAdmin ? 'admin' : 'inicio')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <span className="text-base font-bold tracking-tight text-slate-900">
              {APP_CONFIG.appName}
            </span>
            {me.company?.name && (
              <span className="hidden sm:inline text-xs font-medium text-slate-400">
                · {me.company.name}
              </span>
            )}
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            {!isFiscalAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setPage('inicio')}
                  className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                    page === 'inicio' || page === 'simulacao'
                      ? 'font-semibold text-slate-900'
                      : ''
                  }`}
                >
                  Início
                </button>
                <button
                  type="button"
                  onClick={() => setPage('propostas')}
                  className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                    page === 'propostas' || page === 'simulacoes'
                      ? 'font-semibold text-slate-900'
                      : ''
                  }`}
                >
                  Propostas
                </button>
              </>
            )}
            {isCompanyAdmin && (
              <button
                type="button"
                onClick={() => setPage('configuracoes')}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                  page === 'configuracoes' ? 'font-semibold text-slate-900' : ''
                }`}
              >
                Configurações
              </button>
            )}
            {isFiscalAdmin && (
              <button
                type="button"
                onClick={() => setPage('admin')}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-slate-900 ${
                  page === 'admin' ? 'font-semibold text-slate-900' : ''
                }`}
              >
                Painel Fiscal
              </button>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sair
            </button>
          </div>
        </div>
      </header>

      {/* Critical system notices only when active */}
      {(me.rulesSuspended ||
        (me.banners?.filter((b: any) => !dismissedBanners.includes(b.id)).length ?? 0) > 0) && (
        <div className="mx-auto w-full max-w-6xl px-6 pt-4 space-y-2">
          {me.rulesSuspended && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900">
              A geração de novas propostas está temporariamente bloqueada para revisão tributária.
            </div>
          )}
          {me.banners
            ?.filter((b: any) => !dismissedBanners.includes(b.id))
            .map((b: any) => (
              <NoticeBanner
                key={b.id}
                id="AV-17"
                vars={{ nome: b.rule_name, data: b.published_at.slice(0, 10) }}
                tone="info"
                onDismiss={() => setDismissedBanners([...dismissedBanners, b.id])}
                action={
                  <button
                    type="button"
                    onClick={() => setPage('propostas')}
                    className="font-semibold text-slate-900 underline"
                  >
                    Ver propostas ({b.affected_count})
                  </button>
                }
              />
            ))}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        {/* === INÍCIO: App Launcher (Central Upload CTA + Clean Recentes) === */}
        {page === 'inicio' && !isFiscalAdmin && (
          <div className="mx-auto max-w-3xl space-y-8">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xml,.pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(f);
                e.target.value = '';
              }}
            />

            {/* Central Upload Dropzone Card */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!uploading) setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (uploading) return;
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFileUpload(f);
              }}
              className={`rounded-2xl border-2 border-dashed bg-white px-6 py-12 text-center transition-colors sm:px-12 sm:py-16 ${
                dragActive
                  ? 'border-slate-900 bg-slate-50'
                  : 'border-slate-300 hover:border-slate-400'
              }`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-900">
                {uploading ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : (
                  <Upload className="h-6 w-6" />
                )}
              </div>

              <h1 className="mt-5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {uploading ? 'Gerando nova proposta...' : 'Gerar nova proposta 2027'}
              </h1>

              <p className="mt-2 text-sm text-slate-500">
                {uploading
                  ? 'Lendo itens e preparando a proposta comercial.'
                  : 'Envie ou arraste um pedido ou nota fiscal (XML, PDF, Excel, CSV ou imagem)'}
              </p>

              <div className="mt-7 flex flex-col items-center gap-3">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2.5 rounded-xl bg-slate-900 px-8 py-3.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 disabled:opacity-60"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Processando arquivo...
                    </>
                  ) : (
                    <>
                      <Upload className="h-4 w-4" />
                      Subir arquivo
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={uploading}
                  onClick={handleStartManual}
                  className="text-xs font-medium text-slate-400 hover:text-slate-700"
                >
                  Preencher manualmente
                </button>
              </div>

              {uploadError && (
                <div className="mx-auto mt-6 max-w-md rounded-lg border border-red-200 bg-red-50 p-3 text-left text-xs text-red-900">
                  <div className="font-semibold">{uploadError}</div>
                  {uploadWarnings.map((w, i) => (
                    <div key={i} className="mt-1">
                      {w}
                    </div>
                  ))}
                  {uploadNeedsReload && (
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="mt-2.5 rounded-md bg-red-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-900"
                    >
                      Recarregar página
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Clean Recent Documents / Proposals List */}
            {simulations.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white">
                <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Recentes
                  </h2>
                  <button
                    type="button"
                    onClick={() => setPage('simulacoes')}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Ver todos ({simulations.length})
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {simulations.slice(0, 5).map((s) => {
                    const linkedProp = getProposalForSim(s.id);
                    return (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm hover:bg-slate-50/70"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-slate-900">
                            {s.buyerName && s.buyerName !== 'Cliente não informado'
                              ? s.buyerName
                              : s.title}
                          </div>
                          <div className="mt-0.5 truncate text-xs text-slate-500">
                            {linkedProp ? `${linkedProp.code} · ` : ''}
                            {s.title}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                          <span className="text-sm font-bold text-slate-900">
                            {formatBRL(s.total2027)}
                          </span>

                          {linkedProp && (
                            <button
                              type="button"
                              onClick={() =>
                                void downloadAuthorizedFile(
                                  `/api/proposals/${linkedProp.id}/pdf`,
                                  `${linkedProp.code}-v${linkedProp.version}.pdf`
                                )
                              }
                              title="Baixar PDF"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <Download className="h-3.5 w-3.5" />
                              PDF
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleOpenSimulation(s.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            Abrir
                            <ArrowRight className="h-3 w-3" />
                          </button>

                          {confirmDeleteSimId === s.id ? (
                            <div className="flex items-center gap-1 text-xs">
                              <button
                                type="button"
                                disabled={deletingSimId === s.id}
                                onClick={() => void handleDeleteSimulation(s.id)}
                                className="rounded bg-red-700 px-2 py-1 font-semibold text-white hover:bg-red-800"
                              >
                                Excluir
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSimId(null)}
                                className="rounded border border-slate-300 px-2 py-1 text-slate-600"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSimId(s.id)}
                              aria-label="Excluir"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* === SIMULAÇÕES LIST (Todos os documentos) === */}
        {page === 'simulacoes' && !isFiscalAdmin && (
          <div className="mx-auto max-w-4xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h1 className="text-xl font-bold text-slate-900">Documentos enviados</h1>
              <button
                type="button"
                onClick={() => setPage('inicio')}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Novo envio
              </button>
            </div>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
              {simulations.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Nenhum documento enviado ainda.
                </div>
              ) : (
                simulations.map((s) => {
                  const linkedProp = getProposalForSim(s.id);
                  return (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-900">
                          {s.buyerName && s.buyerName !== 'Cliente não informado'
                            ? s.buyerName
                            : s.title}
                        </div>
                        <div className="mt-0.5 truncate text-slate-500">
                          {s.title} {s.buyerUf && s.buyerUf !== '—' ? `· ${s.buyerUf}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                        <span className="text-sm font-bold text-slate-900">
                          {formatBRL(s.total2027)}
                        </span>
                        {linkedProp && (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadAuthorizedFile(
                                `/api/proposals/${linkedProp.id}/pdf`,
                                `${linkedProp.code}-v${linkedProp.version}.pdf`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            PDF
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleOpenSimulation(s.id)}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
                        >
                          Abrir
                        </button>
                        {confirmDeleteSimId === s.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingSimId === s.id}
                              onClick={() => void handleDeleteSimulation(s.id)}
                              className="rounded bg-red-700 px-2.5 py-1.5 font-semibold text-white hover:bg-red-800"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSimId(null)}
                              className="rounded border border-slate-300 px-2 py-1.5 text-slate-600"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSimId(s.id)}
                            aria-label="Excluir"
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* === WORKSPACE DA PROPOSTA 2027 === */}
        {page === 'simulacao' && activeSimInput && !isFiscalAdmin && (
          <SimulationWorkspace
            initialInput={activeSimInput}
            initialSimulationId={activeSimId}
            initialProposal={activeProposal}
            importBanner={importBanner}
            companyDefaults={me.company}
            onBackHome={() => setPage('inicio')}
            onGoToProposals={() => setPage('propostas')}
            onDeleteSimulation={handleDeleteSimulation}
            onReplaceFile={handleReplaceFile}
            onProposalCreated={() => {
              void refreshLists().catch(() => {});
            }}
            onSavedSimulation={async (id) => {
              setActiveSimId(id);
              await refreshLists();
            }}
          />
        )}

        {page === 'propostas' && !isFiscalAdmin && (
          <ProposalsView onOpenSimulation={(sid) => void handleOpenSimulation(sid)} />
        )}

        {(page === 'metodologia' || page === 'termos' || page === 'privacidade' || page === 'suporte') && (
          <LegalAndSupportView
            initialTab={page}
            isPlatformAdmin={isFiscalAdmin}
          />
        )}

        {page === 'configuracoes' && isCompanyAdmin && (
          <CompanySettingsView
            company={me.company}
            onUpdated={() => void refreshMeAndData()}
            onAccountDeleted={handleLogout}
          />
        )}

        {page === 'admin' && isFiscalAdmin && <FiscalAdminPortal />}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white px-6 py-3.5 text-xs text-slate-400">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <span>{APP_CONFIG.appName}</span>
          <div className="flex flex-wrap gap-4">
            <button type="button" onClick={() => setPage('termos')} className="hover:text-slate-700">
              Termos
            </button>
            <button type="button" onClick={() => setPage('privacidade')} className="hover:text-slate-700">
              Privacidade
            </button>
            <button type="button" onClick={() => setPage('metodologia')} className="hover:text-slate-700">
              Metodologia
            </button>
            <button type="button" onClick={() => setPage('suporte')} className="hover:text-slate-700">
              Suporte
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
