import type { CadastroCargaPortal, IntegracaoFdvPlataforma, LoteEntradaResumo, MonitorConectorFdv, PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import { plural } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import type { LigacaoSaida as LigacaoSaidaLida } from '@macuxierp/integracao-fdv/contracts';
import { AMBIENTES_FDV } from './integracao-fdv';
import { situacaoDoConector, type Tom } from './operacao-fdv';

/**
 * v0.3.24 (R-20261127-101915, docs/design/integracao-duas-ligacoes): a aba Integração tem duas ligações, cada uma com uma ficha só.
 * Os nomes dizem a direção ("De → Para"); "API" ou "conector" nunca aparecem soltos. Decisão 49: o destino da saída é a força de
 * vendas, e o "Macuxi FDV" é um valor da ficha ("Ligado a"), de uma constante só.
 */
export const ROTULO_SISTEMA_CLIENTE = 'Sistema do cliente';
export const ROTULO_ERP = 'ERP';
/** Marca (v0.3.31): o destino da saída leva o nome do produto, igual ao "Ligado a" da ficha. */
export const ROTULO_FORCA_VENDAS = 'Macuxi FDV';
export const ROTULO_DESTINO_FDV = 'Macuxi FDV';

/** Ponta de uma ligação: o nome e o artigo do texto lido ("para o ERP", "para o Macuxi FDV"). */
export interface Ponta { nome: string; artigo: 'o' | 'a' }
export interface Ligacao { id: 'entrada' | 'saida'; de: Ponta; para: Ponta }

export const LIGACAO_ENTRADA: Ligacao = { id: 'entrada', de: { nome: ROTULO_SISTEMA_CLIENTE, artigo: 'o' }, para: { nome: ROTULO_ERP, artigo: 'o' } };
export const LIGACAO_SAIDA: Ligacao = { id: 'saida', de: { nome: ROTULO_ERP, artigo: 'o' }, para: { nome: ROTULO_FORCA_VENDAS, artigo: 'o' } };


/** Ficha de uma ligação (sem chave, não há ficha: só o formulário). */
export interface FichaLigacao {
  /** Nome editável da integração (T-0166); ausente enquanto a API não o manda: a ficha não mostra o campo. */
  nome?: string;
  situacao: { texto: string; tom: Tom };
  ultimoContato: string;
  codigo: string;
  chave: string;
  /** Só na saída. */
  ambiente?: string;
  ligadoA?: string;
  /** Texto de apoio embaixo do selo (fila com N > 0; código da última recusa). */
  apoio: string[];
}

const DIA_MS = 24 * 60 * 60 * 1000;
export const SITUACAO_RECEBENDO = { texto: 'Recebendo', tom: 'sucesso' } as const satisfies FichaLigacao['situacao'];
export const SITUACAO_SEM_ENVIO = { texto: 'Sem envio', tom: 'neutro' } as const satisfies FichaLigacao['situacao'];
/** T-0140 (desenho §3.2): nenhum contato registrado (ligação nova ou chave nunca usada). Neutro, sem alarme; a data mostra "—". "Atrasado" só existe com contato antigo. */
export const SITUACAO_SEM_CONTATO = { texto: 'Sem contato', tom: 'neutro' } as const satisfies FichaLigacao['situacao'];
export const SITUACAO_INDISPONIVEL = { texto: 'Indisponível', tom: 'neutro' } as const satisfies FichaLigacao['situacao'];
export const APOIO_INDISPONIVEL = 'Não foi possível ler a situação agora.';

/** O item mais recente pela data do campo (ou null sem itens): uma conta só para credenciais e lotes (RD-1111). */
export function maisRecentePor<K extends string, T extends Record<K, string>>(itens: readonly T[], campo: K): T | null {
  return itens.reduce<T | null>((m, x) => (m === null || Date.parse(x[campo]) > Date.parse(m[campo]) ? x : m), null);
}
const dataHora = (iso: string | null | undefined, fuso: string): string => (iso ? formatarDataHora(iso, fuso) : '—');

/** Sistema do cliente → ERP: "Recebendo" com lote nas últimas 24 h; senão "Sem envio". O texto sempre vai com a cor. */
export function fichaEntrada(l: PortalEntradaLeitura | null, fuso: string, agora: Date = new Date()): FichaLigacao | null {
  const vivas = (l?.credenciais ?? []).filter((c) => c.revogada_em === null);
  if (!l || vivas.length === 0) return null;
  const c = maisRecentePor(vivas, 'criada_em')!;
  const sinal = l.ultimo_sinal?.conector_id === c.conector_id ? l.ultimo_sinal.em : null;
  const ultimoLote = maisRecentePor(l.lotes, 'recebido_em')?.recebido_em ?? null;
  const contato = [sinal, ultimoLote].filter((x): x is string => x !== null).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const recebendo = ultimoLote !== null && agora.getTime() - Date.parse(ultimoLote) <= DIA_MS;
  return { situacao: recebendo ? SITUACAO_RECEBENDO : contato === null ? SITUACAO_SEM_CONTATO : SITUACAO_SEM_ENVIO, ultimoContato: dataHora(contato, fuso), codigo: c.conector_id, chave: `Começa com ${c.prefixo}`, apoio: [] };
}

/** ERP → Macuxi FDV: o Monitor vira a Situação (Em dia / Atrasado / Desativado; Indisponível quando a leitura falha). */
export function fichaSaida(d: IntegracaoFdvPlataforma, monitor: MonitorConectorFdv | null, fuso: string, lida: LigacaoSaidaLida | null = null): FichaLigacao | null {
  if (d.credencial_id === null) return null;
  // T-0131: o cabeçalho do Contato (só leitura) vem da leitura das ligações quando ela chegou; sem ela, da ficha de antes.
  const c = lida?.contato ?? null;
  const apoio: string[] = [];
  if (!monitor) apoio.push(APOIO_INDISPONIVEL);
  if (monitor && monitor.fila.lotes > 0) apoio.push(`Fila: ${plural(monitor.fila.lotes, 'lote', 'lotes')}`);
  if (d.ultimo_sinal?.ultimo_codigo) apoio.push(`Código da última recusa: ${d.ultimo_sinal.ultimo_codigo}`);
  const contato = c?.ultimo_contato_em ?? monitor?.ultimo_sinal_em ?? d.ultimo_sinal?.ultimo_envio_em;
  // sem nenhum contato registrado não há atraso: "Sem contato" (neutro) no lugar de "Atrasado" (T-0140, desenho §3.2)
  const situacao = !monitor ? SITUACAO_INDISPONIVEL : monitor.situacao === 'atrasado' && !contato ? SITUACAO_SEM_CONTATO : situacaoDoConector(monitor.situacao);
  return {
    situacao,
    ultimoContato: dataHora(contato, fuso),
    codigo: c?.conector_id ?? d.conector_id ?? '—',
    chave: `Começa com ${c?.chave_prefixo ?? d.chave_prefixo ?? ''}`,
    ambiente: AMBIENTES_FDV.find(([v]) => v === (c?.ambiente ?? d.ambiente))?.[1] ?? '—',
    ligadoA: ROTULO_DESTINO_FDV,
    apoio,
  };
}

// ---- Aba Dados: "Cadastros recebidos" (Registros e Com erro do último lote; a tabela "Lotes recebidos" saiu, RD-1103) ----

/** Entidades da entrada que alimentam cada cadastro da carga (condição = forma + prazo; cliente = cliente + endereço). */
const ENTIDADES_DO_CADASTRO: Readonly<Record<CadastroCargaPortal, readonly string[]>> = {
  filial: ['filial'],
  vendedor: ['vendedor'],
  condicao_pagamento: ['forma_pagamento', 'prazo_pagamento'],
  produto: ['produto'],
  produto_unidade: ['produto_unidade'],
  preco: ['preco'],
  estoque: ['estoque'],
  cliente: ['cliente', 'cliente_endereco'],
};

/** T-0161: os lotes recebidos de um cadastro, do mais novo para o mais antigo (o "Visualizar log" da linha). */
export function lotesDoCadastro(lotes: readonly LoteEntradaResumo[], cadastro: CadastroCargaPortal): LoteEntradaResumo[] {
  const ents = ENTIDADES_DO_CADASTRO[cadastro];
  return lotes.filter((l) => ents.includes(l.entidade)).sort((a, b) => Date.parse(b.recebido_em) - Date.parse(a.recebido_em));
}

/**
 * T-0161 (regra T-0157, uma coluna por campo): Última carga e Registros vêm da carga mais recente entre a planilha e o último lote da
 * API; "Com erro" é a do último lote e, sem lote, a da própria carga (a mesma do selo).
 */
export function cargaDaLinhaEntrada(
  l: { ultima: string | null; ultimaEm: string | null; registros: number | null; erros: number | null },
  lote: LoteEntradaResumo | null,
  fuso: string,
): { ultima: string | null; registros: number | null; comErro: number | null; /** A carga mais recente é um lote da API (o selo da linha acompanha o lote). */ doLote: boolean } {
  const doLote = lote !== null && (l.ultimaEm === null || Date.parse(lote.recebido_em) >= Date.parse(l.ultimaEm));
  return doLote
    ? { ultima: formatarDataHora(lote.recebido_em, fuso), registros: lote.recebidos, comErro: lote.com_erro, doLote: true }
    : { ultima: l.ultima, registros: l.registros, comErro: lote?.com_erro ?? l.erros, doLote: false };
}

// ---- T-0131: contadores e histórico de envios da ERP → Macuxi FDV (só contagens; nenhum dado de cadastro) ----

/** Enviados = registros dos lotes mandados ao Hub; Aceitos = os que o Hub aceitou. Sem "Gravados" (decisão do PO, 28/11 07h05). */
export function contadoresDaSaida(l: LigacaoSaidaLida): readonly { id: 'enviados' | 'aceitos'; rotulo: string; valor: string }[] {
  const n = (v: number) => v.toLocaleString('pt-BR');
  return [
    { id: 'enviados', rotulo: 'Enviados', valor: n(l.contadores.enviados) },
    { id: 'aceitos', rotulo: 'Aceitos', valor: n(l.contadores.aceitos) },
  ];
}

/** Aviso quando a API cortou o histórico no limite. */
export const AVISO_ENVIOS_CORTADOS = (limite: number): string => `Mostrando os ${limite} envios mais recentes.`;
