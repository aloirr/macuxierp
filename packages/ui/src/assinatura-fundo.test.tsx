import { createHash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AssinaturaErp,
  SHA256_ASSINATURA_A_POSITIVO,
  assinaturaANegativoGrafite,
  assinaturaAPositivo,
  assinaturaCPositivo,
  paraDataUri,
} from './marca.js';

describe('AssinaturaErp com fundo (T-0050 E5, ressalvas da marca)', () => {
  it('A sobre grafite e C sobre pérola renderizam o ativo certo, com alt "Macuxi ERP"', () => {
    const a = renderToStaticMarkup(<AssinaturaErp fundo="grafite" />);
    expect(a).toContain(paraDataUri(assinaturaANegativoGrafite).replace(/&/g, '&amp;'));
    expect(a).toContain('alt="Macuxi ERP"');
    const c = renderToStaticMarkup(<AssinaturaErp variante="C" fundo="perola" altura={100} />);
    expect(c).toContain(paraDataUri(assinaturaCPositivo).replace(/&/g, '&amp;'));
    expect(c).toContain('height="100"');
    expect(c).toContain('alt="Macuxi ERP"');
  });
  it('A positiva sobre pérola ou branco usa o ativo aprovado, igual ao arquivo oficial', () => {
    expect(createHash('sha256').update(assinaturaAPositivo + '\n').digest('hex')).toBe(SHA256_ASSINATURA_A_POSITIVO);
    for (const fundo of ['perola', 'branco'] as const) {
      const a = renderToStaticMarkup(<AssinaturaErp fundo={fundo} altura={28} />);
      expect(a).toContain(paraDataUri(assinaturaAPositivo).replace(/&/g, '&amp;'));
      expect(a).toContain('height="28"');
    }
  });
  it('sem fundo nada muda; fundo azul-noite explícito é o mesmo', () => {
    expect(renderToStaticMarkup(<AssinaturaErp />)).toBe(renderToStaticMarkup(<AssinaturaErp fundo="azul-noite" />));
    expect(renderToStaticMarkup(<AssinaturaErp variante="C" />)).toBe(renderToStaticMarkup(<AssinaturaErp variante="C" fundo="azul-noite" />));
  });
  it('combinação inválida é erro de tipo', () => {
    // @ts-expect-error C não existe sobre branco
    void (<AssinaturaErp variante="C" fundo="branco" />);
    // @ts-expect-error C não existe sobre grafite
    void (<AssinaturaErp variante="C" fundo="grafite" />);
  });
});
