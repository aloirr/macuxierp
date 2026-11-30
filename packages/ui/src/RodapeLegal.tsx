import { linkExterno } from './Sino.js';

export interface RodapeLegalProps {
  urlTermos: string;
  urlPrivacidade: string;
  /** Ano de exibição (o shell calcula no fuso do tenant; fora da sessão, Manaus). */
  ano: number;
  /** Nome do produto, ex.: "Macuxi ERP". */
  produto: string;
  /** Versão do build, sem o "v" (ex.: "0.3.38"). */
  versao: string;
}

const ligacao = (url: string) => (linkExterno(url) ? { target: '_blank', rel: 'noopener' } : {});

/**
 * Rodapé legal (RN-CORE-51): "Termos de uso · Política de privacidade · © <ano> Macuxi · <produto> v<versão>".
 * Renderiza `<footer role="contentinfo">`: o shell usa UM só por página (não envolva em outro `<footer>` nem `role="contentinfo"`).
 * No celular (≤ 640 px) vira 2 linhas e os links ganham alvo de 44 px (`botoes.css`).
 */
export function RodapeLegal({ urlTermos, urlPrivacidade, ano, produto, versao }: RodapeLegalProps) {
  const sep = (
    <span className="mx-rodape-sep" aria-hidden="true">
      {' · '}
    </span>
  );
  return (
    <footer role="contentinfo" className="mx-rodape">
      <span className="mx-rodape-links">
        <a className="mx-rodape-link" href={urlTermos} {...ligacao(urlTermos)}>
          Termos de uso
        </a>
        <span className="mx-rodape-sep mx-rodape-sep-link" aria-hidden="true">
          {' · '}
        </span>
        <a className="mx-rodape-link" href={urlPrivacidade} {...ligacao(urlPrivacidade)}>
          Política de privacidade
        </a>
      </span>
      <span className="mx-rodape-sep mx-rodape-sep-grupo" aria-hidden="true">
        {' · '}
      </span>
      <span className="mx-rodape-info">
        <span>© {ano} Macuxi</span>
        {sep}
        <span>
          {produto} v{versao}
        </span>
      </span>
    </footer>
  );
}
