import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api';
import { NoticeBanner } from './NoticeBanner';

interface LegalAndSupportViewProps {
  initialTab?: 'metodologia' | 'termos' | 'privacidade' | 'suporte';
  isPlatformAdmin?: boolean;
}

export const LegalAndSupportView: React.FC<LegalAndSupportViewProps> = ({
  initialTab = 'metodologia',
  isPlatformAdmin = false,
}) => {
  const [tab, setTab] = useState<'metodologia' | 'termos' | 'privacidade' | 'suporte'>(initialTab);
  const [legalData, setLegalData] = useState<any>(null);
  const [tickets, setTickets] = useState<any[]>([]);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [ticketSaved, setTicketSaved] = useState<string | null>(null);
  const [ticketError, setTicketError] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void apiFetch('/api/legal/public').then(setLegalData).catch(() => {});
    void apiFetch('/api/support/tickets')
      .then((d) => setTickets(d.tickets || []))
      .catch(() => {});
  }, []);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setTicketError(null);
    setTicketSaved(null);
    try {
      const resp = await apiFetch('/api/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject, description }),
      });
      setTicketSaved(`Chamado ${resp.code} registrado com sucesso.`);
      setSubject('');
      setDescription('');
      const list = await apiFetch('/api/support/tickets');
      setTickets(list.tickets || []);
    } catch (err: any) {
      setTicketError(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Metodologia, Termos, Privacidade e Suporte
          </h1>
          <p className="text-xs text-slate-500">
            Transparência de cálculo, limitações de escopo e documentos legais vigentes.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'metodologia', label: 'Metodologia e Limitações' },
              { id: 'termos', label: 'Termos de Uso' },
              { id: 'privacidade', label: 'Privacidade (LGPD)' },
              { id: 'suporte', label: 'Central de Suporte' },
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

      {legalData && legalData.missingFieldsCount > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <strong>Configuração obrigatória pendente:</strong> há {legalData.missingFieldsCount} campo(s) cadastrais ou de revisão jurídico-fiscal do prestador ainda não preenchidos antes da publicação comercial. Contatos fictícios não são exibidos.
        </div>
      )}

      {tab === 'metodologia' && legalData && (
        <div className="space-y-5">
          <NoticeBanner id="AV-03" tone="info" />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                Operações suportadas nesta versão
              </h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-4 text-xs text-slate-700">
                {legalData.supportedOperations.map((op: string, i: number) => (
                  <li key={i}>{op}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                Operações fora do escopo (sinalizadas sem estimar)
              </h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-4 text-xs text-slate-700">
                {legalData.unsupportedOperations.map((op: string, i: number) => (
                  <li key={i}>{op}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Serviços externos e limitações técnicas reais
            </h2>
            <div className="mt-3 divide-y divide-slate-100 text-xs">
              {legalData.unconfiguredExternalServices.map((s: any, i: number) => (
                <div key={i} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-medium text-slate-900">{s.service}</span>
                  <span className="text-slate-600">{s.status}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Fontes normativas de referência (sujeitas à conferência fiscal)
            </h2>
            <ul className="mt-3 space-y-2 text-xs">
              {legalData.officialReferences.map((ref: any, i: number) => (
                <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <div className="font-medium text-slate-900">{ref.title}</div>
                    <div className="text-slate-500">{ref.scope}</div>
                  </div>
                  <a
                    href={ref.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-teal-800 underline"
                  >
                    Consultar fonte
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {tab === 'termos' && legalData && (
        <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-slate-900">Termos de Uso</h2>
            <span className="font-mono text-xs text-slate-500">
              Versão {legalData.termsVersion} · Textos {legalData.legalTextsVersion}
            </span>
          </div>
          <NoticeBanner id="AV-16" tone="neutral" />
          <div className="space-y-4 text-xs leading-relaxed text-slate-700">
            {legalData.drafts.map((d: any) => (
              <div key={d.id} className="border-b border-slate-100 pb-3 last:border-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-slate-900">
                    {d.id}. {d.title}
                  </h3>
                  {isPlatformAdmin && (
                    <span className="font-mono text-[11px] text-amber-800">
                      {d.internalStatus}
                    </span>
                  )}
                </div>
                <p className="mt-1">{d.text}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'privacidade' && legalData && (
        <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 text-xs leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">
            Política de Privacidade e Proteção de Dados (LGPD — Lei 13.709/2018)
          </h2>
          <p>
            Os documentos fiscais (XML, PDF, planilhas e imagens) e os dados de clientes inseridos são tratados exclusivamente para cálculo de simulação comercial de preços, geração de propostas/pedidos e manutenção da trilha de auditoria da própria empresa contratante.
          </p>
          <p>
            <strong>Isolamento e privacidade comercial:</strong> os dados de cada empresa são isolados por identificador organizacional no banco de dados e nas rotas da API. Links públicos de propostas comerciais não expõem o valor líquido após tributos, margens ou itens marcados como confidenciais.
          </p>
          <p>
            <strong>Treinamento de modelos e publicidade:</strong> documentos importados não são utilizados para treinamento de modelos ou publicidade por padrão.
          </p>
          <div className="rounded-md bg-slate-50 p-4 space-y-1.5">
            <div>
              <strong>Prestador:</strong>{' '}
              {legalData.providerConfig.legalName || 'Não preenchido (configuração pendente)'}
            </div>
            <div>
              <strong>CNPJ:</strong>{' '}
              {legalData.providerConfig.cnpj || 'Não preenchido'}
            </div>
            <div>
              <strong>Contato do Encarregado (LGPD):</strong>{' '}
              {legalData.providerConfig.lgpdDpoContact || 'Não preenchido'}
            </div>
            <div>
              <strong>Política de retenção e exclusão:</strong>{' '}
              {legalData.providerConfig.retentionPolicyText ||
                'Não preenchida. Exclusões acionadas pelo administrador removem imediatamente documentos e simulações no banco local.'}
            </div>
            <div>
              <strong>Fornecedores de infraestrutura:</strong>{' '}
              {legalData.providerConfig.infrastructureProviders || 'Ambiente de servidor local SQLite + Gemini API (quando configurada para OCR)'}
            </div>
          </div>
        </div>
      )}

      {tab === 'suporte' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <form onSubmit={handleCreateTicket} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Abrir chamado de suporte</h2>
            <div>
              <label className="block text-xs font-medium text-slate-600">Assunto</label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Ex.: Divergência na leitura do XML ou dúvida de premissa"
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Descrição e código da simulação/erro (se houver)
              </label>
              <textarea
                rows={4}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {ticketSaved && (
              <div className="rounded border border-teal-200 bg-teal-50 p-2.5 text-xs text-teal-900">
                {ticketSaved}
              </div>
            )}
            {ticketError && (
              <div className="rounded border border-red-200 bg-red-50 p-2.5 text-xs text-red-900">
                {ticketError}
              </div>
            )}
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Registrar chamado
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Seus chamados registrados</h2>
            {tickets.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">Nenhum chamado aberto até o momento.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 text-xs">
                {tickets.map((t) => (
                  <li key={t.id} className="py-2.5">
                    <div className="flex justify-between font-semibold text-slate-900">
                      <span className="font-mono">{t.code}</span>
                      <span>{t.status}</span>
                    </div>
                    <div className="mt-0.5 font-medium text-slate-800">{t.subject}</div>
                    <div className="mt-0.5 text-slate-500">{t.description}</div>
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
