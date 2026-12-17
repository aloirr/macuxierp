'use client';
import { formatarDocumento, type EmpresaPlataforma, type Plano } from '@macuxierp/platform-sdk';
import { DialogoMotivo, MenuAcoes, ResultadoAcao, TabelaDensa, useResultado, type ColunaTabela } from '@macuxierp/ui';
import { resultadoErro, resultadoSucesso } from '@/lib/resultado-acao';
import { acumularPagina } from '@macuxierp/ui/paginacao';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { BotaoAtualizar } from '@/components/botao-atualizar';
import { ChavesIdempotencia } from '@/lib/config/chaves';
import { AUSENTE, codigoExibido, dataCriacao, filtrarEmpresas, itensAcaoEmpresa, type ChaveAcaoEmpresa } from '@/lib/config/empresa';
import { validarMotivo } from '@/lib/config/formularios';
import { modulosLigados, nomeModulo, resumoModulos } from '@/lib/config/modulos';
import {
  maisEmpresasAcao,
  redefinirSenhaAdminAcao,
  situacaoAcao,
  type consultarCnpjPlataformaAcao,
  type criarEmpresaAcao,
  type criarEmpresaComPlanoAcao,
  type lerEmpresaPlataformaAcao,
} from '@/lib/acoes-cliente';
import { AVISO_SENHA_ENVIADA } from '@/lib/usuarios-textos';
import { ROTULO_NOVO } from '@/lib/descritor/cadastro';
import type { EmpresaPlataformaAberta } from './empresas/acoes';
import { DialogoExcluirEmpresa } from './empresas/dialogo-excluir-empresa';
import { DialogoZerarEmpresa } from './empresas/dialogo-zerar-empresa';
import { JanelaCriarEmpresa, JanelaEditarEmpresa } from './empresas/janela-empresa';
import { SeloSituacao } from './selo-situacao';

/** Acima de 480 px a lista completa; abaixo, "N módulos" (CSS em globals.css). A lista completa fica no title e no aria-label. */
function CelulaModulos({ modulos }: { modulos: EmpresaPlataforma['modulos'] }) {
  const ligados = modulosLigados(modulos);
  if (ligados.length === 0) return <span>{resumoModulos(0)}</span>;
  const lista = ligados.map(nomeModulo).join(' · ');
  return (
    <span title={lista} aria-label={lista} className="modulos-celula">
      <span className="modulos-lista">{lista}</span>
      <span className="modulos-resumo" aria-hidden="true">{resumoModulos(ligados.length)}</span>
    </span>
  );
}

const AVISO_DADO_PESSOAL = 'Não escreva dado pessoal no motivo.';
type Pedido = { chave: ChaveAcaoEmpresa; empresa: EmpresaPlataforma };
type JanelaAbertaEmpresa = { tipo: 'novo'; chaveCriacao: string } | { tipo: 'editar'; empresaId: string; resumo?: EmpresaPlataforma };

/** Monta a URL da lista de empresas preservando `busca` e sincronizando `?novo=1` ou `?editar=<id>`. */
export function urlListaEmpresas(busca: string, janela: { tipo: 'novo' } | { tipo: 'editar'; empresaId: string } | null): string {
  const params = new URLSearchParams();
  if (busca) params.set('busca', busca);
  if (janela?.tipo === 'novo') params.set('novo', '1');
  if (janela?.tipo === 'editar') params.set('editar', janela.empresaId);
  const qs = params.toString();
  return qs ? `/plataforma?${qs}` : '/plataforma';
}

function sincronizarUrlPlataforma(url: string) {
  if (typeof window !== 'undefined' && typeof window.history?.replaceState === 'function') {
    window.history.replaceState(null, '', url);
  }
}

export interface PropsListaEmpresas {
  empresas: EmpresaPlataforma[];
  vazio: string;
  proximo?: string | null;
  busca?: string;
  planos?: readonly Plano[];
  podeUsarPiloto?: boolean;
  podeInativarEmpresa?: boolean;
  novoInicial?: boolean;
  editarInicialId?: string | null;
  editarInicial?: EmpresaPlataformaAberta | null;
  /** Injeções opcionais para testes de interação (ERP-UI-05/06). */
  acaoCriar?: typeof criarEmpresaAcao;
  acaoCriarComPlano?: typeof criarEmpresaComPlanoAcao;
  acaoConsultarCnpj?: typeof consultarCnpjPlataformaAcao;
  lerEmpresaAcao?: typeof lerEmpresaPlataformaAcao;
}

/**
 * Lista de Empresas da Plataforma (ERP-UI-05 e ERP-UI-06, padrão SIM-JANELA):
 * - "+ Novo" abre "Nova empresa" em `Dialogo tamanho="grande"` (960 px, `?novo=1`) preservando busca e lista ao fundo;
 *   ao criar, fecha o popup sem redirecionar, insere/atualiza na lista, exibe status e destaca a linha (`nevoa` + filete + selo "Nova").
 * - "Editar" (ou clique na linha/nome) abre "Editar empresa" em `Dialogo tamanho="grande"` (`?editar=<id>`)
 *   usando EXCLUSIVAMENTE rotas `/v1/plataforma/empresas/:id` (`mx_config`), sem jamais trocar a empresa ativa do operador.
 */
export function ListaEmpresas({
  empresas,
  vazio,
  proximo = null,
  busca = '',
  planos = [],
  podeUsarPiloto = false,
  podeInativarEmpresa = true,
  novoInicial = false,
  editarInicialId = null,
  editarInicial = null,
  acaoCriar,
  acaoCriarComPlano,
  acaoConsultarCnpj,
  lerEmpresaAcao,
}: PropsListaEmpresas) {
  const router = useRouter();
  const [linhas, setLinhas] = useState(empresas);
  const [cursor, setCursor] = useState(proximo);
  const [termo, setTermo] = useState(busca);
  const [resultado, chaveResultado, mostrar, limpar] = useResultado(); // 36 A: abaixo da tabela, onde fica o "Carregar mais"
  const [pendente, iniciar] = useTransition();
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [destaque, setDestaque] = useState<{ id: string; rotulo: 'Nova' | 'Salva' } | null>(null);
  const [janela, setJanela] = useState<JanelaAbertaEmpresa | null>(() => {
    if (editarInicialId) {
      const resumo = empresas.find((e) => e.id === editarInicialId) ?? editarInicial?.empresa;
      return { tipo: 'editar', empresaId: editarInicialId, ...(resumo ? { resumo } : {}) };
    }
    if (novoInicial) return { tipo: 'novo', chaveCriacao: crypto.randomUUID() };
    return null;
  });
  const chaves = useRef(new ChavesIdempotencia());

  useEffect(() => {
    setLinhas(empresas);
    setCursor(proximo);
  }, [empresas, proximo]);

  const abrirNovo = useCallback(() => {
    limpar();
    setJanela({ tipo: 'novo', chaveCriacao: crypto.randomUUID() });
    sincronizarUrlPlataforma(urlListaEmpresas(busca, { tipo: 'novo' }));
  }, [busca, limpar]);

  const abrirEditar = useCallback(
    (empresa: EmpresaPlataforma) => {
      limpar();
      setJanela({ tipo: 'editar', empresaId: empresa.id, resumo: empresa });
      sincronizarUrlPlataforma(urlListaEmpresas(busca, { tipo: 'editar', empresaId: empresa.id }));
    },
    [busca, limpar],
  );

  const fecharJanela = useCallback(() => {
    setJanela(null);
    sincronizarUrlPlataforma(urlListaEmpresas(busca, null));
  }, [busca]);

  const aoCriarEmpresa = useCallback(
    (criada: EmpresaPlataforma) => {
      setJanela(null);
      sincronizarUrlPlataforma(urlListaEmpresas(busca, null));
      setLinhas((atuais) => [criada, ...atuais.filter((e) => e.id !== criada.id)]);
      setDestaque({ id: criada.id, rotulo: 'Nova' });
      mostrar(resultadoSucesso(`Empresa ${criada.nome} criada.`));
      router.refresh();
    },
    [busca, mostrar, router],
  );

  const aoSalvarEmpresaNaLista = useCallback(
    (atualizada: EmpresaPlataforma, aviso: string, fecharPopup = false) => {
      setLinhas((atuais) => atuais.map((e) => (e.id === atualizada.id ? { ...e, ...atualizada } : e)));
      setDestaque({ id: atualizada.id, rotulo: 'Salva' });
      if (fecharPopup) {
        setJanela(null);
        sincronizarUrlPlataforma(urlListaEmpresas(busca, null));
      }
      mostrar(resultadoSucesso(aviso));
      router.refresh();
    },
    [busca, mostrar, router],
  );

  const visiveis = filtrarEmpresas(linhas, termo);
  const carregarMais = () => {
    if (!cursor) return;
    iniciar(async () => {
      const r = await maisEmpresasAcao(busca, cursor);
      if (r.ok) {
        setLinhas((atuais) => acumularPagina(atuais, r.valor.itens, (e) => e.id));
        setCursor(r.valor.proximo_cursor);
        limpar();
      } else {
        mostrar(resultadoErro(r.erro || 'Não foi possível carregar mais. Tente de novo.'));
      }
    });
  };
  const executar = (p: Pedido, motivo: string) => {
    setPedido(null);
    limpar();
    iniciar(async () => {
      const id = `${p.chave}:${p.empresa.id}`;
      if (p.chave === 'redefinir_senha') {
        const r = await redefinirSenhaAdminAcao(p.empresa.id, chaves.current.de(id));
        chaves.current.aposResposta(id, r);
        if (!r.ok) return mostrar(resultadoErro(r.erro || 'Não foi possível redefinir a senha. Tente de novo.'));
        return mostrar(resultadoSucesso(AVISO_SENHA_ENVIADA));
      }
      const suspender = p.chave === 'suspender';
      const r = await situacaoAcao(p.empresa.id, suspender ? 'suspenso' : 'ativo', motivo, chaves.current.de(id));
      chaves.current.aposResposta(id, r);
      if (!r.ok) return mostrar(resultadoErro(r.erro || r.campos.motivo || 'Não foi possível concluir. Tente de novo.'));
      setLinhas((atuais) => atuais.map((e) => (e.id === p.empresa.id ? { ...e, situacao: suspender ? 'suspenso' : 'ativo' } : e)));
      setDestaque({ id: p.empresa.id, rotulo: 'Salva' });
      mostrar(resultadoSucesso(suspender ? 'Empresa suspensa.' : 'Empresa reativada.'));
      router.refresh();
    });
  };
  const colunas: ColunaTabela<EmpresaPlataforma>[] = [
    {
      id: 'nome',
      titulo: 'Empresa',
      celula: (e) => {
        const destacada = destaque?.id === e.id;
        return (
          <span className="empresa-celula-nome" data-empresa-destaque={destacada ? 'true' : undefined}>
            <Link
              href={urlListaEmpresas(busca, { tipo: 'editar', empresaId: e.id })}
              className="link-nome"
              onClick={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                abrirEditar(e);
              }}
            >
              {e.nome}
            </Link>
            {destacada && <span className="selo-destaque-linha">{destaque.rotulo}</span>}
          </span>
        );
      },
    },
    { id: 'codigo', titulo: 'Código', celula: (e) => codigoExibido(e) },
    { id: 'cnpj', titulo: 'CNPJ', celula: (e) => <span className="sem-quebra">{e.cnpj ? formatarDocumento(e.cnpj) : AUSENTE}</span> },
    { id: 'situacao', titulo: 'Situação', celula: (e) => <SeloSituacao situacao={e.situacao} /> },
    { id: 'modulos', titulo: 'Módulos', celula: (e) => <CelulaModulos modulos={e.modulos} /> },
    { id: 'criada', titulo: 'Criada em', celula: (e) => <span className="sem-quebra">{dataCriacao(e)}</span> },
    {
      id: 'acoes',
      titulo: 'Ações', // só para o leitor de tela (.cabeca-acoes-so-leitor); o botão da linha diz "Ações de <empresa>"
      celula: (e) => {
        const itensBase = itensAcaoEmpresa(e, podeInativarEmpresa).map((i) => ({
          chave: i.chave,
          rotulo: i.rotulo,
          perigo: i.perigo,
          desabilitado: pendente,
          aoAcionar: () => {
            limpar();
            setPedido({ chave: i.chave, empresa: e });
          },
        }));
        const abrirBko =
          e.situacao !== 'encerrado'
            ? [
                {
                  chave: 'abrir_bko',
                  rotulo: 'Abrir no BKO',
                  desabilitado: pendente,
                  aoAcionar: () => {
                    router.push(`/plataforma/sessao/empresa/${encodeURIComponent(e.id)}?destino=${encodeURIComponent('/empresa/dados-cadastrais')}`);
                  },
                },
              ]
            : [];
        const naoPerigo = itensBase.filter((i) => !i.perigo);
        const perigo = itensBase.filter((i) => i.perigo);
        const itens = [...abrirBko, ...naoPerigo, ...perigo];
        // ERP-UI-06: "Editar" abre o popup isolado sem trocar empresa ativa; "Abrir no BKO" fica explícito no menu; Suspender (perigo) por último.
        return (
          <span onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
            <MenuAcoes rotuloLinha={e.nome} principal={{ rotulo: 'Editar', aoAcionar: () => abrirEditar(e) }} acoes={itens} />
          </span>
        );
      },
    },
  ];
  return (
    <>
    <div className="titulo-lista">
      {/* A API não manda o total: com "Carregar mais" à vista, o número só das linhas carregadas daria a entender o total, e fica de fora. */}
      <h1>Empresas{cursor === null && <> <span className="contagem">· {visiveis.length}</span></>}</h1>
      <form method="get" action="/plataforma" role="search" className="busca-lista" onSubmit={(ev) => { ev.preventDefault(); const q = termo.trim(); if (q && q !== busca) router.push(`/plataforma?busca=${encodeURIComponent(q)}`); }}>
        <input
          type="search"
          name="busca"
          value={termo}
          maxLength={80}
          autoComplete="off"
          placeholder="Buscar por código ou nome"
          aria-label="Buscar por código ou nome"
          onChange={(ev) => setTermo(ev.target.value)}
        />
      </form>
    </div>
    <div className="cartao-tabela">
    <div className="tabela-rolavel com-sinal-rolagem legenda-so-leitor cabeca-acoes-so-leitor tabela-empresas">
      <TabelaDensa
        colunas={colunas}
        linhas={visiveis}
        chaveLinha={(e) => e.id}
        aoClicarLinha={(e) => abrirEditar(e)}
        rotuloLinha={(e) => `Abrir empresa ${codigoExibido(e)}`}
        textoVazio={termo.trim() && linhas.length > 0 ? 'Nenhuma empresa encontrada.' : vazio}
        legenda="Empresas"
        temMais={cursor !== null}
        carregandoMais={pendente}
        aoCarregarMais={carregarMais}
      />
    </div>
    </div>
    <ResultadoAcao resultado={resultado} chave={chaveResultado} />
    <div className="barra-acoes barra-rodape-lista">
      <Link
        className="mx-botao"
        href={urlListaEmpresas(busca, { tipo: 'novo' })}
        onClick={(ev) => {
          ev.preventDefault();
          abrirNovo();
        }}
      >
        {ROTULO_NOVO}
      </Link>
      <BotaoAtualizar desabilitado={pendente} />
    </div>
    {janela?.tipo === 'novo' && (
      <JanelaCriarEmpresa
        chaveInicial={janela.chaveCriacao}
        planos={planos}
        podeUsarPiloto={podeUsarPiloto}
        aoFechar={fecharJanela}
        aoCriar={aoCriarEmpresa}
        acaoCriar={acaoCriar}
        acaoCriarComPlano={acaoCriarComPlano}
        acaoConsultarCnpj={acaoConsultarCnpj}
      />
    )}
    {janela?.tipo === 'editar' && (
      <JanelaEditarEmpresa
        empresaId={janela.empresaId}
        empresaResumo={janela.resumo ?? linhas.find((e) => e.id === janela.empresaId)}
        dadosIniciais={editarInicial?.empresa.id === janela.empresaId ? editarInicial : null}
        aoFechar={fecharJanela}
        aoSalvarNaLista={aoSalvarEmpresaNaLista}
        lerEmpresaAcao={lerEmpresaAcao}
      />
    )}
    {pedido && pedido.chave === 'redefinir_senha' && (
      <DialogoMotivo
        titulo={`Redefinir a senha do administrador de ${pedido.empresa.nome}?`}
        aviso="A senha atual deixa de valer e o administrador recebe uma temporária por e-mail."
        semTexto
        rotuloConfirmar="Redefinir senha"
        rotuloFechar="Cancelar"
        aoConfirmar={() => executar(pedido, '')}
        aoCancelar={() => setPedido(null)}
      />
    )}
    {pedido && (pedido.chave === 'suspender' || pedido.chave === 'reativar') && (
      <DialogoMotivo
        titulo={`${pedido.chave === 'suspender' ? 'Suspender' : 'Reativar'} ${pedido.empresa.nome}?`}
        textoObrigatorio
        rotuloTexto="Motivo"
        aviso={pedido.chave === 'suspender' ? `Os usuários da empresa deixam de entrar. ${AVISO_DADO_PESSOAL}` : AVISO_DADO_PESSOAL}
        validar={(r) => validarMotivo(r.texto)}
        rotuloConfirmar={pedido.chave === 'suspender' ? 'Suspender' : 'Reativar'}
        rotuloFechar={pedido.chave === 'suspender' ? 'Manter ativa' : 'Cancelar'}
        destrutivo={pedido.chave === 'suspender'}
        aoConfirmar={(r) => executar(pedido, r.texto.trim())}
        aoCancelar={() => setPedido(null)}
      />
    )}
    {pedido && pedido.chave === 'zerar_dados' && (
      <DialogoZerarEmpresa
        empresa={pedido.empresa}
        aoFechar={() => setPedido(null)}
        aoConcluir={(mensagem) => {
          setPedido(null);
          mostrar(resultadoSucesso(mensagem));
          router.refresh();
        }}
      />
    )}
    {pedido && pedido.chave === 'excluir_empresa' && (
      <DialogoExcluirEmpresa
        empresa={pedido.empresa}
        aoFechar={() => setPedido(null)}
        aoExcluir={() => {
          const excluida = pedido.empresa;
          setPedido(null);
          setLinhas((atuais) => atuais.filter((e) => e.id !== excluida.id));
          setDestaque((atual) => (atual?.id === excluida.id ? null : atual));
          mostrar(resultadoSucesso(`Empresa ${excluida.nome} excluída.`));
          router.refresh();
        }}
      />
    )}
    </>
  );
}
