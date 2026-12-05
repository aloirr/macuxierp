import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FichaReceitaPlanaMascarada } from '@macuxierp/core/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { estadoDaFicha, origemDaConsulta, textoCnae } from '@/lib/config/ficha';
import { FichaReceita } from './ficha-receita';

const ID = '11111111-1111-4111-8111-111111111111';
const ficha = FichaReceitaPlanaMascarada.parse({
  razao_social: 'Comércio Fictício Ltda', nome_fantasia: 'Ficticia', ie: '123456789', logradouro: 'Rua A', numero: '10', complemento: null, bairro: 'Centro', cep: '69000000', municipio_ibge: '1302603', uf: 'AM',
  email_mascarado: 'ma****@exemplo.com.br', telefone_mascarado: '(92) ****-1234', cnae_principal: '4711302', regime_receita: 'simples', situacao_cadastral: 'Ativa', situacao_cadastral_data: '2020-01-31',
  data_abertura: '2020-01-31', natureza_juridica: 'Sociedade Empresária Limitada', porte: 'Demais', cnae_secundarios: ['4712100', '4781400'], receita_fonte: 'fonte-ficticia', receita_consultada_em: '2026-11-24T16:00:00.000Z',
});
const toda = Object.fromEntries(Object.keys(ficha).map((k) => [k, null])) as unknown as typeof ficha;
const render = (f: typeof ficha | null = ficha, editavel = true, razao: string | null = 'Razão da Empresa Fictícia') =>
  renderToStaticMarkup(<FichaReceita empresaId={ID} ficha={f} razaoEmpresa={razao} fuso="America/Manaus" editavel={editavel} />);
const valorDe = (h: string, campo: string) => new RegExp(`name="${campo}"[^>]*value="([^"]*)"|value="([^"]*)"[^>]*name="${campo}"`).exec(h)?.slice(1).find((v) => v !== undefined);

describe('Ficha da Receita editável na aba Empresa (RN-CORE-16, v0.3.24)', () => {
  it('formulário em 5 cartões na grade de 12, com os valores salvos nos campos; "Salvar" começa desligado (nada mudou)', () => {
    const h = render();
    for (const t of ['Identificação', 'Endereço', 'Atividades (CNAE)', 'Contato', 'Na Receita']) expect(h).toContain(`>${t}</h3>`);
    expect(h.match(/<fieldset/g)).toHaveLength(5);
    expect(valorDe(h, 'razao_social')).toBe('Comércio Fictício Ltda');
    expect(valorDe(h, 'ie')).toBe('123456789');
    expect(valorDe(h, 'cep')).toBe('69000000');
    expect(valorDe(h, 'data_abertura')).toBe('31/01/2020'); // dd/mm/aaaa sem depender do idioma do navegador
    expect(h).not.toContain('type="date"');
    expect(h.indexOf('id="rotulo-cnpj"')).toBe(-1); // sem o nó do CNPJ (vem do painel)
    expect([...h.matchAll(/<h3 id="h-ficha-([a-z]+)"/g)].map((m) => m[1])).toEqual(['identificacao', 'endereco', 'atividades', 'contato', 'situacao']);
    expect(h).toContain('<div class="formulario">'); // a grade de 12 da regra 11
    expect(h.match(/class="formulario cartao-ficha cartao-12"/g)).toHaveLength(3);
    expect(h).toContain('class="formulario cartao-ficha cartao-5"');
    expect(h).toContain('class="formulario cartao-ficha cartao-4"');
    expect(h).not.toMatch(/grade-cartoes|cartao-campos|cartao-largo|campo-ficha/);
    expect(h).toContain('<div class="campo campo-medio"><label for="ficha-ie"'); // IE + Isento em 4 colunas na linha 2 de Identificação
    expect(h).toContain('class="campo-ie-linha"');
    expect(h).toContain('id="ficha-ie-isento"');
    expect(h).toMatch(/<option value="DEMAIS" selected="">Demais \(Médio \/ Grande porte\)<\/option>/);
    expect(h).toMatch(/<option value="simples" selected="">Simples Nacional<\/option>/);
    expect(h).toContain('4712-1/00\n4781-4/00</textarea>');
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Salvar<\/button>/);
    expect(h).not.toContain('>Descartar<');
    expect(h).toContain('Consultada em 24/11/2026 12:00');
  });
  it('grade de 12 colunas: Identificação fecha 2 linhas (5+4+3 e 4+4+4); Endereço fecha 12; Na Receita fecha 12 (3+2+2+5) sem porte duplicado', () => {
    const h = render();
    const classe = (c: string) => new RegExp(`<div class="campo([^"]*)"><label for="ficha-${c}"`).exec(h)?.[1] ?? null;
    expect(classe('razao_social')).toBe(' campo-col-5');
    expect(classe('nome_fantasia')).toBe(' campo-col-4');
    expect(classe('ie')).toBe(' campo-medio');
    expect(classe('porte')).toBe(' campo-medio veio-da-receita');
    expect(classe('regime_receita')).toBe(' campo-medio');
    expect(classe('logradouro')).toBe(' campo-8');
    expect(classe('complemento')).toBe('');
    for (const c of ['cep', 'numero', 'bairro', 'municipio_ibge', 'uf', 'situacao_cadastral_data', 'data_abertura']) expect(classe(c)).toBe(' campo-curto');
    expect(classe('situacao_cadastral')).toBe(' campo-col-3');
    expect(classe('natureza_juridica')).toBe(' campo-col-5');
    // Porte e Regime ficam em Identificação (antes de Endereço), sem duplicação em Na Receita
    expect(h.indexOf('ficha-ie')).toBeLessThan(h.indexOf('ficha-porte'));
    expect(h.indexOf('ficha-porte')).toBeLessThan(h.indexOf('ficha-regime_receita'));
    expect(h.indexOf('ficha-regime_receita')).toBeLessThan(h.indexOf('h-ficha-endereco'));
    const blocoNaReceita = h.slice(h.indexOf('h-ficha-situacao'));
    expect(blocoNaReceita).not.toContain('ficha-porte');
    expect(blocoNaReceita).not.toContain('ficha-regime_receita');
  });
  it('IE com checkbox Isento e Tipo de empresa (Porte) com badge Veio da Receita apenas quando a Receita trouxe porte', () => {
    const comPorte = render();
    expect(comPorte).toContain('<span class="marca-receita">Veio da Receita</span>');
    expect(comPorte).not.toMatch(/id="ficha-ie-isento"[^>]*checked=""/);

    const semPorte = render({ ...ficha, porte: null, regime_receita: 'simples' });
    expect(semPorte).not.toContain('Veio da Receita');
    expect(semPorte).toMatch(/<option value="" selected="">Selecione\.\.\.<\/option>/);

    const isenta = render({ ...ficha, ie: 'ISENTO' });
    expect(isenta).toMatch(/id="ficha-ie-isento"[^>]*checked=""/);
    expect(isenta).toMatch(/id="ficha-ie"[^>]*disabled=""/);
  });
  it('RD-2373: sem o placeholder "Vazio mantém o salvo" e sem as dicas de quantidade; a data mostra o formato no placeholder', () => {
    const h = render();
    expect(h).not.toContain('Vazio mantém o salvo');
    expect(h).not.toMatch(/[78] números\./);
    expect(h).not.toContain('<span class="dica-campo">dd/mm/aaaa</span>');
    expect(h).toMatch(/name="data_abertura"[^>]*placeholder="dd\/mm\/aaaa"|placeholder="dd\/mm\/aaaa"[^>]*name="data_abertura"/);
    expect(h).toContain('>Na Receita</h3>');
    expect(h).not.toContain('Situação na Receita');
  });
  it('rótulo de campo com classe própria (destaque, R-20261127-110345) e ligado ao campo pelo id', () => {
    const h = render();
    expect(h).toContain('<label for="ficha-razao_social" class="rotulo-campo">Razão social</label>');
    expect(h).toContain('id="ficha-razao_social"');
  });
  it('36 A: um retorno por ação: o da prévia da Receita antes dos campos; o do "Salvar", depois da barra de botões (sem o rodapé da página, a barra fica no rodapé do cartão)', () => {
    const h = render();
    const retornos = [...h.matchAll(/data-resultado-acao/g)].map((m) => m.index);
    expect(retornos).toHaveLength(2);
    const atualizar = h.indexOf('>Atualizar</button>');
    const salvar = h.indexOf('>Salvar</button>');
    expect(atualizar).toBeGreaterThan(h.lastIndexOf('</fieldset>'));
    expect(retornos[0]).toBeLessThan(h.indexOf('<fieldset'));
    expect(salvar).toBeGreaterThan(h.lastIndexOf('</fieldset>'));
    expect(retornos[1]).toBeGreaterThan(salvar);
    expect(h).not.toMatch(/class="erro"/);
  });
  it('e-mail e telefone: o campo começa vazio (vazio mantém) e o salvo aparece mascarado, com um Mostrar por campo', () => {
    const h = render();
    expect(valorDe(h, 'email')).toBe('');
    expect(valorDe(h, 'telefone')).toBe('');
    expect(h).toContain('ma****@exemplo.com.br');
    expect(h).toContain('(92) ****-1234');
    expect(h.match(/>Mostrar</g)).toHaveLength(2);
    expect(h).not.toContain('Revelar');
    expect(render({ ...ficha, email_mascarado: null, telefone_mascarado: null })).not.toContain('Mostrar');
  });
  it('a razão social vem da ficha; sem ela, a da empresa', () => {
    expect(valorDe(render({ ...ficha, razao_social: undefined }), 'razao_social')).toBe('Razão da Empresa Fictícia');
  });
  it('sem consulta: o estado vazio no cabeçalho e o formulário vazio, para preencher; empresa encerrada desliga tudo', () => {
    const h = render(null);
    expect(h).toContain('Ainda não consultada.');
    expect(valorDe(h, 'logradouro')).toBe('');
    expect(h).not.toContain('value="—"');
    expect(h).not.toContain('>—<');
    const enc = render(ficha, false);
    expect(enc).toMatch(/<button[^>]*disabled=""[^>]*>Atualizar</);
    expect(enc).toMatch(/name="razao_social"[^>]*disabled=""|disabled=""[^>]*name="razao_social"/);
  });
  it('CNAE: a descrição oficial aparece sob o campo enquanto o código é o salvo; sem descrição, só a dica', () => {
    const h = render({ ...ficha, cnae_principal_descricao: 'COMÉRCIO VAREJISTA', cnae_secundarios_descritos: [{ codigo: '4712100', descricao: 'MINIMERCADOS' }, { codigo: '4781400', descricao: null }] });
    expect(h).toContain('COMÉRCIO VAREJISTA</span>'); // RD-2425: o código só no campo, formatado
    expect(valorDe(h, 'cnae_principal')).toBe('4711-3/02');
    expect(h).toContain('<li>4712-1/00 · MINIMERCADOS</li>');
    expect(h).not.toContain('<li>4781-4/00</li>'); // sem descrição: o código já está no campo, formatado (T-0134)
    expect(h).not.toContain('>4712100'); // o código cru não aparece
    expect(textoCnae('123', 'X')).toBe('123 · X');
  });
  it('três estados da ficha e a consulta no fuso da empresa', () => {
    const consultada = { ...toda, receita_fonte: 'x', receita_consultada_em: '2026-11-24T16:00:00.000Z', cnae_secundarios: [], cnae_secundarios_descritos: [] };
    expect(estadoDaFicha(null)).toBe('nunca');
    expect(estadoDaFicha({ ...ficha, receita_consultada_em: null })).toBe('nunca');
    expect(estadoDaFicha(consultada)).toBe('sem_dados');
    expect(estadoDaFicha({ ...consultada, municipio_nome: 'Manaus' })).toBe('com_dados');
    expect(estadoDaFicha(ficha)).toBe('com_dados');
    expect(origemDaConsulta(ficha, 'America/Manaus')).toContain('12:00');
    expect(origemDaConsulta({ ...ficha, receita_consultada_em: null }, 'America/Manaus')).toBeNull();
  });
  it('o componente não grava valor em armazenamento nem em log', () => {
    for (const arq of [join(__dirname, 'ficha-receita.tsx'), join(__dirname, '../../../../../components/revelar-mascarado.tsx')]) {
      expect(readFileSync(arq, 'utf8')).not.toMatch(/localStorage|sessionStorage|console\.|document\.cookie/);
    }
  });
  it('botão Buscar CEP fica ao lado do campo cep: habilitado com 8 dígitos e desabilitado sem 8 dígitos ou quando encerrada', () => {
    const h = render();
    expect(h).toContain('class="campo-cep-linha"');
    expect(h).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep">Buscar CEP<\/button>/);
    const incompleto = render({ ...ficha, cep: '6900' });
    expect(incompleto).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep" disabled="">Buscar CEP<\/button>/);
    const encerrada = render(ficha, false);
    expect(encerrada).toMatch(/<button type="button" class="mx-botao-secundario botao-buscar-cep" disabled="">Buscar CEP<\/button>/);
  });
});

