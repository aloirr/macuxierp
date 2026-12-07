import { SeloPlataforma } from '@macuxierp/ui';
import { redirect } from 'next/navigation';
import { Suspense, type CSSProperties, type ReactNode } from 'react';
import { contexto } from '@/lib/sessao';
import { BotaoMenu } from './botao-menu';
import { NavLateral } from './nav-lateral';
import { LogoInicio } from './logo-inicio';
import { MenuUsuario } from '@/components/menu-usuario';
import { sairAction } from './sair';
import { AvisoSenhaTrocada } from './aviso-senha-trocada';
import { codigoDaEmpresa, ROTULOS_PERFIL, type ResumoEmpresaPlataforma } from '@macuxierp/platform-sdk';
import { nomeDoTopo } from '@/lib/nome-topo';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { AvisoSessao } from '@/components/sessao/aviso-sessao';
import { SinoTopo } from '@/components/sino-topo';
import { RelogioTopo } from '@/components/relogio-topo';
import { TrilhaTela } from '@/components/trilha-tela';
import { montarMenuCasca } from '@/lib/menu-casca';
import type { FiltroPlataforma } from '@/lib/config/menu-config';
import { ALTURA_TOPO } from '@/lib/marca-topo';
import { SLUG_EMPRESA_EQUIPE } from '@/lib/menu-casca';
import { sairConfigAcao } from '@/app/plataforma/(portal)/sair';
import { SeletorEmpresaLateral } from './seletor-empresa-lateral';

/** Quem está dentro da Plataforma (T-0159, ADR 0012 §2-B): só o filtro do grupo Plataforma (permissões e perfil da API do portal). Avatar e perfil são sempre do BKO. */
export interface DadosPlataforma {
  filtro: FiltroPlataforma;
  /** Superadmin só de plataforma, SEM sessão do BKO: a casca não chama `contexto()` e mostra só o grupo Plataforma, com o avatar do portal. */
  soPlataforma?: { nome: string; fotoDataUrl?: string | null };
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

/**
 * Casca única do BKO e do portal /plataforma (T-0159): o mesmo menu lateral (logo no topo) e o mesmo cabeçalho. No portal (`plataforma`) o selo "Plataforma" aparece no
 * cabeçalho (sem trocar a cor), os itens do grupo Plataforma viram links, o avatar é o mesmo do BKO e o aviso de sessão é o do portal (`app="config"`, no layout /plataforma).
 */
export async function Casca({ children, plataforma }: { children: ReactNode; plataforma?: DadosPlataforma }) {
  if (plataforma?.soPlataforma) {
    return (
      <CascaSoPlataforma
        nome={plataforma.soPlataforma.nome}
        fotoDataUrl={plataforma.soPlataforma.fotoDataUrl}
        filtro={plataforma.filtro}
        empresaAtiva={plataforma.empresaAtiva}
        empresas={plataforma.empresas}
      >
        {children}
      </CascaSoPlataforma>
    );
  }
  const { eu, filial } = await contexto();
  if (eu.usuario.deve_trocar_senha) redirect(ROTA_SENHA); // troca obrigatória: nada do shell antes dela
  if (!filial) redirect('/filial');
  const nome = nomeDoTopo(eu.empresa.razao_social, filial.nome);
  const codigoBko = codigoDaEmpresa(eu.empresa.slug);
  // A trilha é do cliente (o layout não renderiza de novo na navegação): o servidor só entrega o menu (perfil × empresa) e as telas fora dele.
  const { grupos, fora } = montarMenuCasca({
    perfil: eu.usuario.perfil,
    empresa: eu.empresa,
    modulos: eu.modulos,
    acessoConfig: eu.acesso_config === true,
    filtroPlataforma: plataforma?.filtro,
    empresaAtivaPlataforma: plataforma?.empresaAtiva ?? null,
  });

  const seletorEmpresa = plataforma
    ? caixaDaPlataforma(plataforma, nome, codigoBko)
    : <SeletorEmpresaLateral atual={{ id: eu.empresa.id, nome, codigo: codigoBko }} />;

  const hrefInicio = plataforma ? '/plataforma/inicio' : '/';

  return (
    <div className={plataforma ? 'casca casca-menu-unico casca-plataforma' : 'casca casca-menu-unico'}>
      <a className="pular" href="#conteudo">Pular para o conteúdo</a>
      <header className="topo topo-bko mx-fundo-escuro" style={{ '--altura-topo': `${ALTURA_TOPO}px` } as CSSProperties}>
        <BotaoMenu />
        <LogoInicio compacto href={hrefInicio} />
        <LogoInicio href={hrefInicio} />
        {plataforma && <SeloPlataforma />}
        <div className="topo-contexto">
          <RelogioTopo inicio={new Date().toISOString()} fuso={eu.empresa.fuso} />
        </div>
        {eu.filiais.length > 1 && <a className="so-largo" href="/filial">Trocar filial</a>}
        <span className="espaco" />
        <SinoTopo fuso={eu.empresa.fuso} />
        <MenuUsuario nome={eu.usuario.nome} detalhe={ROTULOS_PERFIL[eu.usuario.perfil]} fotoDataUrl={eu.usuario.foto_data_url ?? null} hrefPerfil="/perfil" hrefSenha="/senha" comDestino sair={sairAction} />
      </header>
      <NavLateral grupos={grupos} modo={plataforma ? 'portal' : 'bko'} trocarFilial={eu.filiais.length > 1} seletorEmpresa={seletorEmpresa} />
      <main id="conteudo" className="conteudo">
        <TrilhaTela grupos={grupos} fora={fora} />
        <div id="avisos-conteudo" />
        <Suspense fallback={null}><AvisoSenhaTrocada /></Suspense>
        {children}
      </main>
      {!plataforma && <AvisoSessao app="bko" />}
    </div>
  );
}

/** Modo só-Plataforma (regressão v0.3.40): sem sessão do BKO não há empresa nem filial; menu só com o grupo Plataforma, avatar do superadmin e "Sair" que encerra o portal. */
function CascaSoPlataforma({
  children,
  nome,
  fotoDataUrl,
  filtro,
  empresaAtiva,
  empresas,
}: {
  children: ReactNode;
  nome: string;
  fotoDataUrl?: string | null;
  filtro: FiltroPlataforma;
  empresaAtiva?: ResumoEmpresaPlataforma | null;
  empresas?: readonly ResumoEmpresaPlataforma[];
}) {
  const { grupos, fora } = montarMenuCasca({
    perfil: 'leitura',
    empresa: { slug: SLUG_EMPRESA_EQUIPE },
    modulos: [],
    acessoConfig: true,
    filtroPlataforma: filtro,
    empresaAtivaPlataforma: empresaAtiva ?? null,
  });
  return (
    <div className="casca casca-menu-unico casca-plataforma">
      <a className="pular" href="#conteudo">Pular para o conteúdo</a>
      <header className="topo topo-bko mx-fundo-escuro" style={{ '--altura-topo': `${ALTURA_TOPO}px` } as CSSProperties}>
        <BotaoMenu />
        <LogoInicio compacto href="/plataforma/inicio" />
        <LogoInicio href="/plataforma/inicio" />
        <SeloPlataforma />
        <div className="topo-contexto">
          <RelogioTopo inicio={new Date().toISOString()} fuso="America/Manaus" />
        </div>
        <span className="espaco" />
        <MenuUsuario nome={nome} detalhe="Plataforma" fotoDataUrl={fotoDataUrl ?? null} hrefPerfil="/plataforma/perfil" hrefSenha="/plataforma/senha" sair={sairConfigAcao} />
      </header>
      <NavLateral
        grupos={grupos}
        modo="portal"
        seletorEmpresa={caixaDaPlataforma({ filtro, empresaAtiva, empresas }, 'Macuxi', null)}
      />
      <main id="conteudo" className="conteudo">
        <TrilhaTela grupos={grupos} fora={fora} />
        <div id="avisos-conteudo" />
        {children}
      </main>
    </div>
  );
}
