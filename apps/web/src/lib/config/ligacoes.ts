import type { CadastroCargaPortal, CredencialSaidaFdv, IntegracaoFdvPlataforma, LoteEntradaResumo, MonitorConectorFdv, PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import { plural } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
import type { LigacaoSaida as LigacaoSaidaLida } from '@macuxierp/integracao-fdv/contracts';
import { AMBIENTES_FDV, ENTIDADES_DA_CARGA } from './integracao-fdv';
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
export const NOME_PADRAO_ENTRADA = 'Sistema do cliente → ERP';
export const NOME_PADRAO_SAIDA = 'ERP → Macuxi FDV';

/** Ponta de uma ligação: o nome e o artigo do texto lido ("para o ERP", "para o Macuxi FDV"). */
export interface Ponta { nome: string; artigo: 'o' | 'a' }
export interface Ligacao { id: 'entrada' | 'saida'; de: Ponta; para: Ponta }

export const LIGACAO_ENTRADA: Ligacao = { id: 'entrada', de: { nome: ROTULO_SISTEMA_CLIENTE, artigo: 'o' }, para: { nome: ROTULO_ERP, artigo: 'o' } };
export const LIGACAO_SAIDA: Ligacao = { id: 'saida', de: { nome: ROTULO_ERP, artigo: 'o' }, para: { nome: ROTULO_FORCA_VENDAS, artigo: 'o' } };


/** Ficha de uma ligação (sem chave, não há ficha: só o formulário). */
export interface FichaLigacao {
  /** Nome editável da integração (T-0166); na ausência de nome salvo, a tela mostra o padrão da direção. */
  nome?: string;
  /** Nulo quando nunca houve contato (RD-2837: omite selo "Sem contato" quando Último contato é "—"). */
  situacao: { texto: string; tom: Tom } | null;
  ultimoContato: string;
  codigo: string;
  chave: string;
  /** Só na saída. */
  ambiente?: string;
  /** Texto de apoio embaixo do selo (fila com N > 0; código da última recusa). */
  apoio: string[];
}

const DIA_MS = 24 * 60 * 60 * 1000;
export const SITUACAO_RECEBENDO = { texto: 'Recebendo', tom: 'sucesso' } as const satisfies NonNullable<FichaLigacao['situacao']>;
export const SITUACAO_SEM_ENVIO = { texto: 'Sem envio', tom: 'neutro' } as const satisfies NonNullable<FichaLigacao['situacao']>;
export const SITUACAO_INDISPONIVEL = { texto: 'Indisponível', tom: 'neutro' } as const satisfies NonNullable<FichaLigacao['situacao']>;
export const APOIO_INDISPONIVEL = 'Não foi possível ler a situação agora.';

/** O item mais recente pela data do campo (ou null sem itens): uma conta só para credenciais e lotes (RD-1111). */
export function maisRecentePor<K extends string, T extends Record<K, string>>(itens: readonly T[], campo: K): T | null {
  return itens.reduce<T | null>((m, x) => (m === null || Date.parse(x[campo]) > Date.parse(m[campo]) ? x : m), null);
}
const dataHora = (iso: string | null | undefined, fuso: string): string => (iso ? formatarDataHora(iso, fuso) : '—');
const maisRecenteInstante = (instantes: readonly (string | null | undefined)[]): string | null =>
  instantes.filter((x): x is string => typeof x === 'string' && x.length > 0).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;

/** Sistema do cliente → ERP para um `conector_id` específico: isola sinal, lotes e último uso por conector (v0.3.46). */
export function fichaEntradaPorConector(
  l: PortalEntradaLeitura | null,
  conectorId: string,
  fuso: string,
  agora: Date = new Date(),
): FichaLigacao | null {
  if (!l) return null;
  const c = l.credenciais.find((x) => x.conector_id === conectorId && x.revogada_em === null);
  if (!c) return null;
  const vivas = l.credenciais.filter((x) => x.revogada_em === null);
  const lotesConector = l.lotes.filter((x) => (x.conector_id ? x.conector_id === conectorId : vivas.length <= 1));
  const sinal = c.ultimo_sinal_em ?? (l.ultimo_sinal?.conector_id === c.conector_id ? l.ultimo_sinal.em : null);
  const ultimoLote = maisRecenteInstante([c.ultimo_lote_em, maisRecentePor(lotesConector, 'recebido_em')?.recebido_em]);
  const contato = maisRecenteInstante([sinal, ultimoLote, c.ultimo_uso_em]);
  const recebendo = ultimoLote !== null && agora.getTime() - Date.parse(ultimoLote) <= DIA_MS;
  return {
    nome: c.nome?.trim() || NOME_PADRAO_ENTRADA,
    situacao: recebendo ? SITUACAO_RECEBENDO : contato === null ? null : SITUACAO_SEM_ENVIO,
    ultimoContato: dataHora(contato, fuso),
    codigo: c.conector_id,
    chave: `Começa com ${c.prefixo}`,
    apoio: [],
  };
}

/** Sistema do cliente → ERP: "Recebendo" com lote nas últimas 24 h; senão "Sem envio". O texto sempre vai com a cor. */
export function fichaEntrada(l: PortalEntradaLeitura | null, fuso: string, agora: Date = new Date()): FichaLigacao | null {
  const vivas = (l?.credenciais ?? []).filter((c) => c.revogada_em === null);
  if (!l || vivas.length === 0) return null;
  const c = maisRecentePor(vivas, 'criada_em')!;
  return fichaEntradaPorConector(l, c.conector_id, fuso, agora);
}

/** ERP → Macuxi FDV por credencial específica (suporta múltiplas saídas I1, v0.3.46). */
export function fichaSaidaPorCredencial(
  d: IntegracaoFdvPlataforma,
  cred: CredencialSaidaFdv | null,
  monitor: MonitorConectorFdv | null,
  fuso: string,
  lida: LigacaoSaidaLida | null = null,
): FichaLigacao | null {
  const id = cred?.id ?? d.credencial_id;
  if (id === null) return null;
  const codigo = cred?.conector_id ?? d.conector_id ?? '—';
  const mesmoMonitor = monitor !== null && (!monitor.identificador || monitor.identificador === codigo);
  const c = lida?.contato && (!lida.contato.conector_id || lida.contato.conector_id === codigo) ? lida.contato : null;
  const apoio: string[] = [];
  if (monitor === null) apoio.push(APOIO_INDISPONIVEL);
  if (mesmoMonitor && monitor.fila.lotes > 0) apoio.push(`Fila: ${plural(monitor.fila.lotes, 'lote', 'lotes')}`);
  const ultimoCodigoRecusa = codigo === d.conector_id ? d.ultimo_sinal?.ultimo_codigo : null;
  if (ultimoCodigoRecusa) apoio.push(`Código da última recusa: ${ultimoCodigoRecusa}`);
  const contato = c?.ultimo_contato_em ?? (mesmoMonitor ? monitor.ultimo_sinal_em : null) ?? cred?.ultimo_uso_em ?? (codigo === d.conector_id ? d.ultimo_sinal?.ultimo_envio_em : null);
  // RD-2837: sem nenhum contato registrado ("—"), omite o selo "Sem contato"; com contato antigo segue Atrasado
  const situacao = monitor === null
    ? SITUACAO_INDISPONIVEL
    : !mesmoMonitor
      ? (contato ? situacaoDoConector('desativado') : null)
      : monitor.situacao === 'atrasado' && !contato
        ? null
        : situacaoDoConector(monitor.situacao);
  const ambienteValor = c?.ambiente ?? cred?.ambiente ?? d.ambiente;
  const prefixo = c?.chave_prefixo ?? cred?.chave_prefixo ?? d.chave_prefixo ?? '';
  const nomeBruto = cred ? cred.nome : d.nome;
  return {
    nome: nomeBruto?.trim() || NOME_PADRAO_SAIDA,
    situacao,
    ultimoContato: dataHora(contato, fuso),
    codigo,
    chave: `Começa com ${prefixo}`,
    ambiente: AMBIENTES_FDV.find(([v]) => v === ambienteValor)?.[1] ?? '—',
    apoio,
  };
}

/** ERP → Macuxi FDV: o Monitor vira a Situação (Em dia / Atrasado / Desativado; Indisponível quando a leitura falha). */
export function fichaSaida(d: IntegracaoFdvPlataforma, monitor: MonitorConectorFdv | null, fuso: string, lida: LigacaoSaidaLida | null = null): FichaLigacao | null {
  return fichaSaidaPorCredencial(d, null, monitor, fuso, lida);
}

// ---- Aba Dados: "Cadastros recebidos" (Registros e Com erro do último lote; a tabela "Lotes recebidos" saiu, RD-1103) ----

/** T-0161: os lotes recebidos de um cadastro, do mais novo para o mais antigo (o "Visualizar log" da linha). */
export function lotesDoCadastro(lotes: readonly LoteEntradaResumo[], cadastro: CadastroCargaPortal): LoteEntradaResumo[] {
  const ents = (ENTIDADES_DA_CARGA[cadastro] as readonly string[] | undefined) ?? [cadastro];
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
