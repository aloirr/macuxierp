import { notFound, redirect } from 'next/navigation';
import type { Perfil } from '@macuxierp/platform-sdk';
import { ApiIndisponivel, DadosInvalidos, NaoAutenticado, SemPermissao, ehFalhaDeSessao, buscarRegistro, textoSemPermissao } from '@/lib/api';
import { ROTA_SENHA, TrocarSenhaPendente } from '@/lib/troca-pendente';
import type { Opcao } from '@/lib/descritor/fontes';
import { fonteComBusca, opcoesDoMapa } from '@/lib/descritor/busca';
import { opcoesComUsados, rotulosPorIds } from '@/lib/descritor/opcoes-servidor';
import { recomecarLista } from '@macuxierp/platform-sdk/listas';
import type { TelaDescrita, ValoresFormulario } from '@/lib/descritor/tipos';
import { valoresDaCopia } from '@/lib/descritor/cadastro';
import { idDaOrigem, lerOrigem } from '@/lib/descritor/origem';
import { z } from 'zod';
import { DetalheGenerico } from './detalhe-generico';
import { FormularioGenerico, type Aberto } from './formulario-generico';
import { ListaGenerica } from './lista-generica';
import { RegistroNaoEncontrado } from './janela-cadastro';
import { TEXTO_SEM_PERMISSAO } from '@/lib/telas/comum';
import { acaoFaturar, podeFaturar } from '@/lib/telas/pedido';
import { FalhaIndisponivel } from '@/components/falha-indisponivel';
import { ListaPedidos } from '@/components/pedido/lista-pedidos';
import { NovoPedido } from '@/components/pedido/novo-pedido';
import { DetalhePedido } from '@/components/pedido/detalhe-pedido';
import { ListaNotasFiscais } from '@/components/faturamento/lista-notas-fiscais';
import { codigoDe, mapaDe, nomeDaCondicao, nomeDaFilial, nomeDaTabela, nomeDoVendedor, registrosPorIds } from '@/lib/pedido-refs';
import { temAcessoAoModulo } from '@/lib/acesso-modulo';
import type { Pedido } from '@macuxierp/pedido/contracts';

const UUID = z.string().uuid();

function Falha({ texto, titulo }: { texto: string; titulo?: string }) {
  return <>{titulo && <h1>{titulo}</h1>}<p className="erro" role="alert">{texto}</p></>;
}

/**
 * Opções de um campo de cadastro (T-0150). Fonte pequena: a lista (até 200) mais o valor gravado, por id, se a lista não o traz. Fonte grande (produto, cliente):
 * sem lista, o campo busca no servidor; aqui só vem o registro do valor gravado, para o campo mostrar o nome. `falhou`: a consulta por id falhou.
 */
async function opcoes(fonte: string, usados: readonly string[], acesso: string, perfil: Perfil): Promise<{ opcoes: readonly Opcao[]; falhou: boolean }> {
  if (fonteComBusca(fonte)) {
    const r = await rotulosPorIds(fonte, usados, acesso, perfil);
    return { opcoes: opcoesDoMapa(r.rotulos), falhou: r.falhou };
  }
  return opcoesComUsados(fonte, usados, acesso, perfil);
}

/** Escolhe lista, detalhe ou formulário pelo descritor. Erros da API viram mensagem fixa, sem dado do registro. */
export async function TelaGenerica({ tela, titulo, rotaDaPagina, rota, params, busca, perfil, acesso, fuso, outrasSecoes, somenteLeitura = false, emJanela = false }: { /** Dentro da janela do cadastro (T-0147): registro que não existe não vira a página 404, a janela fecha e a lista avisa. */ emJanela?: boolean; /** `paginaEditavel` falso (T-0129): o formulário abre só leitura. */ somenteLeitura?: boolean; outrasSecoes?: readonly { rota: string; titulo: string }[]; tela: TelaDescrita; titulo: string; rotaDaPagina: string; rota: string; params: Readonly<Record<string, string>>; busca: URLSearchParams; perfil: Perfil; acesso: string; fuso: string }) {
  try {
    if (tela.tipo === 'quadro') return null; // quadros têm componente próprio, escolhido pela página (page.tsx)
    if (tela.tipo === 'lista' && tela.visual === 'pedido') return <ListaPedidos tela={tela} rota={rota} rotaDaPagina={rotaDaPagina} busca={busca} perfil={perfil} acesso={acesso} fuso={fuso} />;
    if (tela.tipo === 'lista' && tela.visual === 'notas') return <ListaNotasFiscais tela={tela} rota={rota} rotaDaPagina={rotaDaPagina} busca={busca} perfil={perfil} acesso={acesso} fuso={fuso} />;
    if (tela.tipo === 'lista') return <ListaGenerica outrasSecoes={outrasSecoes} tela={tela} rota={rota} rotaDaPagina={rotaDaPagina} busca={busca} perfil={perfil} acesso={acesso} fuso={fuso} />;
    if (tela.tipo === 'detalhe') {
      const id = params.id ?? '';
      if (!UUID.safeParse(id).success) notFound();
      const [dados, motivos, eventos] = await Promise.all([
        buscarRegistro(tela.api(id), z.unknown(), acesso, 'detalhe'),
        // O catálogo é acessório: se falhar, o detalhe abre sem ele (as ações com motivo ficam desabilitadas).
        tela.motivosApi ? buscarRegistro(tela.motivosApi, z.unknown(), acesso, 'motivos').catch((e: unknown) => { if (ehFalhaDeSessao(e)) throw e; return null; }) : Promise.resolve(null),
        // O histórico em endpoint próprio também é acessório: sem ele, a tela não mostra a seção "Histórico".
        tela.eventosApi ? buscarRegistro(tela.eventosApi(id), z.unknown(), acesso, 'eventos').catch((e: unknown) => { if (ehFalhaDeSessao(e)) throw e; return null; }) : Promise.resolve(null),
      ]);
      if (dados === null) notFound();
      let vista;
      try {
        let historico: unknown;
        try {
          historico = eventos === null || !tela.lerEventos ? undefined : tela.lerEventos(eventos);
        } catch {
          historico = undefined; // eventos fora do contrato: o detalhe abre sem a seção
        }
        vista = tela.montar(tela.ler(dados), perfil, fuso, motivos, historico);
      } catch {
        throw new ApiIndisponivel('detalhe fora do contrato');
      }
      if (tela.visual === 'pedido') {
        const p = tela.ler(dados) as Pedido;
        const un = (v: string | null | undefined): string[] => (v ? [v] : []);
        const [filiais, vendedores, condicoes, tabelas] = await Promise.all([
          registrosPorIds('/v1/cadastros/filiais', [p.filial_id], acesso),
          registrosPorIds('/v1/cadastros/vendedores', un(p.vendedor_id), acesso),
          registrosPorIds('/v1/cadastros/condicoes-pagamento', un(p.condicao_pagamento_id), acesso),
          registrosPorIds('/v1/cadastros/tabelas-preco', un(p.tabela_preco_id), acesso),
        ]);
        const vendedor = Object.fromEntries([...vendedores].map(([id, r]) => [id, [codigoDe(r), nomeDoVendedor(r)].filter(Boolean).join(' · ')]));
        const regFilial = filiais.get(p.filial_id);
        const regraFilial = regFilial
          ? {
              minimo_cif_cents: typeof regFilial.minimo_cif_cents === 'number' ? regFilial.minimo_cif_cents : 0,
              minimo_faturamento_cents: typeof regFilial.minimo_faturamento_cents === 'number' ? regFilial.minimo_faturamento_cents : 0,
              modalidade_frete_padrao: typeof regFilial.modalidade_frete_padrao === 'string' ? regFilial.modalidade_frete_padrao : null,
            }
          : null;
        // Faturar leva ao pedido na lista de a faturar; só com o faturamento licenciado e o pedido aprovado ou faturado em parte.
        const faturar = podeFaturar(p.status) && (await temAcessoAoModulo('faturamento', 'faturamento.ver')) ? acaoFaturar(p.id) : null;
        return <DetalhePedido pedido={p} vista={vista} referencias={{ filiais: mapaDe(filiais, nomeDaFilial), vendedores: vendedor, condicoes: mapaDe(condicoes, nomeDaCondicao), tabelas: mapaDe(tabelas, nomeDaTabela) }} fuso={fuso} voltar={tela.voltar} rota={rota} rotaDaPagina={rotaDaPagina} faturar={faturar} regraFilial={regraFilial} />;
      }
      return <DetalheGenerico vista={vista} rota={rota} rotaDaPagina={rotaDaPagina} voltar={tela.voltar} />;
    }
    if (tela.visual === 'pedido') return await NovoPedido({ rota: rotaDaPagina, acesso, perfil, de: idDaOrigem(busca.get('de')) });
    const todos = tela.camposDoPerfil?.(perfil) ?? tela.campos;
    const campos = todos.filter((c) => c.tipo === 'cadastro' && c.fonte);
    // Edição: abre com o registro (valores iniciais e original para o diff do PATCH); sem registro, 404.
    let aberto: Aberto | undefined;
    if (tela.edicao) {
      const id = params.id ?? '';
      if (!UUID.safeParse(id).success) notFound();
      const dados = await buscarRegistro(tela.edicao.ler(id), z.unknown(), acesso, 'detalhe');
      if (dados === null) {
        if (emJanela) return <RegistroNaoEncontrado />;
        notFound();
      }
      try {
        aberto = { ...tela.edicao.abrir(dados), id };
      } catch {
        throw new ApiIndisponivel('registro fora do contrato');
      }
    }
    // Duplicar (T-0147): `?de=<id>` pré-preenche o "novo" com o registro de origem, sem os campos únicos; ou, em `deNoCampo`, só põe o id num campo.
    // Falha na leitura = formulário em branco.
    let copia: ValoresFormulario | undefined;
    const de = tela.edicao ? undefined : idDaOrigem(busca.get('de'));
    if (de && tela.deNoCampo) copia = { [tela.deNoCampo]: de };
    else if (de && tela.copia) {
      const origem = await lerOrigem(de, tela.copia.ler, z.unknown(), acesso);
      if (origem !== null) {
        try {
          copia = valoresDaCopia(tela.copia.abrir(origem), tela.copia.emBranco);
        } catch {
          // registro fora do formato esperado: abre em branco
        }
      }
    }
    // O valor gravado (edição) ou copiado (Duplicar) sempre chega com nome: o que a lista de 200 não traz vem por id.
    const gravado = (nome: string): string[] => [aberto?.valores[nome], copia?.[nome]].filter((v): v is string => typeof v === 'string' && v !== '');
    const [listas, produtosUsados] = await Promise.all([
      Promise.all(campos.map((c) => opcoes(c.fonte ?? '', gravado(c.nome), acesso, perfil))),
      tela.itens ? rotulosPorIds(tela.itens.fonte, (aberto?.itens ?? []).map((i) => i.produto_id), acesso, perfil) : Promise.resolve({ rotulos: new Map<string, string>(), falhou: false }),
    ]);
    const produtos = opcoesDoMapa(produtosUsados.rotulos);
    const falhou = produtosUsados.falhou || listas.some((l) => l.falhou);
    return <FormularioGenerico rota={rotaDaPagina} falhou={falhou} opcoes={Object.fromEntries(campos.map((c, i) => [c.nome, listas[i]?.opcoes ?? []]))} produtos={produtos} perfil={perfil} campos={todos.map(({ mostrarSe: _m, colunasSe: _c, ...c }) => c)} aberto={aberto} copia={copia} de={de} somenteLeitura={somenteLeitura} />;
  } catch (e) {
    if (e instanceof NaoAutenticado) redirect('/sessao/renovar');
    if (e instanceof TrocarSenhaPendente) redirect(ROTA_SENHA);
    if (e instanceof SemPermissao) return <Falha texto={textoSemPermissao(e, TEXTO_SEM_PERMISSAO)} {...(tela.tipo === 'detalhe' ? { titulo } : {})} />;
    if (e instanceof DadosInvalidos && tela.tipo === 'lista') {
      // 400 da lista: recomeça na primeira página, sem cursor nem limite (contrato de listas).
      const q = new URLSearchParams(recomecarLista(Object.fromEntries(busca))).toString();
      redirect(q ? `${rota}?${q}` : rota);
    }
    if (e instanceof ApiIndisponivel || e instanceof DadosInvalidos) return <FalhaIndisponivel requestId={e instanceof ApiIndisponivel ? e.requestId : undefined} {...(tela.tipo === 'detalhe' ? { titulo } : {})} />;
    throw e;
  }
}
