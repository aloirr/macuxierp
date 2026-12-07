import { permanentRedirect } from 'next/navigation';

/** Tela unificada em `/perfil` (Fase ERP-1D): links antigos recebem 308 permanente. */
export default function PerfilPlataforma() {
  permanentRedirect('/perfil');
}
