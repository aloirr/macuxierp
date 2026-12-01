import type { Metadata } from 'next';
import { PaginaLegal } from '@/components/legal/pagina-legal';

/** T-0154: rota pública, fora do (shell): sem login e sem empresa, só texto estático. */
export const metadata: Metadata = { title: 'Política de privacidade', robots: { index: true } };

export default function Pagina() {
  return <PaginaLegal qual="privacidade" />;
}
