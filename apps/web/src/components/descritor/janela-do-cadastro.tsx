import { paginaEditavel, type Perfil } from '@macuxierp/platform-sdk';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import { liberada } from '@/lib/descritor/cadastro';
import { alvoDaUrl, rotaDoFormulario, tamanhoDaJanela, tituloDaJanela, urlDaJanela } from '@/lib/descritor/janela';
import type { TelaListaBase } from '@/lib/descritor/tipos';
import { resolverPagina, type GrupoMenu } from '@/lib/menu';
import { telaDaRota } from '@/lib/telas';
import { JanelaCadastro } from './janela-cadastro';
import { TelaGenerica } from './tela-generica';

/**
 * Janela do cadastro sobre a lista (T-0147): com `?editar=<id>` ou `?novo=1` (e `&de=<id>` no Duplicar) a página do formulário que já existe
 * (a mesma rota, perfil, licença e `TelaGenerica`) é desenhada dentro da janela. Alvo inválido, página que o perfil não vê ou sem a permissão de
 * escrita: só a lista, sem janela. Sem `cadastro.janela` não renderiza nada (documentos e telas de configuração ficam como estão).
 */
export async function JanelaDoCadastro({ tela, menu, rota, busca, perfil, acesso, fuso }: { tela: TelaListaBase; menu: readonly GrupoMenu[]; rota: string; busca: URLSearchParams; perfil: Perfil; acesso: string; fuso: string }) {
  const cadastro = tela.cadastro;
  if (!cadastro?.janela || cadastro.janelaPropria) return null;
  const alvo = alvoDaUrl(busca);
  if (!alvo) return null;
  // Permissão: quem não vê "+ Novo" nem Editar na lista também não abre a janela pela URL (a API revalida de qualquer jeito).
  const ehEdicao = 'editar' in alvo;
  if (!ehEdicao && !tela.novo) return null;
  if (!liberada(perfil, ehEdicao ? cadastro.permissoes.editar : tela.novo?.criar)) return null;
  const rotaForm = rotaDoFormulario(cadastro, tela.novo?.rota, alvo);
  const resolvida = rotaForm ? resolverPagina(menu, rotaForm, perfil) : undefined;
  const declarada = resolvida?.pagina;
  const formulario = declarada ? telaDaRota(declarada.rota) : undefined;
  if (!declarada || formulario?.tipo !== 'formulario') return null;
  const urlDaLista = urlDaJanela(rota, filtrosDaUrl(tela.pagina, busca));
  const nome = cadastro.janela.nome;
  const buscaDoForm = new URLSearchParams('de' in alvo && alvo.de ? { de: alvo.de } : {});
  return (
    <JanelaCadastro titulo={tituloDaJanela(alvo, nome, tela.novo?.rotulo ?? '')} tamanho={tamanhoDaJanela(formulario, perfil)} urlDaLista={urlDaLista} salvo={cadastro.janela.salvo}>
      <TelaGenerica
        emJanela somenteLeitura={!paginaEditavel(declarada, perfil)} titulo={declarada.titulo} tela={formulario} rotaDaPagina={declarada.rota} rota={rotaForm ?? declarada.rota}
        params={resolvida?.params ?? {}} busca={buscaDoForm} perfil={perfil} acesso={acesso} fuso={fuso}
      />
    </JanelaCadastro>
  );
}
