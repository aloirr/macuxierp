/**
 * Tela única Plataforma › Integração (T-0166, fase 1), parte pura: situação, colunas e ações da janela Entidades (RN-INF-14),
 * texto do Testar conexão e o JSON modelo. Só contagens, datas e estados: nenhum dado de cadastro (ADR 0013).
 */
import { plural, type PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import { PAYLOADS_HUB_CATALOGO, type EntidadeHub } from '@macuxierp/platform-sdk/hub-v1';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import type { LigacoesResposta } from '@macuxierp/integracao-fdv/contracts';
import type { AcaoMenu } from '@macuxierp/ui';
import { z } from 'zod';
import type { LinhaTabelaCadastroFdv } from './cadastros-fdv';
import { cadastroDaEntidade, ROTULO_REENVIAR_TUDO, ROTULO_VISUALIZAR_LOG, rotuloComLote } from './integracao-fdv';
import type { Tom } from './operacao-fdv';
import type { LinhaCarga } from './cargas';
import { cargaDaLinhaEntrada, lotesDoCadastro } from './ligacoes';

export const ROTULO_ARVORE_CATALOGO = 'Árvore do catálogo';
export const AUSENTE_TELA = '—';

/** Sentido da integração: a entrada (cliente → ERP) só recebe; a saída (ERP → FDV) também reenvia. */
export type Sentido = 'entrada' | 'saida';

export interface SituacaoEntidade { texto: string; tom: Tom }
export const SITUACOES_ENTIDADE = {
  desligado: { texto: 'Desligado', tom: 'neutro' },
  comErro: { texto: 'Com erro', tom: 'erro' },
  envioParado: { texto: 'Envio parado', tom: 'aviso' },
  enviando: { texto: 'Enviando…', tom: 'neutro' },
  emDia: { texto: 'Em dia', tom: 'sucesso' },
  semCarga: { texto: 'Sem carga', tom: 'neutro' },
} as const satisfies Record<string, SituacaoEntidade>;

/**
 * Precedência da Situação (RN-INF-14, EP1): Desligado > Com erro > Envio parado > Enviando… > Em dia. "Com erro" só quando a coluna
 * Com erro é maior que zero; pausa e lote que falhou, com a coluna em zero, são "Envio parado".
 */
export function situacaoDaEntidade(e: { ligada: boolean; comErro: number; parada: boolean; enviando: boolean }): SituacaoEntidade {
  if (!e.ligada) return SITUACOES_ENTIDADE.desligado;
  if (e.comErro > 0) return SITUACOES_ENTIDADE.comErro;
  if (e.parada) return SITUACOES_ENTIDADE.envioParado;
  if (e.enviando) return SITUACOES_ENTIDADE.enviando;
  return SITUACOES_ENTIDADE.emDia;
}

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
  /** Entidades do ERP que o Baixar documentação e o Reenviar tudo usam. */
  entidades: readonly string[];
}

const n = (v: number) => v.toLocaleString('pt-BR');

/** Última carga só com data e hora (o "· N lotes" tem coluna própria). */
export const textoDataCarga = (em: string | null | undefined, fuso: string): string => (em ? formatarDataHora(em, fuso) : AUSENTE_TELA);

/** Linhas da saída (ERP → FDV): a junção que já existe (cadastros-fdv) com a situação da RN-INF-14 e a coluna Lotes. */
export function linhasEntidadesSaida(linhas: readonly LinhaTabelaCadastroFdv[], resumo: { cadastros: readonly { entidade: string; ultima_carga_em: string | null; lotes: number; com_erro: number; enviando?: boolean }[] } | null, fuso: string): LinhaEntidade[] {
  const por = new Map((resumo?.cadastros ?? []).map((r) => [r.entidade as string, r]));
  return linhas.map((l) => {
    const r = por.get(l.entidade);
    const carregada = r?.ultima_carga_em != null;
    const comErro = r?.com_erro ?? 0;
    const enviando = l.loteEmVoo || r?.enviando === true;
    const situacao = situacaoDaEntidade({ ligada: l.ligada, comErro, parada: l.falha !== null, enviando });
    return {
      id: l.entidade,
      rotulo: l.entidade === ('catalogo_no' as string) ? ROTULO_ARVORE_CATALOGO : l.rotulo,
      sentido: 'saida' as const,
      ligada: l.ligada,
      situacao,
      motivo: situacao === SITUACOES_ENTIDADE.envioParado && l.falha ? `${l.falha.motivo} ${l.falha.acao}`.trim() : null,
      ultimaCarga: textoDataCarga(r?.ultima_carga_em, fuso),
      lotes: carregada ? n(r!.lotes) : AUSENTE_TELA,
      registros: l.linhas,
      comErro: carregada ? n(comErro) : AUSENTE_TELA,
      enviando,
      pausada: l.pausada,
      entidades: [l.entidade],
    };
  });
}

/** Entidades do ERP que cada cadastro recebido grava (o JSON modelo de Condições de pagamento leva forma e prazo). */
const ENTIDADES_DO_CADASTRO_ENTRADA: Readonly<Record<string, readonly string[]>> = { condicao_pagamento: ['forma_pagamento', 'prazo_pagamento'], cliente: ['cliente', 'cliente_endereco'] };

/**
 * Linhas da entrada (sistema do cliente → ERP): um cadastro por linha, com a última carga (planilha ou lote da API) e o "Com erro" do
 * último lote. A entrada não liga nem desliga e não reenvia: quem envia é o cliente. "Lotes" fica em "—" até a leitura agregada da
 * entrada existir (pendente do engenheiro-software); a coluna acompanha a da saída.
 */
export function linhasEntidadesEntrada(linhas: readonly LinhaCarga[], entrada: PortalEntradaLeitura | null, fuso: string): LinhaEntidade[] {
  return linhas.map((l) => {
    const lote = lotesDoCadastro(entrada?.lotes ?? [], l.cadastro)[0] ?? null;
    const c = cargaDaLinhaEntrada(l, lote, fuso);
    const comErro = c.comErro ?? 0;
    const carregada = c.ultima !== null;
    return {
      id: l.cadastro,
      rotulo: l.rotulo,
      sentido: 'entrada' as const,
      ligada: true,
      situacao: comErro > 0 ? SITUACOES_ENTIDADE.comErro : carregada ? SITUACOES_ENTIDADE.emDia : SITUACOES_ENTIDADE.semCarga,
      motivo: null,
      ultimaCarga: c.ultima ?? AUSENTE_TELA,
      lotes: AUSENTE_TELA,
      registros: c.registros === null ? AUSENTE_TELA : n(c.registros),
      comErro: carregada || c.comErro !== null ? n(comErro) : AUSENTE_TELA,
      enviando: false,
      pausada: false,
      entidades: ENTIDADES_DO_CADASTRO_ENTRADA[l.cadastro] ?? [l.cadastro],
    };
  });
}

/** Alguma linha em "Enviando…": a janela relê sozinha a cada 15 s enquanto isso (pedido de 01/12). */
export const INTERVALO_RELEITURA_MS = 15_000;
export const haEnviando = (linhas: readonly Pick<LinhaEntidade, 'enviando'>[]): boolean => linhas.some((l) => l.enviando);

/** "Atualizado às 06:58" no fuso da empresa. */
export function textoAtualizadoAs(instante: Date, fuso: string): string {
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instante);
  return `Atualizado às ${hora}`;
}

/** IN3: o Analista (consulta_equipe) vê, baixa a documentação, atualiza e testa; o Administrador faz tudo. */
export interface PermissaoTela { operar: boolean }

/**
 * Ações ▾ de uma linha da janela Entidades: Baixar documentação (JSON modelo), Visualizar log, Reprocessar e Reenviar tudo (só na saída),
 * Desligar/Ligar (só na saída). O que o Analista não pode não aparece.
 */
export function acoesDaEntidade(l: LinhaEntidade, o: PermissaoTela & { bloqueado?: boolean; licenciado?: boolean }): Omit<AcaoMenu, 'aoAcionar'>[] {
  const saida = l.sentido === 'saida';
  const bloqueado = o.bloqueado === true || o.licenciado === false;
  const itens: (Omit<AcaoMenu, 'aoAcionar'> & { aqui: boolean })[] = [
    { chave: 'documentacao', rotulo: 'Baixar documentação (JSON modelo)', aqui: true },
    { chave: 'log', rotulo: ROTULO_VISUALIZAR_LOG, aqui: true, desabilitado: o.licenciado === false },
    { chave: 'reprocessar', rotulo: rotuloComLote(l.enviando, 'Reprocessar'), aqui: saida && o.operar, desabilitado: bloqueado || l.enviando },
    { chave: 'reenviar-tudo', rotulo: rotuloComLote(l.enviando, ROTULO_REENVIAR_TUDO), aqui: saida && o.operar && l.ligada, desabilitado: bloqueado || l.enviando },
    { chave: 'retomar', rotulo: 'Tentar de novo', aqui: saida && o.operar && l.pausada && l.ligada, desabilitado: bloqueado },
    { chave: 'ligar', rotulo: l.ligada ? 'Desligar' : 'Ligar', aqui: saida && o.operar, perigo: l.ligada, desabilitado: bloqueado },
  ];
  return itens.filter((i) => i.aqui).map(({ aqui: _aqui, ...i }) => i);
}

/** Cadastro da Carga a que uma linha da saída pertence (para o "Reenviar tudo"). */
export const cadastroDaLinha = (l: Pick<LinhaEntidade, 'id'>): string => cadastroDaEntidade(l.id as Parameters<typeof cadastroDaEntidade>[0]);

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

/** IN2: instante do último uso da chave de entrada. `ultimo_uso_em` só existe depois da leitura nova da API; ausente = sem a informação. */
export function ultimoUsoEmEntrada(l: PortalEntradaLeitura | null, conectorId: string): string | null {
  const c = l?.credenciais.find((x) => x.conector_id === conectorId && x.revogada_em === null) as ({ ultimo_uso_em?: string | null } | undefined);
  return c?.ultimo_uso_em ?? (l?.ultimo_sinal?.conector_id === conectorId ? l.ultimo_sinal.em : null);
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
  const itens = entidades.filter((e): e is EntidadeHub => Object.hasOwn(PAYLOADS_HUB_CATALOGO, e));
  if (itens.length === 0) return null;
  const um = (e: EntidadeHub) => ({ entidade: e, registros: [{ ...(exemploDoSchema(PAYLOADS_HUB_CATALOGO[e as keyof typeof PAYLOADS_HUB_CATALOGO]) as object) }] });
  return `${JSON.stringify(itens.length === 1 ? um(itens[0]!) : itens.map(um), null, 2)}\n`;
}

/** "3 lotes" para o rodapé de apoio onde couber. */
export const textoLotes = (v: number): string => plural(v, 'lote', 'lotes');
