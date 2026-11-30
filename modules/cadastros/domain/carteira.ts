import { violacao, type Violacao } from './violacao';

export type PlanoTransferencia = { ok: true; cliente_ids: string[] } | { ok: false; violacao: Violacao };

/** D7: transferência de carteira `de` → `para`, da carteira inteira ou de clientes escolhidos (que sejam de `de`). */
export function planejarTransferencia(p: {
  de: string;
  para: string;
  cliente_ids: readonly string[] | undefined;
  carteira_de: readonly string[];
}): PlanoTransferencia {
  const erro = (campo: string, m: string): PlanoTransferencia => ({ ok: false, violacao: violacao('D7', campo, m) });
  if (p.de === p.para) return erro('para', 'Origem e destino são o mesmo vendedor');
  const ids = p.cliente_ids ? [...new Set(p.cliente_ids)] : [...p.carteira_de];
  if (ids.length === 0) return erro('cliente_ids', 'Nenhum cliente para transferir.');
  const dele = new Set(p.carteira_de);
  if (ids.some((id) => !dele.has(id))) return erro('cliente_ids', 'Há cliente que não está na carteira de origem');
  return { ok: true, cliente_ids: ids };
}

/** O que o espelho do vendedor no integracao-fdv responde sobre o `vendedor_external_id` do pré-cadastro. */
export interface ConferenciaVendedorFdv {
  /** Id do vendedor no ERP; ausente ou `null` = o espelho não o liga a um vendedor do ERP (não encontrado). */
  vendedor_id?: string | null;
  ativo: boolean;
}

export type RecusaVendedorFdv = 'vendedor_fdv_nao_encontrado' | 'vendedor_fdv_inativo';
export type VinculoVendedorFdv =
  | { resultado: 'vinculo'; vendedor_id: string }
  | { resultado: 'sem_vinculo' }
  | { resultado: 'recusa'; codigo: RecusaVendedorFdv };

/** Normaliza o `vendedor_external_id` do pré-cadastro: sem texto = `null` (sem vendedor indicado). */
export const vendedorExternoFdv = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

/**
 * RN-INF-09 (T-0105): o pré-cadastro do FDV com vendedor inexistente ou inativo no ERP é RECUSADO e o cliente não é criado.
 * Vendedor ativo: o cliente entra na carteira dele.
 * Sem vendedor indicado ou sem a porta do espelho ligada (`conferencia` `undefined` = não consultado): sem vínculo e sem recusa.
 * `conferencia` `null` = consultado e o espelho não conhece o vendedor.
 * Vale o pior dos dois lados: o espelho do FDV (`conferencia`) e o cadastro do ERP (`vendedorErp`, `null` = não existe).
 * Inexistente (no espelho ou no ERP) = `vendedor_fdv_nao_encontrado`; existente e inativo em qualquer lado = `vendedor_fdv_inativo`.
 */
export function vincularVendedorFdv(
  vendedorExterno: string | null,
  conferencia: ConferenciaVendedorFdv | null | undefined,
  vendedorErp: { inativo: boolean } | null,
): VinculoVendedorFdv {
  if (vendedorExterno === null || conferencia === undefined) return { resultado: 'sem_vinculo' };
  if (!conferencia || !conferencia.vendedor_id || vendedorErp === null) return { resultado: 'recusa', codigo: 'vendedor_fdv_nao_encontrado' };
  if (!conferencia.ativo || vendedorErp.inativo) return { resultado: 'recusa', codigo: 'vendedor_fdv_inativo' };
  return { resultado: 'vinculo', vendedor_id: conferencia.vendedor_id };
}

// ---- Hierarquia e carteira por usuário (ADR 0025; RN-CAD-21, RN-CORE-47) ----
/** Ator da ação: `perfil` em texto porque o perfil `supervisor` e o `administrativo` entram com a T-0151. */
export interface AtorCarteira {
  id: string;
  perfil: string;
}

/**
 * RN-CAD-21: o administrador mexe em qualquer carteira; o gerente e o supervisor, só quando todo vendedor envolvido
 * (origem e destino; `null` = sem vendedor, ex.: acrescentar ou retirar) está na própria equipe (RN-CORE-47). Os demais, não.
 * `equipeDoAtor` = ids dos vendedores abaixo dele, diretos e indiretos. Falso = 403.
 */
export function podeMexerNaCarteira(
  ator: AtorCarteira,
  equipeDoAtor: ReadonlySet<string>,
  vendedorOrigem: string | null,
  vendedorDestino: string | null,
): boolean {
  if (ator.perfil === 'administrador') return true;
  if (ator.perfil !== 'gerente' && ator.perfil !== 'supervisor') return false;
  return [vendedorOrigem, vendedorDestino].every((v) => v === null || equipeDoAtor.has(v));
}

export type EscopoDeLeitura = 'tudo' | 'carteira_propria' | 'equipe';

/** RN-CORE-47: vendedor vê a própria carteira; gerente e supervisor, a equipe; administrador e perfis sem equipe, tudo. */
export function escopoDeLeitura(ator: AtorCarteira): EscopoDeLeitura {
  if (ator.perfil === 'vendedor') return 'carteira_propria';
  if (ator.perfil === 'gerente' || ator.perfil === 'supervisor') return 'equipe';
  return 'tudo';
}

/** RN-CORE-47 (H6): cliente sem vendedor aparece para quem vê tudo e para o gerente; supervisor e vendedor não o veem. */
export function veClienteSemVendedor(ator: AtorCarteira): boolean {
  return escopoDeLeitura(ator) === 'tudo' || ator.perfil === 'gerente';
}

export type MovimentoDeTroca = 'transferir' | 'acrescentar' | 'retirar';
export type ResultadoMovimentoCarteira = { ok: true; movimento: MovimentoDeTroca } | { ok: false; violacao: Violacao };

/**
 * RN-CAD-21: `de` nulo = acrescentar; `para` nulo = retirar; os dois = transferir. `de` igual a `para` e troca sem
 * ninguém são recusados. `perfilDoDestino` (quando informado) precisa ser `vendedor`: só vendedor recebe cliente.
 */
export function movimentoDaTroca(de: string | null, para: string | null, perfilDoDestino?: string): ResultadoMovimentoCarteira {
  const erro = (campo: string, m: string): ResultadoMovimentoCarteira => ({ ok: false, violacao: violacao('RN-CAD-21', campo, m) });
  if (de === null && para === null) return erro('para', 'Informe o vendedor de origem ou o de destino.');
  if (de !== null && de === para) return erro('para', 'Origem e destino são o mesmo vendedor.');
  if (para !== null && perfilDoDestino !== undefined && perfilDoDestino !== 'vendedor') return erro('para', 'Só usuário de perfil vendedor recebe cliente.');
  return { ok: true, movimento: de === null ? 'acrescentar' : para === null ? 'retirar' : 'transferir' };
}

export type AvaliacaoTrocaDePerfil = { ok: true } | { ok: false; violacao: Violacao };

/** RN-CAD-21: sair do perfil vendedor com clientes na carteira é recusado (422); a carteira é transferida antes. */
export function avaliarTrocaDePerfilComCarteira(p: {
  perfil_atual: string;
  perfil_novo: string;
  clientes_na_carteira: number;
}): AvaliacaoTrocaDePerfil {
  if (p.perfil_atual === 'vendedor' && p.perfil_novo !== 'vendedor' && p.clientes_na_carteira > 0) {
    return { ok: false, violacao: violacao('RN-CAD-21', 'perfil', 'Transfira a carteira antes de trocar o perfil.') };
  }
  return { ok: true };
}

/**
 * RN-CAD-21: excluir ou inativar (pela projeção do usuário) um vendedor com clientes na carteira é recusado (422);
 * a carteira é transferida antes. `excluido` escolhe o texto: exclusão ou inativação.
 */
export function avaliarSaidaDoVendedorComCarteira(p: { excluido: boolean; clientes_na_carteira: number }): AvaliacaoTrocaDePerfil {
  if (p.clientes_na_carteira === 0) return { ok: true };
  return p.excluido
    ? { ok: false, violacao: violacao('RN-CAD-21', 'excluido', 'Transfira a carteira antes de excluir o vendedor.') }
    : { ok: false, violacao: violacao('RN-CAD-21', 'ativo', 'Transfira a carteira antes de inativar o vendedor.') };
}

export interface ItemDeMovimento {
  cliente_id: string;
  /** Vendedor de antes (`null` = o cliente estava sem vendedor). */
  de: string | null;
}
export type PlanoMovimentoCarteira =
  | { ok: true; movimento: MovimentoDeTroca; para: string | null; itens: ItemDeMovimento[] }
  | { ok: false; violacao: Violacao };

/**
 * RN-CAD-21: decide o que muda numa chamada da carteira, tudo em ids de VENDEDOR. `vendedor` é o da carteira (`:usuario_id`).
 * - transferir: leva `cliente_ids` (ou a carteira inteira, `carteira` = clientes vivos dele) para `destino`; cada cliente tem de ser dele;
 * - retirar: tira os clientes dele (ficam sem vendedor), todos dele;
 * - acrescentar: põe os clientes (que existem em `atuais`) na carteira dele; quem já é dele fica fora do plano.
 * `atuais` = vendedor atual de cada cliente existente (`null` = sem vendedor; ausente = o cliente não existe).
 */
export function planejarMovimentoCarteira(p: {
  movimento: MovimentoDeTroca;
  vendedor: string;
  destino?: string;
  cliente_ids?: readonly string[];
  carteira: readonly string[];
  atuais: ReadonlyMap<string, string | null>;
}): PlanoMovimentoCarteira {
  const erro = (campo: string, m: string): PlanoMovimentoCarteira => ({ ok: false, violacao: violacao('RN-CAD-21', campo, m) });
  const pedidos = p.cliente_ids ? [...new Set(p.cliente_ids)] : undefined;
  if (p.movimento === 'acrescentar') {
    const ids = pedidos ?? [];
    if (ids.length === 0) return erro('cliente_ids', 'Nenhum cliente para acrescentar.');
    if (ids.some((id) => !p.atuais.has(id))) return erro('cliente_ids', 'Há cliente inexistente.');
    const itens = ids.filter((id) => p.atuais.get(id) !== p.vendedor).map((id) => ({ cliente_id: id, de: p.atuais.get(id) ?? null }));
    return { ok: true, movimento: 'acrescentar', para: p.vendedor, itens };
  }
  const para = p.movimento === 'transferir' ? (p.destino ?? null) : null;
  const troca = movimentoDaTroca(p.vendedor, para);
  if (!troca.ok) return troca;
  const ids = pedidos ?? (p.movimento === 'transferir' ? [...p.carteira] : []);
  if (ids.length === 0) return erro('cliente_ids', p.movimento === 'transferir' ? 'Nenhum cliente para transferir.' : 'Nenhum cliente para retirar.');
  if (ids.some((id) => p.atuais.get(id) !== p.vendedor)) return erro('cliente_ids', 'Há cliente que não está na carteira de origem.');
  return { ok: true, movimento: p.movimento, para, itens: ids.map((cliente_id) => ({ cliente_id, de: p.vendedor })) };
}
