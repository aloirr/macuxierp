import { redirect } from 'next/navigation';
import { rotaUsuarioEquipe } from '@/lib/config/menu-config';

/** T-0159: a edição abre em janela sobre a lista (padrão SIM-JANELA); o endereço antigo só leva para lá. A lista confere o perfil e se o usuário existe. */
export default async function EditarUsuario({ params }: { params: Promise<{ id: string }> }): Promise<never> {
  const { id } = await params;
  return redirect(rotaUsuarioEquipe(id));
}
