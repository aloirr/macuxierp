import { redirect } from 'next/navigation';
import { z } from 'zod';
import { filtrosDaUrl } from '@macuxierp/platform-sdk/listas';
import type { Perfil } from '@macuxierp/platform-sdk';
import { NaoAutenticado, buscarRegistro, ehFalhaDeSessao, getValidado } from '@/lib/api';
import { liberada } from '@/lib/descritor/cadastro';
import { RespostaFonte, opcoesDaResposta, urlDaFonte, type Opcao } from '@/lib/descritor/fontes';
import { alvoDaUrl, urlDaJanela } from '@/lib/descritor/janela';
import type { TelaListaBase } from '@/lib/descritor/tipos';
import { PARAM_TRANSFERIR } from '@/lib/telas/core';
import { podeTransferirCarteira } from '@/lib/telas/transferir-carteira';
import { ROTA_SENHA } from '@/lib/troca-pendente';
import { UUID_COMPLETO } from '@/lib/uuid';
import type { UsuarioDaJanela } from '@/lib/telas/usuario-janela';
import { JanelaUsuario } from './janela-usuario';
import { TransferirDaLista } from './transferir-da-lista';

const ResumoSuperior = z.object({ id: z.string(), nome: z.string() });
/** O usuário como a janela usa (perfil em texto: Supervisor e Administrativo entram com a T-0151). */
const UsuarioAberto = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  email: z.string().nullable(),
  data_nascimento: z.string().nullable().optional(),
  email_recuperacao: z.string().nullable().optional(),
  perfil: z.string(),
  filial_ids: z.array(z.string()),
  ativo: z.boolean(),
  situacao: z.string().optional(),
  acessa_sistema: z.boolean().optional(),
  superior: ResumoSuperior.nullable().optional(),
  gerente: ResumoSuperior.nullable().optional(),
  updated_at: z.string(),
});

const GERIR = 'core.usuario.gerir' as const;

async function lerUsuario(id: string, acesso: string): Promise<UsuarioDaJanela | null> {
  return (await buscarRegistro(`/v1/core/usuarios/${encodeURIComponent(id)}`, UsuarioAberto, acesso, 'usuário')) as UsuarioDaJanela | null;
}

async function lerFiliais(acesso: string, perfil: Perfil): Promise<readonly Opcao[]> {
  try {
    const fonte = '/v1/cadastros/filiais';
    return opcoesDaResposta(fonte, await getValidado(urlDaFonte(fonte), RespostaFonte, acesso, 'fonte', true), perfil);
  } catch (e) {
    if (ehFalhaDeSessao(e)) throw e;
    return [];
  }
}

/**
 * Janelas da lista de usuários (T-0151, padrão T-0147): `?editar=<id>` e `?novo=1` abrem a janela em abas (Dados cadastrais e Carteira); `?transferir=<id>` abre
 * a janela média "Transferir carteira" (Ações ▾; só vendedor e só para quem pode mexer nessa carteira, RN-CAD-21). Alvo inválido, usuário que não existe ou
 * perfil sem `core.usuario.gerir`: só a lista, sem janela (a API revalida de qualquer jeito).
 */
export async function JanelaDoUsuario({ tela, rota, busca, perfil, acesso, fuso }: { tela: TelaListaBase; rota: string; busca: URLSearchParams; perfil: Perfil; acesso: string; fuso: string }) {
  if (!liberada(perfil, GERIR)) return null;
  const urlDaLista = urlDaJanela(rota, filtrosDaUrl(tela.pagina, busca));
  try {
    const transferir = busca.get(PARAM_TRANSFERIR);
    if (transferir !== null) {
      if (!UUID_COMPLETO.test(transferir)) return null;
      const u = await lerUsuario(transferir, acesso);
      if (!u?.ativo || !podeTransferirCarteira({ perfil }, { perfil: u.perfil, superior: u.superior, gerente: u.gerente })) return null;
      return <TransferirDaLista usuarioId={u.id} nome={u.nome} urlDaLista={urlDaLista} />;
    }
    const alvo = alvoDaUrl(busca);
    if (!alvo) return null;
    if ('novo' in alvo) return <JanelaUsuario filiais={await lerFiliais(acesso, perfil)} urlDaLista={urlDaLista} fuso={fuso} />;
    const [usuario, filiais] = await Promise.all([lerUsuario(alvo.editar, acesso), lerFiliais(acesso, perfil)]);
    if (!usuario) return null;
    return <JanelaUsuario usuario={usuario} filiais={filiais} urlDaLista={urlDaLista} fuso={fuso} />;
  } catch (e) {
    if (ehFalhaDeSessao(e)) redirect(e instanceof NaoAutenticado ? '/sessao/renovar' : ROTA_SENHA);
    return null; // a lista segue sem a janela; o erro de rede não derruba a página
  }
}
