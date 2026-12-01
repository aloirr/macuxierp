/** Dados do superadmin, só leitura. O e-mail só aparece quando a API o manda. */
export function DadosPerfil({ nome, email }: { nome: string; email?: string }) {
  return (
    <section className="bloco" aria-label="Dados cadastrais">
      <dl className="dados dados-12">
        <div className="dado-3"><dt>Nome</dt><dd>{nome}</dd></div>
        {email !== undefined && <div className="dado-3"><dt>E-mail</dt><dd>{email}</dd></div>}
        <div className="dado-2"><dt>Perfil</dt><dd>Plataforma</dd></div>
      </dl>
    </section>
  );
}
