/**
 * Consulta pré-cadastro de CNPJ na Receita para o assistente `Nova empresa` (T-0240):
 * - Rota `POST /v1/plataforma/receita/consultar-cnpj` (ação `plataforma.empresa.criar`, `transacoes: 'sem_transacao'`);
 * - Não exige empresa/tenant prévio; consulta BrasilAPI e fallback CNPJ.ws (injetável em testes sem rede);
 * - Remove CPF eventual de razão social de MEI e devolve `ConsultarCnpjPlataformaResposta` com `fuso_sugerido`.
 * - Nunca grava nem loga CNPJ ou dado pessoal.
 */
import {
  CAMINHO_CONSULTAR_CNPJ_PLATAFORMA,
  ConsultarCnpjPlataformaEntrada,
  ConsultarCnpjPlataformaResposta,
  definirPluginPlataforma,
  definirRotaPlataforma,
  ErroApi,
  fusoSugeridoPorUf,
  UFS,
  type PluginPlataforma,
} from '@macuxierp/platform-sdk';

const TIMEOUT_MS = 5000;
const UFS_SET = new Set<string>(UFS);

export type BuscarReceitaHttp = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export type ConsultarCnpjAvulsoFn = (cnpj: string) => Promise<ConsultarCnpjPlataformaResposta>;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const digitos = (v: unknown): string => String(v ?? '').replace(/\D/g, '');
const dig = (v: unknown, n: number): string | null => {
  const s = digitos(v);
  return s.length === n ? s : null;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const sim = (v: unknown): boolean | null =>
  typeof v === 'boolean'
    ? v
    : typeof v === 'string'
      ? /^s(im)?$/i.test(v.trim())
        ? true
        : /^n([aã]o)?$/i.test(v.trim())
          ? false
          : null
      : null;

function removerCpfTexto(texto: string | null): string | null {
  if (!texto) return null;
  const limpo = texto
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return limpo || null;
}

function dataIso(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
}

function ufValida(v: unknown): (typeof UFS)[number] | null {
  const s = str(v)?.toUpperCase() ?? null;
  return s && UFS_SET.has(s) ? (s as (typeof UFS)[number]) : null;
}

function regimeDe(opcaoMei: boolean | null, opcaoSimples: boolean | null): 'mei' | 'simples' | 'normal' | null {
  if (opcaoMei === true) return 'mei';
  if (opcaoSimples === true) return 'simples';
  if (opcaoSimples === false) return 'normal';
  return null;
}

function cnaesSecundariosDe(v: unknown, chave: string, principal: string | null): string[] {
  if (!Array.isArray(v)) return [];
  const res = new Set<string>();
  for (const item of v) {
    const c = dig(obj(item)[chave], 7);
    if (c && c !== principal) res.add(c);
  }
  return [...res];
}

export function normalizarRespostaReceitaAvulsa(
  fonte: 'brasilapi' | 'receita-aberta',
  bruto: Record<string, unknown>,
  cnpj: string,
  consultadoEm: string,
): ConsultarCnpjPlataformaResposta {
  if (fonte === 'receita-aberta') {
    const est = obj(bruto.estabelecimento);
    const cidade = obj(est.cidade);
    const uf = ufValida(obj(est.estado).sigla);
    const cnaePrincipal = dig(obj(est.atividade_principal).id, 7);
    const tel = digitos(est.telefone1) ? `${digitos(est.ddd1)}${digitos(est.telefone1)}` : null;
    const simples = obj(bruto.simples);
    return ConsultarCnpjPlataformaResposta.parse({
      cnpj,
      razao_social: removerCpfTexto(str(bruto.razao_social)),
      nome_fantasia: removerCpfTexto(str(est.nome_fantasia)),
      situacao_cadastral: str(est.situacao_cadastral),
      data_situacao_cadastral: dataIso(est.data_situacao_cadastral),
      data_abertura: dataIso(est.data_inicio_atividade) ?? dataIso(est.abertura) ?? dataIso(bruto.abertura),
      porte: str(obj(bruto.porte).descricao),
      natureza_juridica: str(obj(bruto.natureza_juridica).descricao),
      cnae_principal: cnaePrincipal,
      cnae_secundarios: cnaesSecundariosDe(est.atividades_secundarias, 'id', cnaePrincipal),
      regime_receita: regimeDe(sim(simples.mei), sim(simples.simples)),
      email: str(est.email)?.toLowerCase() ?? null,
      telefone: tel && (tel.length === 10 || tel.length === 11) ? tel : null,
      logradouro: str([est.tipo_logradouro, est.logradouro].filter(Boolean).join(' ')),
      numero: str(est.numero),
      complemento: str(est.complemento),
      bairro: str(est.bairro),
      municipio: str(cidade.nome),
      municipio_ibge: dig(cidade.ibge_id, 7),
      uf,
      cep: dig(est.cep, 8),
      fuso_sugerido: fusoSugeridoPorUf(uf),
      fonte,
      consultado_em: consultadoEm,
    });
  }

  const uf = ufValida(bruto.uf);
  const cnaePrincipal = dig(bruto.cnae_fiscal, 7);
  const tel = digitos(bruto.ddd_telefone_1) || null;
  return ConsultarCnpjPlataformaResposta.parse({
    cnpj,
    razao_social: removerCpfTexto(str(bruto.razao_social)),
    nome_fantasia: removerCpfTexto(str(bruto.nome_fantasia)),
    situacao_cadastral: str(bruto.descricao_situacao_cadastral),
    data_situacao_cadastral: dataIso(bruto.data_situacao_cadastral),
    data_abertura: dataIso(bruto.data_inicio_atividade),
    porte: str(bruto.porte),
    natureza_juridica: str(bruto.natureza_juridica),
    cnae_principal: cnaePrincipal,
    cnae_secundarios: cnaesSecundariosDe(bruto.cnaes_secundarios, 'codigo', cnaePrincipal),
    regime_receita: regimeDe(sim(bruto.opcao_pelo_mei), sim(bruto.opcao_pelo_simples)),
    email: str(bruto.email)?.toLowerCase() ?? null,
    telefone: tel && (tel.length === 10 || tel.length === 11) ? tel : null,
    logradouro: str([bruto.descricao_tipo_de_logradouro, bruto.logradouro].filter(Boolean).join(' ')),
    numero: str(bruto.numero),
    complemento: str(bruto.complemento),
    bairro: str(bruto.bairro),
    municipio: str(bruto.municipio),
    municipio_ibge: dig(bruto.codigo_municipio_ibge, 7),
    uf,
    cep: dig(bruto.cep, 8),
    fuso_sugerido: fusoSugeridoPorUf(uf),
    fonte,
    consultado_em: consultadoEm,
  });
}

export function criarConsultarCnpjAvulsoHttp(
  buscar: BuscarReceitaHttp = fetch as unknown as BuscarReceitaHttp,
  agora: () => Date = () => new Date(),
): ConsultarCnpjAvulsoFn {
  const fontes: readonly { id: 'brasilapi' | 'receita-aberta'; url: (cnpj: string) => string }[] = [
    { id: 'brasilapi', url: (c) => `https://brasilapi.com.br/api/cnpj/v1/${c}` },
    { id: 'receita-aberta', url: (c) => `https://publica.cnpj.ws/cnpj/${c}` },
  ];

  return async (cnpj: string) => {
    let naoEncontrado = false;
    for (const f of fontes) {
      try {
        const r = await buscar(f.url(cnpj), {
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { accept: 'application/json', 'user-agent': 'macuxi-erp' },
        });
        if (r.status === 404) {
          naoEncontrado = true;
          continue;
        }
        if (!r.ok) continue;
        const json = (await r.json()) as Record<string, unknown>;
        return normalizarRespostaReceitaAvulsa(f.id, json, cnpj, agora().toISOString());
      } catch {
        // tenta a fonte de reserva
      }
    }
    if (naoEncontrado) {
      throw new ErroApi(404, 'NAO_ENCONTRADO', 'CNPJ não encontrado na Receita Federal.');
    }
    throw new ErroApi(503, 'FONTE_INDISPONIVEL', 'Consulta à Receita indisponível no momento. Preencha os campos manualmente ou tente novamente.');
  };
}

export function pluginReceitaAvulsaPlataforma(
  deps: { consultarCnpjAvulso?: ConsultarCnpjAvulsoFn } = {},
): PluginPlataforma {
  const consultar = deps.consultarCnpjAvulso ?? criarConsultarCnpjAvulsoHttp();
  return definirPluginPlataforma([
    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHO_CONSULTAR_CNPJ_PLATAFORMA,
      acao: 'plataforma.empresa.criar',
      transacoes: 'sem_transacao',
      corpo: ConsultarCnpjPlataformaEntrada,
      async executar(_c, { corpo }) {
        const dados = await consultar(corpo.cnpj);
        return {
          status: 200,
          cabecalhos: { 'cache-control': 'no-store' },
          corpo: dados,
        };
      },
    }),
  ]);
}
