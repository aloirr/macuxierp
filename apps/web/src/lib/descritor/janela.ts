/**
 * Janela do cadastro (T-0147, decisão de 30/11/2026): Editar, "+ Novo" e Duplicar abrem o formulário numa janela sobre a lista. O estado vive
 * na URL (`?editar=<id>`, `?novo=1`, `?novo=1&de=<id>`), junto dos filtros da lista, então abre direto, o Voltar do navegador fecha e fechar tira só
 * esses parâmetros. Parte pura (sem I/O, segura para 'use client').
 */
import { urlDaLista } from '../listas-url';
import { UUID_COMPLETO } from '../uuid';
import type { Perfil } from '@macuxierp/platform-sdk';
import type { CadastroDaLista, TelaFormulario } from './tipos';

/** O que a janela mostra: editar o registro `editar` ou um "novo" (em branco, ou copiado de `de`). */
export type AlvoDaJanela = { editar: string } | { novo: true; de?: string };

/** Evento da janela ao salvar: o aviso "<Cadastro> salvo." nasce na lista (que fica montada), não na janela (que fecha). */
export const EVENTO_CADASTRO_SALVO = 'macuxi:cadastro-salvo';

/** Alvo pedido pela URL, ou `undefined` (lista normal). `editar` só vale como UUID inteiro; `novo` só com o valor `1`; `de` só com `novo` e UUID. */
export function alvoDaUrl(busca: URLSearchParams): AlvoDaJanela | undefined {
  const editar = busca.get('editar');
  if (editar !== null) return UUID_COMPLETO.test(editar) ? { editar } : undefined;
  if (busca.get('novo') !== '1') return undefined;
  const de = busca.get('de');
  return de !== null && UUID_COMPLETO.test(de) ? { novo: true, de } : { novo: true };
}

/** URL da lista com a janela aberta no alvo; os filtros da lista (`filtros`) seguem juntos. Sem `alvo`, a lista sem janela. */
export function urlDaJanela(rota: string, filtros: Readonly<Record<string, string>>, alvo?: AlvoDaJanela): string {
  if (!alvo) return urlDaLista(rota, filtros);
  return urlDaLista(rota, { ...filtros, ...('editar' in alvo ? { editar: alvo.editar } : { novo: '1', ...(alvo.de ? { de: alvo.de } : {}) }) });
}

/** Rota da página do formulário para o alvo: `editar(linha)` do cadastro, ou a rota do "+ Novo" (a mesma que a página antiga usa). */
export function rotaDoFormulario(c: CadastroDaLista, rotaNovo: string | undefined, alvo: AlvoDaJanela): string | undefined {
  return 'editar' in alvo ? c.editar?.({ id: alvo.editar }) : rotaNovo;
}

/** Até quantos campos o formulário cabe na janela média (640 px, docs/design/janela-cadastro.md); acima disso, a grande (960 px). */
export const CAMPOS_NA_JANELA_MEDIA = 6;

/** Tamanho da janela pelo formulário que o perfil vê: média até 6 campos, grande com mais. (Nenhum formulário tem abas ainda; quando tiver, declara-as aqui.) */
export function tamanhoDaJanela(tela: Pick<TelaFormulario, 'campos' | 'camposDoPerfil'>, perfil: Perfil): 'media' | 'grande' {
  const campos = tela.camposDoPerfil?.(perfil) ?? tela.campos;
  // Campo de 1 coluna (ENXUTO) só tem largura útil na janela grande: na média (640 px) ele sobra com ~40 px e corta o valor.
  return campos.length > CAMPOS_NA_JANELA_MEDIA || campos.some((c) => c.colunas === 1) ? 'grande' : 'media';
}

/** Título da janela: "Editar cliente" ou, no novo, o rótulo da lista ("Novo cliente", "Nova filial"). */
export const tituloDaJanela = (alvo: AlvoDaJanela, nome: string, rotuloNovo: string): string => ('editar' in alvo ? `Editar ${nome}` : rotuloNovo);
