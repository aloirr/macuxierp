/**
 * Parâmetros › Carteira (T-0152, PR 10b; contrato da T-0151, RN-CAD-21 e RN-CORE-47): partes puras da página, sem I/O, seguras para 'use client'.
 * Aqui ficam os textos, os caminhos de API que a página pode pedir, a seleção das linhas e o texto do histórico. A regra (equipe, escopo, quem
 * pode mexer) é da API: o shell não filtra nada no cliente e mostra o 403 como veio.
 */
import type { CarteiraResumo, ClienteDaCarteira, MovimentoCarteira } from '@macuxierp/cadastros/contracts';
import { ROTULOS_PERFIL } from '@macuxierp/platform-sdk';
import { formatarDataHora } from '@macuxierp/platform-sdk/formatar';

export const TEXTOS_CARTEIRA = Object.freeze({
  titulo: 'Carteira',
  blocoClientes: 'Clientes',
  blocoHistorico: 'Histórico',
  buscarVendedor: 'Buscar vendedor',
  buscarVendedorPlaceholder: 'Nome do vendedor',
  limparVendedor: 'Trocar vendedor',
  semVendedor: 'Escolha um vendedor para ver e mexer na carteira dele.',
  semClientes: 'Este vendedor não tem clientes na carteira.',
  semClientesNaBusca: 'Nenhum cliente encontrado.',
  buscarCliente: 'Buscar cliente',
  buscarClientePlaceholder: 'Nome, código ou CNPJ',
  semHistorico: 'Nenhum movimento ainda.',
  colunas: { codigo: 'Código', cliente: 'Cliente', cidade: 'Cidade/UF', acoes: 'Ações', quando: 'Quando', movimento: 'Movimento', clientes: 'Clientes' },
  bloqueado: 'Bloqueado',
  inativo: 'Inativo',
  semAcesso: 'Sem acesso ao sistema',
  selecionarTodos: 'Selecionar todos os clientes da lista',
  selecionarLinha: (nome: string) => `Selecionar ${nome}`,
  editar: 'Editar',
  acoes: 'Ações',
  transferir: 'Transferir',
  retirarDaCarteira: 'Retirar da carteira',
  transferirSelecionados: 'Transferir selecionados',
  acrescentarCliente: 'Acrescentar cliente',
  retirarSelecionados: 'Retirar selecionados',
  carregarMais: 'Carregar mais',
  carregando: 'Carregando…',
  falhaLeitura: 'Não foi possível carregar a carteira agora. Tente de novo em instantes.',
  transferiu: (n: number) => (n === 1 ? '1 cliente transferido.' : `${n} clientes transferidos.`),
  acrescentou: (n: number) => (n === 1 ? '1 cliente acrescentado.' : `${n} clientes acrescentados.`),
  retirou: (n: number) => (n === 1 ? '1 cliente retirado da carteira.' : `${n} clientes retirados da carteira.`),
  // Janela "Transferir N clientes de X para" (mesmos textos da janela do usuário, T-0151).
  janelaDestino: 'Para',
  janelaDestinoPlaceholder: 'Buscar vendedor',
  janelaConfirmar: 'Transferir',
  janelaCancelar: 'Cancelar',
  janelaSemDestino: 'Escolha o vendedor de destino.',
  // Janela "Acrescentar cliente a X".
  acrescentarTitulo: (origem: string) => `Acrescentar cliente à carteira de ${origem}`,
  acrescentarDica: 'Busque o cliente (de outro vendedor ou sem vendedor) e marque os que entram nesta carteira.',
  acrescentarConfirmar: 'Acrescentar',
  acrescentarSemMarcados: 'Marque ao menos um cliente.',
  acrescentarSemResultado: 'Nenhum cliente encontrado.',
});

/** Mensagem de selecionados para o teclado e o leitor de tela: "3 selecionados · 6 de 14" (sem seleção: "Nenhum selecionado · 6 de 14"). */
export function textoSelecao(selecionados: number, resumo: Pick<CarteiraResumo, 'encontrados' | 'total'> | null): string {
  const parte = selecionados === 0 ? 'Nenhum selecionado' : selecionados === 1 ? '1 selecionado' : `${selecionados} selecionados`;
  return resumo ? `${parte} · ${resumo.encontrados} de ${resumo.total}` : parte;
}

export type MovimentoDeEscrita = 'transferir' | 'acrescentar' | 'retirar';

/** Vendedor da busca: o que o seletor mostra e o que a janela usa como origem e destino. */
export interface VendedorOpcao {
  id: string;
  nome: string;
  perfil: string;
  acessa_sistema: boolean;
}

/** "Fulano de Tal · Vendedor" (e "· Sem acesso ao sistema" para quem só existe para ter carteira). O supervisor não vem do `resumo` da API. */
export function rotuloVendedor(v: Pick<VendedorOpcao, 'nome' | 'perfil' | 'acessa_sistema'>): string {
  const perfil = (ROTULOS_PERFIL as Readonly<Record<string, string>>)[v.perfil] ?? v.perfil;
  return [v.nome, perfil, ...(v.acessa_sistema ? [] : [TEXTOS_CARTEIRA.semAcesso])].join(' · ');
}

/** Título da janela de transferência: "Transferir 3 clientes de Fulano de Tal para" (o campo "Para" fica logo abaixo). */
export function tituloTransferir(quantidade: number, origem: string): string {
  return `Transferir ${quantidade === 1 ? '1 cliente' : `${quantidade} clientes`} de ${origem} para`;
}

/** Seleção por linha, com a regra "selecionar todos" só do que está na lista carregada (nunca de uma página que o usuário não viu). */
export type Selecao = ReadonlySet<string>;

export const alternarLinha = (s: Selecao, id: string): Selecao => {
  const n = new Set(s);
  if (n.has(id)) n.delete(id);
  else n.add(id);
  return n;
};

export type EstadoMarca = 'nenhum' | 'alguns' | 'todos';
export function estadoDaMarca(s: Selecao, ids: readonly string[]): EstadoMarca {
  const marcados = ids.filter((id) => s.has(id)).length;
  return marcados === 0 ? 'nenhum' : marcados === ids.length ? 'todos' : 'alguns';
}
/** Caixa do cabeçalho: com tudo marcado desmarca a lista; senão marca a lista inteira. */
export function alternarTodos(s: Selecao, ids: readonly string[]): Selecao {
  const n = new Set(s);
  if (estadoDaMarca(s, ids) === 'todos') for (const id of ids) n.delete(id);
  else for (const id of ids) n.add(id);
  return n;
}
/** Mantém só o que ainda está na lista (depois de buscar, transferir ou retirar). */
export const podarSelecao = (s: Selecao, ids: readonly string[]): Selecao => new Set(ids.filter((id) => s.has(id)));

/** "Cidade/UF" da linha, sem sobra de barra quando falta um dos dois. */
export const cidadeUf = (c: Pick<ClienteDaCarteira, 'cidade' | 'uf'>): string => [c.cidade, c.uf].filter(Boolean).join('/') || '—';

/**
 * Texto do movimento do histórico, do ponto de vista do vendedor aberto: "Recebeu de Rui Almeida", "Passou para Paula Nogueira".
 * Acrescentar e retirar não têm os dois lados (um deles é "sem vendedor"). Nada de dado do cliente: o histórico é por lote.
 */
export function textoMovimento(m: Pick<MovimentoCarteira, 'movimento' | 'de' | 'para'>, vendedorId: string): string {
  const de = m.de?.nome;
  const para = m.para?.nome;
  switch (m.movimento) {
    case 'transferir':
      return m.para?.id === vendedorId ? `Recebeu de ${de ?? 'outro vendedor'}` : `Passou para ${para ?? 'outro vendedor'}`;
    case 'acrescentar':
      return de ? `Recebeu de ${de}` : 'Recebeu clientes sem vendedor';
    case 'retirar':
      return 'Retirou da carteira';
    default:
      return m.para?.id === vendedorId ? 'Recebeu no cadastro' : 'Saiu pelo cadastro';
  }
}

/** Data do movimento no fuso da empresa (dd/mm/aaaa, sem a hora: a lista é por dia). */
export const quandoDoMovimento = (iso: string, fuso: string): string => formatarDataHora(iso, fuso).split(' ')[0] ?? iso;
