import { AssinaturaErp, paraDataUri, simboloNegativo } from '@macuxierp/ui/marca';
import Link from 'next/link';
import { MARCA_TOPO } from '@/lib/marca-topo';

export const ROTULO_LOGO_INICIO = 'Ir para o Início';
const ALTURA_LOGO_COMPACTO = 28;

/**
 * Decisão Alexandre (05/12/2026): o logo oficial negativo Macuxi ERP mora no cabeçalho superior Azul Noite no desktop
 * (paridade 1:1 com o FDV), removendo a duplicação da barra lateral escura. No celular, exibe o símbolo compacto oficial.
 * `aria-label` fixo, foco visível (CSS `.logo-inicio:focus-visible`).
 */
export function LogoInicio({ empresa, compacto, href = '/' }: { empresa?: string; compacto?: boolean; href?: string }) {
  // Variante compacta (barra do celular, ao lado do ☰): só o símbolo oficial negativo, mesmo link e mesmo nome acessível; some no desktop e com a gaveta aberta (CSS).
  if (compacto) {
    return (
      <Link href={href} className="logo-inicio logo-inicio-compacto" aria-label={ROTULO_LOGO_INICIO}>
        <img src={paraDataUri(simboloNegativo)} alt="" height={ALTURA_LOGO_COMPACTO} style={{ display: 'block', height: ALTURA_LOGO_COMPACTO, width: 'auto' }} />
      </Link>
    );
  }
  return (
    <Link href={href} className="logo-inicio logo-inicio-topo" aria-label={ROTULO_LOGO_INICIO}>
      <AssinaturaErp variante="A" altura={MARCA_TOPO.desktop.altura} fundo="azul-noite" />
      {empresa && <span className="logo-empresa">{empresa}</span>}
    </Link>
  );
}
