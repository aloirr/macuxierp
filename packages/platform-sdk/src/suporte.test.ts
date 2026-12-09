import { describe, expect, it } from 'vitest';
import {
  EMAIL_SUPORTE_TECNICO,
  SuporteChamadoEntrada,
  URL_BIBLIOTECA_OFICIAL,
  montarEmailSuporteTecnico,
} from './suporte';

describe('Suporte Técnico e atalho da Biblioteca (T-0239)', () => {
  it('mantém constantes oficiais em Paridade 1:1 com o Macuxi FDV', () => {
    expect(URL_BIBLIOTECA_OFICIAL).toBe('https://biblioteca.macuxifdv.com.br');
    expect(EMAIL_SUPORTE_TECNICO).toBe('suporte@macuxifdv.com.br');
  });

  it('valida entrada do formulário e monta e-mail interno para suporte@macuxifdv.com.br', () => {
    const entrada = SuporteChamadoEntrada.parse({
      sistema: 'ERP',
      categoria: 'Fiscal e notas',
      urgencia: 'alta',
      assunto: 'Erro ao autorizar NF-e',
      descricao: 'Ao emitir a NF-e do pedido 1042 apareceu rejeição de CFOP.',
      usuario_nome: 'Ana Souza',
      usuario_email: 'ana@thathyany.macuxifdv.com.br',
      empresa_nome: 'Thathyany Distribuidora',
      perfil: 'administrador',
    });
    const mail = montarEmailSuporteTecnico({
      protocolo: 'SUP-20261209-1234AB',
      usuario_nome: entrada.usuario_nome ?? '',
      usuario_email: entrada.usuario_email ?? '',
      empresa_nome: entrada.empresa_nome ?? '',
      perfil: entrada.perfil ?? '',
      sistema: entrada.sistema,
      categoria: entrada.categoria,
      urgencia: entrada.urgencia,
      assunto: entrada.assunto,
      descricao: entrada.descricao,
    });
    expect(mail.para).toBe('suporte@macuxifdv.com.br');
    expect(mail.assunto).toContain('SUP-20261209-1234AB');
    expect(mail.texto).toContain('ana@thathyany.macuxifdv.com.br');
    expect(mail.texto).toContain('Thathyany Distribuidora');
    expect(mail.html).toContain('Ana Souza');
  });
});
