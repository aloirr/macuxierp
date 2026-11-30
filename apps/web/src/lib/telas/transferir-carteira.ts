/**
 * Transferir carteira (T-0151, ADR 0025, RN-CAD-21): lógica pura e REUTILIZÁVEL da janela "Transferir N clientes de X para".
 * Quem abre a janela (Ações ▾ do usuário, aba Carteira e, na T-0152, Parâmetros › Carteira › "Transferir selecionados") entrega só
 * `EntradaTransferirCarteira` ao componente `JanelaTransferirCarteira` (`components/carteira`). Aqui ficam as rotas, os schemas das
 * leituras, quem vê a ação, a validação e o texto do erro. Nenhuma regra nova: a regra é do `modules/cadastros/domain/carteira`
 * (RN-CAD-21, RN-CORE-47) e a API revalida tudo (perfil, tenant, licença e equipe). Sem dado pessoal em log.
 *
 * Contratos codificados: `ROTAS_CARTEIRA` e `CarteiraTransferir` (cadastros) e `GET /v1/core/usuarios/resumo` (core). Os tipos locais abaixo
 * (`CarteiraResumo`, `inativo`, página sem `total`) valem até a API da T-0151 entrar no main: então troque por `@macuxierp/cadastros/contracts`.
 */
import { z } from 'zod';
import { CarteiraTransferir, ClienteDaCarteira as ClienteDaCarteiraBase, ROTAS_CARTEIRA } from '@macuxierp/cadastros/contracts';
import { TEXTOS_TRANSFERIR_CARTEIRA, tituloTransferirCarteira } from '@macuxierp/core/web';
import type { Escrita, Leitura } from '../descritor/tipos';

export { TEXTOS_TRANSFERIR_CARTEIRA, tituloTransferirCarteira };

/** O que quem abre a janela informa. `clienteIds` vazio ou ausente = a carteira inteira; `aoConcluir` roda depois do sucesso (atualiza a tela de quem chamou). */
export interface EntradaTransferirCarteira {
  usuarioOrigemId: string;
  clienteIds?: readonly string[];
  aoConcluir: (resultado: { quantidade: number }) => void;
}

// ---- Contratos locais (até a API da T-0151 entrar) ----
/** `inativo` entra na resposta da carteira (T-0151): o cliente inativo sai com selo, como o bloqueado. */
export const ClienteDaCarteira = ClienteDaCarteiraBase.extend({ inativo: z.boolean().optional() });
export type ClienteDaCarteira = z.infer<typeof ClienteDaCarteira>;
/** Paginação por cursor; o total ("6 de 14") vem do `/resumo`, não da lista. */
export const PaginaDaCarteira = z.object({ itens: z.array(ClienteDaCarteira), proximo_cursor: z.string().nullable().optional() });
export type PaginaDaCarteira = z.infer<typeof PaginaDaCarteira>;
/** `GET /v1/cadastros/carteira/:usuario_id/resumo`: `total` da carteira, `encontrados` pela busca e `bloqueados`. */
export const CarteiraResumo = z.object({ total: z.number().int().nonnegative(), encontrados: z.number().int().nonnegative(), bloqueados: z.number().int().nonnegative() });
export type CarteiraResumo = z.infer<typeof CarteiraResumo>;
/** `GET /v1/core/usuarios/resumo?perfil=&busca=&acessa_sistema=`: id, nome, perfil, acesso e situação; sem e-mail; já filtrado pela equipe do ator. */
export const UsuarioResumo = z.object({ id: z.string().uuid(), nome: z.string(), perfil: z.string(), acessa_sistema: z.boolean().optional(), situacao: z.string().optional() });
export type UsuarioResumo = z.infer<typeof UsuarioResumo>;
export const ListaUsuariosResumo = z.object({ itens: z.array(UsuarioResumo), proximo_cursor: z.string().nullable().optional() });
export type ListaUsuariosResumo = z.infer<typeof ListaUsuariosResumo>;
/** `GET .../historico`: o movimento ("Recebeu de…", "Passou para…") e a quantidade. */
export const MovimentoDaCarteira = z.object({
  lote_id: z.string(), ocorrido_em: z.string(), movimento: z.string(), quantidade: z.number().int().nonnegative(),
  de: z.object({ id: z.string(), nome: z.string() }).nullable().optional(), para: z.object({ id: z.string(), nome: z.string() }).nullable().optional(),
  autor_nome: z.string().nullable().optional(), origem: z.string().optional(),
});
export type MovimentoDaCarteira = z.infer<typeof MovimentoDaCarteira>;
export const PaginaDoHistoricoCarteira = z.object({ itens: z.array(MovimentoDaCarteira), proximo_cursor: z.string().nullable().optional() });

/** Clientes do cadastro para o "Acrescentar cliente" (só o nome sai na tela; o documento não é usado, LGPD). */
export const LEITURA_CLIENTES = '/v1/cadastros/clientes';
export const PaginaClientes = z.object({ itens: z.array(z.object({ id: z.string().uuid(), razao_social: z.string().optional(), nome_fantasia: z.string().nullable().optional() })), proximo_cursor: z.string().nullable().optional() });

// ---- Rotas ----
const comUsuario = (modelo: string, usuarioId: string) => modelo.replace(':usuario_id', encodeURIComponent(usuarioId));
export const caminhoDaCarteira = (usuarioId: string) => comUsuario(ROTAS_CARTEIRA.listar, usuarioId);
export const caminhoDoResumoDaCarteira = (usuarioId: string) => `${caminhoDaCarteira(usuarioId)}/resumo`;
export const caminhoDoHistoricoDaCarteira = (usuarioId: string) => comUsuario(ROTAS_CARTEIRA.historico, usuarioId);
export const caminhoTransferir = (usuarioId: string) => comUsuario(ROTAS_CARTEIRA.transferir, usuarioId);
export const caminhoAcrescentar = (usuarioId: string) => comUsuario(ROTAS_CARTEIRA.acrescentar, usuarioId);
export const caminhoRetirar = (usuarioId: string) => comUsuario(ROTAS_CARTEIRA.retirar, usuarioId);
export const CAMINHO_RESUMO_USUARIOS = '/v1/core/usuarios/resumo';

/** Querystring só com o que tem valor (busca, cursor, limite). */
export function consulta(p: Readonly<Record<string, string | number | boolean | undefined | null>>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && String(v).trim() !== '') q.set(k, String(v).trim());
  const t = q.toString();
  return t ? `?${t}` : '';
}

/** Vendedores para o campo "Para" (e para o filtro): só vendedor recebe cliente (RN-CAD-21); a API já filtra pela equipe do ator. */
export const caminhoDosVendedores = (busca?: string) => `${CAMINHO_RESUMO_USUARIOS}${consulta({ perfil: 'vendedor', busca, limite: 50 })}`;

/** Escritas da carteira que o descritor da tela declara (o servidor só aceita as declaradas). Reuse nas telas que abrem a janela. */
export const ESCRITAS_CARTEIRA: readonly Escrita[] = [
  { metodo: 'POST', caminho: ROTAS_CARTEIRA.transferir },
  { metodo: 'POST', caminho: ROTAS_CARTEIRA.acrescentar },
  { metodo: 'POST', caminho: ROTAS_CARTEIRA.retirar },
];
/** Leituras (GET, com consulta) da carteira, com o schema que valida a resposta no servidor. */
export const LEITURAS_CARTEIRA: readonly Leitura[] = [
  { caminho: ROTAS_CARTEIRA.listar, schema: PaginaDaCarteira, comConsulta: true },
  { caminho: `${ROTAS_CARTEIRA.listar}/resumo`, schema: CarteiraResumo, comConsulta: true },
  { caminho: ROTAS_CARTEIRA.historico, schema: PaginaDoHistoricoCarteira, comConsulta: true },
  { caminho: CAMINHO_RESUMO_USUARIOS, schema: ListaUsuariosResumo, comConsulta: true },
  { caminho: LEITURA_CLIENTES, schema: PaginaClientes, comConsulta: true },
];

// ---- Quem vê a ação (H5, RN-CAD-21, RN-CORE-47) ----
export interface AtorDaCarteira { id?: string | undefined; perfil: string }
export interface OrigemDaCarteira { perfil: string; superior?: { id: string } | null | undefined; gerente?: { id: string } | null | undefined }

/**
 * "Transferir carteira" só existe para vendedor (a carteira é dele). Administrador: qualquer carteira. Gerente: a da equipe dele (o vendedor tem
 * ele como superior ou como gerente herdado). Supervisor: só a dos vendedores que o têm como superior. Os demais, não. Sem o id do ator, a lista que a API
 * devolve já vem da equipe (RN-CORE-47) e vale o perfil. A API revalida; o 403 é só a defesa (a ação nem aparece).
 */
export function podeTransferirCarteira(ator: AtorDaCarteira, origem: OrigemDaCarteira): boolean {
  if (origem.perfil !== 'vendedor') return false;
  if (ator.perfil === 'administrador') return true;
  if (ator.perfil !== 'gerente' && ator.perfil !== 'supervisor') return false;
  if (!ator.id) return true;
  if (origem.superior?.id === ator.id) return true;
  return ator.perfil === 'gerente' && origem.gerente?.id === ator.id;
}

// ---- Validação e corpo ----
export const MENSAGENS_CARTEIRA = Object.freeze({
  semDestino: 'Escolha o vendedor que recebe.',
  mesmoVendedor: 'Origem e destino são o mesmo vendedor.',
  fora: 'Você não pode mexer nesta carteira.',
  falha: 'Não foi possível transferir agora. Tente de novo.',
});

/** RN-CAD-21 (cópia só do que a tela precisa dizer antes de enviar): destino escolhido e diferente da origem. */
export function validarTransferirCarteira(p: { usuarioOrigemId: string; destinoId: string }): string | null {
  if (!p.destinoId) return MENSAGENS_CARTEIRA.semDestino;
  if (p.destinoId === p.usuarioOrigemId) return MENSAGENS_CARTEIRA.mesmoVendedor;
  return null;
}

/** Corpo do POST: sem `cliente_ids` a API transfere a carteira inteira. */
export function corpoTransferirCarteira(p: { destinoId: string; clienteIds?: readonly string[] | undefined }): CarteiraTransferir {
  const ids = p.clienteIds ?? [];
  return CarteiraTransferir.parse({ para_usuario_id: p.destinoId, ...(ids.length > 0 ? { cliente_ids: [...new Set(ids)] } : {}) });
}

/**
 * Texto do erro da escrita: 403 = fora da equipe (a ação nem aparece; o texto é a defesa); 422 traz a mensagem pronta em português da API
 * ("Transfira a carteira antes de trocar o perfil.", "Origem e destino são o mesmo vendedor."), que vale como veio.
 */
export function textoDoErroDaCarteira(r: { status?: number | undefined; mensagem: string }): string {
  if (r.status === 403) return MENSAGENS_CARTEIRA.fora;
  return r.mensagem.trim() === '' ? MENSAGENS_CARTEIRA.falha : r.mensagem;
}

/** "14 clientes" sem busca; "6 de 14" quando a busca filtra (o total vem do `/resumo`). */
export function contagemDaCarteira(r: CarteiraResumo, comBusca: boolean): string {
  if (!comBusca || r.encontrados === r.total) return r.total === 1 ? '1 cliente' : `${r.total} clientes`;
  return `${r.encontrados} de ${r.total}`;
}

/** Título da janela com a quantidade: a escolhida ou, sem escolha, a carteira inteira (`total` do `/resumo`). */
export function tituloDaTransferencia(p: { clienteIds?: readonly string[] | undefined; total: number | null; origem: string }): string {
  // Antes do `/resumo` responder, a carteira inteira ainda não tem número: o título não mostra "0 clientes".
  if ((p.clienteIds?.length ?? 0) === 0 && p.total === null) return `Transferir a carteira de ${p.origem} para`;
  const n = (p.clienteIds?.length ?? 0) > 0 ? (p.clienteIds as readonly string[]).length : (p.total ?? 0);
  return tituloTransferirCarteira({ quantidade: n, origem: p.origem });
}
