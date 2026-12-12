import type { Metadata } from 'next';
import { PADRAO_UUID } from '@macuxierp/platform-sdk';
import { redirect } from 'next/navigation';
import { JanelaCadastro } from '@/components/descritor/janela-cadastro';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, listarEquipe } from '@/lib/config/api';
import { avisoEquipe, ehMaster, permissoesEquipe } from '@/lib/config/acesso';
import { ROTA_ACESSO } from '@/lib/config/menu-config';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { FormularioEquipe } from './formulario-equipe';
import { ListaEquipe } from './lista-equipe';

export const metadata: Metadata = { title: 'Usuários' };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Usuarios({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = await exigirTokenConfig();
  try {
    const [eu, { usuarios }] = await Promise.all([euPlataforma(token), listarEquipe(token)]);
    const permissoes = permissoesEquipe(eu.superadmin.perfil, eu.matriz);
    // T-0159 (SIM-JANELA): "Editar" e "+ Novo" abrem a janela sobre a lista, pela matriz (a API revalida). Alvo inválido, Master ou sem permissão: só a lista.
    const editar = um(sp.editar);
    const ator = { id: eu.superadmin.id, perfil: eu.superadmin.perfil };
    const alvo = editar !== undefined && permissoes.editar && PADRAO_UUID.test(editar) ? usuarios.find((u) => u.id === editar && !ehMaster(u) && u.id !== ator.id) : undefined;
    const janela = alvo || (editar === undefined && permissoes.criar && um(sp.novo) === '1');
    return (
      <>
        <ListaEquipe usuarios={usuarios} ator={ator} permissoes={permissoes} aviso={avisoEquipe(um(sp.aviso))} />
        {janela && (
          <JanelaCadastro titulo={alvo ? 'Editar usuário · ' + alvo.nome : 'Novo usuário'} tamanho="media" urlDaLista={ROTA_ACESSO} salvo="Usuário salvo.">
            <FormularioEquipe key={alvo?.id ?? 'novo'} permissoes={permissoes} {...(alvo ? { usuario: alvo } : {})} />
          </JanelaCadastro>
        )}
      </>
    );
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return (
      <>
        <h1>Usuários</h1>
        <p className="erro">Não foi possível carregar a equipe.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
      </>
    );
  }
}
