import type { Metadata } from 'next';
import { PaginaLegal } from '@/components/legal/pagina-legal';

/** T-0154: rota pública, fora do (shell): sem login e sem empresa, só texto estático. */
export const metadata: Metadata = {
  title: 'Termos de uso',
  description: 'Termos de uso do Macuxi ERP (SaaS Brasil): licença de uso, responsabilidades fiscais, retenção de 5 anos para XMLs e vigência.',
  robots: { index: true },
};

export default function Pagina() {
  return <PaginaLegal qual="termos" />;
}
