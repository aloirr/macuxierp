import { redirect } from 'next/navigation';
import { ROTA_NOVO_USUARIO } from '@/lib/config/menu-config';

/** T-0159: o cadastro abre em janela sobre a lista (padrão SIM-JANELA); o endereço antigo só leva para lá. A lista confere o perfil (e a API revalida). */
export default function NovoUsuario(): never {
  return redirect(ROTA_NOVO_USUARIO);
}
