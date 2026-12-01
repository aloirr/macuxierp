import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';
/** Rótulos em português para pessoas (sem jargão): cadastros, situação do envio e motivos. Só texto fixo, nunca dado do FDV. */
import type { SituacaoCadastro } from '../domain/situacao-cadastro';
import { ESTADOS_COM_ERRO_LOTE, type AmbienteHub, type EntidadeHub, type EstadoLote, type FiltroEstadoLote, type ModoLote } from '../contracts';

export const ROTULO_ENTIDADE: Readonly<Record<EntidadeHub, string>> = {
  filial: 'Filiais',
  vendedor: 'Vendedores',
  catalogo_no: 'Árvore do catálogo',
  forma_pagamento: 'Formas de pagamento',
  prazo_pagamento: 'Condições de pagamento',
  produto: 'Produtos',
  produto_unidade: 'Unidades (opcional)',
  preco: 'Tabelas de preço',
  estoque: 'Estoque',
  cliente: 'Clientes',
  cliente_endereco: 'Endereços de clientes',
  titulo: 'Títulos',
  nota: 'Notas',
};

export const ROTULO_ESTADO_LOTE: Readonly<Record<EstadoLote, string>> = {
  montado: 'Preparado',
  enviando: 'Enviando',
  aceito: 'Em conferência',
  concluido: 'Concluído',
  concluido_com_erros: 'Com erro',
  falhou: 'Com erro',
  recusado: 'Recusado',
};

/** Opções do filtro de Situação dos lotes: "Com erro" aparece uma vez e vale para `concluido_com_erros` e `falhou` (RD-2445). */
export const OPCOES_FILTRO_ESTADO_LOTE: readonly { valor: FiltroEstadoLote; rotulo: string }[] = [
  ...(Object.keys(ROTULO_ESTADO_LOTE) as EstadoLote[]).filter((e) => !(ESTADOS_COM_ERRO_LOTE as readonly string[]).includes(e)).map((e) => ({ valor: e, rotulo: ROTULO_ESTADO_LOTE[e] })),
  { valor: 'com_erro', rotulo: 'Com erro' },
];

/** Log do cadastro de cliente (RN-INF-09) e rota /clientes-recebidos (T-0059): situação do pré-cadastro e do retorno ao FDV. */
export const ROTULO_SITUACAO_CLIENTE_RECEBIDO: Readonly<Record<'recebido' | 'aceito' | 'recusado' | 'reenviado', string>> = {
  recebido: 'Recebido',
  aceito: 'Aceito',
  recusado: 'Recusado',
  reenviado: 'Reenviado',
};
export const ROTULO_RETORNO_CLIENTE: Readonly<Record<'pendente' | 'enviado' | 'falhou', string>> = {
  pendente: 'Na fila para voltar ao FDV',
  enviado: 'Voltou ao FDV',
  falhou: 'Não voltou ao FDV',
};
/** Vendedor ausente, nulo ou linha expurgada: a tela mostra o traço (decisão do Alexandre, 24/11). */
export const TEXTO_SEM_VALOR = '—';

export const ROTULO_AMBIENTE: Readonly<Record<AmbienteHub, string>> = { teste: 'Teste', producao: 'Produção' };

export const ROTULO_MODO_LOTE: Readonly<Record<ModoLote, string>> = { completo: 'Carga completa', delta: 'Alterações' };

/** Tipos de coluna do `TabelaDensa` do packages/ui: `numero` alinha à direita; `data` e `status` têm desenho próprio. */
export type TipoColunaLista = 'texto' | 'numero' | 'dinheiro' | 'data' | 'status';
/** Tom do selo, como o shell aceita (`SeloVista`). */
export type TomSelo = 'ok' | 'aviso' | 'erro' | 'neutro';

/** Formata um instante ISO no fuso do tenant (`DD/MM/AAAA HH:mm`); `vazio` para nulo ou ausente. */
export const hora = (fuso: string, vazio = '') => (iso: string | null | undefined): string => (iso ? formatarDataHora(iso, fuso) : vazio);

/**
 * Situação do cadastro na tabela por cadastro do /config (T-0145a, RN-INF-14): texto e tom do selo. O tom acompanha o texto
 * (o estado nunca vai só por cor): erro só em "Com erro"; "Envio parado" é aviso (T-0166, EP1); "Enviando…", "Desligado" e "Aguardando 1ª nota" neutros.
 */
export const ROTULO_SITUACAO_CADASTRO: Readonly<Record<SituacaoCadastro, { texto: string; tom: TomSelo }>> = {
  em_dia: { texto: 'Em dia', tom: 'ok' },
  com_erro: { texto: 'Com erro', tom: 'erro' },
  envio_parado: { texto: 'Envio parado', tom: 'aviso' },
  enviando: { texto: 'Enviando…', tom: 'neutro' },
  desligado: { texto: 'Desligado', tom: 'neutro' },
  aguardando_primeira_nota: { texto: 'Aguardando 1ª nota', tom: 'neutro' },
  ainda_nao_integrado: { texto: 'Ainda não integrado', tom: 'neutro' },
};
