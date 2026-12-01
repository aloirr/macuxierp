import { SeloPlataforma } from '@macuxierp/ui';
import { redirect } from 'next/navigation';
import { Suspense, type CSSProperties, type ReactNode } from 'react';
import { MANIFESTOS } from '@/lib/manifestos';
import { montarMenu } from '@/lib/menu';
import { contexto } from '@/lib/sessao';
import { BotaoMenu } from './botao-menu';
import { agruparMenu } from '@/lib/grupos-menu';
import { NavLateral } from './nav-lateral';
import { LogoInicio } from './logo-inicio';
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
import type { FiltroPlataforma } from '@/lib/config/menu-config';
import { ALTURA_TOPO } from '@/lib/marca-topo';
import { sairConfigAcao } from '@/app/plataforma/(portal)/sair';

/** Quem está dentro da Plataforma (T-0159): o nome do superadmin e o filtro do grupo Plataforma (permissões e perfil da API do portal). */
export interface DadosPortal { nome: string; filtro: FiltroPlataforma }

/**
 * Casca única do BKO e do portal /plataforma (T-0159): o mesmo menu lateral (logo no topo) e o mesmo cabeçalho. No portal (`portal`) o selo "Plataforma" aparece no
 * cabeçalho (sem trocar a cor), os itens do grupo Plataforma viram links, o usuário é o superadmin e o aviso de sessão é o do portal (`app="config"`, no layout /plataforma).
 */
export async function Casca({ children, portal }: { children: ReactNode; portal?: DadosPortal }) {
  const { eu, filial } = await contexto();
  if (eu.usuario.deve_trocar_senha) redirect(ROTA_SENHA); // troca obrigatória: nada do shell antes dela
  if (!filial) redirect('/filial');
  const nome = nomeDoTopo(eu.empresa.razao_social, filial.nome);
  const menu = montarMenu(eu.modulos, MANIFESTOS, eu.usuario.perfil);
  // A trilha é do cliente (o layout não renderiza de novo na navegação): o servidor só entrega o menu do perfil e as telas fora dele.
  const grupos = agruparMenu(menu, eu.usuario.perfil, undefined, portal ? portal.filtro : eu.acesso_config === true);
  const fora = telasForaDoMenu(menu, eu.usuario.perfil);

  return (
    <div className={portal ? 'casca casca-menu-unico casca-plataforma' : 'casca casca-menu-unico'}>
      <a className="pular" href="#conteudo">Pular para o conteúdo</a>
      <header className="topo topo-bko mx-fundo-escuro" style={{ '--altura-topo': `${ALTURA_TOPO}px` } as CSSProperties}>
        <BotaoMenu />
        <LogoInicio celular />
        {portal && <SeloPlataforma />}
        <div className="topo-contexto">
          <RelogioTopo inicio={new Date().toISOString()} fuso={eu.empresa.fuso} />
        </div>
        {eu.filiais.length > 1 && <a className="so-largo" href="/filial">Trocar filial</a>}
        <span className="espaco" />
        <SinoTopo fuso={eu.empresa.fuso} />
        {portal
          ? <MenuUsuario nome={portal.nome} hrefPerfil="/plataforma/perfil" hrefSenha="/plataforma/senha" sair={sairConfigAcao} />
          : <MenuUsuario nome={eu.usuario.nome} empresa={nome} detalhe={ROTULOS_PERFIL[eu.usuario.perfil]} hrefPerfil="/perfil" hrefSenha="/senha" comDestino sair={sairAction} />}
      </header>
      <NavLateral grupos={grupos} modo={portal ? 'portal' : 'bko'} trocarFilial={eu.filiais.length > 1} topo={<LogoInicio empresa={nome} />} />
      <main id="conteudo" className="conteudo">
        <TrilhaTela grupos={grupos} fora={fora} />
        <div id="avisos-conteudo" />
        <Suspense fallback={null}><AvisoSenhaTrocada /></Suspense>
        {children}
      </main>
      {!portal && <AvisoSessao app="bko" />}
    </div>
  );
}
