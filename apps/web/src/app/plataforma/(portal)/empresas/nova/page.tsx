import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { exigirPermissaoConfig } from '@/lib/config/permissao';
import { exigirTokenConfig } from '@/lib/config/sessao';

export const metadata: Metadata = { title: 'Criar empresa' };

/** ERP-UI-05: a criação abre em popup sobre a lista de empresas; a rota legada preserva favoritos com guarda própria. */
export default async function NovaEmpresa(): Promise<never> {
  const token = await exigirTokenConfig(); // guarda própria: o layout não é a única barreira (a API revalida)
  await exigirPermissaoConfig('plataforma.empresas', token);
  redirect('/plataforma?novo=1');
}
