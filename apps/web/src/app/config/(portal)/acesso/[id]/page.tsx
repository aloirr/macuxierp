import { PADRAO_UUID, type EquipeMacuxi, type EuPlataforma } from '@macuxierp/platform-sdk';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { ehAdministrador } from '@/lib/config/acesso';
import { euPlataforma, listarEquipe } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado, EQUIPE_NAO_ENCONTRADA } from '@/lib/config/erros';
import { ROTA_ACESSO } from '@/lib/config/permissao';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { FormularioEquipe } from '../formulario-equipe';

export const metadata: Metadata = { title: 'Editar usuário' };

export default async function EditarUsuario({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = await exigirTokenConfig();
  let eu: EuPlataforma;
  let equipe: EquipeMacuxi;
  try {
    [eu, equipe] = await Promise.all([euPlataforma(token), listarEquipe(token)]);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return (
      <>
        <h1>Editar usuário</h1>
        <p className="erro">Não foi possível carregar o usuário.</p>
        <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
      </>
    );
  }
  if (!ehAdministrador(eu.superadmin.perfil)) redirect(ROTA_ACESSO); // só o Administrador edita (a API revalida)
  const usuario = PADRAO_UUID.test(id) ? equipe.usuarios.find((u) => u.id === id) : undefined;
  if (!usuario) {
    return (
      <>
        <h1>Editar usuário</h1>
        <p className="erro">{EQUIPE_NAO_ENCONTRADA}</p>
        <div className="rodape-pagina"><a className="mx-botao-secundario" href={ROTA_ACESSO}>Voltar aos usuários</a></div>
      </>
    );
  }
  return <FormularioEquipe key={usuario.id} usuario={usuario} />;
}
