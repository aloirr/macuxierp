/**
 * Rotas Superadmin `/v1/plataforma/ia/provedores*` — Paridade Assistente IA (`ADR 0090`, migração `0140`).
 *
 * Segurança:
 * - Todas as ações são exclusivas do Master (`superadmin`, `ASSUNTO_DA_ACAO_PLATAFORMA = null`) e revalidadas no SQL
 *   via `plataforma.exigir_perfil_master()` (`MXS01`/`MXS13`).
 * - Cifragem em AES-256-GCM com subchave HKDF-SHA256 (`plataforma.ia_provedor.chave_api@v1`) derivada de
 *   `MACUXIERP_CHAVE_IA` (`c.chaveIa`) e AAD `plataforma.ia_provedor|<provedor>|<id>`. Subchave zerada em `finally`.
 * - Nenhuma rota devolve a chave em claro nem ecoa segredo em logs ou mensagens de erro; respostas sempre `no-store`.
 * - Teste de conexão usa adaptador injetável (`testarProvedor`) e allowlist estrita de hosts HTTPS oficiais.
 */
import {
  CAMINHOS_IA_PLATAFORMA,
  cifrarCampo,
  decifrarCampo,
  DefinirAtivoProvedorIaEntrada,
  definirRotaPlataforma,
  derivarSubchave,
  ErroApi,
  erros,
  FINALIDADE_IA_PROVEDOR_CHAVE_API,
  HOSTS_OFICIAIS_IA,
  ListarProvedoresIaResposta,
  mascararChaveIa,
  montarAadProvedorIa,
  ProvedorIaResumo,
  ProvedorIaSchema,
  SalvarProvedorIaEntrada,
  TestarProvedorIaResposta,
  type ProvedorIa,
  type RotaPlataforma,
  type Transacao,
} from '@macuxierp/platform-sdk';

const NO_STORE = Object.freeze({ 'cache-control': 'no-store', pragma: 'no-cache' });
const semCache = <T>(corpo: T, status = 200) => ({ status, corpo, cabecalhos: NO_STORE });

export interface ResultadoTesteProvedorIa {
  ok: boolean;
  mensagem: string;
}

export type TestadorProvedorIa = (p: {
  provedor: ProvedorIa;
  modelo: string;
  chaveApi: string;
}) => Promise<ResultadoTesteProvedorIa>;

export interface LinhaProvedorIaSql {
  id: string;
  provedor: ProvedorIa;
  modelo_padrao: string;
  ativo: boolean;
  tem_chave: boolean;
  chave_prefixo: string | null;
  testado_em: Date | string | null;
  ultimo_teste_ok: boolean | null;
  ultimo_teste_mensagem: string | null;
  updated_at: Date | string;
}

export interface LinhaSegredoProvedorIaSql {
  id: string;
  provedor: ProvedorIa;
  modelo_padrao: string;
  ativo: boolean;
  chave_cifrada: Buffer | Uint8Array | null;
  chave_versao: number | null;
  chave_prefixo: string | null;
}

function paraIso(v: Date | string | null): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function dtoProvedor(l: LinhaProvedorIaSql): ProvedorIaResumo {
  return ProvedorIaResumo.parse({
    id: l.id,
    provedor: l.provedor,
    modelo_padrao: l.modelo_padrao,
    ativo: Boolean(l.ativo),
    tem_chave: Boolean(l.tem_chave),
    chave_prefixo: l.chave_prefixo ?? null,
    testado_em: paraIso(l.testado_em),
    ultimo_teste_ok: l.ultimo_teste_ok === null ? null : Boolean(l.ultimo_teste_ok),
    ultimo_teste_mensagem: l.ultimo_teste_mensagem ?? null,
    updated_at: paraIso(l.updated_at) ?? new Date(0).toISOString(),
  });
}

function provedorDaRota(params: Readonly<Record<string, string | undefined>>): ProvedorIa {
  const r = ProvedorIaSchema.safeParse(params.provedor?.trim().toLowerCase());
  if (!r.success) throw erros.validacao({ provedor: 'Provedor inválido (use claude, chatgpt ou gemini).' });
  return r.data;
}

function exigirChaveIa(chave: Buffer | null | undefined): Buffer {
  if (!chave) {
    throw new ErroApi(
      503,
      'COFRE_IA_INDISPONIVEL',
      'Cofre de IA indisponível: configure MACUXIERP_CHAVE_IA no servidor.',
    );
  }
  return chave;
}

/**
 * Testa conectividade com a API oficial do provedor (allowlist estrita `HOSTS_OFICIAIS_IA`, timeout 10 s),
 * sem jamais ecoar a chave de API em mensagens ou erros.
 */
export async function testarProvedorIaHttp(
  p: { provedor: ProvedorIa; modelo: string; chaveApi: string },
  fetchFn: typeof fetch = fetch,
): Promise<ResultadoTesteProvedorIa> {
  const host = HOSTS_OFICIAIS_IA[p.provedor];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    let url: string;
    let headers: Record<string, string>;
    if (p.provedor === 'claude') {
      url = `https://${host}/v1/models?limit=1`;
      headers = { 'x-api-key': p.chaveApi, 'anthropic-version': '2023-06-01', Accept: 'application/json' };
    } else if (p.provedor === 'chatgpt') {
      url = `https://${host}/v1/models?limit=1`;
      headers = { Authorization: `Bearer ${p.chaveApi}`, Accept: 'application/json' };
    } else {
      // Gemini aceita a chave no cabeçalho x-goog-api-key (evita chave em querystring/logs de proxy).
      url = `https://${host}/v1beta/models?pageSize=1`;
      headers = { 'x-goog-api-key': p.chaveApi, Accept: 'application/json' };
    }
    const res = await fetchFn(url, { method: 'GET', headers, signal: controller.signal });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, mensagem: 'Chave de API recusada pelo provedor (401/403). Verifique a credencial.' };
    }
    if (!res.ok) {
      return { ok: false, mensagem: `Provedor respondeu HTTP ${res.status} ao validar credencial.` };
    }
    return { ok: true, mensagem: `Conexão confirmada com ${host} (modelo ${p.modelo}).` };
  } catch {
    return { ok: false, mensagem: `Não foi possível conectar a ${host} dentro do tempo limite.` };
  } finally {
    clearTimeout(timer);
  }
}

export interface RepositorioIaPlataforma {
  listar(tx: Transacao): Promise<LinhaProvedorIaSql[]>;
  obterSegredo(tx: Transacao, provedor: ProvedorIa): Promise<LinhaSegredoProvedorIaSql | null>;
  salvar(
    tx: Transacao,
    p: {
      provedor: ProvedorIa;
      modelo_padrao: string;
      chave_cifrada: Buffer | null;
      chave_prefixo: string | null;
      ativo: boolean | null;
      request_id: string;
    },
  ): Promise<LinhaProvedorIaSql>;
  definirAtivo(tx: Transacao, p: { provedor: ProvedorIa; ativo: boolean; request_id: string }): Promise<LinhaProvedorIaSql>;
  registrarTeste(tx: Transacao, p: { provedor: ProvedorIa; ok: boolean; mensagem: string; request_id: string }): Promise<LinhaProvedorIaSql>;
  revogar(tx: Transacao, p: { provedor: ProvedorIa; request_id: string }): Promise<LinhaProvedorIaSql>;
}

export class RepositorioIaPlataformaSql implements RepositorioIaPlataforma {
  async listar(tx: Transacao): Promise<LinhaProvedorIaSql[]> {
    return tx.consultar<LinhaProvedorIaSql>('SELECT * FROM plataforma.ia_provedores_listar()');
  }

  async obterSegredo(tx: Transacao, provedor: ProvedorIa): Promise<LinhaSegredoProvedorIaSql | null> {
    const [linha] = await tx.consultar<LinhaSegredoProvedorIaSql>('SELECT * FROM plataforma.ia_provedor_obter_segredo($1)', [provedor]);
    return linha ?? null;
  }

  async salvar(
    tx: Transacao,
    p: {
      provedor: ProvedorIa;
      modelo_padrao: string;
      chave_cifrada: Buffer | null;
      chave_prefixo: string | null;
      ativo: boolean | null;
      request_id: string;
    },
  ): Promise<LinhaProvedorIaSql> {
    const [linha] = await tx.consultar<LinhaProvedorIaSql>(
      'SELECT * FROM plataforma.ia_provedor_salvar($1, $2, $3, $4, $5, $6)',
      [p.provedor, p.modelo_padrao, p.chave_cifrada, p.chave_prefixo, p.ativo, p.request_id],
    );
    if (!linha) throw erros.naoEncontrado('Provedor de IA');
    return linha;
  }

  async definirAtivo(tx: Transacao, p: { provedor: ProvedorIa; ativo: boolean; request_id: string }): Promise<LinhaProvedorIaSql> {
    const [linha] = await tx.consultar<LinhaProvedorIaSql>(
      'SELECT * FROM plataforma.ia_provedor_definir_ativo($1, $2, $3)',
      [p.provedor, p.ativo, p.request_id],
    );
    if (!linha) throw erros.naoEncontrado('Provedor de IA');
    return linha;
  }

  async registrarTeste(tx: Transacao, p: { provedor: ProvedorIa; ok: boolean; mensagem: string; request_id: string }): Promise<LinhaProvedorIaSql> {
    const [linha] = await tx.consultar<LinhaProvedorIaSql>(
      'SELECT * FROM plataforma.ia_provedor_registrar_teste($1, $2, $3, $4)',
      [p.provedor, p.ok, p.mensagem, p.request_id],
    );
    if (!linha) throw erros.naoEncontrado('Provedor de IA');
    return linha;
  }

  async revogar(tx: Transacao, p: { provedor: ProvedorIa; request_id: string }): Promise<LinhaProvedorIaSql> {
    const [linha] = await tx.consultar<LinhaProvedorIaSql>(
      'SELECT * FROM plataforma.ia_provedor_revogar($1, $2)',
      [p.provedor, p.request_id],
    );
    if (!linha) throw erros.naoEncontrado('Provedor de IA');
    return linha;
  }
}

export interface DependenciasIaPlataforma {
  repo?: RepositorioIaPlataforma;
  testarProvedor?: TestadorProvedorIa;
}

export function rotasPlataformaIa(deps: DependenciasIaPlataforma = {}): readonly RotaPlataforma[] {
  const repo = deps.repo ?? new RepositorioIaPlataformaSql();
  const testar = deps.testarProvedor ?? testarProvedorIaHttp;

  return [
    definirRotaPlataforma({
      metodo: 'GET',
      caminho: CAMINHOS_IA_PLATAFORMA.provedores,
      acao: 'plataforma.ia.ver',
      async executar(c) {
        const linhas = await repo.listar(c.tx);
        const corpo = ListarProvedoresIaResposta.parse({
          cofre_disponivel: Boolean(c.chaveIa),
          provedores: linhas.map(dtoProvedor),
        });
        return semCache(corpo);
      },
    }),

    definirRotaPlataforma({
      metodo: 'PUT',
      caminho: CAMINHOS_IA_PLATAFORMA.provedor,
      acao: 'plataforma.ia.provedor_salvar',
      corpo: SalvarProvedorIaEntrada,
      async executar(c, { params, corpo }) {
        const provedor = provedorDaRota(params);
        let chaveCifrada: Buffer | null = null;
        let chavePrefixo: string | null = null;

        if (corpo.chave_api !== undefined) {
          const mestra = exigirChaveIa(c.chaveIa);
          const atual = await repo.obterSegredo(c.tx, provedor);
          if (!atual) throw erros.naoEncontrado('Provedor de IA');
          const subchave = derivarSubchave(mestra, FINALIDADE_IA_PROVEDOR_CHAVE_API);
          try {
            chaveCifrada = cifrarCampo({
              chave: subchave,
              tenantId: montarAadProvedorIa(provedor, atual.id),
              claro: corpo.chave_api,
            });
          } finally {
            subchave.fill(0);
          }
          chavePrefixo = mascararChaveIa(corpo.chave_api);
        }

        const salvo = await repo.salvar(c.tx, {
          provedor,
          modelo_padrao: corpo.modelo_padrao,
          chave_cifrada: chaveCifrada,
          chave_prefixo: chavePrefixo,
          ativo: corpo.ativo ?? null,
          request_id: c.request_id,
        });
        return semCache(dtoProvedor(salvo));
      },
    }),

    definirRotaPlataforma({
      metodo: 'PATCH',
      caminho: CAMINHOS_IA_PLATAFORMA.ativo,
      acao: 'plataforma.ia.provedor_ativar',
      corpo: DefinirAtivoProvedorIaEntrada,
      async executar(c, { params, corpo }) {
        const provedor = provedorDaRota(params);
        const atualizado = await repo.definirAtivo(c.tx, {
          provedor,
          ativo: corpo.ativo,
          request_id: c.request_id,
        });
        return semCache(dtoProvedor(atualizado));
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_IA_PLATAFORMA.testar,
      acao: 'plataforma.ia.provedor_testar',
      async executar(c, { params }) {
        const provedor = provedorDaRota(params);
        const mestra = exigirChaveIa(c.chaveIa);
        const segredo = await repo.obterSegredo(c.tx, provedor);
        if (!segredo) throw erros.naoEncontrado('Provedor de IA');
        if (!segredo.chave_cifrada) {
          throw new ErroApi(422, 'IA_SEM_CHAVE', 'Cadastre a chave de API antes de testar a conexão.');
        }

        const subchave = derivarSubchave(mestra, FINALIDADE_IA_PROVEDOR_CHAVE_API);
        let chaveApi: string;
        try {
          chaveApi = decifrarCampo({
            chave: subchave,
            tenantId: montarAadProvedorIa(provedor, segredo.id),
            cifrado: segredo.chave_cifrada,
          }).toString('utf8');
        } finally {
          subchave.fill(0);
        }

        const resultado = await testar({ provedor, modelo: segredo.modelo_padrao, chaveApi });
        const atualizado = await repo.registrarTeste(c.tx, {
          provedor,
          ok: resultado.ok,
          mensagem: resultado.mensagem,
          request_id: c.request_id,
        });
        const corpo = TestarProvedorIaResposta.parse({
          ok: resultado.ok,
          mensagem: resultado.mensagem,
          provedor: dtoProvedor(atualizado),
        });
        return semCache(corpo);
      },
    }),

    definirRotaPlataforma({
      metodo: 'POST',
      caminho: CAMINHOS_IA_PLATAFORMA.revogar,
      acao: 'plataforma.ia.provedor_revogar',
      async executar(c, { params }) {
        const provedor = provedorDaRota(params);
        const revogado = await repo.revogar(c.tx, { provedor, request_id: c.request_id });
        return semCache(dtoProvedor(revogado));
      },
    }),
  ];
}
