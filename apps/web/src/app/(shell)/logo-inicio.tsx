import { AssinaturaErp, paraDataUri, simboloNegativo } from '@macuxierp/ui/marca';
import Link from 'next/link';
import { MARCA_TOPO } from '@/lib/marca-topo';

export const ROTULO_LOGO_INICIO = 'Ir para o Início';
const ALTURA_LOGO_COMPACTO = 28;

/**
 * T-0159 (S4): o logo Macuxi, com a linha do nome da empresa embaixo, é link para o Início (/) em qualquer tela (BKO e Plataforma).
 * Mora no topo do menu lateral e, no celular, no topo da gaveta (o mesmo logo e a mesma linha da empresa, S4 de 390 px); o cabeçalho não repete o logo.
 * `aria-label` fixo, foco visível (CSS `.logo-inicio:focus-visible`).
 */
export function LogoInicio({ empresa, compacto }: { empresa?: string; compacto?: boolean }) {
  // Variante compacta (barra do celular, ao lado do ☰): só o símbolo oficial negativo, mesmo link e mesmo nome acessível; some no desktop e com a gaveta aberta (CSS).
  if (compacto) {
    return (
      <Link href="/" className="logo-inicio logo-inicio-compacto" aria-label={ROTULO_LOGO_INICIO}>
        <img src={paraDataUri(simboloNegativo)} alt="" height={ALTURA_LOGO_COMPACTO} style={{ display: 'block', height: ALTURA_LOGO_COMPACTO, width: 'auto' }} />
      </Link>
    );
  }
  return (
    <Link href="/" className="logo-inicio" aria-label={ROTULO_LOGO_INICIO}>
      <AssinaturaErp variante="A" altura={MARCA_TOPO.desktop.altura} fundo="grafite" />
      {empresa && <span className="logo-empresa">{empresa}</span>}
    </Link>
  );
}
