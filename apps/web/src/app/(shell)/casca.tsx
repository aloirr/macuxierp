import { CODIGO_TROCAR_SENHA, codigoDaEmpresa, ROTULOS_PERFIL, type EuResposta, type ResumoEmpresaPlataforma } from '@macuxierp/platform-sdk';
import { IconeSino, SeloPlataforma } from '@macuxierp/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense, type CSSProperties, type ReactNode } from 'react';
import { ehAdministrador } from '@/lib/config/acesso';
import { euPlataforma } from '@/lib/config/api';
import { ConfigNaoAutenticado, ConfigSemPermissao, ErroPlataforma } from '@/lib/config/erros';
import type { FiltroPlataforma } from '@/lib/config/menu-config';
import { ROTA_ENCERRAR, ROTA_SEGUNDO_FATOR, ROTA_SENHA as ROTA_SENHA_CONFIG, tokenConfig } from '@/lib/config/sessao';
import { ALTURA_TOPO } from '@/lib/marca-topo';
import { montarMenuCasca, SLUG_EMPRESA_EQUIPE } from '@/lib/menu-casca';
import { nomeDoTopo } from '@/lib/nome-topo';
import * as sessao from '@/lib/sessao';
import type { Contexto } from '@/lib/sessao';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { BotaoAjuda } from '@/components/botao-ajuda';
import { MenuUsuario } from '@/components/menu-usuario';
import { RelogioTopo } from '@/components/relogio-topo';
import { AvisoSessao } from '@/components/sessao/aviso-sessao';
import { SinoTopo } from '@/components/sino-topo';
import { TrilhaTela } from '@/components/trilha-tela';
import { AvisoSenhaTrocada } from './aviso-senha-trocada';
import { BotaoMenu } from './botao-menu';
import { LogoInicio } from './logo-inicio';
import { NavLateral } from './nav-lateral';
import { sairAction } from './sair';
import { SeletorEmpresaLateral } from './seletor-empresa-lateral';

/**
 * Contexto da Plataforma na Casca única (Fase ERP-1C, ADR 0012 §2-B):
 * - `filtro`: permissões, perfil e matriz da API do portal (determina os itens do grupo `Plataforma`);
 * - `operador`: nome/foto do superadmin quando opera sem sessão BKO própria (`mx_refresh`), usado como fallback e no avatar;
 * - `empresaAtiva` e `empresas`: alimentam o `SeletorEmpresaLateral` em todas as telas (BKO e Plataforma).
 */
export interface DadosPlataforma {
  filtro: FiltroPlataforma;
  operador?: { nome: string; fotoDataUrl?: string | null };
  empresaAtiva?: ResumoEmpresaPlataforma | null;
  empresas?: readonly ResumoEmpresaPlataforma[];
}

function caixaDaPlataforma(plataforma: DadosPlataforma, fallbackNome: string, fallbackCodigo: string | null) {
  if (plataforma.empresaAtiva) {
    return <SeletorEmpresaLateral atual={plataforma.empresaAtiva} empresas={plataforma.empresas} />;
  }
  if (plataforma.empresas !== undefined) {
    return <SeletorEmpresaLateral atual={{ nome: 'Nenhuma empresa' }} empresas={plataforma.empresas} />;
  }
  return <SeletorEmpresaLateral atual={{ nome: fallbackNome, codigo: fallbackCodigo }} />;
}

/** Lê contexto BKO de forma não-destrutiva (sem redirect) para não expulsar o Superadmin de `/plataforma/*` após 15 min. */
async function tentarContextoOpcional(): Promise<Contexto | null> {
  if (typeof sessao.contextoOpcional === 'function') {
    return sessao.contextoOpcional();
  }
  try {
    return await sessao.contexto();
  } catch {
    return null;
  }
}

/** Monta `/sessao/renovar` preservando a rota atual quando disponível nos headers da requisição (complementa o fallback via `Referer`). */
async function rotaRenovarAtual(): Promise<string> {
  try {
    const h = await headers();
    const bruto = h.get('next-url')?.trim();
    if (bruto && bruto.startsWith('/') && !bruto.startsWith('//') && bruto !== '/') {
      const destino = typeof sessao.destinoSeguro === 'function' ? sessao.destinoSeguro(bruto) : bruto;
      if (destino !== '/' && !destino.startsWith('/sessao') && !destino.startsWith('/login')) {
        return `/sessao/renovar?destino=${encodeURIComponent(destino)}`;
      }
    }
  } catch {
    // Fora de contexto HTTP ou mock parcial: `/sessao/renovar` resolve via cabeçalho `Referer`.
  }
  return '/sessao/renovar';
}

/** Quando a Casca renderiza fora de `/plataforma/*` (ex.: `/` ou `/cadastros/*`), detecta `mx_config` para manter menu modular e seletor unificados. */
async function carregarPlataformaDaSessao(temRefresh: boolean): Promise<DadosPlataforma | undefined> {
  const token = await tokenConfig();
  if (!token) return undefined;
  try {
    const euPlat = await euPlataforma(token);
    if (euPlat.deve_trocar_senha) redirect(ROTA_SENHA_CONFIG);
    if (euPlat.segundo_fator_pendente || euPlat.proximo_passo === 'cadastrar_totp' || euPlat.proximo_passo === 'segundo_fator') {
      redirect(ROTA_SEGUNDO_FATOR);
    }
    return {
      filtro: { permissoes: euPlat.permissoes, perfil: euPlat.superadmin.perfil, matriz: euPlat.matriz },
      ...(temRefresh ? {} : { operador: { nome: euPlat.superadmin.nome, fotoDataUrl: euPlat.superadmin.foto_data_url ?? null } }),
      empresaAtiva: euPlat.empresa_ativa,
      empresas: euPlat.empresas,
    };
  } catch (e) {
    if (e instanceof ErroPlataforma && e.codigo === CODIGO_TROCAR_SENHA) redirect(ROTA_SENHA_CONFIG);
    if (e instanceof ErroPlataforma && e.status === 401 && e.codigo === 'SEGUNDO_FATOR_PENDENTE') redirect(ROTA_SEGUNDO_FATOR);
    if (e instanceof ConfigNaoAutenticado || e instanceof ConfigSemPermissao) {
      if (temRefresh) return undefined; // sessão BKO real segue normalmente
      redirect(ROTA_ENCERRAR);
    }
    if (temRefresh) return undefined;
    throw e;
  }
}

/**
 * Casca ÚNICA do BKO e da Plataforma (Fase ERP-1C): uma única estrutura para Superadmin e usuários do BKO,
 * na raiz `/` e em qualquer módulo ou tela `/plataforma/*`. A única diferença é o menu modular (conforme perfil e licença)
 * e o seletor de empresas para o Superadmin.
 */
export async function Casca({ children, plataforma }: { children: ReactNode; plataforma?: DadosPlataforma }) {
  const temRefresh = await sessao.temRefreshBko();
  const ehRotaPlataforma = Boolean(plataforma);
  const dadosPlataforma = plataforma ?? (await carregarPlataformaDaSessao(temRefresh));
  const ehSuperadminEfemero = Boolean(dadosPlataforma && !temRefresh);

  let eu: EuResposta | null = null;
  let filial: EuResposta['filiais'][number] | null = null;

  if (ehSuperadminEfemero) {
    const empresaAtiva = dadosPlataforma?.empresaAtiva ?? null;
    if (empresaAtiva && empresaAtiva.situacao !== 'encerrado') {
      if (ehRotaPlataforma) {
        // Nas rotas `/plataforma/*`, `mx_config` (8 h) é a sessão soberana: se o `mx_acesso` efêmero (15 min)
        // venceu ou difere da empresa ativa, mantém a Casca com menu da Plataforma e seletor sem redirecionar para `/`.
        const ctx = await tentarContextoOpcional();
        if (ctx && ctx.eu.empresa.id === empresaAtiva.id) {
          eu = ctx.eu;
          filial = ctx.filial ?? ctx.eu.filiais[0] ?? null;
        }
      } else {
        const ctx = await sessao.contexto();
        if (ctx.eu.empresa.id !== empresaAtiva.id) redirect(await rotaRenovarAtual());
        eu = ctx.eu;
        filial = ctx.filial ?? ctx.eu.filiais[0] ?? null;
      }
    }
  } else {
    const ctx = await sessao.contexto();
    if (ctx.eu.usuario.deve_trocar_senha) redirect(ROTA_SENHA); // troca obrigatória: nada do shell antes dela
    if (!ctx.filial) redirect('/filial');
    eu = ctx.eu;
    filial = ctx.filial;
  }

  const nome = eu ? (filial ? nomeDoTopo(eu.empresa.razao_social, filial.nome) : eu.empresa.razao_social) : 'Macuxi';
  const codigoBko = eu ? codigoDaEmpresa(eu.empresa.slug) : null;
  const fuso = eu?.empresa.fuso ?? 'America/Manaus';
  const semEmpresaAtiva = !eu;

  // A trilha é do cliente (o layout não renderiza de novo na navegação): o servidor só entrega o menu (perfil × empresa) e as telas fora dele.
  const { grupos, fora } = montarMenuCasca({
    perfil: eu?.usuario.perfil ?? 'leitura',
    empresa: eu?.empresa ?? { slug: SLUG_EMPRESA_EQUIPE },
    modulos: eu?.modulos ?? [],
    acessoConfig: Boolean(dadosPlataforma) || eu?.acesso_config === true,
    filtroPlataforma: dadosPlataforma?.filtro,
    empresaAtivaPlataforma: dadosPlataforma?.empresaAtiva ?? null,
    semEmpresaAtiva,
  });

  const seletorEmpresa = dadosPlataforma
    ? caixaDaPlataforma(dadosPlataforma, nome, codigoBko)
    : <SeletorEmpresaLateral atual={{ id: eu!.empresa.id, nome, codigo: codigoBko }} />;

  const modoNav = dadosPlataforma ? 'portal' : 'bko';
  const ehSessaoSuporte = ehSuperadminEfemero || (eu as { suporte?: boolean } | null)?.suporte === true;
  const mostrarSino = Boolean(eu) && !ehSessaoSuporte;
  // O operador abre os próprios comunicados da Plataforma. Nunca lê nem marca avisos da empresa.
  const publicacoes = ehSuperadminEfemero && dadosPlataforma && ehAdministrador(dadosPlataforma.filtro.perfil, dadosPlataforma.filtro.matriz)
    ? grupos.find((g) => g.id === 'plataforma')?.entradas?.find((item) => item.chave === 'notificacoes')
    : undefined;
  const mostrarTrocarFilial = Boolean(eu && eu.filiais.length > 1 && !ehSuperadminEfemero);

  const nomeUsuario = ehSuperadminEfemero
    ? (dadosPlataforma?.operador?.nome ?? eu?.usuario.nome ?? 'Plataforma')
    : eu!.usuario.nome;
  const detalheUsuario = ehSuperadminEfemero ? 'Plataforma' : ROTULOS_PERFIL[eu!.usuario.perfil];
  const fotoUsuario = ehSuperadminEfemero
    ? (dadosPlataforma?.operador?.fotoDataUrl ?? eu?.usuario.foto_data_url ?? null)
    : (eu!.usuario.foto_data_url ?? null);

  return (
    <div className={dadosPlataforma ? 'casca casca-menu-unico casca-plataforma' : 'casca casca-menu-unico'}>
      <a className="pular" href="#conteudo">Pular para o conteúdo</a>
      <header className="topo topo-bko mx-fundo-escuro" style={{ '--altura-topo': `${ALTURA_TOPO}px` } as CSSProperties}>
        <BotaoMenu />
        <LogoInicio compacto href="/" />
        <LogoInicio href="/" />
        {dadosPlataforma && <SeloPlataforma />}
        <div className="topo-contexto">
          <RelogioTopo inicio={new Date().toISOString()} fuso={fuso} />
        </div>
        {mostrarTrocarFilial && <a className="so-largo" href="/filial">Trocar filial</a>}
        <span className="espaco" />
        {mostrarSino && <SinoTopo fuso={fuso} />}
        {publicacoes && (
          <div className="mx-sino-caixa">
            <a href={publicacoes.href} className="mx-sino" aria-label="Comunicados da plataforma" title="Comunicados da plataforma">
              <IconeSino />
            </a>
          </div>
        )}
        <BotaoAjuda />
        <MenuUsuario
          nome={nomeUsuario}
          detalhe={detalheUsuario}
          fotoDataUrl={fotoUsuario}
          hrefPerfil="/perfil"
          hrefSenha={ehSuperadminEfemero ? '/plataforma/senha' : '/senha'}
          modoSenha={ehSuperadminEfemero ? 'plataforma' : 'bko'}
          comDestino={!ehSuperadminEfemero}
          sair={sairAction}
        />
      </header>
      <NavLateral grupos={grupos} modo={modoNav} trocarFilial={mostrarTrocarFilial} seletorEmpresa={seletorEmpresa} />
      <main id="conteudo" className="conteudo">
        <TrilhaTela grupos={grupos} fora={fora} />
        <div id="avisos-conteudo" />
        {!ehSuperadminEfemero && <Suspense fallback={null}><AvisoSenhaTrocada /></Suspense>}
        {children}
      </main>
      <AvisoSessao app={dadosPlataforma ? 'config' : 'bko'} />
    </div>
  );
}
