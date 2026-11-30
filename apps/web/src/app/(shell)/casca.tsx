import { AssinaturaErp } from '@macuxierp/ui/marca';
import { redirect } from 'next/navigation';
import { Suspense, type CSSProperties, type ReactNode } from 'react';
import { MANIFESTOS } from '@/lib/manifestos';
import { montarMenu } from '@/lib/menu';
import { contexto } from '@/lib/sessao';
import { BotaoMenu } from './botao-menu';
import { agruparMenu } from '@/lib/grupos-menu';
import { NavLateral } from './nav-lateral';
import { MenuUsuario } from '@/components/menu-usuario';
import { sairAction } from './sair';
import { AvisoSenhaTrocada } from './aviso-senha-trocada';
import { ROTULOS_PERFIL } from '@macuxierp/platform-sdk';
import { nomeDoTopo } from '@/lib/nome-topo';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { AvisoSessao } from '@/components/sessao/aviso-sessao';
import { SinoTopo } from '@/components/sino-topo';
import { RelogioTopo } from '@/components/relogio-topo';
import { TrilhaTela } from '@/components/trilha-tela';
import { telasForaDoMenu } from '@/lib/trilha-dados';
import { ALTURA_TOPO, MARCA_TOPO } from '@/lib/marca-topo';

export async function Casca({ children }: { children: ReactNode }) {
  const { eu, filial } = await contexto();
  if (eu.usuario.deve_trocar_senha) redirect(ROTA_SENHA); // troca obrigatória: nada do shell antes dela
  if (!filial) redirect('/filial');
  const nome = nomeDoTopo(eu.empresa.razao_social, filial.nome);
  const menu = montarMenu(eu.modulos, MANIFESTOS, eu.usuario.perfil);
  // A trilha é do cliente (o layout não renderiza de novo na navegação): o servidor só entrega o menu do perfil e as telas fora dele.
  const grupos = agruparMenu(menu, eu.usuario.perfil, undefined, eu.acesso_config === true);
  const fora = telasForaDoMenu(menu, eu.usuario.perfil);

  return (
    <div className="casca">
      <a className="pular" href="#conteudo">Pular para o conteúdo</a>
      <header className="topo topo-bko mx-fundo-escuro" style={{ '--altura-topo': `${ALTURA_TOPO}px` } as CSSProperties}>
        <BotaoMenu />
        <span className="marca marca-desktop"><AssinaturaErp {...MARCA_TOPO.desktop} /></span>
        <span className="marca marca-celular"><AssinaturaErp {...MARCA_TOPO.celular} /></span>
        <div className="topo-contexto">
          <RelogioTopo inicio={new Date().toISOString()} fuso={eu.empresa.fuso} />
          <TrilhaTela grupos={grupos} fora={fora} />
        </div>
        {eu.filiais.length > 1 && <a className="so-largo" href="/filial">Trocar filial</a>}
        <span className="espaco" />
        <SinoTopo fuso={eu.empresa.fuso} />
        <MenuUsuario nome={eu.usuario.nome} empresa={nome} detalhe={ROTULOS_PERFIL[eu.usuario.perfil]} hrefPerfil="/perfil" hrefSenha="/senha" comDestino sair={sairAction} />
      </header>
      <NavLateral grupos={grupos} acessoConfig={eu.acesso_config === true} trocarFilial={eu.filiais.length > 1} />
      <main id="conteudo" className="conteudo"><div id="avisos-conteudo" /><Suspense fallback={null}><AvisoSenhaTrocada /></Suspense>{children}</main>
      <AvisoSessao app="bko" />
    </div>
  );
}
