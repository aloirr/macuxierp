import type { ReactNode } from 'react';
import { linkExterno } from './linkExterno.js';

export interface RodapeLegalProps {
  /** Opcional: sem URL (ou string vazia) o link "Termos de uso" não aparece. */
  urlTermos?: string | undefined;
  /** Opcional: sem URL (ou string vazia) o link "Política de privacidade" não aparece. */
  urlPrivacidade?: string | undefined;
  /** Ano de exibição (o shell calcula no fuso do tenant; fora da sessão, Manaus). */
  ano: number;
  /** Nome do produto, ex.: "Macuxi ERP". */
  produto: string;
  /** Versão do build, sem o "v" (ex.: "0.3.38"). Sem versão (ou vazia), mostra só o produto. */
  versao?: string | undefined;
}

const ligacao = (url: string) => (linkExterno(url) ? { target: '_blank', rel: 'noopener' } : {});

/**
 * Rodapé legal (RN-CORE-51): "Termos de uso · Política de privacidade · © <ano> · <produto> v<versão>" quando o
 * `produto` já traz "Macuxi" (ex.: "Macuxi ERP"), ou "© <ano> Macuxi · <produto>" caso contrário.
 * Renderiza `<footer role="contentinfo">`: o shell usa UM só por página (não envolva em outro `<footer>` nem `role="contentinfo"`).
 * No celular (≤ 640 px) vira 2 linhas e os links ganham alvo de 44 px (`botoes.css`).
 */
export function RodapeLegal({ urlTermos, urlPrivacidade, ano, produto, versao }: RodapeLegalProps) {
  const termos = urlTermos?.trim();
  const privacidade = urlPrivacidade?.trim();
  const sep = (
    <span className="mx-rodape-sep" aria-hidden="true">
      {' · '}
    </span>
  );
  const links: ReactNode[] = [];
  if (termos) {
    links.push(
      <a key="termos" className="mx-rodape-link" href={termos} {...ligacao(termos)}>
        Termos de uso
      </a>,
    );
  }
  if (privacidade) {
    if (links.length > 0) {
      links.push(
        <span key="sep" className="mx-rodape-sep mx-rodape-sep-link" aria-hidden="true">
          {' · '}
        </span>,
      );
    }
    links.push(
      <a key="privacidade" className="mx-rodape-link" href={privacidade} {...ligacao(privacidade)}>
        Política de privacidade
      </a>,
    );
  }
  const contemMacuxi = produto.toLowerCase().includes('macuxi');
  const marcaAno = contemMacuxi ? `© ${ano}` : `© ${ano} Macuxi`;
  const versaoLimpa = versao?.trim().replace(/^v/i, '');
  return (
    <footer role="contentinfo" className="mx-rodape">
      {links.length > 0 && (
        <>
          <span className="mx-rodape-links">{links}</span>
          <span className="mx-rodape-sep mx-rodape-sep-grupo" aria-hidden="true">
            {' · '}
          </span>
        </>
      )}
      <span className="mx-rodape-info">
        <span>{marcaAno}</span>
        {sep}
        <span>
          {versaoLimpa ? `${produto} v${versaoLimpa}` : produto}
        </span>
      </span>
    </footer>
  );
}
