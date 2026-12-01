import { AssinaturaErp } from '@macuxierp/ui/marca';
import Link from 'next/link';
import { MARCA_TOPO } from '@/lib/marca-topo';

export const ROTULO_LOGO_INICIO = 'Ir para o Início';

/**
 * T-0159 (S4): o logo Macuxi, com a linha do nome da empresa embaixo, é link para o Início (/) em qualquer tela (BKO e Plataforma).
 * Mora no topo do menu lateral (desktop); no celular o menu vira gaveta e o mesmo logo (sem a empresa) fica no cabeçalho.
 * `aria-label` fixo, foco visível (CSS `.logo-inicio:focus-visible`).
 */
export function LogoInicio({ empresa, celular = false }: { empresa?: string; celular?: boolean }) {
  return (
    <Link href="/" className={celular ? 'logo-inicio logo-celular' : 'logo-inicio'} aria-label={ROTULO_LOGO_INICIO}>
      <AssinaturaErp variante="A" altura={MARCA_TOPO.desktop.altura} fundo={celular ? 'azul-noite' : 'grafite'} />
      {empresa && <span className="logo-empresa">{empresa}</span>}
    </Link>
  );
}
