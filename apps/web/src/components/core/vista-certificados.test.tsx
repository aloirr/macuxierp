import type { CertificadoResumo } from '@macuxierp/core/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { VistaCertificados } from './vista-certificados';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/lib/acoes-cliente', () => ({
  enviarCertificadoBkoAcao: vi.fn(),
}));

const FILIAIS = [{ id: '11111111-1111-4111-8111-111111111111', nome: 'Matriz Manaus' }];

const CERT_TESTE: CertificadoResumo = {
  id: '22222222-2222-4222-8222-222222222222',
  filial_id: FILIAIS[0]!.id,
  titular: 'CN=MACUXI TESTE LTDA:11222333000181',
  cnpj: '11222333000181',
  valido_de: '2026-01-01T00:00:00.000Z',
  valido_ate: '2026-12-20T00:00:00.000Z',
  impressao_digital: 'a'.repeat(64),
  dias_para_vencer: 14,
  alerta_vencimento: true,
  ativo: true,
  origem: 'teste',
};

describe('T-0082: VistaCertificados (/core/empresa/certificado)', () => {
  it('renderiza tabela com selo de certificado de teste, alerta de vencimento, formulário 12 colunas e barra única no rodapé', () => {
    const html = renderToStaticMarkup(
      <VistaCertificados
        certificadosIniciais={[CERT_TESTE]}
        filiais={FILIAIS}
        fuso="America/Manaus"
        podeEnviar={true}
      />,
    );
    expect(html).toContain('Matriz Manaus');
    expect(html).toContain('11.222.333/0001-81');
    expect(html).toContain('Certificado de teste');
    expect(html).toContain('vence em 14 dias');
    expect(html).toContain('Enviar certificado');
    expect(html).toContain('rodape-pagina rodape-acoes-fim');
    expect(html).toContain('ICP-Brasil');
  });

  it('oculta formulário de envio quando podeEnviar é falso e mostra estado vazio sem certificados', () => {
    const html = renderToStaticMarkup(
      <VistaCertificados
        certificadosIniciais={[]}
        filiais={FILIAIS}
        fuso="America/Manaus"
        podeEnviar={false}
      />,
    );
    expect(html).toContain('Nenhum certificado A1 cadastrado');
    expect(html).not.toContain('Enviar novo certificado A1');
  });
});
