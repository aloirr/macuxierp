import { TelaMeuPerfil } from '@/components/tela-meu-perfil';

/** Dados do operador da Plataforma com suporte à troca/remoção de foto (T-0171). */
export function DadosPerfil({ nome, email, fotoDataUrl = null }: { nome: string; email?: string; fotoDataUrl?: string | null }) {
  return (
    <TelaMeuPerfil
      modo="plataforma"
      nome={nome}
      email={email ?? null}
      perfil="Plataforma"
      fotoDataUrl={fotoDataUrl}
      hrefSenha="/plataforma/senha"
      hrefInicio="/plataforma"
    />
  );
}
