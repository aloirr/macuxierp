/** Fontes de opções dos seletores (cliente, vendedor, filial, condição e produto): leitura do cadastros pela API (RN fronteiras: só HTTP). */
import { z } from 'zod';
import type { Perfil } from '@macuxierp/platform-sdk';
import { rotuloDoCliente } from '@macuxierp/pedido/web';
import { formatarDocumento } from '@macuxierp/platform-sdk/formatar';
import { ordenarPorRotulo } from '../ordem';
import type { FonteOpcoes } from './tipos';

/**
 * Só lê do cadastros (`/v1/cadastros/<recurso>`) e, desde a T-0151, o resumo de usuários do core (`/v1/core/usuarios/resumo?perfil=<perfil>`, o filtro
 * "Superior"); qualquer outro caminho é erro de programação do descritor. O grupo 1 é o recurso do cadastros (vazio na fonte do core).
 */
export const FONTE_VALIDA = /^\/v1\/(?:cadastros\/([a-z][a-z0-9-]*)|core\/usuarios\/resumo(?:\?perfil=[a-z_]+)?)$/;
export function caminhoDaFonte(fonte: FonteOpcoes): string {
  if (!FONTE_VALIDA.test(fonte)) throw new Error('fonte de opções deve ser /v1/cadastros/<recurso> ou /v1/core/usuarios/resumo');
  return fonte;
}

/** URL da leitura das opções: a fonte (com ou sem consulta) mais `limite=200`. */
export function urlDaFonte(fonte: FonteOpcoes): string {
  const caminho = caminhoDaFonte(fonte);
  return `${caminho}${caminho.includes('?') ? '&' : '?'}limite=200`;
}

/**
 * Partes do registro para as LISTAS (T-0157): cada campo numa coluna própria, nunca "código · descrição" numa célula só. O rótulo único
 * (`rotulo`) continua nos seletores e filtros. `documento` só vem preenchido para quem pode ver (LGPD), já formatado com a máscara.
 */
export interface PartesDoRegistro { codigo: string; nome: string; documento: string }
export interface Opcao { valor: string; rotulo: string; partes?: PartesDoRegistro }

const Registro = z.object({ id: z.string().uuid() }).passthrough();
export const RespostaFonte = z.object({ itens: z.array(Registro), proximo_cursor: z.string().nullable().optional() });

/** Rótulo curto do registro por fonte ("codigo · descricao"). Só campos de cadastro, nunca para log. O cliente segue o perfil (LGPD): só o gerente vê o documento, com máscara. */
export function rotuloDaOpcao(fonte: FonteOpcoes, r: Readonly<Record<string, unknown>>, perfil: Perfil): string {
  const recurso = fonte.split('/').pop() ?? '';
  const t = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
  const junta = (...p: string[]) => p.filter(Boolean).join(' · ');
  switch (recurso) {
    case 'clientes': return rotuloDoCliente({ razao_social: t('nome_fantasia') || t('razao_social'), documento: t('documento') || null }, perfil);
    case 'produtos': return junta(t('codigo'), t('descricao'));
    case 'vendedores': return junta(t('codigo'), t('nome'));
    case 'filiais': return t('nome') || t('razao_social');
    case 'condicoes-pagamento': return junta(t('codigo'), t('descricao'));
    default: return t('nome') || t('descricao') || t('codigo');
  }
}

/** Partes do registro (código, nome e documento) por fonte, para as colunas das listas. Documento só para o perfil que já o vê no rótulo. */
export function partesDaOpcao(fonte: FonteOpcoes, r: Readonly<Record<string, unknown>>, perfil: Perfil): PartesDoRegistro {
  const recurso = fonte.split('/').pop() ?? '';
  const t = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
  switch (recurso) {
    case 'clientes': {
      const nome = t('nome_fantasia') || t('razao_social');
      const veDocumento = rotuloDoCliente({ razao_social: nome, documento: t('documento') || null }, perfil) !== nome;
      return { codigo: '', nome, documento: veDocumento ? formatarDocumento(t('documento')) : '' };
    }
    case 'produtos': case 'condicoes-pagamento': return { codigo: t('codigo'), nome: t('descricao'), documento: '' };
    case 'vendedores': return { codigo: t('codigo'), nome: t('nome'), documento: '' };
    case 'filiais': return { codigo: '', nome: t('nome') || t('razao_social'), documento: '' };
    default: return { codigo: '', nome: t('nome') || t('descricao') || t('codigo'), documento: '' };
  }
}

export function opcoesDaResposta(fonte: FonteOpcoes, corpo: z.infer<typeof RespostaFonte>, perfil: Perfil): Opcao[] {
  return ordenarPorRotulo(corpo.itens.map((r) => ({ valor: r.id, rotulo: rotuloDaOpcao(fonte, r, perfil) || r.id, partes: partesDaOpcao(fonte, r, perfil) })));
}
