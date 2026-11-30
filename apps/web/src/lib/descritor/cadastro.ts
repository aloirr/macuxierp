/**
 * Padrão de cadastro da lista (T-0147): converte `TelaLista.cadastro` nas ações da linha (Editar à vista; Duplicar e Excluir no
 * menu "Ações ▾", o perigo por último, regra docs/marca/botao-acoes.md) e no executor da escrita DELETE. Parte pura.
 */
import { pode, type Acao, type Perfil } from '@macuxierp/platform-sdk';
import type { AcaoVista, CadastroDaLista, EntradaAcao, ExecutorDeAcoes, Linha, ResultadoAcao } from './tipos';

/** Rótulo único do botão do rodapé em toda tela de cadastro (o nome da tela fica no título). */
export const ROTULO_NOVO = '+ Novo';

export const AVISO_EXCLUIR = 'Se o registro tiver pedidos ou notas, será inativado, não apagado: o histórico continua e ele deixa de aparecer nas listas.';

const liberada = (perfil: Perfil, acao: Acao | undefined) => acao === undefined || pode(perfil, acao);

/** Ações da linha: `principal` = Editar (à vista); `menu` = Duplicar (se declarado) e Excluir (por último). */
export function acoesDoCadastro(c: CadastroDaLista, linha: Linha, perfil: Perfil): { principal: AcaoVista | undefined; menu: AcaoVista[] } {
  const id = String(linha.id);
  const p = c.permissoes;
  const principal: AcaoVista | undefined = liberada(perfil, p?.editar)
    ? { id: 'cadastro-editar', rotulo: 'Editar', metodo: 'PATCH', caminho: '', entrada: 'nenhum', rota: c.editar(linha) }
    : undefined;
  const menu: AcaoVista[] = [];
  if (c.duplicar && liberada(perfil, p?.duplicar)) {
    menu.push({ id: 'cadastro-duplicar', rotulo: 'Duplicar', metodo: 'POST', caminho: '', entrada: 'nenhum', rota: c.duplicar(linha) });
  }
  if (c.excluir && liberada(perfil, p?.excluir)) {
    menu.push({
      id: 'cadastro-excluir', rotulo: 'Excluir', metodo: 'DELETE', caminho: c.excluir.caminho.replace(':id', id), entrada: 'confirmar', destrutivo: true,
      tituloDialogo: c.excluir.titulo?.(linha) ?? 'Excluir este registro?', aviso: c.excluir.aviso ?? AVISO_EXCLUIR, rotuloConfirmar: 'Inativar', textoCarregando: 'Inativando…',
    });
  }
  return { principal, menu };
}

const ok = (): ResultadoAcao => ({ ok: true });

/** Executor da linha de cadastro: a única escrita é o DELETE declarado (sem corpo; a API inativa, RN-CAD-08). */
export function executorDoCadastro(c: CadastroDaLista): ExecutorDeAcoes {
  return {
    validarAcao: ok,
    escritas: c.excluir ? [{ metodo: 'DELETE', caminho: c.excluir.caminho }] : [],
    novaChave: () => globalThis.crypto.randomUUID(),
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
