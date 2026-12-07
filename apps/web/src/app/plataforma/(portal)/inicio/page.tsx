import type { Metadata } from 'next';
import { TelaBoasVindasInicio } from '@/components/tela-boas-vindas-inicio';
import { exigirTokenConfig } from '@/lib/config/sessao';

export const metadata: Metadata = { title: 'Início' };

/** Tela de Início do Portal Plataforma (Superadmin): renderizada dentro da casca `/plataforma`. */
export default async function InicioPlataforma() {
  await exigirTokenConfig();
  return <TelaBoasVindasInicio />;
}
