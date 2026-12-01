import { redirect } from 'next/navigation';

/** ADR 0012 §2-B (T-0159): a Plataforma não tem página de perfil; link antigo cai no perfil do BKO, na mesma casca. */
export default function PerfilPlataforma(): never {
  redirect('/perfil');
}
