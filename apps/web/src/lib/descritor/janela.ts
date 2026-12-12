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

/** Classes do `<form>` em grade: `formulario`, mais `formulario--alinhar-base` só quando o descritor pede. */
export function classeDoFormulario(tela: Pick<TelaFormulario, 'alinharBase'>): string {
  return tela.alinharBase ? 'formulario formulario--alinhar-base' : 'formulario';
}

/** A janela grande pode ser declarada pela tela ou vir da quantidade de campos do perfil. */
export function tamanhoDaJanela(tela: Pick<TelaFormulario, 'campos' | 'camposDoPerfil' | 'tamanho'>, perfil: Perfil): 'media' | 'grande' {
  return tela.tamanho === 'grande' || (tela.camposDoPerfil?.(perfil) ?? tela.campos).length > CAMPOS_NA_JANELA_MEDIA ? 'grande' : 'media';
}

/** Título da janela: "Editar cliente" ou, no novo, o rótulo da lista ("Novo cliente", "Nova filial"). */
export const tituloDaJanela = (alvo: AlvoDaJanela, nome: string, rotuloNovo: string): string => ('editar' in alvo ? `Editar ${nome}` : rotuloNovo);

/** Normaliza links antigos somente depois de resolver a licença e a permissão da página. */
export function janelaDoLink(rota: string, id: string | undefined, busca: URLSearchParams): string | undefined {
  const sufixo = rota.endsWith('/:id/editar') ? '/:id/editar' : rota.slice(rota.lastIndexOf('/'));
  const lista = rota.slice(0, -sufixo.length);
  const cadastro = [
    '/cadastros/clientes', '/cadastros/produtos', '/cadastros/filiais',
    '/cadastros/tabelas-preco', '/cadastros/condicoes-pagamento',
  ].includes(lista);
  const novo = (sufixo === '/novo' && (cadastro || lista === '/acesso/usuarios' || lista === '/pedido/pedidos'))
    || (sufixo === '/nova' && lista === '/fiscal/regras-fiscais');
  const edicao = (sufixo === '/:id' && (cadastro || lista === '/fiscal/regras-fiscais')) || (sufixo === '/:id/editar' && lista === '/pedido/pedidos');
  if (!novo && !(edicao && id && UUID_COMPLETO.test(id))) return;
  const filtros = new URLSearchParams(busca);
  for (const chave of ['editar', 'novo', 'de']) filtros.delete(chave);
  const de = busca.get('de');
  if (novo) {
    filtros.set('novo', '1');
    if (de && UUID_COMPLETO.test(de)) filtros.set('de', de);
  } else if (id) filtros.set('editar', id);
  return lista + '?' + filtros.toString();
}
