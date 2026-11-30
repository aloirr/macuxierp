/**
 * Rotas da carteira por usuário (ADR 0025 §5.3.1; RN-CAD-21, RN-CORE-47): `/v1/cadastros/carteira/:usuario_id`.
 * A carteira é chaveada pelo USUÁRIO vendedor; o vendedor do cadastro (mesmo UUID, 0098) é achado por `usuario_id`.
 * Leitura (listar, resumo, histórico): `cadastros.ver` + escopo de leitura (vendedor = a própria; gerente e supervisor = a equipe).
 * Escrita (transferir, acrescentar, retirar): `cadastros.carteira.transferir` + `podeMexerNaCarteira` (fora da equipe = 403), `Idempotency-Key`
 * obrigatória, uma transação, `set_config` do lote, do autor e da origem para o gatilho da 0098 gravar o histórico. A equipe vem da
 * `PortaHierarquia` do core (nunca de tabela do `plataforma`).
 */
import { definirRota, erros, ConsultaPaginada, type ContextoRota, type EntradaRota, type RotaModulo } from '@macuxierp/platform-sdk';
import { randomUUID } from 'node:crypto';
import type { PortaHierarquia } from '@macuxierp/core/contracts';
import {
  CarteiraAcrescentar, CarteiraConsulta, CarteiraRetirar, CarteiraTransferir, type CarteiraResultado, type MovimentoCarteira,
} from '../contracts';
import { escopoDeLeitura, movimentoDaTroca, planejarMovimentoCarteira, podeMexerNaCarteira, type MovimentoDeTroca } from '../domain';
import { eventosCarteira, eventoCliente, publicarPronto } from './eventos';
import type { Dependencias, Repositorios } from './portas';
import { erroDeViolacoes, idDe } from './util';

type Movimento = MovimentoDeTroca;
const SEM_PERMISSAO = 'Seu perfil não pode transferir a carteira de clientes.';
const FORA_DA_EQUIPE = 'Este vendedor não é da sua equipe.';

export function rotasCarteira(deps: Dependencias): RotaModulo[] {
  const R = (c: ContextoRota) => deps.repositorios(c.tx);
  /** Sem a porta ligada (apps/api) a carteira não sabe quem é da equipe: 503 em vez de abrir ou fechar a carteira por engano. */
  const hierarquia = (): PortaHierarquia => {
    if (!deps.hierarquia) throw erros.indisponivel('Hierarquia de usuários');
    return deps.hierarquia;
  };
  const ator = (c: ContextoRota) => ({ id: c.sessao.usuario_id, perfil: c.sessao.perfil });
  const equipeDe = async (c: ContextoRota): Promise<ReadonlySet<string>> => {
    const a = ator(c);
    return escopoDeLeitura(a) === 'equipe' ? new Set(await hierarquia().subordinados(a.id)) : new Set<string>();
  };

  /** RN-CORE-47: o vendedor lê só a própria carteira; gerente e supervisor, a da equipe; os demais, todas. Fora do escopo = 403. */
  async function vendedorParaLeitura(c: ContextoRota, r: Repositorios, usuarioId: string) {
    hierarquia(); // 503 já aqui: o histórico e os nomes dependem da porta
    const a = ator(c);
    const escopo = escopoDeLeitura(a);
    if (escopo === 'carteira_propria' && usuarioId !== a.id) throw erros.perfilSemPermissao(FORA_DA_EQUIPE);
    if (escopo === 'equipe' && !(await equipeDe(c)).has(usuarioId)) throw erros.perfilSemPermissao(FORA_DA_EQUIPE);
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
        const resumos = new Map((ids.length === 0 ? [] : await hierarquia().resumos(ids)).map((u) => [u.id, u]));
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

  /** Corpo comum das três ações de escrita: valida o escopo, planeja no domain, grava, publica e audita numa transação só. */
  async function mexer(c: ContextoRota, e: EntradaRota<unknown, unknown>, movimento: Movimento, corpo: { para_usuario_id?: string; cliente_ids?: readonly string[] }): Promise<{ corpo: CarteiraResultado }> {
    const r = R(c);
    const usuarioId = idDe(e, 'usuario_id');
    const h = hierarquia();
    const equipe = await equipeDe(c);
    const destinoUsuario = movimento === 'transferir' ? (corpo.para_usuario_id ?? null) : null;
    // RN-CAD-21 e RN-CORE-47: origem e destino na equipe (o administrador mexe em qualquer carteira).
    if (!podeMexerNaCarteira(ator(c), equipe, usuarioId, destinoUsuario)) throw erros.perfilSemPermissao(FORA_DA_EQUIPE);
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

    const pedidos = corpo.cliente_ids ? [...new Set(corpo.cliente_ids)] : undefined;
    const carteira = movimento === 'transferir' && !pedidos ? await r.carteira.carteiraViva(origem.id) : [];
    const atuais = pedidos ? await r.carteira.vendedoresAtuais(pedidos) : new Map(carteira.map((id) => [id, origem.id]));
    if (movimento === 'acrescentar') {
      // O vendedor atual de cada cliente que já tem vendedor também precisa estar na equipe.
      const outros = [...new Set([...atuais.values()].filter((v): v is string => v !== null && v !== origem.id))];
      const usuarios = await r.vendedores.usuariosDosVendedores(outros);
      for (const v of outros) {
        if (!podeMexerNaCarteira(ator(c), equipe, usuarios.get(v) ?? v, usuarioId)) throw erros.perfilSemPermissao(FORA_DA_EQUIPE);
      }
    }
    const plano = planejarMovimentoCarteira({
      movimento, vendedor: origem.id, destino: destinoId, cliente_ids: pedidos, carteira, atuais,
    });
    if (!plano.ok) throw erroDeViolacoes([plano.violacao]);

    const lote = randomUUID();
    if (plano.itens.length === 0) return { corpo: { lote_id: lote, quantidade: 0 } };
    await r.carteira.posicionar({ lote, autor: c.sessao.usuario_id, origem: 'bko' });
    const mudaram = new Set(await r.carteira.mover(plano.para, plano.itens.map((i) => i.cliente_id)));
    const itens = plano.itens.filter((i) => mudaram.has(i.cliente_id));
    if (itens.length === 0) return { corpo: { lote_id: lote, quantidade: 0 } };

    // A troca do cliente segue indo ao FDV pelo `cadastros.cliente.alterado@1`; o `@2` (e o `@1` de `de` e `para`) leva o lote.
    for (const cli of await r.clientes.porIds(itens.map((i) => i.cliente_id))) await publicarPronto(c, await eventoCliente(r, cli));
    for (const ev of eventosCarteira({ lote_id: lote, movimento, para: plano.para, itens })) await publicarPronto(c, ev);
    await c.auditar({
      acao: `carteira.${movimento}`, entidade: 'vendedor', entidade_id: origem.id,
      depois: { lote_id: lote, movimento, vendedor_destino: plano.para, total: itens.length },
    });
    return { corpo: { lote_id: lote, quantidade: itens.length } };
  }

  const escritas: RotaModulo[] = [
    definirRota({
      metodo: 'POST', caminho: '/carteira/:usuario_id/transferir', acao: 'cadastros.carteira.transferir', semPermissao: SEM_PERMISSAO, corpo: CarteiraTransferir, idempotencia: 'obrigatoria',
      executar: (c, e) => mexer(c, e, 'transferir', e.corpo),
    }),
    definirRota({
      metodo: 'POST', caminho: '/carteira/:usuario_id/acrescentar', acao: 'cadastros.carteira.transferir', semPermissao: SEM_PERMISSAO, corpo: CarteiraAcrescentar, idempotencia: 'obrigatoria',
      executar: (c, e) => mexer(c, e, 'acrescentar', e.corpo),
    }),
    definirRota({
      metodo: 'POST', caminho: '/carteira/:usuario_id/retirar', acao: 'cadastros.carteira.transferir', semPermissao: SEM_PERMISSAO, corpo: CarteiraRetirar, idempotencia: 'obrigatoria',
      executar: (c, e) => mexer(c, e, 'retirar', e.corpo),
    }),
  ];

  return [...leituras, ...escritas];
}
