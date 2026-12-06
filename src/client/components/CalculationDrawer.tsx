import { X } from 'lucide-react';
import React from 'react';
import { formatBRL, formatPct } from '../../shared/taxEngine';
import { SimulationItemResult, SimulationResult } from '../../shared/types';

interface CalculationDrawerProps {
  open: boolean;
  onClose: () => void;
  item: SimulationItemResult | null;
  result: SimulationResult;
}

export const CalculationDrawer: React.FC<CalculationDrawerProps> = ({
  open,
  onClose,
  item,
  result,
}) => {
  if (!open || !item) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-label="Memória de cálculo do item"
        className="flex h-full w-full max-w-xl flex-col bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Ver como calculamos (Modo Contador)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {item.code} — {item.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Fechar memória de cálculo"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          {/* Versões e 3 datas distintas (seção 9.4) */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <h4 className="mb-2 font-semibold text-slate-900">
              Rastreabilidade, versões e datas
            </h4>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 tabular-nums text-slate-700">
              <div>
                <dt className="text-slate-500">Versão das regras</dt>
                <dd className="font-mono font-medium">{result.ruleVersion}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Versão da fórmula</dt>
                <dd className="font-mono font-medium">{result.formulaVersion}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Vigência do cenário</dt>
                <dd className="font-medium">A partir de {result.baseDate}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Data da simulação</dt>
                <dd className="font-medium">{result.simulationDate.slice(0, 10)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Vigência da regra</dt>
                <dd className="font-medium">{result.ruleEffectiveDate}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Última conferência da regra</dt>
                <dd className="font-medium">{result.ruleLastReviewedAt}</dd>
              </div>
            </dl>
          </div>

          {/* 2027 Breakdown */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <h4 className="mb-2.5 font-semibold text-slate-900">
              Cenário para 01/01/2027 (à esquerda na tabela)
            </h4>
            <dl className="space-y-1.5 tabular-nums">
              <div className="flex justify-between">
                <dt className="text-slate-600">vProd 2027 (exato: R$ {item.vProd2027Exact.slice(0, 10)})</dt>
                <dd className="font-medium text-slate-900">{formatBRL(item.vProd2027)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">
                  Preço unitário recomendado ({item.priceDecimals} casas)
                </dt>
                <dd className="font-semibold text-teal-800">
                  {formatBRL(item.recommendedUnitPrice2027, item.priceDecimals)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">
                  CBS ({formatPct(item.cbsRate)}) sobre líquido
                </dt>
                <dd>{formatBRL(item.cbs2027)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">
                  IBS ({formatPct(item.ibsRate)}) sobre líquido
                </dt>
                <dd>{formatBRL(item.ibs2027)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">
                  Base do ICMS 2027 (CBS/IBS na base: {item.cbsIbsInIcmsBase ? 'SIM' : 'NÃO'})
                </dt>
                <dd>{formatBRL(item.baseIcms2027)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">
                  ICMS 2027 (efetivo {item.icmsEffectiveDisplay} · exato {item.icmsEffectiveRate}%)
                </dt>
                <dd>{formatBRL(item.icms2027)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">IPI 2027 ({formatPct(item.ipi2027Rate)})</dt>
                <dd>{formatBRL(item.ipi2027)}</dd>
              </div>
              {(item.difal2027 > 0 || item.fcp2027 > 0 || item.difalInformativoDest2027 > 0) && (
                <>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">DIFAL 2027 (vendedor)</dt>
                    <dd>{formatBRL(item.difal2027)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">FCP 2027 (vendedor)</dt>
                    <dd>{formatBRL(item.fcp2027)}</dd>
                  </div>
                  {item.difalInformativoDest2027 > 0 && (
                    <div className="flex justify-between text-slate-500">
                      <dt>DIFAL informativo (recolhido pelo destinatário)</dt>
                      <dd>{formatBRL(item.difalInformativoDest2027)}</dd>
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                <dt>Total 2027</dt>
                <dd>{formatBRL(item.total2027)}</dd>
              </div>
              <div className="flex justify-between text-slate-600">
                <dt>
                  Alternativa ({item.cbsIbsInIcmsBase ? 'sem CBS/IBS na base do ICMS' : 'com CBS/IBS na base'})
                </dt>
                <dd>
                  {formatBRL(item.alternativeNoCbsIbsInIcmsBaseTotal2027)} (dif. {formatBRL(item.alternativeDiffReais)})
                </dd>
              </div>
              <div className="flex justify-between text-slate-600">
                <dt>Fechamento (líquido recomposto vs 2026)</dt>
                <dd>
                  {formatBRL(item.recomposedNet2027)} (dif. R$ {item.recompositionDiff.toFixed(4)})
                </dd>
              </div>
            </dl>
          </div>

          {/* 2026 Breakdown */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <h4 className="mb-2.5 font-semibold text-slate-900">
              Cenário de 2026 (base de partida)
            </h4>
            <dl className="space-y-1.5 tabular-nums">
              <div className="flex justify-between">
                <dt className="text-slate-600">Preço sem IPI (vProd 2026)</dt>
                <dd className="font-medium text-slate-900">{formatBRL(item.vProd2026)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">ICMS 2026 ({item.icmsEffectiveDisplay})</dt>
                <dd>{formatBRL(item.icms2026)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Base PIS/Cofins</dt>
                <dd>{formatBRL(item.basePisCofins2026)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">PIS ({formatPct(item.pisRate)})</dt>
                <dd>{formatBRL(item.pis2026)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Cofins ({formatPct(item.cofinsRate)})</dt>
                <dd>{formatBRL(item.cofins2026)}</dd>
              </div>
              <div className="flex justify-between font-semibold text-slate-900">
                <dt>Valor após tributos (exato: {item.netValue2026Exact.slice(0, 10)})</dt>
                <dd>{formatBRL(item.netValue2026)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">IPI 2026 ({formatPct(item.ipi2026Rate)})</dt>
                <dd>{formatBRL(item.ipi2026)}</dd>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                <dt>Total 2026</dt>
                <dd>{formatBRL(item.total2026)}</dd>
              </div>
            </dl>
          </div>

          {/* Origins */}
          <div className="rounded-lg border border-slate-200 p-3.5">
            <h4 className="mb-2 font-semibold text-slate-900">Origem de cada dado</h4>
            <dl className="space-y-1 text-slate-700">
              {Object.entries(item.origins).map(([k, orig]) => (
                <div key={k} className="flex justify-between gap-2">
                  <dt className="font-mono text-slate-500">{k}</dt>
                  <dd className="font-medium">{orig}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Premises */}
          {item.premisesUsed.length > 0 && (
            <div className="rounded-lg border border-slate-200 p-3.5">
              <h4 className="mb-2 font-semibold text-slate-900">Premissas e fontes</h4>
              <ul className="space-y-2">
                {item.premisesUsed.map((p) => (
                  <li key={p.key} className="rounded bg-slate-50 p-2">
                    <div className="flex justify-between font-medium text-slate-900">
                      <span>{p.label}</span>
                      <span>{p.valueDisplay}</span>
                    </div>
                    <div className="mt-0.5 text-slate-500">
                      Status: {p.status} · Fonte: {p.source}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
