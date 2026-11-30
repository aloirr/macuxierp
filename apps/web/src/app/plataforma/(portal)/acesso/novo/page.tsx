import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ehAdministrador } from '@/lib/config/acesso';
import { exigirPermissaoConfig, ROTA_ACESSO } from '@/lib/config/permissao';
import { exigirTokenConfig } from '@/lib/config/sessao';
import { FormularioEquipe } from '../formulario-equipe';

export const metadata: Metadata = { title: 'Novo usuário' };

export default async function NovoUsuario() {
  const token = await exigirTokenConfig();
  const eu = await exigirPermissaoConfig('plataforma.acesso', token);
  if (!ehAdministrador(eu.superadmin.perfil)) redirect(ROTA_ACESSO); // só o Administrador cadastra (a API revalida)
  return <FormularioEquipe />;
}
