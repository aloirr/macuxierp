import { PERMISSOES } from '@macuxierp/platform-sdk';
import { describe, expect, it } from 'vitest';
import { rotuloDaAcao, ROTULO_ACAO } from './textos-permissoes';

describe('rótulos das permissões (código → nome)', () => {
  it('RN-CORE-09: toda ação da matriz tem nome em português e nenhum nome mostra o código cru', () => {
    for (const acao of Object.keys(PERMISSOES)) {
      const nome = ROTULO_ACAO[acao as keyof typeof PERMISSOES];
      expect(nome, acao).toBeTruthy();
      expect(nome, acao).not.toMatch(/^[a-z-]+\.[a-z_.-]+$/);
    }
  });
  it('RN-CORE-09: as ações de parâmetros por seção (ADR 0026) têm rótulo próprio, também antes de entrarem na matriz do SDK', () => {
    expect(ROTULO_ACAO['cadastros.parametro.gerir']).toBe('Gerir parâmetros de cadastros');
    expect(ROTULO_ACAO['pedido.parametro.gerir']).toBe('Gerir parâmetros do pedido');
    expect(ROTULO_ACAO['faturamento.parametro.gerir']).toBe('Gerir parâmetros do faturamento');
    expect(ROTULO_ACAO['integracao-fdv.parametro.gerir']).toBe('Gerir parâmetros da integração');
    expect(rotuloDaAcao('pedido.parametro.gerir')).toBe('Gerir parâmetros do pedido');
  });
  it('RN-CORE-09: cadastros.carga.executar aparece como "Executar carga de dados"; ação desconhecida sai como veio', () => {
    expect(rotuloDaAcao('cadastros.carga.executar')).toBe('Executar carga de dados');
    expect(rotuloDaAcao('x.nova.acao')).toBe('x.nova.acao');
  });
});
