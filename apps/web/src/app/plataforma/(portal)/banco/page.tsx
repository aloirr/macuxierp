import { redirect } from 'next/navigation';
import { ROTA_BANCO_DADOS } from '@/lib/config/menu-config';

/** Alias curto `/plataforma/banco` → rota oficial `/plataforma/banco-dados`. */
export default function BancoAliasRedirect() {
  redirect(ROTA_BANCO_DADOS);
}
