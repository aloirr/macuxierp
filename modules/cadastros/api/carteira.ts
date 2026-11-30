/**
 * Rotas da carteira por usuário (ADR 0025 §5.3.1; RN-CAD-21, RN-CORE-47): `/v1/cadastros/carteira/:usuario_id`.
 * A carteira é chaveada pelo USUÁRIO vendedor; o vendedor do cadastro (mesmo UUID, 0098) é achado por `usuario_id`.
 * Leitura (listar, resumo, histórico): `cadastros.ver` + escopo de leitura (vendedor = a própria; gerente e supervisor = a equipe).
 * Escrita (transferir, acrescentar, retirar): `cadastros.carteira.transferir` + `podeMexerNaCarteira` (fora da equipe = 403), `Idempotency-Key`
 * obrigatória, uma transação, `set_config` do lote, do autor e da origem para o gatilho da 0098 gravar o histórico. A equipe vem da
 * `PortaHierarquia` do core (nunca de tabela do `plataforma`).
 */
import { definirRota, erros, ConsultaPaginada, type ContextoRota, type RotaModulo } from '@macuxierp/platform-sdk';
import { randomUUID } from 'node:crypto';
import {
  CarteiraAcrescentar, CarteiraConsulta, CarteiraRetirar, CarteiraTransferir, type CarteiraResultado, type MovimentoCarteira,
} from '../contracts';
import { movimentoDaTroca, planejarMovimentoCarteira, podeMexerNaCarteira, type MovimentoDeTroca } from '../domain';
import { escopoDoAtor, exigirHierarquia } from './escopo';
import { eventosCarteira, eventoCliente, publicarPronto } from './eventos';
import type { Dependencias, Repositorios } from './portas';
import { erroDeViolacoes, idDe } from './util';

const SEM_PERMISSAO = 'Seu perfil não pode transferir a carteira de clientes.';
export const FORA_DA_EQUIPE = 'Este vendedor não é da sua equipe.';

/** O que a escrita da carteira devolve: o resultado da API nova e os ids que de fato mudaram (a rota antiga os devolve). */
export interface ResultadoMexer {
  resultado: CarteiraResultado;
  cliente_ids: string[];
}

/** O serviço único das escritas da carteira (transferir, acrescentar, retirar), das rotas novas e da antiga `POST /carteira/transferir`. */
export function criarServicoCarteira(deps: Dependencias) {
  /** Corpo comum das três ações de escrita: valida o escopo, planeja no domain, grava, publica e audita numa transação só. */
  return async function mexer(c: ContextoRota, usuarioId: string, movimento: MovimentoDeTroca, corpo: { para_usuario_id?: string; cliente_ids?: readonly string[] }): Promise<ResultadoMexer> {
    const r = deps.repositorios(c.tx);
    const h = exigirHierarquia(deps);
    const ator = { id: c.sessao.usuario_id, perfil: c.sessao.perfil };
    const escopo = await escopoDoAtor(deps, r, c.sessao);
    const equipe: ReadonlySet<string> = new Set(escopo.tipo === 'equipe' ? escopo.usuarios : []);
    const destinoUsuario = movimento === 'transferir' ? (corpo.para_usuario_id ?? null) : null;
    // RN-CAD-21 e RN-CORE-47: origem e destino na equipe (o administrador mexe em qualquer carteira).
    if (!podeMexerNaCarteira(ator, equipe, usuarioId, destinoUsuario)) throw erros.perfilSemPermissao(FORA_DA_EQUIPE);
    const origem = await r.vendedores.porUsuario(usuarioId);
    if (!origem) throw erros.naoEncontrado('Vendedor');

    let destinoId: string | undefined;
    if (movimento === 'transferir') {
      const dest = await r.vendedores.porUsuario(destinoUsuario as string);
      const perfil = (await h.hierarquiaDe(destinoUsuario as string))?.perfil;
      const troca = movimentoDaTroca(usuarioId, destinoUsuario, perfil ?? 'inexistente');
      if (!troca.ok) throw erroDeViolacoes([troca.violacao]);
      if (!dest || dest.inativo) throw erroDeViolacoes([{ rn: 'RN-CAD-21', campo: 'para_usuario_id', mensagem: 'O destino precisa ser um vendedor ativo.' }]);
      destinoId = dest.id;
    }

    const pedidos = corpo.cliente_ids; // o domain tira os repetidos
    const carteira = movimento === 'transferir' && !pedidos ? await r.carteira.carteiraViva(origem.id) : [];
    const atuais = pedidos ? await r.carteira.vendedoresAtuais(pedidos) : new Map(carteira.map((id) => [id, origem.id]));
    if (movimento === 'acrescentar') {
      // O vendedor atual de cada cliente que já tem vendedor também precisa estar na equipe.
      const outros = [...new Set([...atuais.values()].filter((v): v is string => v !== null && v !== origem.id))];
      const usuarios = await r.vendedores.usuariosDosVendedores(outros);
      for (const v of outros) {
        if (!podeMexerNaCarteira(ator, equipe, usuarios.get(v) ?? v, usuarioId)) throw erros.perfilSemPermissao(FORA_DA_EQUIPE);
      }
    }
    const plano = planejarMovimentoCarteira({
      movimento, vendedor: origem.id, destino: destinoId, cliente_ids: pedidos, carteira, atuais,
    });
    if (!plano.ok) throw erroDeViolacoes([plano.violacao]);

    const lote = randomUUID();
    if (plano.itens.length === 0) return { resultado: { lote_id: lote, quantidade: 0 }, cliente_ids: [] };
    await r.carteira.posicionar({ lote, autor: c.sessao.usuario_id, origem: 'bko' });
    const mudaram = new Set(await r.carteira.mover(plano.para, plano.itens.map((i) => i.cliente_id)));
    const itens = plano.itens.filter((i) => mudaram.has(i.cliente_id));
    if (itens.length === 0) return { resultado: { lote_id: lote, quantidade: 0 }, cliente_ids: [] };

    // A troca do cliente segue indo ao FDV pelo `cadastros.cliente.alterado@1`; o `@2` (e o `@1` de `de` e `para`) leva o lote.
    for (const cli of await r.clientes.porIds(itens.map((i) => i.cliente_id))) await publicarPronto(c, await eventoCliente(r, cli));
    for (const ev of eventosCarteira({ lote_id: lote, movimento, para: plano.para, itens })) await publicarPronto(c, ev);
    await c.auditar({
      acao: `carteira.${movimento}`, entidade: 'vendedor', entidade_id: origem.id,
      depois: { lote_id: lote, movimento, vendedor_destino: plano.para, total: itens.length },
    });
    return { resultado: { lote_id: lote, quantidade: itens.length }, cliente_ids: itens.map((i) => i.cliente_id) };
  };
}

export function rotasCarteira(deps: Dependencias): RotaModulo[] {
  const R = (c: ContextoRota) => deps.repositorios(c.tx);
  const mexer = criarServicoCarteira(deps);

  /** RN-CORE-47: o vendedor lê só a própria carteira; gerente e supervisor, a da equipe; os demais, todas. Fora do escopo = 403. */
  async function vendedorParaLeitura(c: ContextoRota, r: Repositorios, usuarioId: string) {
    exigirHierarquia(deps); // 503 já aqui: o histórico e os nomes dependem da porta
    const escopo = await escopoDoAtor(deps, r, c.sessao);
    if (escopo.tipo !== 'tudo' && !escopo.usuarios.includes(usuarioId)) throw erros.perfilSemPermissao(FORA_DA_EQUIPE);
    const v = await r.vendedores.porUsuario(usuarioId);
    if (!v) throw erros.naoEncontrado('Vendedor');
    return v;
  }

  const leituras: RotaModulo[] = [
    definirRota({
      metodo: 'GET', caminho: '/carteira/:usuario_id', acao: 'cadastros.ver', consulta: CarteiraConsulta,
      async executar(c, e) {
        const r = R(c);
        const v = await vendedorParaLeitura(c, r, idDe(e, 'usuario_id'));
        return { corpo: await r.carteira.listar(v.id, e.consulta) };
      },
    }),
    definirRota({
      metodo: 'GET', caminho: '/carteira/:usuario_id/resumo', acao: 'cadastros.ver', consulta: CarteiraConsulta,
      async executar(c, e) {
        const r = R(c);
        const v = await vendedorParaLeitura(c, r, idDe(e, 'usuario_id'));
        return { corpo: await r.carteira.resumo(v.id, e.consulta) };
      },
    }),
    definirRota({
      metodo: 'GET', caminho: '/carteira/:usuario_id/historico', acao: 'cadastros.ver', consulta: ConsultaPaginada,
      async executar(c, e) {
        const r = R(c);
        const v = await vendedorParaLeitura(c, r, idDe(e, 'usuario_id'));
        const pagina = await r.carteira.historico(v.id, e.consulta);
        const vendedorIds = [...new Set(pagina.itens.flatMap((l) => [l.vendedor_de, l.vendedor_para]).filter((x): x is string => x !== null))];
        const usuarioDe = await r.vendedores.usuariosDosVendedores(vendedorIds);
        const autores = pagina.itens.map((l) => l.autor_id).filter((x): x is string => x !== null);
        const ids = [...new Set([...usuarioDe.values(), ...autores])];
        const resumos = new Map((ids.length === 0 ? [] : await exigirHierarquia(deps).resumos(ids)).map((u) => [u.id, u]));
        const lado = (vendedorId: string | null) => {
          if (vendedorId === null) return null;
          const uid = usuarioDe.get(vendedorId) ?? vendedorId;
          return resumos.get(uid) ?? { id: uid, nome: 'Usuário removido', external_id: null };
        };
        const itens: MovimentoCarteira[] = pagina.itens.map((l) => ({
          id: l.id, lote_id: l.lote_id, ocorrido_em: l.ocorrido_em, movimento: l.movimento, de: lado(l.vendedor_de), para: lado(l.vendedor_para),
          quantidade: l.quantidade, autor_nome: l.autor_id === null ? null : (resumos.get(l.autor_id)?.nome ?? null), origem: l.origem,
        }));
        return { corpo: { itens, proximo_cursor: pagina.proximo_cursor } };
      },
    }),
  ];

  const escritas: RotaModulo[] = [
    definirRota({
      metodo: 'POST', caminho: '/carteira/:usuario_id/transferir', acao: 'cadastros.carteira.transferir', semPermissao: SEM_PERMISSAO, corpo: CarteiraTransferir, idempotencia: 'obrigatoria',
      executar: async (c, e) => ({ corpo: (await mexer(c, idDe(e, 'usuario_id'), 'transferir', e.corpo)).resultado }),
    }),
    definirRota({
      metodo: 'POST', caminho: '/carteira/:usuario_id/acrescentar', acao: 'cadastros.carteira.transferir', semPermissao: SEM_PERMISSAO, corpo: CarteiraAcrescentar, idempotencia: 'obrigatoria',
      executar: async (c, e) => ({ corpo: (await mexer(c, idDe(e, 'usuario_id'), 'acrescentar', e.corpo)).resultado }),
    }),
    definirRota({
      metodo: 'POST', caminho: '/carteira/:usuario_id/retirar', acao: 'cadastros.carteira.transferir', semPermissao: SEM_PERMISSAO, corpo: CarteiraRetirar, idempotencia: 'obrigatoria',
      executar: async (c, e) => ({ corpo: (await mexer(c, idDe(e, 'usuario_id'), 'retirar', e.corpo)).resultado }),
    }),
  ];

  return [...leituras, ...escritas];
}
