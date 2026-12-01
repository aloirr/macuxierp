import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** Todo `<title>` do portal leva "Plataforma" (spec do portal). O aviso de sessão do portal mora no layout `(portal)` (T-0159), dentro da casca. */
export const metadata: Metadata = { title: { default: 'Plataforma', template: '%s · Plataforma' } };

export default function ConfigLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
