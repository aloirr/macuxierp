import { redirect } from 'next/navigation';
import { ROTA_SMTP } from '@/lib/config/menu-config';

/**
 * Rota legada `/plataforma/smtp` (T-0242):
 * Unificada na aba `Servidor SMTP` de `Plataforma › E-mail` (`/plataforma/email?aba=smtp`).
 */
export default function SmtpPlataformaPagina() {
  redirect(ROTA_SMTP);
}
