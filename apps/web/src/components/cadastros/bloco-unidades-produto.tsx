'use client';
import { AsteriscoObrigatorio } from '@macuxierp/ui';
import type { ErrosFormulario, ValoresFormulario } from '@/lib/descritor/tipos';
import './cadastros.css';

export const CAMPOS_BLOCO_UNIDADES_PRODUTO: ReadonlySet<string> = new Set([
  'unidade_comercial',
  'ean',
  'caixa_master_unidade',
  'caixa_master_quantidade',
  'caixa_master_ean',
]);

/**
 * Seção "Unidades de medida" do cadastro/edição de Produto (aprovado em 05/12/2026):
 * - 2 cartões lado a lado (6 + 6 cols desktop, empilhados no mobile);
 * - Unidade base (ex.: UN, BALDE, L, KG, PCT + EAN) e Caixa Master (ex.: CAIXA, FARDO, CX, FD + Qtd. + EAN opcional);
 * - Sem caixas de dica prolixas e sem presets.
 */
export function BlocoUnidadesProduto({
  valores,
  erros,
  ocupado,
  onChange,
}: {
  valores: ValoresFormulario;
  erros: ErrosFormulario;
  ocupado: boolean;
  onChange: (campo: string, valor: string) => void;
}) {
  return (
    <section className="secao-unidades-produto" aria-label="Unidades de medida">
      <h3 className="secao-unidades-titulo">Unidades de medida</h3>
      <div className="grade-unidades-produto">
        <div className="cartao-unidade">
          <h4 className="cartao-unidade-cab">Unidade base</h4>
          <div className="cartao-unidade-campos">
            <label className="campo campo-col-4" htmlFor="campo-unidade_comercial">
              <span>Unidade base<AsteriscoObrigatorio /></span>
              <input
                id="campo-unidade_comercial"
                type="text"
                maxLength={10}
                required
                aria-required="true"
                placeholder="UN, BALDE, L, KG, PCT"
                value={valores.unidade_comercial ?? ''}
                disabled={ocupado}
                onChange={(e) => onChange('unidade_comercial', e.target.value.toUpperCase())}
                aria-invalid={erros.unidade_comercial ? true : undefined}
                aria-describedby={erros.unidade_comercial ? 'campo-unidade_comercial-erro' : undefined}
              />
              {erros.unidade_comercial && (
                <span id="campo-unidade_comercial-erro" className="erro-campo">
                  {erros.unidade_comercial}
                </span>
              )}
            </label>
            <label className="campo campo-col-8" htmlFor="campo-ean">
              <span>EAN/GTIN (Unidade base)</span>
              <input
                id="campo-ean"
                type="text"
                maxLength={14}
                placeholder="789... ou SEM GTIN"
                value={valores.ean ?? ''}
                disabled={ocupado}
                onChange={(e) => onChange('ean', e.target.value)}
                aria-invalid={erros.ean ? true : undefined}
                aria-describedby={erros.ean ? 'campo-ean-erro' : undefined}
              />
              {erros.ean && (
                <span id="campo-ean-erro" className="erro-campo">
                  {erros.ean}
                </span>
              )}
            </label>
          </div>
        </div>

        <div className="cartao-unidade">
          <h4 className="cartao-unidade-cab">Caixa Master</h4>
          <div className="cartao-unidade-campos">
            <label className="campo campo-col-4" htmlFor="campo-caixa_master_unidade">
              <span>Unidade</span>
              <input
                id="campo-caixa_master_unidade"
                type="text"
                maxLength={10}
                placeholder="CX, CAIXA, FD, FARDO"
                value={valores.caixa_master_unidade ?? ''}
                disabled={ocupado}
                onChange={(e) => onChange('caixa_master_unidade', e.target.value.toUpperCase())}
                aria-invalid={erros.caixa_master_unidade ? true : undefined}
                aria-describedby={erros.caixa_master_unidade ? 'campo-caixa_master_unidade-erro' : undefined}
              />
              {erros.caixa_master_unidade && (
                <span id="campo-caixa_master_unidade-erro" className="erro-campo">
                  {erros.caixa_master_unidade}
                </span>
              )}
            </label>
            <label className="campo campo-col-4" htmlFor="campo-caixa_master_quantidade">
              <span>Qtd. por Caixa Master</span>
              <input
                id="campo-caixa_master_quantidade"
                type="text"
                inputMode="decimal"
                placeholder="12"
                value={valores.caixa_master_quantidade ?? ''}
                disabled={ocupado}
                onChange={(e) => onChange('caixa_master_quantidade', e.target.value)}
                aria-invalid={erros.caixa_master_quantidade ? true : undefined}
                aria-describedby={erros.caixa_master_quantidade ? 'campo-caixa_master_quantidade-erro' : undefined}
              />
              {erros.caixa_master_quantidade && (
                <span id="campo-caixa_master_quantidade-erro" className="erro-campo">
                  {erros.caixa_master_quantidade}
                </span>
              )}
            </label>
            <label className="campo campo-col-4" htmlFor="campo-caixa_master_ean">
              <span>EAN da Caixa Master</span>
              <input
                id="campo-caixa_master_ean"
                type="text"
                maxLength={14}
                placeholder="Opcional"
                value={valores.caixa_master_ean ?? ''}
                disabled={ocupado}
                onChange={(e) => onChange('caixa_master_ean', e.target.value)}
                aria-invalid={erros.caixa_master_ean ? true : undefined}
                aria-describedby={erros.caixa_master_ean ? 'campo-caixa_master_ean-erro' : undefined}
              />
              {erros.caixa_master_ean && (
                <span id="campo-caixa_master_ean-erro" className="erro-campo">
                  {erros.caixa_master_ean}
                </span>
              )}
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
