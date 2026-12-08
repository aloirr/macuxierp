/**
 * Padrão de cadastro da lista (T-0147): converte `TelaLista.cadastro` nas ações da linha (Editar à vista; Duplicar e Excluir no
 * menu "Ações ▾", o perigo por último, regra docs/marca/botao-acoes.md) e no executor da escrita DELETE. Parte pura.
 */
import { pode, type Acao, type Perfil } from '@macuxierp/platform-sdk';
import { novaChave } from '../telas/comum';
import type { AlvoDaJanela } from './janela';
import type { AcaoVista, CadastroDaLista, EntradaAcao, ExecutorDeAcoes, Linha, ResultadoAcao, TelaFormulario } from './tipos';

/** Rótulo único do botão do rodapé em toda tela de cadastro (o nome da tela fica no título). */
export const ROTULO_NOVO = '+ Novo';

/** A linha não diz se o registro tem movimento: o aviso e o botão cobrem os dois desfechos (apagar ou inativar, RN-CAD-08). */
export const AVISO_EXCLUIR = 'Tem pedidos ou notas: será inativado, não apagado.';
export const ROTULO_EXCLUIR_OU_INATIVAR = 'Excluir ou inativar';

/** A ação sem permissão declarada vale para todo perfil; com ela, só para quem a tem (a API revalida). Única regra de "pode" das ações do cadastro. */
export const liberada = (perfil: Perfil, acao: Acao | undefined) => acao === undefined || pode(perfil, acao);

/** Ações da linha: `principal` = Editar (à vista); `menu` = Duplicar (se declarado) e Excluir (por último). */
export function acoesDoCadastro(c: CadastroDaLista, linha: Linha, perfil: Perfil, janela?: (alvo: AlvoDaJanela) => string): { principal: AcaoVista | undefined; menu: AcaoVista[] } {
  const id = String(linha.id);
  // Com `janela` declarada no cadastro e a URL da lista pronta, Editar e Duplicar abrem a janela sobre a lista (`?editar=`, `?novo=1&de=`).
  const comJanela = c.janela && janela ? janela : undefined;
  const p = c.permissoes;
  const principal: AcaoVista | undefined = c.editar && liberada(perfil, p.editar)
    ? { id: 'cadastro-editar', rotulo: 'Editar', metodo: 'PATCH', caminho: '', entrada: 'nenhum', rota: comJanela ? comJanela({ editar: id }) : c.editar(linha) }
    : undefined;
  const menu: AcaoVista[] = [];
  for (const o of c.outras ?? []) {
    if (liberada(perfil, o.permissao)) menu.push({ id: `cadastro-${o.id}`, rotulo: o.rotulo, metodo: 'POST', caminho: '', entrada: 'nenhum', rota: o.rota(linha) });
  }
  if (c.duplicar && liberada(perfil, p.duplicar)) {
    menu.push({ id: 'cadastro-duplicar', rotulo: 'Duplicar', metodo: 'POST', caminho: '', entrada: 'nenhum', rota: comJanela ? comJanela({ novo: true, de: id }) : c.duplicar(linha) });
  }
  if (c.excluir && liberada(perfil, p.excluir)) {
    const e = c.excluir;
    const versao = e.versao?.(linha);
    const motivo = e.desabilitada?.(linha);
    menu.push({
      id: 'cadastro-excluir', rotulo: 'Excluir', metodo: 'DELETE', caminho: e.caminho.replace(':id', id), entrada: 'confirmar', destrutivo: true,
      tituloDialogo: e.titulo?.(linha) ?? 'Excluir este registro?', aviso: e.aviso ?? AVISO_EXCLUIR, rotuloConfirmar: e.rotuloConfirmar ?? ROTULO_EXCLUIR_OU_INATIVAR, textoCarregando: e.textoCarregando ?? 'Processando…',
      ...(versao ? { versao } : {}), ...(motivo ? { desabilitada: motivo } : {}),
    });
  }
  return { principal, menu };
}

/** Campos que nunca se copiam, em toda tela: a identidade do registro de origem e a chave de integração. */
const NUNCA_COPIA: readonly string[] = ['id', 'external_id'];

/** Valores do formulário de "novo" pré-preenchidos com o registro de origem (Duplicar): sem `id`, `external_id` e os campos únicos da tela. */
export function valoresDaCopia(origem: Readonly<Record<string, string>>, emBranco: readonly string[]): Record<string, string> {
  const fora = new Set([...NUNCA_COPIA, ...emBranco]);
  return Object.fromEntries(Object.entries(origem).filter(([k]) => !fora.has(k)));
}

/** O que o chamador declara de um cadastro: a lista já sabe `rota` (do editar) e `novo` (do "+ Novo"), então `listaDe` os completa. */
export interface CadastroDeclarado {
  rota: string; novo: string; api: string; editar?: Acao;
  /** Formulário de "novo" da tela: o Duplicar liga só quando ele declara `copia` (uma fonte só); sem ele, ou sem `copia`, não há Duplicar. */
  formularioNovo?: Pick<TelaFormulario, 'copia'>;
  outras?: CadastroDaLista['outras']; excluir?: Partial<NonNullable<CadastroDaLista['excluir']>>;
  /** Editar, "+ Novo" e Duplicar abrem a janela sobre a lista (opt-in; ver `CadastroDaLista.janela`). */
  janela?: CadastroDaLista['janela'];
  /** A janela tem componente próprio (ex.: Tabela de preço em abas, Regra fiscal em abas, Usuário). */
  janelaPropria?: boolean;
}

/**
 * Padrão de cadastro da lista (T-0147): Editar à vista e, no menu "Ações ▾", Duplicar (só onde o formulário de novo declara `copia`) e Excluir
 * (que a API de cadastros inativa, RN-CAD-08). Todas as ações pedem a permissão `editar` da tela, a mesma do "+ Novo"; a API revalida.
 */
export function cadastroDe(o: CadastroDeclarado): CadastroDaLista {
  const id = (l: Linha) => encodeURIComponent(String(l.id));
  return {
    editar: (l) => o.rota.replace(':id', id(l)),
    ...(o.formularioNovo?.copia ? { duplicar: (l: Linha) => `${o.novo}?de=${id(l)}` } : {}),
    ...(o.outras ? { outras: o.outras } : {}),
    ...(o.janela ? { janela: o.janela } : {}),
    ...(o.janelaPropria ? { janelaPropria: true } : {}),
    excluir: { caminho: `${o.api}/:id`, ...o.excluir },
    permissoes: { editar: o.editar, duplicar: o.editar, excluir: o.editar },
  };
}

/** Título do diálogo de exclusão: "Excluir o cliente Bar do Zé?" (sem o nome, "Excluir o cliente?"). */
export const tituloExcluir = (artigoENome: string, campo: string) => (l: Linha): string => `Excluir ${[artigoENome, String(l[campo] ?? '')].filter((x) => x !== '').join(' ')}?`;

const ok = (): ResultadoAcao => ({ ok: true });

/** Executor da linha de cadastro: a única escrita é o DELETE declarado (sem corpo; a API inativa, RN-CAD-08). */
export function executorDoCadastro(c: CadastroDaLista): ExecutorDeAcoes {
  return {
    validarAcao: ok,
    escritas: c.excluir ? [{ metodo: 'DELETE', caminho: c.excluir.caminho }] : [],
    novaChave,
  };
}

/** Soma o executor do cadastro ao `acaoDaLinha` da tela: a ação `cadastro-*` é validada aqui, as demais pelo executor da tela. */
export function unirExecutores(cadastro: ExecutorDeAcoes, outro: ExecutorDeAcoes | undefined): ExecutorDeAcoes {
  if (!outro) return cadastro;
  return {
    ...outro,
    validarAcao: (a: AcaoVista, e: EntradaAcao) => (a.id.startsWith('cadastro-') ? cadastro.validarAcao(a, e) : outro.validarAcao(a, e)),
    escritas: [...cadastro.escritas, ...outro.escritas],
  };
}
