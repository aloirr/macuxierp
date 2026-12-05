import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/perfil',
}));

vi.mock('@/lib/acoes-cliente', () => ({
  salvarFotoPerfilBkoAcao: vi.fn(),
  salvarFotoPerfilPlataformaAcao: vi.fn(),
}));

import { MenuUsuario } from './menu-usuario';
import { TelaMeuPerfil } from './tela-meu-perfil';

const FOTO_EXEMPLO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('T-0171: TelaMeuPerfil e foto no MenuUsuario', () => {
  it('renderiza dados cadastrais sem redundâncias, e-mail folgado e tabela Filiais vinculadas', () => {
    const html = renderToStaticMarkup(
      <TelaMeuPerfil
        modo="bko"
        nome="Ana Souza"
        email="ana.souza.diretoria@empresa-exemplo.com.br"
        perfil="Administrador"
        empresa="Empresa de Demonstração Ltda"
        ultimoAcesso="2026-12-04T20:00:00.000Z"
        fuso="America/Manaus"
        filiais={[
          { id: 'f1', codigo: '001', nome: 'Matriz Manaus', cnpj: '11222333000181', cidade: 'Manaus', uf: 'AM', matriz: true },
          { id: 'f2', codigo: '002', nome: 'Filial Parintins', cnpj: '11444777000161', cidade: 'Parintins', uf: 'AM', matriz: false },
        ]}
        hrefSenha="/senha"
        hrefInicio="/"
      />,
    );

    expect(html).toContain('Ana Souza');
    expect(html).toContain('ana.souza.diretoria@empresa-exemplo.com.br');
    expect(html).not.toContain('E-mail de acesso');
    expect(html).toContain('Perfil de acesso');
    expect(html).toContain('Último acesso');
    expect(html).toContain('Empresa ativa');
    expect(html).toContain('Filiais vinculadas');
    expect(html).toContain('Matriz Manaus');
    expect(html).toContain('Filial Parintins');
    expect(html).toContain('Manaus / AM');
    expect(html).toContain('Alterar foto');
    expect(html).toContain('Alterar senha');
    expect(html).not.toContain('Voltar ao início');
    expect(html).not.toContain('selo-ativo');
    expect(html).not.toContain('Remover foto');
    expect(html).not.toContain('Conta ativa');
    expect(html).toContain('>AS<');
  });

  it('mostra a foto e o botão Remover foto quando fotoDataUrl está preenchida', () => {
    const html = renderToStaticMarkup(
      <TelaMeuPerfil
        modo="plataforma"
        nome="Carlos Lima"
        email="carlos@macuxi.invalid"
        perfil="Plataforma"
        fotoDataUrl={FOTO_EXEMPLO}
        hrefSenha="/plataforma/senha"
        hrefInicio="/plataforma"
      />,
    );

    expect(html).toContain(`src="${FOTO_EXEMPLO}"`);
    expect(html).toContain('Remover foto');
    expect(html).not.toContain('Filiais vinculadas');
  });

  it('MenuUsuario exibe a imagem quando fotoDataUrl está presente', () => {
    const html = renderToStaticMarkup(
      <MenuUsuario
        nome="Ana Souza"
        detalhe="Administrador"
        fotoDataUrl={FOTO_EXEMPLO}
        hrefPerfil="/perfil"
        hrefSenha="/senha"
        sair={() => undefined}
      />,
    );

    expect(html).toContain(`src="${FOTO_EXEMPLO}"`);
    expect(html).toContain('class="avatar-foto"');
  });
});
