'use client';
import type { EscopoApiRest } from '@macuxierp/platform-sdk/api-v1';
import type { CredencialApiRestCriada } from '@macuxierp/platform-sdk/portal-api-rest';
import { AsteriscoObrigatorio, Dialogo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useId, useState, useTransition } from 'react';
import { criarCredencialApiRestAcao } from '@/lib/acoes-cliente';
import {
  PLACEHOLDER_CODIGO_CONECTOR,
  PLACEHOLDER_NOME_SOFTWARE,
  gerarSlugConector,
  validarNovaCredencialApiRest,
} from '@/lib/config/api-rest';
import { resultadoErro } from '@/lib/resultado-acao';
import { MatrizEscoposRest } from './matriz-escopos-rest';

/**
 * Modal exclusivo de criação "Nova integração" (960 px, `tamanho="grande"`):
 * - A edição de integrações existentes acontece exclusivamente no modal unificado `Endpoints` (`ModalEndpointsRest`).
 * - Zero campo "Sentido", zero presets/sugestões não autorizadas.
 * - Nome do software obrigatório + Código identificador + matriz dos 12 recursos em grade equilibrada (6+6).
 */
export function ModalNovaIntegracaoRest({
  empresaId,
  aoCriar,
  aoFechar,
}: {
  empresaId: string;
  aoCriar?: (criada: CredencialApiRestCriada) => void;
  aoFechar: () => void;
}) {
  const idForm = useId();
  const [nome, setNome] = useState('');
  const [codigo, setCodigo] = useState('');
  const [codigoEditado, setCodigoEditado] = useState(false);
  const [escopos, setEscopos] = useState<EscopoApiRest[]>([]);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [pendente, iniciar] = useTransition();
  const [retorno, chaveRetorno, mostrarRetorno, limparRetorno] = useResultado();

  const alterarNome = (valor: string) => {
    setNome(valor);
    if (!codigoEditado) {
      setCodigo(gerarSlugConector(valor));
    }
  };

  const alterarCodigo = (valor: string) => {
    setCodigo(valor);
    setCodigoEditado(valor.trim() !== '');
  };

  const enviar = () => {
    setCampos({});
    limparRetorno();

    const v = validarNovaCredencialApiRest({ nome, conector_id: codigo, escopos });
    if (!v.ok) return setCampos(v.campos);

    iniciar(async () => {
      const r = await criarCredencialApiRestAcao(empresaId, v.dados);
      if (!r.ok) {
        if (Object.keys(r.campos).length > 0) setCampos(r.campos);
        if (r.erro) mostrarRetorno(resultadoErro(r.erro));
        return;
      }
      aoCriar?.(r.valor);
    });
  };

  return (
    <Dialogo
      titulo="Nova integração"
      tamanho="grande"
      aoFechar={aoFechar}
      alterado={Boolean(nome || codigo || escopos.length)}
      rodape={({ pedirFechar }) => (
        <div className="barra-acoes">
          <button type="submit" form={idForm} className="mx-botao" disabled={pendente}>
            {pendente ? 'Gerando chave…' : 'Gerar chave'}
          </button>
          <button type="button" className="mx-botao-secundario" onClick={pedirFechar}>
            Cancelar
          </button>
        </div>
      )}
    >
      <form
        id={idForm}
        noValidate
        className="formulario"
        onSubmit={(ev) => {
          ev.preventDefault();
          enviar();
        }}
      >
        <label className="campo campo-col-7">
          <span>Nome do software<AsteriscoObrigatorio /></span>
          <input
            name="nome"
            type="text"
            required
            aria-required="true"
            value={nome}
            placeholder={PLACEHOLDER_NOME_SOFTWARE}
            maxLength={80}
            autoComplete="off"
            aria-invalid={campos.nome ? true : undefined}
            onChange={(ev) => alterarNome(ev.target.value)}
          />
          {campos.nome && (
            <small className="erro-campo" role="alert">
              {campos.nome}
            </small>
          )}
        </label>

        <label className="campo campo-col-5">
          <span>Código identificador<AsteriscoObrigatorio /></span>
          <input
            name="conector_id"
            type="text"
            required
            aria-required="true"
            className="mono-rest"
            value={codigo}
            placeholder={PLACEHOLDER_CODIGO_CONECTOR}
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={campos.conector_id ? true : undefined}
            onChange={(ev) => alterarCodigo(ev.target.value)}
          />
          {campos.conector_id && (
            <small className="erro-campo" role="alert">
              {campos.conector_id}
            </small>
          )}
        </label>
      </form>

      <div className="secao-divisoria-rest">
        <MatrizEscoposRest
          prefixo="nova"
          escopos={escopos}
          aoAlterar={setEscopos}
          layout="equilibrado"
          erro={campos.escopos}
        />
      </div>

      <ResultadoAcao resultado={retorno} chave={chaveRetorno} />
    </Dialogo>
  );
}
