import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api';

interface CompanySettingsViewProps {
  company: any;
  onUpdated: () => void;
  onAccountDeleted: () => void;
}

export const CompanySettingsView: React.FC<CompanySettingsViewProps> = ({
  company,
  onUpdated,
  onAccountDeleted,
}) => {
  const [form, setForm] = useState({
    name: company?.name || '',
    cnpj: company?.cnpj || '',
    uf: company?.uf || 'SP',
    defaultRegime: company?.defaultRegime || 'Lucro Presumido',
    validityDays: company?.validityDays ?? 2,
    deliveryDays: company?.deliveryDays ?? 60,
    paymentTerms: company?.paymentTerms || '',
    commercialNotes: company?.commercialNotes || '',
    show2026Comparison: company?.show2026Comparison ?? false,
    logoDataUrl: company?.logoDataUrl || '',
  });
  const [users, setUsers] = useState<any[]>([]);
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'seller' });
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [processingLogo, setProcessingLogo] = useState(false);

  const loadUsers = async () => {
    try {
      const resp = await apiFetch('/api/company/users');
      setUsers(resp.users || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  useEffect(() => {
    if (!company) return;
    setForm((prev) => ({
      ...prev,
      name: company.name ?? prev.name,
      cnpj: company.cnpj ?? prev.cnpj,
      uf: company.uf ?? prev.uf,
      defaultRegime: company.defaultRegime ?? prev.defaultRegime,
      validityDays: company.validityDays ?? prev.validityDays,
      deliveryDays: company.deliveryDays ?? prev.deliveryDays,
      paymentTerms: company.paymentTerms ?? prev.paymentTerms,
      commercialNotes: company.commercialNotes ?? prev.commercialNotes,
      show2026Comparison: company.show2026Comparison ?? prev.show2026Comparison,
      logoDataUrl: company.logoDataUrl ?? '',
    }));
  }, [company]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    setErrMsg(null);
    try {
      await apiFetch('/api/company/settings', {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      setSavedMsg('Configurações da empresa salvas.');
      onUpdated();
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  const persistLogo = async (nextLogoDataUrl: string, successMessage: string) => {
    setSavedMsg(null);
    setErrMsg(null);
    const nextForm = { ...form, logoDataUrl: nextLogoDataUrl };
    setForm(nextForm);
    await apiFetch('/api/company/settings', {
      method: 'PATCH',
      body: JSON.stringify({ logoDataUrl: nextLogoDataUrl }),
    });
    setSavedMsg(successMessage);
    onUpdated();
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrMsg(null);
    setSavedMsg(null);
    if (!file.type.startsWith('image/')) {
      setErrMsg('Selecione um arquivo de imagem válido (PNG, JPG ou WEBP).');
      return;
    }
    setProcessingLogo(true);
    try {
      const objectUrl = URL.createObjectURL(file);
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxW = 360;
            const maxH = 120;
            const ratio = Math.min(maxW / (img.width || maxW), maxH / (img.height || maxH), 1);
            const width = Math.max(1, Math.round((img.width || maxW) * ratio));
            const height = Math.max(1, Math.round((img.height || maxH) * ratio));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Não foi possível processar a imagem do logotipo.'));
              return;
            }
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/png'));
          } catch (err) {
            reject(err);
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
        };
        img.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Falha ao carregar a imagem selecionada.'));
        };
        img.src = objectUrl;
      });
      if (dataUrl.length > 480000) {
        throw new Error('O logotipo excede o limite de tamanho permitido.');
      }
      await persistLogo(dataUrl, 'Logotipo da empresa salvo.');
    } catch (err: any) {
      setErrMsg(err.message || 'Erro ao enviar logotipo.');
    } finally {
      setProcessingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    setProcessingLogo(true);
    try {
      await persistLogo('', 'Logotipo removido.');
    } catch (err: any) {
      setErrMsg(err.message || 'Erro ao remover logotipo.');
    } finally {
      setProcessingLogo(false);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    try {
      await apiFetch('/api/company/users', {
        method: 'POST',
        body: JSON.stringify(newUser),
      });
      setNewUser({ name: '', email: '', password: '', role: 'seller' });
      await loadUsers();
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  const handleDeleteCompany = async () => {
    try {
      await apiFetch('/api/company/account', { method: 'DELETE' });
      onAccountDeleted();
    } catch (err: any) {
      setErrMsg(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Configurações da empresa</h1>
        <p className="text-xs text-slate-500">
          Condições comerciais padrão, logotipo, equipe e gerenciamento de dados da organização.
        </p>
      </div>

      {savedMsg && (
        <div className="rounded border border-teal-200 bg-teal-50 p-3 text-xs font-medium text-teal-900">
          {savedMsg}
        </div>
      )}
      {errMsg && (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-900">
          {errMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form onSubmit={handleSave} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Dados cadastrais e proposta padrão</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600">Logotipo da empresa</label>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Exibido no cabeçalho das propostas comerciais, PVs e PDFs (PNG, JPG ou WEBP).
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                {form.logoDataUrl ? (
                  <img
                    src={form.logoDataUrl}
                    alt="Logotipo da empresa"
                    className="max-h-14 max-w-[200px] rounded bg-white object-contain p-1"
                  />
                ) : (
                  <span className="text-xs text-slate-500">Nenhum logotipo cadastrado</span>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100">
                    {processingLogo
                      ? 'Processando...'
                      : form.logoDataUrl
                        ? 'Trocar logotipo'
                        : 'Inserir logotipo'}
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp,.svg"
                      disabled={processingLogo}
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                  </label>
                  {form.logoDataUrl && (
                    <button
                      type="button"
                      disabled={processingLogo}
                      onClick={() => void handleRemoveLogo()}
                      className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      Remover
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600">Razão Social</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">CNPJ</label>
              <input
                type="text"
                value={form.cnpj}
                onChange={(e) => setForm({ ...form, cnpj: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">UF de origem</label>
              <select
                value={form.uf}
                onChange={(e) => setForm({ ...form, uf: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                {['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'].map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600">Regime padrão</label>
              <select
                value={form.defaultRegime}
                onChange={(e) => setForm({ ...form, defaultRegime: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="Lucro Presumido">Lucro Presumido</option>
                <option value="Lucro Real">Lucro Real</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Validade padrão (dias)</label>
              <input
                type="number"
                value={form.validityDays}
                onChange={(e) => setForm({ ...form, validityDays: Number(e.target.value) })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Entrega padrão (dias)</label>
              <input
                type="number"
                value={form.deliveryDays}
                onChange={(e) => setForm({ ...form, deliveryDays: Number(e.target.value) })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600">Pagamento padrão</label>
              <input
                type="text"
                value={form.paymentTerms}
                onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={form.show2026Comparison}
                  onChange={(e) => setForm({ ...form, show2026Comparison: e.target.checked })}
                />
                Exibir comparativo de 2026 nas propostas por padrão (desmarcado = apenas 2027)
              </label>
            </div>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Salvar configurações
          </button>
        </form>

        <div className="space-y-5">
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">Usuários da empresa</h2>
            <ul className="mt-3 divide-y divide-slate-100 text-xs">
              {users.map((u) => (
                <li key={u.id} className="flex justify-between py-2">
                  <div>
                    <div className="font-medium text-slate-900">{u.name}</div>
                    <div className="text-slate-500">{u.email}</div>
                  </div>
                  <span className="font-mono text-slate-600">
                    {u.role === 'company_admin' ? 'Dono / Admin' : 'Vendedor'}
                  </span>
                </li>
              ))}
            </ul>
            <form onSubmit={handleAddUser} className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-2">
              <input
                type="text"
                placeholder="Nome"
                required
                value={newUser.name}
                onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="email"
                placeholder="E-mail"
                required
                value={newUser.email}
                onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="password"
                placeholder="Senha (mín. 6)"
                required
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <select
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="seller">Vendedor / Colaborador</option>
                <option value="company_admin">Administrador da empresa</option>
              </select>
              <button
                type="submit"
                className="sm:col-span-2 rounded border border-slate-300 bg-white py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Adicionar usuário
              </button>
            </form>
          </div>

          <div className="rounded-lg border border-red-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-red-900">Exclusão de dados da empresa</h2>
            <p className="mt-1 text-xs text-slate-600">
              Remove permanentemente documentos importados, simulações, propostas e usuários desta empresa. Registros de aceite de termos podem permanecer retidos para comprovação legal.
            </p>
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="mt-3 rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
              >
                Solicitar exclusão da conta da empresa
              </button>
            ) : (
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDeleteCompany}
                  className="rounded bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
                >
                  Confirmar exclusão definitiva
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
