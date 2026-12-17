'use client';
import type { EmpresaPlataforma } from '@macuxierp/platform-sdk';
import { CampoSenha, Dialogo } from '@macuxierp/ui';
import { useEffect, useId, useState } from 'react';
import { FraseConfirmacao } from '@/components/frase-confirmacao';
import type { Enviar } from '@/lib/config/cargas';
import { ROTULO_SENHA } from '@/lib/config/copiar-chave-textos';
import { codigoExibido } from '@/lib/config/empresa';
import {
  MENSAGENS_EXCLUIR_EMPRESA_WEB,
  codigoEmpresaConfere,
  pedirExcluirEmpresa,
  pedirPreviaExcluirEmpresa,
  type PreviaExcluirEmpresaWeb,
} from '@/lib/config/empresa-excluir';

export interface PropsDialogoExcluirEmpresa {
  empresa: Pick<EmpresaPlataforma, 'id' | 'nome' | 'slug' | 'codigo'>;
  aoFechar: () => void;
  aoExcluir: () => void;
  /** Prévia inicial opcional (testes); ausente = consulta GET /excluir/previa ao abrir. */
  previaInicial?: PreviaExcluirEmpresaWeb | null;
  /** Injeção opcional para testes unitários sem rede. */
  enviarHttp?: Enviar;
}

/**
 * Modal enxuto "Excluir empresa" acionado pelo menu `Ações ▾` em `Plataforma › Empresas` (paridade FDV ADR 0052 +
 * trava fiscal Regra 7, migração 0160):
 * - Bloqueado (produção fiscal ou empresa do sistema): mostra a trava e somente o botão "Fechar".
 * - Liberado (homologação/teste): exige o código da empresa + senha do superadmin (`CampoSenha`), com
 *   "Cancelar" e "Excluir" juntos à direita e botão desabilitado até ambos conferirem.
 */
export function DialogoExcluirEmpresa({
  empresa,
  aoFechar,
  aoExcluir,
  previaInicial = null,
  enviarHttp = fetch,
}: PropsDialogoExcluirEmpresa) {
  const idSenha = useId();
  const [previa, setPrevia] = useState<PreviaExcluirEmpresaWeb | null>(previaInicial);
  const [carregando, setCarregando] = useState(!previaInicial);
  const [erroPrevia, setErroPrevia] = useState('');
  const [codigoDigitado, setCodigoDigitado] = useState('');
  const [senha, setSenha] = useState('');
  const [senhaVisivel, setSenhaVisivel] = useState(false);
  const [erroGeral, setErroGeral] = useState('');
  const [erroCodigo, setErroCodigo] = useState('');
  const [erroSenha, setErroSenha] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (previaInicial) return;
    const ac = new AbortController();
    setCarregando(true);
    setErroPrevia('');
    void (async () => {
      const r = await pedirPreviaExcluirEmpresa(empresa.id, enviarHttp, ac.signal);
      if (ac.signal.aborted) return;
      if (r.ok) {
        setPrevia(r.valor);
      } else {
        if (r.redirecionar) {
          window.location.assign(r.redirecionar);
          return;
        }
        setErroPrevia(r.erro);
      }
      setCarregando(false);
    })();
    return () => ac.abort();
  }, [empresa.id, previaInicial, enviarHttp]);

  const codigo = previa?.codigo ?? codigoExibido(empresa);
  const titulo = `Excluir empresa · ${empresa.nome}`;

  if (carregando) {
    return (
      <Dialogo
        titulo={titulo}
        aoFechar={aoFechar}
        rodape={
          <div className="rodape-confirmar">
            <div className="acoes-confirmar">
              <button type="button" className="mx-botao-secundario" onClick={aoFechar}>Cancelar</button>
            </div>
          </div>
        }
      >
        <p className="sem-margem">Verificando situação fiscal…</p>
      </Dialogo>
    );
  }

  if (erroPrevia || !previa) {
    return (
      <Dialogo
        titulo={titulo}
        aoFechar={aoFechar}
        rodape={
          <div className="rodape-confirmar">
            <div className="acoes-confirmar">
              <button type="button" className="mx-botao-secundario" onClick={aoFechar}>Fechar</button>
            </div>
          </div>
        }
      >
        <p className="erro sem-margem" role="alert">{erroPrevia || 'Não foi possível verificar esta empresa.'}</p>
      </Dialogo>
    );
  }

  if (!previa.pode_excluir) {
    const mensagemBloqueio =
      previa.motivo_bloqueio === 'empresa_sistema'
        ? MENSAGENS_EXCLUIR_EMPRESA_WEB.empresaSistema
        : MENSAGENS_EXCLUIR_EMPRESA_WEB.travaFiscal;
    return (
      <Dialogo
        titulo={titulo}
        aoFechar={aoFechar}
        rodape={
          <div className="rodape-confirmar">
            <div className="acoes-confirmar">
              <button type="button" className="mx-botao-secundario" onClick={aoFechar}>Fechar</button>
            </div>
          </div>
        }
      >
        <p className="sem-margem" role="alert" data-testid="bloqueio-excluir-empresa">{mensagemBloqueio}</p>
      </Dialogo>
    );
  }

  const podeConfirmar = !enviando && codigoEmpresaConfere(codigoDigitado, codigo) && senha.length > 0;

  const confirmar = async () => {
    if (!podeConfirmar) return;
    setEnviando(true);
    setErroGeral('');
    setErroCodigo('');
    setErroSenha('');
    const r = await pedirExcluirEmpresa(empresa.id, codigoDigitado, senha, enviarHttp);
    setEnviando(false);
    if (r.ok) {
      setSenha('');
      return aoExcluir();
    }
    if (r.redirecionar) {
      window.location.assign(r.redirecionar);
      return;
    }
    if (r.campos?.senha) setErroSenha(r.campos.senha);
    if (r.campos?.codigo_confirmacao) setErroCodigo(r.campos.codigo_confirmacao);
    if (!r.campos?.senha && !r.campos?.codigo_confirmacao) setErroGeral(r.erro);
  };

  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <div className="rodape-confirmar">
          <div className="acoes-confirmar">
            <button type="button" className="mx-botao-secundario" disabled={enviando} onClick={aoFechar}>Cancelar</button>
            <button
              type="button"
              className="mx-botao-destrutivo"
              data-destrutivo="true"
              disabled={!podeConfirmar}
              onClick={() => void confirmar()}
            >
              {enviando ? 'Excluindo…' : 'Excluir'}
            </button>
          </div>
        </div>
      }
    >
      <p className="sem-margem" data-testid="aviso-excluir-empresa">
        Remove permanentemente cadastros, pedidos, notas de homologação, integrações e usuários.
      </p>
      <FraseConfirmacao
        frase={codigo}
        valor={codigoDigitado}
        aoMudar={(v) => {
          setCodigoDigitado(v);
          if (erroCodigo) setErroCodigo('');
          if (erroGeral) setErroGeral('');
        }}
        erro={!!erroCodigo}
      />
      {erroCodigo && <p className="erro-campo sem-margem" role="alert">{erroCodigo}</p>}
      <CampoSenha
        id={idSenha}
        rotulo={ROTULO_SENHA}
        valor={senha}
        aoMudar={(v) => {
          setSenha(v);
          if (erroSenha) setErroSenha('');
          if (erroGeral) setErroGeral('');
        }}
        visivel={senhaVisivel}
        aoAlternar={() => setSenhaVisivel((v) => !v)}
        finalidade="entrada"
        erro={erroSenha || undefined}
        desabilitado={enviando}
      />
      {erroGeral && <p className="erro sem-margem" role="alert">{erroGeral}</p>}
    </Dialogo>
  );
}
