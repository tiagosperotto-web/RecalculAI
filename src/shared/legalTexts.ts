export const LEGAL_TEXTS_VERSION = '2026-12-05-v1';
export const TERMS_VERSION = '2026-12-05-minuta-v1';

export const NOTICES = {
  'AV-01':
    'Estimativa com base nos dados e nas premissas indicados. Confira a operação e os tributos antes de faturar.',
  'AV-02':
    'O valor após os tributos desta operação não corresponde ao lucro da empresa. Custos, despesas e tributos fora do escopo não estão descontados.',
  'AV-03':
    'Em 2027, CBS e IBS começam a ser cobrados, mas ICMS e ISSQN ainda estão em transição. As premissas deste cálculo são editáveis e devem ser confirmadas para a operação.',
  'AV-04':
    'Alguns dados podem precisar de conferência. Destacamos os campos que não conseguimos identificar com segurança.',
  'AV-05':
    'Não encontramos [informação] neste documento. Complete o dado ou compartilhe esta pendência com seu contador.',
  'AV-06':
    'Valor sugerido para simulação. Confirme se ele corresponde à sua operação.',
  'AV-07':
    'Premissa não pacificada nacionalmente: varia conforme o entendimento de cada Estado e eventuais decisões. Consulte seu contador.',
  'AV-08':
    'Este cálculo utiliza [premissa] ainda pendente de confirmação para 01/01/2027. A proposta será identificada como baseada nessa premissa.',
  'AV-09':
    'Esta proposta utiliza premissas tributárias identificadas como provisórias. Elas aparecerão no documento. Deseja gerar essa versão?',
  'AV-10':
    'Há uma nova versão de regra que pode afetar este cálculo. O documento salvo mantém a versão anterior. Revise as diferenças antes de gerar uma nova proposta.',
  'AV-11':
    'Créditos estimados conforme as informações do comprador e a operação indicada. O aproveitamento depende dos requisitos legais e da documentação fiscal; não é automático e não altera o valor a pagar. Este quadro não é garantia de creditamento nem parecer fiscal.',
  'AV-12':
    'Demonstrativo estimativo para a operação e as premissas identificadas. Não substitui a nota fiscal nem a apuração tributária. Esta proposta foi elaborada com base nas informações disponíveis na data da geração; mudanças legislativas, regulamentares, administrativas ou judiciais, alterações de cadastro, benefícios fiscais ou características da operação podem alterar o resultado. Créditos sujeitos aos requisitos legais. Vigência tributária: a partir de 01/01/2027. Regras: [versão]. Recomenda-se validação pelo responsável fiscal/contábil antes do faturamento.',
  'AV-13':
    'Não foi possível concluir o cálculo deste item. Seus dados foram preservados. Confira a pendência ou envie o código [ID] ao suporte.',
  'AV-13-UNSAVED':
    'Não foi possível concluir o cálculo deste item e o salvamento no servidor falhou neste momento. Use a exportação local abaixo para guardar os dados já informados ou envie o código [ID] ao suporte.',
  'AV-14':
    'O destino da venda mudou. Vamos recalcular os tributos e os créditos estimados para esta operação.',
  'AV-15':
    'Esta versão ainda não calcula [particularidade]. Este item não foi incluído no cálculo. Próximo passo: [instrução].',
  'AV-16':
    'Este aplicativo produz simulações comerciais com base nos documentos importados, nos dados informados e nas premissas identificadas. Ele não realiza apuração fiscal, escrituração contábil, cálculo oficial de tributos, emissão de nota fiscal, parecer jurídico ou orientação profissional.',
  'AV-17':
    'Atualizamos a regra [nome] em [data]. Propostas anteriores mantêm a versão usada na época. Veja quais podem ser afetadas.',
} as const;

export type NoticeId = keyof typeof NOTICES;

export function formatNotice(id: NoticeId, vars: Record<string, string> = {}): string {
  let text: string = NOTICES[id];
  for (const [key, value] of Object.entries(vars)) {
    text = text.replaceAll(`[${key}]`, value);
  }
  return text;
}

export interface LegalDraftClause {
  id: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  title: string;
  internalStatus: 'MINUTA — revisão jurídica pendente' | 'Aprovado';
  text: string;
}

export const INITIAL_LEGAL_DRAFTS: LegalDraftClause[] = [
  {
    id: 'A',
    title: 'Finalidade',
    internalStatus: 'MINUTA — revisão jurídica pendente',
    text: 'A plataforma oferece ferramenta de simulação de preços e geração de documentos comerciais com base nos dados, no perfil da operação e nas premissas identificadas. O cenário desta versão compara operações de 2026 com o cenário vigente a partir de 01/01/2027. Os demonstrativos não constituem nota fiscal, declaração fiscal, apuração oficial ou homologação de crédito tributário.',
  },
  {
    id: 'B',
    title: 'Informações e conferência',
    internalStatus: 'MINUTA — revisão jurídica pendente',
    text: 'O usuário deverá fornecer documentos e informações que esteja autorizado a utilizar e conferir os dados extraídos, principalmente os destacados como pendentes ou sugeridos. A plataforma identificará as premissas utilizadas e disponibilizará meios para correção e comunicação de inconsistências. Parâmetros específicos podem depender da informação ou conferência de profissional habilitado.',
  },
  {
    id: 'C',
    title: 'Alterações normativas e versões',
    internalStatus: 'MINUTA — revisão jurídica pendente',
    text: 'Resultados refletem os dados e a versão de regras registrados no documento. Alterações legais, regulamentares, administrativas ou judiciais podem modificar o tratamento de uma operação. Atualizações serão identificadas conforme o processo efetivamente mantido pelo prestador. Documentos anteriores preservarão suas versões; o recálculo produzirá nova versão, com indicação das alterações pertinentes.',
  },
  {
    id: 'D',
    title: 'Créditos do comprador',
    internalStatus: 'MINUTA — revisão jurídica pendente',
    text: 'O quadro comercial apresenta créditos estimados segundo as informações disponíveis sobre o comprador e a aquisição. O efetivo aproveitamento depende das condições legais, documentais e de apuração aplicáveis. O crédito estimado não altera o total a pagar ao fornecedor nem assegura disponibilidade imediata de caixa. Campos sem informação suficiente serão identificados como pendentes.',
  },
  {
    id: 'E',
    title: 'Inconsistências e responsabilidades',
    internalStatus: 'MINUTA — revisão jurídica pendente',
    text: 'Inconsistências podem ser comunicadas pelo canal de suporte indicado na plataforma. O prestador deverá analisar ocorrências, informar as medidas pertinentes e corrigir falhas sob sua responsabilidade, observadas a contratação e a legislação aplicável. A conferência das informações fornecidas pelo usuário não afasta os deveres legais do prestador, e estes termos não excluem direitos que não possam ser validamente afastados por contrato.',
  },
  {
    id: 'F',
    title: 'Documentos e dados pessoais',
    internalStatus: 'MINUTA — revisão jurídica pendente',
    text: 'Os documentos e os dados pessoais neles contidos serão tratados para as finalidades informadas na Política de Privacidade, com controles de acesso e compartilhamento compatíveis com o serviço. A política identificará o prestador, os contatos, os fornecedores envolvidos quando aplicável, os critérios de retenção e os meios para exercício de direitos. O tratamento não será ampliado para treinamento de modelos ou publicidade por padrão.',
  },
];

// Lista de expressões proibidas (seção 20.2) usada exclusivamente pelo verificador T20
export const PROHIBITED_PHRASES_20_2 = [
  'não nos responsabilizamos por qualquer erro',
  'você assume integralmente todos os riscos',
  'cálculo 100% garantido',
  'crédito garantido',
  'liberado automaticamente',
  'aprovado pelo fisco',
  'leis atualizadas automaticamente',
  'blindagem jurídica',
  'cálculo oficial',
  'sem risco',
  'a lei determina este preço',
  'serve para qualquer empresa ou operação',
] as const;

export const OFFICIAL_REFERENCES = [
  {
    title: 'LC 214/2025 (Texto compilado — CBS e IBS; arts. 12, 47 e 48)',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
    scope: 'CBS, IBS e regras de aproveitamento de créditos',
  },
  {
    title: 'LC 190/2022 e LC 87/1996 (DIFAL nas operações interestaduais)',
    url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp190.htm',
    scope: 'DIFAL e FCP em operações interestaduais para consumidor final',
  },
  {
    title: 'Receita Federal — Reforma Tributária do Consumo',
    url: 'https://www.gov.br/receitafederal/pt-br/assuntos/reforma-tributaria',
    scope: 'Orientações técnicas, leiautes de NF-e e listas consultivas de NCM',
  },
  {
    title: 'Senado Federal — Referência da alíquota CBS/IBS',
    url: 'https://www12.senado.leg.br/',
    scope: 'Tramitação e análise da referência calculada pelo TCU',
  },
  {
    title: 'Sefaz das UFs e Nota Técnica NF-e (Base do ICMS em 2027)',
    url: 'https://www.nfe.fazenda.gov.br/portal/principal.aspx',
    scope: 'Inclusão ou não de CBS/IBS na base do ICMS por UF',
  },
  {
    title: 'CDC (Lei 8.078/1990, arts. 25 e 51) e LGPD (Lei 13.709/2018)',
    url: 'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm',
    scope: 'Conformidade jurídica e proteção de dados pessoais',
  },
];
