import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CodigoDoErro } from '@/components/codigo-do-erro';
import { euPlataforma, iniciarCadastroTotp } from '@/lib/config/api';
import { ConfigIndisponivel, ConfigNaoAutenticado } from '@/lib/config/erros';
import { ROTA_BANCO_DADOS } from '@/lib/config/menu-config';
import { exigirTokenConfig, ROTA_ENCERRAR } from '@/lib/config/sessao';
import { FormularioSegundoFator } from '../../segundo-fator/formulario';

export const metadata: Metadata = { title: 'Meu autenticador (2FA)' };

function Falha({ e }: { e: unknown }) {
  return (
    <div className="bd-pagina">
      <div className="bd-topo">
        <h1>Meu autenticador (2FA)</h1>
      </div>
      <p className="erro" role="alert">
        Não foi possível carregar os dados do seu autenticador agora.
      </p>
      <CodigoDoErro id={e instanceof ConfigIndisponivel ? e.requestId : undefined} />
    </div>
  );
}

/**
 * ERP-04 (ADR 0012 §7-A): página dentro do portal (`/plataforma/autenticador`) para o Master/Superadmin
 * consultar o status ou concluir o primeiro cadastro do autenticador 2FA (TOTP) com QR Code SVG 100% local.
 */
export default async function AutenticadorPagina() {
  const token = await exigirTokenConfig();
  let eu: Awaited<ReturnType<typeof euPlataforma>>;
  try {
    eu = await euPlataforma(token);
  } catch (e) {
    if (e instanceof ConfigNaoAutenticado) redirect(ROTA_ENCERRAR);
    return <Falha e={e} />;
  }

  const ehMaster = eu.superadmin.perfil === 'superadmin';
  const rotaRetorno = ehMaster ? ROTA_BANCO_DADOS : '/plataforma';
  const rotuloRetorno = ehMaster ? 'Ir para Banco de Dados' : 'Voltar para Empresas';

  if (eu.totp_ativo) {
    return (
      <div className="bd-pagina">
        <div className="bd-topo">
          <h1>Meu autenticador (2FA)</h1>
        </div>
        <section className="bd-cartao">
          <div className="bd-cartao-topo">
            <h2>Verificação em duas etapas ativa</h2>
            <span className="bd-pilula-ok">Autenticador ativo</span>
          </div>
          <p className="apoio">
            Seu aplicativo autenticador (TOTP de 6 dígitos a cada 30 s, emissor <strong>Macuxi ERP</strong>) está ativo nesta conta e pronto para confirmar operações sensíveis da Plataforma.
          </p>
          <div className="barra-acoes barra-bloco">
            {ehMaster && (
              <a className="mx-botao" href={ROTA_BANCO_DADOS}>
                Ir para Banco de Dados
              </a>
            )}
            <a className={ehMaster ? 'mx-botao-secundario' : 'mx-botao'} href="/plataforma">
              Voltar para Empresas
            </a>
          </div>
        </section>
      </div>
    );
  }

  const cadastroInicial = await iniciarCadastroTotp(token).catch(() => null);

  return (
    <div className="bd-pagina">
      <div className="bd-topo">
        <h1>Meu autenticador (2FA)</h1>
      </div>
      <section className="bd-cartao">
        <div className="bd-cartao-topo">
          <h2>Cadastrar autenticador</h2>
        </div>
        <FormularioSegundoFator
          modo="cadastrar"
          cadastroInicial={cadastroInicial}
          emPortal
          rotaRetorno={rotaRetorno}
          rotuloRetorno={rotuloRetorno}
        />
      </section>
    </div>
  );
}
