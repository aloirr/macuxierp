import { permanentRedirect } from 'next/navigation';

/** Fase ERP-1C: a Tela de Início do Superadmin e do BKO foi unificada na raiz `/`. */
export default function InicioPlataforma() {
  permanentRedirect('/');
}
