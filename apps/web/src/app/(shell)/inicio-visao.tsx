import { TelaBoasVindasInicio } from '@/components/tela-boas-vindas-inicio';
import type { AtalhoInicio } from '@/lib/inicio';

/** Início do BKO: tela limpa com logomarca oficial Macuxi ERP centralizada e "Seja bem vindo!" (MENOS É MAIS). */
export function InicioVisao(_props?: { atalhos?: readonly AtalhoInicio[] }) {
  return <TelaBoasVindasInicio />;
}
