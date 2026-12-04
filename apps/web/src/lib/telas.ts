/** Registro das telas por rota da página (mesma chave de `PaginaRegistrada.rota`). Módulo novo soma o adaptador dele aqui. */
import type { AcaoVista, ExecutorDeAcoes, Leitura, TelaDescrita, TelaDetalhe, TelaFormulario, TelaListaBase } from './descritor/tipos';
import { executorDoCadastro, unirExecutores } from './descritor/cadastro';
import { UUID_PADRAO } from './uuid';
import { TELAS_BANDEIRA } from './telas/bandeira';
import { TELAS_CADASTROS } from './telas/cadastros';
import { TELAS_CADASTROS_OUTROS } from './telas/cadastros-outros';
import { TELAS_CORE } from './telas/core';
import { TELAS_FATURAMENTO } from './telas/faturamento';
import { TELAS_FISCAL } from './telas/fiscal';
import { TELAS_INTEGRACAO_FDV } from './telas/integracao-fdv';
import { TELAS_PEDIDO } from './telas/pedido';

const TELAS: Readonly<Record<string, TelaDescrita>> = { ...TELAS_CORE, ...TELAS_CADASTROS, ...TELAS_CADASTROS_OUTROS, ...TELAS_BANDEIRA, ...TELAS_PEDIDO, ...TELAS_INTEGRACAO_FDV, ...TELAS_FATURAMENTO, ...TELAS_FISCAL };

export function telaDaRota(rotaDaPagina: string): TelaDescrita | undefined {
  return TELAS[rotaDaPagina];
}

export function telaFormulario(rotaDaPagina: string): TelaFormulario | undefined {
  const t = TELAS[rotaDaPagina];
  return t?.tipo === 'formulario' ? t : undefined;
}

export function telaDetalhe(rotaDaPagina: string): TelaDetalhe | undefined {
  const t = TELAS[rotaDaPagina];
  return t?.tipo === 'detalhe' ? t : undefined;
}

/** De onde vem a ação: o detalhe, a barra da lista ou uma linha da lista. Cada origem tem o próprio validador e as próprias escritas. */
export type OrigemDasAcoes = 'detalhe' | 'barra' | 'linha';

/** Quem valida o diálogo e gera a Idempotency-Key das ações da página, conforme a origem da ação. */
export const executorDeAcoes = (rotaDaPagina: string, origem: OrigemDasAcoes = 'detalhe'): ExecutorDeAcoes | undefined => executorDaTela(TELAS[rotaDaPagina], origem);

/** Todos os executores de ações de uma tela (detalhe, barra e linha da lista). */
function executoresDa(t: TelaDescrita): ExecutorDeAcoes[] {
  const execs: (ExecutorDeAcoes | undefined)[] = t.tipo === 'detalhe' || t.tipo === 'quadro' ? [t] : t.tipo === 'lista' ? [executorDaLinha(t), t.acaoDaBarra] : [];
  return execs.filter((e): e is ExecutorDeAcoes => e !== undefined);
}

/** Executor da linha da lista: o `acaoDaLinha` do módulo e, no padrão de cadastro (T-0147), o DELETE da exclusão. */
const executorDaLinha = (t: TelaListaBase): ExecutorDeAcoes | undefined => (t.cadastro ? unirExecutores(executorDoCadastro(t.cadastro), t.acaoDaLinha) : t.acaoDaLinha);

export function executorDaTela(t: TelaDescrita | undefined, origem: OrigemDasAcoes): ExecutorDeAcoes | undefined {
  if (t?.tipo === 'detalhe' || t?.tipo === 'quadro') return origem === 'detalhe' ? t : undefined;
  if (t?.tipo === 'lista') return origem === 'linha' ? executorDaLinha(t) : origem === 'barra' ? t.acaoDaBarra : undefined;
  return undefined;
}

const padraoDe = (caminho: string) => new RegExp(`^${caminho.split(/:[a-z_]*id\b/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(UUID_PADRAO)}$`);

/** A escrita (método e caminho) é a que algum descritor declarou: API do formulário ou caminho das ações do detalhe. */
export function escritaDeclarada(metodo: AcaoVista['metodo'] | string, caminho: string, telas: readonly TelaDescrita[] = Object.values(TELAS)): boolean {
  return telas.some((t) => {
    if (t.tipo === 'formulario') return (metodo === 'POST' && t.api === caminho) || (t.edicao !== undefined && metodo === (t.edicao.metodo ?? 'PATCH') && padraoDe(`${t.api}/:id`).test(caminho));
    return executoresDa(t).flatMap((e) => e.escritas ?? []).some((e) => e.metodo === metodo && padraoDe(e.caminho).test(caminho));
  });
}

/** Campo da resposta que vale uma vez só (senha provisória) na escrita declarada: da criação (formulário) ou de uma ação com `segredo`. */
export function segredoDeclarado(metodo: string, caminho: string, telas: readonly TelaDescrita[] = Object.values(TELAS)): string | undefined {
  for (const t of telas) {
    if (t.tipo === 'formulario') {
      if (metodo === 'POST' && t.api === caminho && t.segredo) return t.segredo;
      continue;
    }
    const e = executoresDa(t).flatMap((x) => x.escritas ?? []).find((x) => x.metodo === metodo && x.segredo && padraoDe(x.caminho).test(caminho));
    if (e?.segredo) return e.segredo;
  }
  return undefined;
}

/** A leitura (GET) é a que algum descritor declarou para o diálogo de uma ação; devolve o schema que valida a resposta. */
export function leituraDeclarada(caminho: string, telas: readonly TelaDescrita[] = Object.values(TELAS)): Leitura | undefined {
  const { base, consulta } = partirConsulta(caminho);
  for (const t of telas) {
    if (t.tipo === 'formulario') {
      const l = t.leituras?.find((x) => padraoDe(x.caminho).test(base) && (consulta === '' || (x.comConsulta === true && CONSULTA_VALIDA.test(consulta))));
      if (l) return l;
      continue;
    }
    for (const e of executoresDa(t)) {
      // A consulta (`?busca=&cursor=`) só vale na leitura que a declara (`comConsulta`) e com os caracteres da lista fechada.
      const l = e.leituras?.find((x) => padraoDe(x.caminho).test(base) && (consulta === '' || (x.comConsulta === true && CONSULTA_VALIDA.test(consulta))));
      if (l) return l;
    }
  }
  return undefined;
}

/** Querystring de leitura: letras, números e `_=&%.+-`, até 300 caracteres (sem `?`, `#`, `/` nem espaço). */
export const CONSULTA_VALIDA = /^[A-Za-z0-9_=&%.+-]{0,300}$/;

/** Separa o caminho da consulta (`/v1/x?y=1` → `/v1/x` e `y=1`); sem `?`, a consulta é vazia. */
export function partirConsulta(caminho: string): { base: string; consulta: string } {
  const i = caminho.indexOf('?');
  return i < 0 ? { base: caminho, consulta: '' } : { base: caminho.slice(0, i), consulta: caminho.slice(i + 1) };
}
