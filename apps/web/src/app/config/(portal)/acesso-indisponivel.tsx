import { AssinaturaErp } from '@macuxierp/ui/marca';
import { SeloPlataforma } from '@macuxierp/ui';
import { ROTA_LOGIN } from '@/lib/rota-login';

/**
 * Identidade sem vínculo de plataforma (ex.: membro de uma empresa, T-0140-B): sem menu, sem lista e sem dado da equipe.
 * O topo leva só a marca e o selo; a saída é o login. A API já recusou (403) antes de a tela ser montada.
 */
export function AcessoIndisponivel() {
  return (
    <div className="casca casca-plataforma casca-sem-menu">
      <header className="topo topo-plataforma mx-fundo-escuro">
        <span className="marca"><AssinaturaErp fundo="grafite" /></span>
        <SeloPlataforma />
      </header>
      <main id="conteudo" className="conteudo">
        <h1>Acesso indisponível</h1>
        <div className="bloco">
          <p>Use uma conta da equipe Macuxi ERP para acessar a Plataforma.</p>
        </div>
        <div className="rodape-pagina">
          <a className="mx-botao" href={ROTA_LOGIN}>Voltar ao login</a>
        </div>
      </main>
    </div>
  );
}
