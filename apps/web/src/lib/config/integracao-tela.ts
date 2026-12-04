/**
 * Tela única Plataforma › Integração (T-0166, fase 1), parte pura: situação, colunas e ações da janela Entidades (RN-INF-14),
 * texto do Testar conexão e o JSON modelo. Só contagens, datas e estados: nenhum dado de cadastro (ADR 0013).
 */
import { ENTIDADES_ENTRADA, ENTIDADES_ENVIO_FDV, type EntidadeEnvioFdv, type EntidadeEntradaResumo, type PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import { PAYLOADS_HUB, type EntidadeHub } from '@macuxierp/platform-sdk/hub-v1';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import {
  ENTIDADES_DA_JANELA, ROTULO_ENTIDADE, ROTULO_SITUACAO_CADASTRO, TEXTO_SEM_CARGA, entidadeAindaNaoIntegrada, motivoCurtoEnvioParado, seloDaSituacao, situacaoDaEntidade, textoColunaLotes, textoDaUltimaCarga,
  type TomSeloErp,
} from '@macuxierp/integracao-fdv/web';
import type { AcaoMenu } from '@macuxierp/ui';
import { z } from 'zod';
import { motivoEnvioParado } from './cadastros-fdv';
import { ROTULO_REENVIAR_TUDO, ROTULO_VISUALIZAR_LOG, rotuloComLote, type LinhaCadastroFdv } from './integracao-fdv';
import { cadastroDoZerar } from './operacao-fdv';

/** Sentido da integração: a entrada (cliente → ERP) só recebe; a saída (ERP → FDV) também reenvia. */
export type Sentido = 'entrada' | 'saida';

export interface SituacaoEntidade { texto: string; tom: TomSeloErp }

/** Entidades da janela que o Hub ainda não integra (decisão do dono do produto): o rótulo vem da web, o `ROTULO_ENTIDADE` do módulo só tem as do Hub. */
const ROTULO_NAO_INTEGRADA: Readonly<Record<string, string>> = { tabela_escalonada: 'Tabela escalonada', transportadora: 'Transportadoras', rota: 'Rotas' };
const rotuloDaEntidade = (e: string): string => (ROTULO_ENTIDADE as Readonly<Record<string, string>>)[e] ?? ROTULO_NAO_INTEGRADA[e] ?? e;

export interface LinhaEntidade {
  id: string;
  rotulo: string;
  sentido: Sentido;
  ligada: boolean;
  situacao: SituacaoEntidade;
  /** Motivo curto sob o nome, só no Envio parado. */
  motivo: string | null;
  ultimaCarga: string;
  lotes: string;
  registros: string;
  comErro: string;
  enviando: boolean;
  pausada: boolean;
  /** A entidade ainda não tem integração: sem Ações. */
  naoIntegrada: boolean;
  /** Entidades do ERP que o Baixar documentação e o Reenviar tudo usam. */
  entidades: readonly string[];
}

const n = (v: number) => v.toLocaleString('pt-BR');

/** O que as duas direções entregam; a situação, o selo, o tom e a data saem daqui, pelas funções do integracao-fdv (RN-INF-14). */
interface DadosDaLinha {
  entidade: string;
  sentido: Sentido;
  ligada: boolean;
  envioParadoMotivo?: string | null;
  enviando: boolean;
  pausada?: boolean;
  /** Resumo da carga; nulo = sem carga. */
  carga: { ultimaEm: string | null; lotes: number; registros: number; aceitos: number; comErro: number } | null;
  entidades?: readonly string[];
}

function linhaDaJanela(d: DadosDaLinha, fuso: string): LinhaEntidade {
  const c = d.carga;
  const carregada = c?.ultimaEm != null;
  const comErro = c?.comErro ?? 0;
  const entrada = { entidade: d.entidade, ligada: d.ligada, comErro, envioParadoMotivo: d.envioParadoMotivo ?? null, enviando: d.enviando, registros: c?.registros ?? 0 };
  const chave = situacaoDaEntidade(entrada);
  const motivo = chave === 'envio_parado' ? motivoCurtoEnvioParado(d.envioParadoMotivo) : '';
  return {
    id: d.entidade,
    rotulo: rotuloDaEntidade(d.entidade),
    sentido: d.sentido,
    ligada: d.ligada,
    situacao: seloDaSituacao(chave),
    motivo: motivo || null,
    ultimaCarga: textoDaUltimaCarga(c?.ultimaEm, null, fuso),
    lotes: textoColunaLotes(c?.lotes ?? 0, carregada),
    registros: carregada ? `${n(c!.aceitos)} de ${n(c!.registros)}` : TEXTO_SEM_CARGA,
    comErro: carregada ? n(comErro) : TEXTO_SEM_CARGA,
    enviando: chave === 'enviando',
    pausada: d.pausada ?? false,
    naoIntegrada: entidadeAindaNaoIntegrada(d.entidade),
    entidades: d.entidades ?? [d.entidade],
  };
}

/** Só as entidades da fase 1 (ENTIDADES_DA_JANELA, ADR 0014 §2), na ordem de carga do domínio. */
const naJanela = (entidade: string): number => (ENTIDADES_DA_JANELA as readonly string[]).indexOf(entidade);
// As cinco linhas adicionais da janela não são cadastros configuráveis na API.
const somenteNaJanela = ENTIDADES_DA_JANELA.filter(e => !(ENTIDADES_ENVIO_FDV as readonly string[]).includes(e));

type ResumoSaida = { entidade: string; ultima_carga_em: string | null; lotes: number; registros?: number; aceitos?: number; com_erro: number; enviando?: boolean; envio_parado_motivo?: string | null };

/**
 * Linhas da saída (ERP → FDV): a ficha de cada cadastro (`linhasCadastros`) com o resumo da carga, e a situação, o selo e a data pelo
 * integracao-fdv (RN-INF-14). Sem resumo, a falha da ficha vale como lote que falhou. Tabela escalonada, Transportadoras e Rotas entram como
 * "Ainda não integrado"; Títulos e Notas sem registro aguardam a 1ª nota (TST-0018).
 */
export function linhasEntidadesSaida(linhas: readonly LinhaCadastroFdv[], resumo: { cadastros: readonly ResumoSaida[] } | null, fuso: string): LinhaEntidade[] {
  const por = new Map((resumo?.cadastros ?? []).map((r) => [r.entidade, r]));
  const doHub = linhas.filter((l) => (ENTIDADES_ENVIO_FDV as readonly string[]).includes(l.entidade)).map((l) => {
    const r = por.get(l.entidade);
    const linha = linhaDaJanela({
      entidade: l.entidade, sentido: 'saida', ligada: l.ligada, envioParadoMotivo: motivoEnvioParado(l, r as never), enviando: l.loteEmVoo || r?.enviando === true, pausada: l.pausada,
      carga: r ? { ultimaEm: r.ultima_carga_em, lotes: r.lotes, registros: r.registros ?? 0, aceitos: r.aceitos ?? 0, comErro: r.com_erro } : null,
    }, fuso);
    // sem o resumo, o texto da falha da ficha é o motivo
    return linha.situacao.texto === ROTULO_SITUACAO_CADASTRO.envio_parado.texto && !r && l.falha ? { ...linha, motivo: `${l.falha.motivo} ${l.falha.acao}`.trim() || null } : linha;
  });
  const sem = somenteNaJanela.map((e) => linhaDaJanela({
    entidade: e, sentido: 'saida', ligada: !entidadeAindaNaoIntegrada(e), enviando: false, carga: null,
  }, fuso));
  return [...doHub, ...sem].sort((a, b) => naJanela(a.id) - naJanela(b.id));
}

/** Resumo de uma entidade da entrada que a tela precisa (o `EntidadeEntradaResumo` do SDK, T-0166). */
type ResumoEntrada = Pick<EntidadeEntradaResumo, 'entidade' | 'ultima_carga_em' | 'lotes' | 'registros' | 'aceitos' | 'com_erro' | 'recebendo'>;

/**
 * Linhas da entrada (sistema do cliente → ERP), pela leitura agregada `GET .../entrada/entidades` (uma linha por entidade da fase 1, na
 * ordem de carga). A entrada não liga nem desliga e não reenvia: quem envia é o cliente. Sem a leitura (`null`), as linhas vêm sem carga.
 */
export function linhasEntidadesEntrada(leitura: { entidades: readonly ResumoEntrada[] } | null, fuso: string): LinhaEntidade[] {
  const por = new Map((leitura?.entidades ?? []).map((r) => [r.entidade as string, r]));
  return ENTIDADES_DA_JANELA.filter((e) => (ENTIDADES_ENTRADA as readonly string[]).includes(e) || somenteNaJanela.includes(e)).map((e) => {
    const r = por.get(e);
    return linhaDaJanela({
      entidade: e, sentido: 'entrada', ligada: true, enviando: r?.recebendo === true,
      carga: r ? { ultimaEm: r.ultima_carga_em, lotes: r.lotes, registros: r.registros, aceitos: r.aceitos, comErro: r.com_erro } : null,
      entidades: ENTIDADES_DO_CADASTRO_ENTRADA[e] ?? [e],
    }, fuso);
  });
}

/** O JSON modelo de Clientes leva também o endereço (a entidade do ERP que vem junto no mesmo lote). */
const ENTIDADES_DO_CADASTRO_ENTRADA: Readonly<Record<string, readonly string[]>> = { cliente: ['cliente', 'cliente_endereco'] };

/** Alguma linha em "Enviando…": a janela relê sozinha a cada 15 s enquanto isso (pedido de 01/12). */
export const INTERVALO_RELEITURA_MS = 15_000;
export const haEnviando = (linhas: readonly Pick<LinhaEntidade, 'enviando'>[]): boolean => linhas.some((l) => l.enviando);

/** "Atualizado às 06:58" no fuso da empresa. */
export function textoAtualizadoAs(instante: Date, fuso: string): string {
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instante);
  return `Atualizado às ${hora}`;
}

/** IN3: o Analista (consulta_equipe) vê, baixa a documentação, atualiza e testa; o Administrador faz tudo. */
export interface PermissaoTela { operar: boolean; podeZerar: boolean }

/**
 * Ações ▾ de uma linha da janela Entidades: Baixar documentação (JSON modelo), Visualizar log, Reprocessar e Reenviar tudo (só na saída),
 * Desligar/Ligar (só na saída). O que o Analista não pode não aparece.
 */
export function acoesDaEntidade(l: LinhaEntidade, o: PermissaoTela & { bloqueado?: boolean; licenciado?: boolean }): Omit<AcaoMenu, 'aoAcionar'>[] {
  if (l.naoIntegrada || somenteNaJanela.some(e => e === l.id)) return [];
  const saida = l.sentido === 'saida';
  const bloqueado = o.bloqueado === true || o.licenciado === false;
  const itens: (Omit<AcaoMenu, 'aoAcionar'> & { aqui: boolean })[] = [
    { chave: 'documentacao', rotulo: 'Baixar documentação (JSON modelo)', aqui: true },
    { chave: 'log', rotulo: ROTULO_VISUALIZAR_LOG, aqui: true, desabilitado: o.licenciado === false },
    { chave: 'reprocessar', rotulo: rotuloComLote(l.enviando, 'Reprocessar'), aqui: saida && o.operar, desabilitado: bloqueado || l.enviando },
    { chave: 'reenviar-tudo', rotulo: rotuloComLote(l.enviando, ROTULO_REENVIAR_TUDO), aqui: saida && o.operar && l.ligada, desabilitado: bloqueado || l.enviando },
    { chave: 'retomar', rotulo: 'Tentar de novo', aqui: saida && o.operar && l.pausada && l.ligada, desabilitado: bloqueado },
    { chave: 'ligar', rotulo: l.ligada ? 'Desligar' : 'Ligar', aqui: saida && o.operar, perigo: l.ligada, desabilitado: bloqueado },
    // a Árvore do catálogo não tem Zerar (CADASTRO_ZERAR_POR_ENTIDADE_FDV.catalogo_no é nulo)
    { chave: 'zerar', rotulo: 'Zerar', aqui: saida && o.podeZerar && cadastroDoZerar(l.id as EntidadeEnvioFdv) !== null, perigo: true, desabilitado: bloqueado },
  ];
  return itens.filter((i) => i.aqui).map(({ aqui: _aqui, ...i }) => i);
}

// ---- Testar conexão ----

export interface RetornoTeste { ok: boolean; texto: string }
const horaMinuto = (iso: string | Date, fuso: string): string => new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

export const testeFuncionou = (instante: string | Date, fuso: string, texto: 'resposta' | 'uso' = 'resposta'): RetornoTeste =>
  ({ ok: true, texto: texto === 'resposta' ? `Conexão funcionando. Resposta às ${horaMinuto(instante, fuso)}.` : `Conexão funcionando. Último uso da chave às ${horaMinuto(instante, fuso)}.` });
export const testeFalhou = (motivo: string): RetornoTeste => ({ ok: false, texto: `Falhou: ${motivo.replace(/[.\s]+$/, '')}.` });
export const MOTIVO_SEM_RESPOSTA = 'o Macuxi FDV não respondeu a tempo';
export const MOTIVO_CHAVE_SEM_USO = 'a chave ainda não foi usada';

/** O sinal do FDV passou do pedido do teste? (`ligacoes.saida.contato.ultimo_contato_em` > `pedido_em`); devolve o instante do sinal. */
export function sinalDepoisDoPedido(l: LigacoesResposta | null, pedidoEm: string): string | null {
  const em = l?.saida.contato.ultimo_contato_em ?? null;
  return em !== null && Date.parse(em) > Date.parse(pedidoEm) ? em : null;
}
export const TENTATIVAS_TESTE = 15;
export const INTERVALO_TESTE_MS = 2_000;

/** IN2 / v0.3.46: último uso da chave de entrada considerando ultimo_uso_em, sinal e lotes do conector; nulo só quando nunca houve envio nem sinal. */
export function ultimoUsoEmEntrada(l: PortalEntradaLeitura | null, conectorId: string): string | null {
  if (!l) return null;
  const cred = l.credenciais.find((x) => x.conector_id === conectorId && x.revogada_em === null);
  if (!cred) return null;
  const vivas = l.credenciais.filter((x) => x.revogada_em === null);
  const lotesConector = l.lotes.filter((x) => (x.conector_id ? x.conector_id === conectorId : vivas.length <= 1));
  const ultimoLote = lotesConector.reduce<string | null>((m, x) => (m === null || Date.parse(x.recebido_em) > Date.parse(m) ? x.recebido_em : m), null);
  const candidatos = [
    cred.ultimo_uso_em ?? null,
    cred.ultimo_sinal_em ?? null,
    l.ultimo_sinal?.conector_id === conectorId ? l.ultimo_sinal.em : null,
    cred.ultimo_lote_em ?? null,
    ultimoLote,
  ].filter((x): x is string => typeof x === 'string' && x.length > 0);
  return candidatos.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

// ---- JSON modelo ----

type Def = { typeName?: string; innerType?: z.ZodTypeAny; schema?: z.ZodTypeAny; type?: z.ZodTypeAny; values?: unknown; options?: z.ZodTypeAny[]; value?: unknown; checks?: { kind: string }[]; shape?: () => Record<string, z.ZodTypeAny> };

/** Exemplo de valor a partir de um schema Zod 3: a estrutura é a do contrato; os valores são só de forma (texto, 0, true), nunca dado real. */
export function exemploDoSchema(s: z.ZodTypeAny): unknown {
  const d = (s as unknown as { _def: Def })._def;
  switch (d.typeName) {
    case 'ZodObject': return Object.fromEntries(Object.entries(d.shape!()).map(([k, v]) => [k, exemploDoSchema(v)]));
    case 'ZodOptional': case 'ZodNullable': case 'ZodDefault': return exemploDoSchema(d.innerType!);
    case 'ZodEffects': return exemploDoSchema(d.schema!);
    case 'ZodArray': return [exemploDoSchema(d.type!)];
    case 'ZodString': return d.checks?.some((c) => c.kind === 'datetime') ? '2026-01-01T00:00:00.000Z' : d.checks?.some((c) => c.kind === 'uuid') ? '00000000-0000-4000-8000-000000000000' : 'texto';
    case 'ZodNumber': return 0;
    case 'ZodBoolean': return true;
    case 'ZodLiteral': return d.value;
    case 'ZodEnum': return (d.values as unknown[])[0];
    case 'ZodUnion': return exemploDoSchema(d.options![0]!);
    default: return null;
  }
}

/** Nome do arquivo do modelo: `modelo-produtos.json`. */
export const nomeArquivoModelo = (rotulo: string): string => `modelo-${rotulo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.json`;

/** JSON modelo de uma entidade (ou das duas de um cadastro) a partir do contrato Zod do Hub. Entidade sem contrato = sem modelo (null). */
export function modeloJson(entidades: readonly string[]): string | null {
  const itens = entidades.filter((e): e is EntidadeHub => Object.hasOwn(PAYLOADS_HUB, e));
  if (itens.length === 0) return null;
  const um = (e: EntidadeHub) => ({ entidade: e, registros: [{ ...(exemploDoSchema(PAYLOADS_HUB[e as keyof typeof PAYLOADS_HUB]) as object) }] });
  return `${JSON.stringify(itens.length === 1 ? um(itens[0]!) : itens.map(um), null, 2)}\n`;
}
