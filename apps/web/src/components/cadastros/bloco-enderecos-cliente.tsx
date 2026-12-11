'use client';
import { AsteriscoObrigatorio } from '@macuxierp/ui';
import { useEffect, useState } from 'react';
import { ler } from '@/lib/acoes-cliente';
import { buscarCepNoCliente, cepCompleto, textoSucessoCep } from '@/lib/cep';
import type { ErrosFormulario, ValoresFormulario } from '@/lib/descritor/tipos';
import './cadastros.css';

interface UfIbge {
  readonly codigo_uf: string;
  readonly uf: string;
  readonly nome: string;
}

interface MunicipioIbge {
  readonly codigo: string;
  readonly nome: string;
  readonly uf: string;
}

interface BairroIbge {
  readonly codigo_ibge: string;
  readonly nome: string;
}

export const CAMPOS_BLOCO_ENDERECO_PRINCIPAL: ReadonlySet<string> = new Set([
  'end_cep',
  'end_logradouro',
  'end_numero',
  'end_complemento',
  'end_bairro',
  'end_uf',
  'end_codigo_uf',
  'end_municipio_ibge',
  'end_latitude',
  'end_longitude',
]);

const UFS_FALLBACK: readonly UfIbge[] = [
  { codigo_uf: '12', uf: 'AC', nome: 'Acre' },
  { codigo_uf: '27', uf: 'AL', nome: 'Alagoas' },
  { codigo_uf: '13', uf: 'AM', nome: 'Amazonas' },
  { codigo_uf: '16', uf: 'AP', nome: 'Amapá' },
  { codigo_uf: '29', uf: 'BA', nome: 'Bahia' },
  { codigo_uf: '23', uf: 'CE', nome: 'Ceará' },
  { codigo_uf: '53', uf: 'DF', nome: 'Distrito Federal' },
  { codigo_uf: '32', uf: 'ES', nome: 'Espírito Santo' },
  { codigo_uf: '52', uf: 'GO', nome: 'Goiás' },
  { codigo_uf: '21', uf: 'MA', nome: 'Maranhão' },
  { codigo_uf: '31', uf: 'MG', nome: 'Minas Gerais' },
  { codigo_uf: '50', uf: 'MS', nome: 'Mato Grosso do Sul' },
  { codigo_uf: '51', uf: 'MT', nome: 'Mato Grosso' },
  { codigo_uf: '15', uf: 'PA', nome: 'Pará' },
  { codigo_uf: '25', uf: 'PB', nome: 'Paraíba' },
  { codigo_uf: '26', uf: 'PE', nome: 'Pernambuco' },
  { codigo_uf: '22', uf: 'PI', nome: 'Piauí' },
  { codigo_uf: '41', uf: 'PR', nome: 'Paraná' },
  { codigo_uf: '33', uf: 'RJ', nome: 'Rio de Janeiro' },
  { codigo_uf: '24', uf: 'RN', nome: 'Rio Grande do Norte' },
  { codigo_uf: '11', uf: 'RO', nome: 'Rondônia' },
  { codigo_uf: '14', uf: 'RR', nome: 'Roraima' },
  { codigo_uf: '43', uf: 'RS', nome: 'Rio Grande do Sul' },
  { codigo_uf: '42', uf: 'SC', nome: 'Santa Catarina' },
  { codigo_uf: '28', uf: 'SE', nome: 'Sergipe' },
  { codigo_uf: '35', uf: 'SP', nome: 'São Paulo' },
  { codigo_uf: '17', uf: 'TO', nome: 'Tocantins' },
];

type PrefixoEndereco = 'end' | 'end_cob' | 'end_ent';

interface DefinicaoBloco {
  readonly prefixo: PrefixoEndereco;
  readonly titulo: string;
  readonly obrigatorio: boolean;
}

const BLOCOS: readonly DefinicaoBloco[] = [
  { prefixo: 'end', titulo: 'Endereço Principal (Receita Federal)', obrigatorio: true },
  { prefixo: 'end_cob', titulo: 'Endereço de Cobrança', obrigatorio: false },
  { prefixo: 'end_ent', titulo: 'Endereço de Entrega', obrigatorio: false },
];

const SUFIXOS_COPIA = ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'uf', 'codigo_uf', 'municipio_ibge'] as const;

function BlocoEnderecoIbge({
  bloco,
  ufs,
  valores,
  erros,
  ocupado,
  onPatch,
}: {
  bloco: DefinicaoBloco;
  ufs: readonly UfIbge[];
  valores: ValoresFormulario;
  erros: ErrosFormulario;
  ocupado: boolean;
  onPatch: (patch: Record<string, string>) => void;
}) {
  const p = bloco.prefixo;
  const k = (sufixo: string) => `${p}_${sufixo}`;
  const mesmoKey = `${p}_mesmo_principal`;
  const mesmoPrincipal = !bloco.obrigatorio && valores[mesmoKey] === 'true';

  const uf = (valores[k('uf')] ?? '').trim().toUpperCase();
  const municipioIbge = (valores[k('municipio_ibge')] ?? '').trim();
  const bairroAtual = valores[k('bairro')] ?? '';

  const [municipios, setMunicipios] = useState<readonly MunicipioIbge[]>([]);
  const [bairros, setBairros] = useState<readonly BairroIbge[]>([]);
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [avisoCep, setAvisoCep] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);

  useEffect(() => {
    if (!uf || mesmoPrincipal) {
      setMunicipios([]);
      return;
    }
    let ativo = true;
    void ler(`/v1/cadastros/ibge/municipios?uf=${encodeURIComponent(uf)}`).then((r) => {
      if (!ativo) return;
      if (r.ok && r.dados && typeof r.dados === 'object' && Array.isArray((r.dados as { itens?: unknown[] }).itens)) {
        setMunicipios((r.dados as { itens: MunicipioIbge[] }).itens);
      } else {
        setMunicipios([]);
      }
    });
    return () => { ativo = false; };
  }, [uf, mesmoPrincipal]);

  useEffect(() => {
    if (!/^\d{7}$/.test(municipioIbge) || mesmoPrincipal) {
      setBairros([]);
      return;
    }
    let ativo = true;
    void ler(`/v1/cadastros/ibge/bairros?codigo_municipio=${encodeURIComponent(municipioIbge)}`).then((r) => {
      if (!ativo) return;
      if (r.ok && r.dados && typeof r.dados === 'object' && Array.isArray((r.dados as { itens?: unknown[] }).itens)) {
        setBairros((r.dados as { itens: BairroIbge[] }).itens);
      } else {
        setBairros([]);
      }
    });
    return () => { ativo = false; };
  }, [municipioIbge, mesmoPrincipal]);

  const ufSelecionada = ufs.find((u) => u.uf === uf);
  const codigoUf = ufSelecionada?.codigo_uf ?? (municipioIbge.length === 7 ? municipioIbge.slice(0, 2) : (valores[k('codigo_uf')] ?? ''));

  const copiarPrincipal = () => {
    const patch: Record<string, string> = { [mesmoKey]: 'false' };
    for (const s of SUFIXOS_COPIA) {
      patch[k(s)] = valores[`end_${s}`] ?? '';
    }
    onPatch(patch);
  };

  const buscarCep = async () => {
    const cep = valores[k('cep')] ?? '';
    if (ocupado || buscandoCep || !cepCompleto(cep)) return;
    setBuscandoCep(true);
    setAvisoCep(null);
    const r = await buscarCepNoCliente(cep);
    setBuscandoCep(false);
    if (!r.ok) {
      setAvisoCep({ tom: 'erro', texto: r.erro });
      return;
    }
    const ufRes = (r.endereco.uf ?? '').toUpperCase();
    const codUfRes = ufs.find((u) => u.uf === ufRes)?.codigo_uf ?? (r.endereco.municipio_ibge ? r.endereco.municipio_ibge.slice(0, 2) : '');
    onPatch({
      [k('logradouro')]: r.endereco.logradouro || (valores[k('logradouro')] ?? ''),
      [k('bairro')]: r.endereco.bairro || (valores[k('bairro')] ?? ''),
      [k('uf')]: ufRes || uf,
      [k('codigo_uf')]: codUfRes,
      [k('municipio_ibge')]: r.endereco.municipio_ibge || municipioIbge,
    });
    setAvisoCep({ tom: 'ok', texto: textoSucessoCep(r.endereco) });
  };

  const temMalhaBairro = bairros.length > 0;
  const bairroNaLista = temMalhaBairro && bairros.some((b) => b.nome.toLowerCase() === bairroAtual.trim().toLowerCase());

  return (
    <div className="bloco-endereco" data-endereco-tipo={p}>
      <div className="bloco-endereco-cab">
        <h3 className="bloco-endereco-titulo">{bloco.titulo}</h3>
        {!bloco.obrigatorio && (
          <div className="bloco-endereco-controles">
            <label className="checkbox-mesmo-principal" htmlFor={`campo-${mesmoKey}`}>
              <input
                id={`campo-${mesmoKey}`}
                type="checkbox"
                className="mx-checkbox"
                checked={mesmoPrincipal}
                disabled={ocupado}
                onChange={(e) => onPatch({ [mesmoKey]: e.target.checked ? 'true' : 'false' })}
              />
              <span>Mesmo endereço principal</span>
            </label>
            <button
              type="button"
              className="mx-botao-secundario"
              disabled={ocupado}
              onClick={copiarPrincipal}
            >
              Copiar do endereço principal
            </button>
          </div>
        )}
      </div>

      {!mesmoPrincipal && (
        <div className="bloco-endereco-grade">
          <div className="campo campo-col-3">
            <label className="rotulo-campo-cep" htmlFor={`campo-${k('cep')}`}>
              CEP{bloco.obrigatorio ? <AsteriscoObrigatorio /> : null}
            </label>
            <div className="campo-cep-linha">
              <input
                id={`campo-${k('cep')}`}
                type="text"
                placeholder="00000-000"
                required={bloco.obrigatorio}
                aria-required={bloco.obrigatorio || undefined}
                value={valores[k('cep')] ?? ''}
                disabled={ocupado}
                onChange={(e) => {
                  setAvisoCep(null);
                  onPatch({ [k('cep')]: e.target.value });
                }}
                aria-invalid={erros[k('cep')] ? true : undefined}
              />
              <button
                type="button"
                className="mx-botao-secundario botao-buscar-cep"
                disabled={ocupado || buscandoCep || !cepCompleto(valores[k('cep')])}
                onClick={() => void buscarCep()}
              >
                {buscandoCep ? 'Buscando…' : 'Buscar CEP'}
              </button>
            </div>
            {avisoCep && <span className={`retorno-cep retorno-cep--${avisoCep.tom}`} role="status">{avisoCep.texto}</span>}
            {erros[k('cep')] && <span className="erro-campo">{erros[k('cep')]}</span>}
          </div>

          <label className="campo campo-col-7" htmlFor={`campo-${k('logradouro')}`}>
            <span>Logradouro{bloco.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
            <input
              id={`campo-${k('logradouro')}`}
              type="text"
              required={bloco.obrigatorio}
              aria-required={bloco.obrigatorio || undefined}
              value={valores[k('logradouro')] ?? ''}
              disabled={ocupado}
              onChange={(e) => onPatch({ [k('logradouro')]: e.target.value })}
              aria-invalid={erros[k('logradouro')] ? true : undefined}
            />
            {erros[k('logradouro')] && <span className="erro-campo">{erros[k('logradouro')]}</span>}
          </label>

          <label className="campo campo-col-2" htmlFor={`campo-${k('numero')}`}>
            <span>Número{bloco.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
            <input
              id={`campo-${k('numero')}`}
              type="text"
              required={bloco.obrigatorio}
              aria-required={bloco.obrigatorio || undefined}
              value={valores[k('numero')] ?? ''}
              disabled={ocupado}
              onChange={(e) => onPatch({ [k('numero')]: e.target.value })}
              aria-invalid={erros[k('numero')] ? true : undefined}
            />
            {erros[k('numero')] && <span className="erro-campo">{erros[k('numero')]}</span>}
          </label>

          <label className="campo campo-col-3" htmlFor={`campo-${k('complemento')}`}>
            <span>Complemento</span>
            <input
              id={`campo-${k('complemento')}`}
              type="text"
              value={valores[k('complemento')] ?? ''}
              disabled={ocupado}
              onChange={(e) => onPatch({ [k('complemento')]: e.target.value })}
            />
          </label>

          <label className="campo campo-col-2" htmlFor={`campo-${k('uf')}`}>
            <span>UF{bloco.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
            <select
              id={`campo-${k('uf')}`}
              required={bloco.obrigatorio}
              aria-required={bloco.obrigatorio || undefined}
              value={uf}
              disabled={ocupado}
              onChange={(e) => {
                const novaUf = e.target.value.toUpperCase();
                const novoCod = ufs.find((u) => u.uf === novaUf)?.codigo_uf ?? '';
                onPatch({
                  [k('uf')]: novaUf,
                  [k('codigo_uf')]: novoCod,
                  [k('municipio_ibge')]: '',
                  [k('bairro')]: '',
                });
              }}
              aria-invalid={erros[k('uf')] ? true : undefined}
            >
              <option value="">Selecione</option>
              {ufs.map((u) => (
                <option key={u.uf} value={u.uf}>
                  {u.uf} ({u.codigo_uf})
                </option>
              ))}
            </select>
            {erros[k('uf')] && <span className="erro-campo">{erros[k('uf')]}</span>}
          </label>

          <label className="campo campo-col-1" htmlFor={`campo-${k('codigo_uf')}`}>
            <span>Cód. UF</span>
            <input
              id={`campo-${k('codigo_uf')}`}
              type="text"
              readOnly
              className="campo-codigo-ibge"
              value={codigoUf}
              aria-label={`Código UF IBGE (${bloco.titulo})`}
            />
          </label>

          <label className="campo campo-col-3" htmlFor={`campo-${k('municipio_ibge')}`}>
            <span>Município (IBGE){bloco.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
            {municipios.length > 0 ? (
              <select
                id={`campo-${k('municipio_ibge')}`}
                required={bloco.obrigatorio}
                aria-required={bloco.obrigatorio || undefined}
                value={municipioIbge}
                disabled={ocupado || !uf}
                onChange={(e) => onPatch({ [k('municipio_ibge')]: e.target.value, [k('bairro')]: '' })}
                aria-invalid={erros[k('municipio_ibge')] ? true : undefined}
              >
                <option value="">Selecione</option>
                {municipioIbge !== '' && !municipios.some((m) => m.codigo === municipioIbge) && (
                  <option value={municipioIbge}>{municipioIbge}</option>
                )}
                {municipios.map((m) => (
                  <option key={m.codigo} value={m.codigo}>
                    {m.nome} ({m.codigo})
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`campo-${k('municipio_ibge')}`}
                type="text"
                maxLength={7}
                required={bloco.obrigatorio}
                aria-required={bloco.obrigatorio || undefined}
                placeholder="Código IBGE (7 dígitos)"
                value={municipioIbge}
                disabled={ocupado}
                onChange={(e) => onPatch({ [k('municipio_ibge')]: e.target.value.replace(/\D/g, '').slice(0, 7) })}
                aria-invalid={erros[k('municipio_ibge')] ? true : undefined}
              />
            )}
            {erros[k('municipio_ibge')] && <span className="erro-campo">{erros[k('municipio_ibge')]}</span>}
          </label>

          <label className="campo campo-col-3" htmlFor={`campo-${k('bairro')}`}>
            <span>Bairro{bloco.obrigatorio ? <AsteriscoObrigatorio /> : null}</span>
            {temMalhaBairro ? (
              <select
                id={`campo-${k('bairro')}`}
                required={bloco.obrigatorio}
                aria-required={bloco.obrigatorio || undefined}
                value={bairroAtual}
                disabled={ocupado}
                onChange={(e) => onPatch({ [k('bairro')]: e.target.value })}
                aria-invalid={erros[k('bairro')] ? true : undefined}
              >
                <option value="">Selecione</option>
                {bairroAtual !== '' && !bairroNaLista && <option value={bairroAtual}>{bairroAtual}</option>}
                {bairros.map((b) => (
                  <option key={b.codigo_ibge} value={b.nome}>
                    {b.nome}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`campo-${k('bairro')}`}
                type="text"
                required={bloco.obrigatorio}
                aria-required={bloco.obrigatorio || undefined}
                placeholder="Digite o bairro"
                value={bairroAtual}
                disabled={ocupado}
                onChange={(e) => onPatch({ [k('bairro')]: e.target.value })}
                aria-invalid={erros[k('bairro')] ? true : undefined}
              />
            )}
            {erros[k('bairro')] && <span className="erro-campo">{erros[k('bairro')]}</span>}
          </label>
        </div>
      )}
    </div>
  );
}

/**
 * 3 blocos de endereço do cliente (Principal Receita Federal, Cobrança e Entrega) com cascata IBGE
 * UF → Município → Bairro (libera digitação livre quando o município não possui malha oficial de bairros).
 */
export function BlocoEnderecosCliente({
  valores,
  erros,
  ocupado,
  onPatch,
}: {
  valores: ValoresFormulario;
  erros: ErrosFormulario;
  ocupado: boolean;
  onPatch: (patch: Record<string, string>) => void;
}) {
  const [ufs, setUfs] = useState<readonly UfIbge[]>(UFS_FALLBACK);

  useEffect(() => {
    let ativo = true;
    void ler('/v1/cadastros/ibge/ufs').then((r) => {
      if (!ativo) return;
      if (r.ok && r.dados && typeof r.dados === 'object' && Array.isArray((r.dados as { itens?: unknown[] }).itens)) {
        const itens = (r.dados as { itens: UfIbge[] }).itens;
        if (itens.length > 0) setUfs(itens);
      }
    });
    return () => { ativo = false; };
  }, []);

  return (
    <section className="secao-enderecos-cliente" aria-label="Endereços do cliente">
      {BLOCOS.map((bloco) => (
        <BlocoEnderecoIbge
          key={bloco.prefixo}
          bloco={bloco}
          ufs={ufs}
          valores={valores}
          erros={erros}
          ocupado={ocupado}
          onPatch={onPatch}
        />
      ))}
    </section>
  );
}
