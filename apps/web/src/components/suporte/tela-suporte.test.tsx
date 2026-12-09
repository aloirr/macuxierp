import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TelaSuporte } from './tela-suporte';

vi.mock('@/app/(shell)/suporte/acoes', () => ({
  enviarChamadoSuporteAcao: vi.fn(),
}));

describe('T-0239: TelaSuporte (MENOS É MAIS + dados pré-preenchidos + rodapé único)', () => {
  it('renderiza dados cadastrais pré-preenchidos, grade 12 col, rodapé único e destino suporte@macuxifdv.com.br sem marcas de terceiros', () => {
    const html = renderToStaticMarkup(
      <TelaSuporte
        usuarioNome="Maria Operadora"
        usuarioEmail="maria@thathyany.macuxifdv.com.br"
        empresaNome="Thathyany Distribuidora"
        perfil="Administrador"
      />,
    );

    expect(html).toContain('Maria Operadora');
    expect(html).toContain('maria@thathyany.macuxifdv.com.br');
    expect(html).toContain('Thathyany Distribuidora');
    expect(html).toContain('Administrador');
    expect(html).toContain('suporte@macuxifdv.com.br');
    expect(html).toContain('>Solicitante<');
    expect(html).not.toContain('preenchido automaticamente');
    expect(html).toContain('suporte-grade-solicitante');
    expect(html).not.toContain('aviso-erro');
    expect(html).toContain('campo-col-4');
    expect(html).toContain('campo-col-12');
    expect(html).toContain('rodape-pagina');
    expect(html).toContain('Enviar chamado');
    expect(html).not.toContain('Código da empresa');
    expect(html).not.toMatch(/Resend|Cloudflare|Lightsail|GitHub|AWS/i);
  });
});
