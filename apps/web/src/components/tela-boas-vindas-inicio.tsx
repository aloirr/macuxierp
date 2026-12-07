import { AssinaturaErp } from '@macuxierp/ui/marca';

/**
 * Tela de Início padrão do Macuxi ERP (BKO `/` e Superadmin `/plataforma/inicio`).
 * MENOS É MAIS: logomarca oficial positiva centralizada (~metade da largura útil) + mensagem "Seja bem vindo!".
 * O `<h1>` acessível ("Início") mantém a hierarquia semântica do documento sem adicionar ruído visual.
 */
export function TelaBoasVindasInicio() {
  return (
    <section className="tela-inicio-boas-vindas" aria-labelledby="titulo-inicio" data-testid="tela-inicio-boas-vindas">
      <h1 id="titulo-inicio" className="sr-only">Início</h1>
      <div className="tela-inicio-marca">
        <AssinaturaErp variante="A" fundo="perola" />
      </div>
      <p className="tela-inicio-mensagem">Seja bem vindo!</p>
    </section>
  );
}
