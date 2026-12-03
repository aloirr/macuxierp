'use client';
import type { PortalEntradaLeitura } from '@macuxierp/platform-sdk';
import { Dialogo, DialogoMotivo, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useReducer, useRef, useState, useTransition } from 'react';
import { estadoDaChave, reduzirChave, validarConectorId, codigoSugerido, type AcaoChave, type EstadoChave } from '@/lib/config/entrada';
import { LIGACAO_ENTRADA, fichaEntrada } from '@/lib/config/ligacoes';
import { CartaoLigacao, FichaDaLigacao } from './ligacao';
import * as T from '@/lib/config/entrada-textos';
import { resultadoErro } from '@/lib/resultado-acao';
import { gerarChaveEntradaAcao } from '@/lib/acoes-cliente';
import { TITULO_BLOCO_CHAVE } from './ligacao-saida';

/**
 * Bloco "Chave da API e status" da ligação "Sistema do cliente → ERP" (T-0161 / T-0166, IN1).
 * Sem chave: formulário Código e Gerar chave (a chave nova aparece uma única vez em `DialogoChave`).
 * Com chave: apenas a ficha resumida (sem 👁 nem Copiar) e o link para Plataforma › Integração (onde vivem Editar, Testar, Trocar e Revogar).
 */
export function LigacaoEntrada({ empresaId, dados, fuso }: { empresaId: string; dados: PortalEntradaLeitura | null; fuso: string }) {
  const router = useRouter();
  const [pendente, iniciar] = useTransition();
  const [chave, despachar] = useReducer(reduzirChave, undefined, estadoDaChave);
  const [rGerar, kGerar, mostrarGerar, limparGerar] = useResultado();
  const [erroCodigo, setErroCodigo] = useState('');
  const idCodigo = useId();
  const campo = useRef<HTMLInputElement>(null);
  const ficha = fichaEntrada(dados, fuso);
  const nome = ficha ? dados?.credenciais.find((c) => c.conector_id === ficha.codigo && c.revogada_em === null)?.nome ?? '' : '';

  const gerar = () => {
    const c = validarConectorId(campo.current?.value ?? '');
    if (!c.ok) return setErroCodigo(c.erro);
    setErroCodigo('');
    limparGerar();
    iniciar(async () => {
      const r = await gerarChaveEntradaAcao(empresaId, c.valor);
      if (r.ok) {
        despachar({ tipo: 'gerada', chave: r.valor.chave });
        router.refresh();
      } else {
        setErroCodigo(r.campos.conector_id ?? '');
        if (!r.campos.conector_id) mostrarGerar(resultadoErro(r.erro));
      }
    });
  };
  return (
    <CartaoLigacao ligacao={LIGACAO_ENTRADA} ficha={ficha} titulo={TITULO_BLOCO_CHAVE}>
      {ficha ? (
        <FichaDaLigacao ficha={nome ? { ...ficha, nome } : ficha} rotulo={T.TITULO_CHAVE} />
      ) : (
        <form id={`${idCodigo}-form`} noValidate className="formulario" onSubmit={(ev) => { ev.preventDefault(); gerar(); }}>
          <label className="campo campo-curto">
            <span>Código</span>
            <input
              ref={campo}
              name="conector_id"
              defaultValue={codigoSugerido(dados)}
              maxLength={100}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={erroCodigo ? true : undefined}
              aria-describedby={`${idCodigo}-ajuda${erroCodigo ? ` ${idCodigo}-erro` : ''}`}
            />
          </label>
          <p id={`${idCodigo}-ajuda`} className="apoio">{T.AJUDA_CODIGO_LIVRE}</p>
          {erroCodigo && <p id={`${idCodigo}-erro`} className="erro-campo" role="alert">{erroCodigo}</p>}
        </form>
      )}
      <div className="barra-acoes barra-bloco">
        {ficha ? (
          <a className="mx-botao-secundario" href={`/plataforma/integracoes?empresa=${encodeURIComponent(empresaId)}`}>Gerenciar em Integração</a>
        ) : (
          <button type="submit" form={`${idCodigo}-form`} className="mx-botao" disabled={pendente}>{T.ROTULOS_ENTRADA.gerar}</button>
        )}
      </div>
      <ResultadoAcao resultado={rGerar} chave={kGerar} />
      {chave.chave && <DialogoChave estado={chave} aoAcionar={despachar} />}
    </CartaoLigacao>
  );
}

/**
 * Chave mostrada uma vez (README B). Foco inicial no Copiar; Esc e fundo chamam o mesmo `aoFechar`, que, sem Copiar, abre a
 * confirmação "Fechar sem copiar a chave?" (WCAG 2.1.2: Esc nunca fica preso, mas a chave não se perde sem aviso).
 */
export function DialogoChave({ estado, aoAcionar }: { estado: EstadoChave; aoAcionar: (a: AcaoChave) => void }) {
  const copiar = useRef<HTMLButtonElement>(null);
  const confirmando = estado.confirmandoFechar;
  useEffect(() => {
    // ao abrir e ao voltar da confirmação o foco fica no Copiar (o Dialogo da confirmação devolveria ao fundo se o clique fosse nele)
    if (!confirmando) copiar.current?.focus();
  }, [confirmando]);

  const copiarChave = async () => {
    try {
      await navigator.clipboard.writeText(estado.chave ?? '');
      aoAcionar({ tipo: 'copiou', ok: true });
    } catch {
      aoAcionar({ tipo: 'copiou', ok: false });
    }
  };

  return (
    <>
      <Dialogo
        titulo={T.TITULO_CHAVE}
        aviso={T.AVISO_CHAVE}
        tomAviso="aviso"
        aoFechar={() => aoAcionar({ tipo: 'fechar' })}
        rodape={<button type="button" className="mx-botao" onClick={() => aoAcionar({ tipo: 'ja-copiei' })}>Já copiei</button>}
      >
        <p className="apoio">{T.AJUDA_CHAVE}</p>
        <code className="segredo" data-segredo style={{ wordBreak: 'break-all' }}>{estado.chave}</code>
        <div className="barra-acoes">
          <button type="button" className="mx-botao-secundario" ref={copiar} onClick={() => void copiarChave()}>Copiar</button>
          <p className="apoio" role="status" style={{ margin: 0 }}>{estado.copiou === 'sim' ? T.COPIADA : estado.copiou === 'falhou' ? T.COPIA_FALHOU : ''}</p>
        </div>
      </Dialogo>
      {confirmando && (
        <DialogoMotivo
          titulo={T.TITULO_FECHAR_SEM_COPIAR}
          aviso={T.AVISO_FECHAR_SEM_COPIAR}
          semTexto
          destrutivo
          rotuloConfirmar="Fechar sem copiar"
          rotuloFechar="Voltar"
          aoConfirmar={() => aoAcionar({ tipo: 'descartar' })}
          aoCancelar={() => aoAcionar({ tipo: 'voltar' })}
        />
      )}
    </>
  );
}
