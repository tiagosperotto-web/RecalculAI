import { AlertTriangle, CheckCircle2, Play, ShieldAlert, XCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { ProviderConfig, TaxRuleVersionBundle } from '../../shared/types';
import { apiFetch } from '../api';

export const FiscalAdminPortal: React.FC = () => {
  const [tab, setTab] = useState<'regras' | 'testes' | 'secao22' | 'textos' | 'poserro'>('regras');
  const [versions, setVersions] = useState<any[]>([]);
  const [draftVersion, setDraftVersion] = useState('2027-01-01-v2');
  const [draftBundle, setDraftBundle] = useState<TaxRuleVersionBundle | null>(null);
  const [testRuns, setTestRuns] = useState<any[]>([]);
  const [runningTests, setRunningTests] = useState(false);
  const [latestRun, setLatestRun] = useState<any | null>(null);

  const [providerConfig, setProviderConfig] = useState<ProviderConfig | null>(null);
  const [missingFields, setMissingFields] = useState<string[]>([]);

  const [legalNotices, setLegalNotices] = useState<Record<string, string>>({});
  const [legalDrafts, setLegalDrafts] = useState<any[]>([]);
  const [legalVersion, setLegalVersion] = useState('');

  const [postErrors, setPostErrors] = useState<any[]>([]);
  const [newPostErr, setNewPostErr] = useState({
    protocol: '',
    affectedVersion: '',
    causeType: 'parametrização',
    description: '',
    correctiveAction: '',
    clientGuidance: '',
  });

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [rRes, tRes, pRes, lRes, eRes] = await Promise.all([
        apiFetch('/api/admin/rules'),
        apiFetch('/api/admin/tests/history'),
        apiFetch('/api/admin/provider-config'),
        apiFetch('/api/admin/legal-texts'),
        apiFetch('/api/admin/post-error'),
      ]);
      setVersions(rRes.versions || []);
      if (rRes.versions?.[0]?.bundle && !draftBundle) {
        setDraftBundle(structuredClone(rRes.versions[0].bundle));
      }
      setTestRuns(tRes.runs || []);
      if (tRes.runs?.[0]) setLatestRun(tRes.runs[0]);
      setProviderConfig(pRes.config);
      setMissingFields(pRes.missingFields || []);
      setLegalNotices(lRes.notices || {});
      setLegalDrafts(lRes.drafts || []);
      setLegalVersion(lRes.version || '');
      setPostErrors(eRes.cases || []);
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleSaveDraftAndPublish = async () => {
    if (!draftBundle) return;
    setStatusMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/admin/rules/draft', {
        method: 'POST',
        body: JSON.stringify({ version: draftVersion, bundle: draftBundle }),
      });
      const pub = await apiFetch('/api/admin/rules/publish', {
        method: 'POST',
        body: JSON.stringify({ version: draftVersion, ruleNameChanged: `Versão ${draftVersion}` }),
      });
      setStatusMsg(
        `Versão ${pub.version} publicada após suíte de regressão (${pub.testReportSummary.passed}/20 aprovados). Propostas potencialmente afetadas: ${pub.affectedCount}.`
      );
      await loadAll();
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  const handleToggleSuspend = async (version: string, suspend: boolean) => {
    setStatusMsg(null);
    setErrMsg(null);
    try {
      await apiFetch(`/api/admin/rules/${version}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ suspend }),
      });
      setStatusMsg(suspend ? `Versão ${version} suspensa em revisão.` : `Versão ${version} reativada.`);
      await loadAll();
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  const handleRunTests = async () => {
    setRunningTests(true);
    setErrMsg(null);
    try {
      const report = await apiFetch('/api/admin/tests/run', { method: 'POST' });
      setLatestRun(report);
      const hist = await apiFetch('/api/admin/tests/history');
      setTestRuns(hist.runs || []);
    } catch (err: any) {
      setErrMsg(err.message);
    } finally {
      setRunningTests(false);
    }
  };

  const handleSaveProviderConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!providerConfig) return;
    setStatusMsg(null);
    setErrMsg(null);
    try {
      const resp = await apiFetch('/api/admin/provider-config', {
        method: 'PUT',
        body: JSON.stringify(providerConfig),
      });
      setMissingFields(resp.missingFields || []);
      setStatusMsg('Dados do prestador atualizados.');
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  const handlePublishLegalTexts = async () => {
    setStatusMsg(null);
    setErrMsg(null);
    try {
      const resp = await apiFetch('/api/admin/legal-texts', {
        method: 'PUT',
        body: JSON.stringify({ notices: legalNotices, drafts: legalDrafts }),
      });
      setLegalVersion(resp.version);
      setStatusMsg(`Nova versão de textos legais publicada: ${resp.version}`);
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  const handleCreatePostError = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setErrMsg(null);
    try {
      const resp = await apiFetch('/api/admin/post-error', {
        method: 'POST',
        body: JSON.stringify(newPostErr),
      });
      setStatusMsg(
        `Protocolo pós-erro registrado. Propostas identificadas na versão: ${resp.affectedProposals.length}.`
      );
      setNewPostErr({
        protocol: '',
        affectedVersion: '',
        causeType: 'parametrização',
        description: '',
        correctiveAction: '',
        clientGuidance: '',
      });
      await loadAll();
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Painel do Responsável Fiscal da Plataforma
          </h1>
          <p className="text-xs text-slate-500">
            Gestão auditável de regras tributárias, testes automatizados T01–T20, textos legais e conformidade.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'regras', label: 'Tabela de Regras' },
              { id: 'testes', label: 'Testes T01–T20' },
              { id: 'secao22', label: `Cadastro Obrigatório (${missingFields.length})` },
              { id: 'textos', label: 'Textos Legais' },
              { id: 'poserro', label: 'Pós-Erro' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium ${
                tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {missingFields.length > 0 && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <strong>Configuração obrigatória pendente (Seção 22):</strong> faltam {missingFields.length} item(ns) antes da publicação comercial ({missingFields.join('; ')}).
          </div>
        </div>
      )}

      {statusMsg && (
        <div className="rounded border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-900">
          {statusMsg}
        </div>
      )}
      {errMsg && (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900">
          {errMsg}
        </div>
      )}

      {/* === TAB REGRAS === */}
      {tab === 'regras' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Versões publicadas e suspensas</h2>
            <div className="mt-3 divide-y divide-slate-100 text-xs">
              {versions.map((v) => (
                <div key={v.version} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">{v.version}</span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span
                      className={
                        v.status === 'Suspensa'
                          ? 'font-semibold text-red-700'
                          : v.status === 'Publicada'
                            ? 'font-semibold text-teal-800'
                            : 'text-slate-600'
                      }
                    >
                      {v.status}
                    </span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span className="text-slate-500">
                      {v.publishedBy || 'Rascunho'} ({v.publishedAt?.slice(0, 10) || '—'})
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {v.status === 'Publicada' ? (
                      <button
                        type="button"
                        onClick={() => handleToggleSuspend(v.version, true)}
                        className="inline-flex items-center gap-1 rounded border border-red-300 px-2.5 py-1 font-medium text-red-700 hover:bg-red-50"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Suspender regra (freio de emergência)
                      </button>
                    ) : v.status === 'Suspensa' ? (
                      <button
                        type="button"
                        onClick={() => handleToggleSuspend(v.version, false)}
                        className="rounded border border-teal-300 bg-teal-50 px-2.5 py-1 font-medium text-teal-900"
                      >
                        Reativar versão
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {draftBundle && (
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Publicar nova versão de regra (executa testes T01–T20 automaticamente)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Versões já emitidas de propostas não serão alteradas; propostas impactadas exibirão AV-10.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-600">Nova versão:</label>
                  <input
                    type="text"
                    value={draftVersion}
                    onChange={(e) => setDraftVersion(e.target.value)}
                    className="rounded border border-slate-300 px-2.5 py-1 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-600">
                      <th className="p-2">Regra</th>
                      <th className="p-2">Escopo UF/NCM</th>
                      <th className="p-2">Valor / Chave</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">Conferente</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {draftBundle.rules.map((r, idx) => (
                      <tr key={r.id}>
                        <td className="p-2">
                          <div className="font-medium text-slate-900">{r.name}</div>
                          <div className="text-[11px] text-slate-500">{r.officialSourceLabel}</div>
                        </td>
                        <td className="p-2 font-mono text-slate-700">
                          {r.scopeUf} / {r.scopeNcm}
                        </td>
                        <td className="p-2">
                          {r.valueNumeric !== null ? (
                            <input
                              type="number"
                              step="0.01"
                              value={r.valueNumeric}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setDraftBundle((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        rules: prev.rules.map((x, i) =>
                                          i === idx ? { ...x, valueNumeric: val } : x
                                        ),
                                      }
                                    : null
                                );
                              }}
                              className="w-24 rounded border border-slate-300 px-2 py-1 tabular-nums"
                            />
                          ) : r.valueBoolean !== null ? (
                            <select
                              value={r.valueBoolean ? 'true' : 'false'}
                              onChange={(e) => {
                                const val = e.target.value === 'true';
                                setDraftBundle((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        rules: prev.rules.map((x, i) =>
                                          i === idx ? { ...x, valueBoolean: val } : x
                                        ),
                                      }
                                    : null
                                );
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1"
                            >
                              <option value="true">SIM</option>
                              <option value="false">NÃO</option>
                            </select>
                          ) : (
                            <span className="text-slate-500">Matriz JSON</span>
                          )}
                        </td>
                        <td className="p-2">
                          <select
                            value={r.status}
                            onChange={(e) => {
                              const st = e.target.value as any;
                              setDraftBundle((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      rules: prev.rules.map((x, i) =>
                                        i === idx
                                          ? {
                                              ...x,
                                              status: st,
                                              reviewedAt:
                                                st === 'Conferido'
                                                  ? new Date().toISOString().slice(0, 10)
                                                  : x.reviewedAt,
                                            }
                                          : x
                                      ),
                                    }
                                  : null
                              );
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1"
                          >
                            <option value="Provisório">Provisório</option>
                            <option value="Conferido">Conferido</option>
                          </select>
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            placeholder="Nome do conferente"
                            value={r.reviewerName || ''}
                            onChange={(e) => {
                              const rn = e.target.value;
                              setDraftBundle((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      rules: prev.rules.map((x, i) =>
                                        i === idx ? { ...x, reviewerName: rn } : x
                                      ),
                                    }
                                  : null
                              );
                            }}
                            className="w-36 rounded border border-slate-300 px-2 py-1"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <button
                type="button"
                onClick={handleSaveDraftAndPublish}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Validar regressão e publicar versão {draftVersion}
              </button>
            </div>
          )}
        </div>
      )}

      {/* === TAB TESTES T01-T20 === */}
      {tab === 'testes' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Suíte de testes de aceitação (T01 a T20)
              </h2>
              <p className="text-xs text-slate-500">
                Executa cálculos decimais reais, importadores XML/PDF/XLSX/CSV, PDFKit, isolamento multi-empresa e varredura de textos proibidos.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunTests}
              disabled={runningTests}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Play className="h-3.5 w-3.5" />
              {runningTests ? 'Executando T01–T20...' : 'Executar todos os testes agora'}
            </button>
          </div>

          {latestRun && (
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900">
                  Última execução: {latestRun.totalPassed} aprovados · {latestRun.totalFailed} falhos
                </span>
                <span className="text-slate-500">
                  Executado em {(latestRun.executedAt || latestRun.createdAt || '').slice(0, 19)}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-600">
                      <th className="p-2">ID</th>
                      <th className="p-2">Teste</th>
                      <th className="p-2">Esperado</th>
                      <th className="p-2">Obtido</th>
                      <th className="p-2 text-right">Resultado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {latestRun.results.map((r: any) => (
                      <tr key={r.id}>
                        <td className="p-2 font-mono font-semibold text-slate-900">{r.id}</td>
                        <td className="p-2 text-slate-800">{r.name}</td>
                        <td className="p-2 text-slate-600">{r.expected}</td>
                        <td className="p-2 text-slate-700">
                          {r.actual}
                          {r.error && <div className="mt-0.5 text-red-700">Erro: {r.error}</div>}
                        </td>
                        <td className="p-2 text-right">
                          {r.passed ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-teal-800">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Passou
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                              <XCircle className="h-3.5 w-3.5" />
                              Falhou
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {testRuns.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
              <h3 className="font-semibold text-slate-900">Histórico de execuções</h3>
              <ul className="mt-2 divide-y divide-slate-100">
                {testRuns.slice(0, 8).map((tr) => (
                  <li key={tr.id} className="flex justify-between py-1.5 text-slate-600">
                    <span>
                      {tr.createdAt.slice(0, 19)} · {tr.executedBy}
                    </span>
                    <span className="font-mono font-medium">
                      {tr.totalPassed} OK / {tr.totalFailed} Falhas
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* === TAB SEÇÃO 22 === */}
      {tab === 'secao22' && providerConfig && (
        <form onSubmit={handleSaveProviderConfig} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Campos obrigatórios do prestador antes da publicação (Seção 22)
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
            <div>
              <label className="block font-medium text-slate-600">Razão social do prestador</label>
              <input
                type="text"
                value={providerConfig.legalName}
                onChange={(e) => setProviderConfig({ ...providerConfig, legalName: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">CNPJ do prestador</label>
              <input
                type="text"
                value={providerConfig.cnpj}
                onChange={(e) => setProviderConfig({ ...providerConfig, cnpj: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-600">Endereço completo</label>
              <input
                type="text"
                value={providerConfig.address}
                onChange={(e) => setProviderConfig({ ...providerConfig, address: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">E-mail de suporte real</label>
              <input
                type="email"
                value={providerConfig.supportEmail}
                onChange={(e) => setProviderConfig({ ...providerConfig, supportEmail: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">Canal de suporte real</label>
              <input
                type="text"
                value={providerConfig.supportChannel}
                onChange={(e) => setProviderConfig({ ...providerConfig, supportChannel: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">Encarregado / Contato LGPD</label>
              <input
                type="text"
                value={providerConfig.lgpdDpoContact}
                onChange={(e) => setProviderConfig({ ...providerConfig, lgpdDpoContact: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">Data da conferência das regras de produção</label>
              <input
                type="date"
                value={providerConfig.productionRulesReviewedAt}
                onChange={(e) =>
                  setProviderConfig({ ...providerConfig, productionRulesReviewedAt: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-600">Política real de retenção e exclusão</label>
              <textarea
                rows={2}
                value={providerConfig.retentionPolicyText}
                onChange={(e) =>
                  setProviderConfig({ ...providerConfig, retentionPolicyText: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-600">Lista de fornecedores de infraestrutura</label>
              <input
                type="text"
                value={providerConfig.infrastructureProviders}
                onChange={(e) =>
                  setProviderConfig({ ...providerConfig, infrastructureProviders: e.target.value })
                }
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={providerConfig.legalReviewDone}
                onChange={(e) =>
                  setProviderConfig({ ...providerConfig, legalReviewDone: e.target.checked })
                }
              />
              Revisão jurídica dos Termos, Privacidade e avisos concluída
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={providerConfig.fiscalReviewDone}
                onChange={(e) =>
                  setProviderConfig({ ...providerConfig, fiscalReviewDone: e.target.checked })
                }
              />
              Revisão fiscal da tabela de regras e fontes concluída
            </label>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Salvar dados do prestador
          </button>
        </form>
      )}

      {/* === TAB TEXTOS LEGAIS === */}
      {tab === 'textos' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Avisos e Minutas (versão atual: <span className="font-mono">{legalVersion}</span>)
              </h2>
              <p className="text-xs text-slate-500">
                Qualquer alteração gera nova versão dos textos legais registrada nos aceites e nas próximas propostas.
              </p>
            </div>
            <button
              type="button"
              onClick={handlePublishLegalTexts}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Publicar nova versão dos textos
            </button>
          </div>
          <div className="space-y-3 text-xs">
            {Object.entries(legalNotices).map(([id, txt]) => (
              <div key={id}>
                <label className="block font-mono font-semibold text-slate-700">{id}</label>
                <textarea
                  rows={2}
                  value={txt}
                  onChange={(e) => setLegalNotices({ ...legalNotices, [id]: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-300 p-2 text-xs"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* === TAB PÓS-ERRO === */}
      {tab === 'poserro' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <form onSubmit={handleCreatePostError} className="rounded-lg border border-slate-200 bg-white p-5 space-y-3 text-xs">
            <h2 className="text-sm font-semibold text-slate-900">
              Registrar ocorrência pós-erro (Seção 15.6)
            </h2>
            <div>
              <label className="block font-medium text-slate-600">Protocolo / Chamado</label>
              <input
                type="text"
                required
                value={newPostErr.protocol}
                onChange={(e) => setNewPostErr({ ...newPostErr, protocol: e.target.value })}
                placeholder="Ex.: CHM-2026-1004"
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">Versão de regra afetada</label>
              <input
                type="text"
                required
                value={newPostErr.affectedVersion}
                onChange={(e) => setNewPostErr({ ...newPostErr, affectedVersion: e.target.value })}
                placeholder="Ex.: 2026-12-05"
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">Classificação da causa</label>
              <select
                value={newPostErr.causeType}
                onChange={(e) => setNewPostErr({ ...newPostErr, causeType: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="documento">Documento de entrada</option>
                <option value="parametrização">Parametrização / Tabela de regras</option>
                <option value="implementação">Implementação do motor</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600">Descrição do relato</label>
              <textarea
                rows={2}
                required
                value={newPostErr.description}
                onChange={(e) => setNewPostErr({ ...newPostErr, description: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">Correção aplicada e testes</label>
              <textarea
                rows={2}
                value={newPostErr.correctiveAction}
                onChange={(e) => setNewPostErr({ ...newPostErr, correctiveAction: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600">Orientação dada ao cliente</label>
              <textarea
                rows={2}
                value={newPostErr.clientGuidance}
                onChange={(e) => setNewPostErr({ ...newPostErr, clientGuidance: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800"
            >
              Registrar protocolo pós-erro
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Histórico pós-erro</h2>
            {postErrors.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">Nenhuma ocorrência registrada.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 text-xs">
                {postErrors.map((pe) => (
                  <li key={pe.id} className="py-2.5">
                    <div className="flex justify-between font-semibold text-slate-900">
                      <span className="font-mono">{pe.protocol}</span>
                      <span>
                        {pe.cause_type} · versão {pe.affected_version}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700">{pe.description}</p>
                    {pe.client_guidance && (
                      <p className="mt-1 text-slate-500">Orientação: {pe.client_guidance}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
