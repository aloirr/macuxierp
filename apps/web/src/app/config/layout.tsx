import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AvisoSessao } from '@/components/sessao/aviso-sessao';

/** Todo `<title>` do portal leva "Plataforma" (spec do portal). */
export const metadata: Metadata = { title: { default: 'Plataforma', template: '%s · Plataforma' } };

export default function ConfigLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <AvisoSessao app="config" />
    </>
  );
}
