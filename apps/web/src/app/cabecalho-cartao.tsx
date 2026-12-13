import { AvisoDesbloqueada } from '@/components/aviso-desbloqueada';
import { AssinaturaErp } from '@macuxierp/ui/marca';

/**
 * Faixa de marca e título dos cartões centrais (login e seleção de filial): assinatura A horizontal negativa sobre azul-noite
 * (ACH-3B-11 / V2, paridade 1:1 com o Macuxi FDV). A área de proteção fica no padding da faixa (globals.css).
 */
export function CabecalhoCartao({ titulo, desbloqueada = false }: { titulo: string; /** "Conta desbloqueada." entre a marca e o título. */ desbloqueada?: boolean }) {
  return (
    <>
      <header className="mx-fundo-escuro"><AssinaturaErp variante="A" altura={32} fundo="azul-noite" /></header>
      {desbloqueada && <AvisoDesbloqueada />}
      <h1>{titulo}</h1>
    </>
  );
}
