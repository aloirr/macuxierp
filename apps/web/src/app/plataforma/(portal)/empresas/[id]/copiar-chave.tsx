'use client';
import type { ChaveIntegracaoCopiada } from '@macuxierp/platform-sdk';
import { CampoSegredoCopiavel, Dialogo } from '@macuxierp/ui';
import { useEffect, useId, useRef, useState } from 'react';
import { AVISO_SENHA, ERRO_SEM_COPIA, ERRO_SENHA_VAZIA, ROTULO_CAMPO_CHAVE, ROTULO_CANCELAR, ROTULO_CONFIRMAR, ROTULO_SENHA, TITULO_SENHA } from '@/lib/config/copiar-chave-textos';
import type { Resultado } from '@/lib/config/executar';

/** A ação de servidor da ligação: recebe a senha digitada e devolve a chave (ou o erro já em texto). */
export type ObterChave = (senha: string) => Promise<Resultado<ChaveIntegracaoCopiada>>;

/** Quanto a chave fica à vista na tela depois de buscada (segundos); depois volta à máscara e é descartada da memória. */
export const SEGUNDOS_CHAVE_VISIVEL = 30;

/**
 * "Copiar chave" de uma ligação (T-0143, ADR 0024, RN-CORE-42; só para a Administração: quem monta decide). O `CampoSegredoCopiavel`
 * mostra a chave mascarada, com o olho e o "Copiar chave" juntos à direita; os dois pedem a senha de novo num diálogo e chamam a
 * ação de servidor (POST). A senha e a chave vivem só neste estado: nada em URL, localStorage nem log; a chave some da tela depois
 * de `SEGUNDOS_CHAVE_VISIVEL` ou ao ocultar. 422 (chave anterior à regra) troca os botões por "Troque uma vez para poder copiar depois.".
 */
export function CopiarChave({ rotulo = ROTULO_CAMPO_CHAVE, obter }: { rotulo?: string; obter: ObterChave }) {
  const id = useId();
  const [valor, setValor] = useState<string | undefined>(undefined);
  const [visivel, setVisivel] = useState(false);
  const [semCopia, setSemCopia] = useState(false);
  const [pedido, setPedido] = useState<{ resolver: (v: string | null) => void } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const ocultar = () => {
    clearTimeout(timer.current);
    setValor(undefined);
    setVisivel(false);
  };
  const mostrar = (v: string) => {
    clearTimeout(timer.current);
    setValor(v);
    setVisivel(true);
    timer.current = setTimeout(ocultar, SEGUNDOS_CHAVE_VISIVEL * 1000);
  };
  const pedir = () => new Promise<string | null>((resolver) => setPedido({ resolver }));
  const concluir = (v: string | null, sem = false) => {
    pedido?.resolver(v);
    setPedido(null);
    if (sem) setSemCopia(true);
  };

  return (
    <>
      <div className="copiar-chave">
      <CampoSegredoCopiavel
        id={id}
        rotulo={rotulo}
        objeto="chave"
        valor={valor}
        visivel={visivel}
        recuperavel={!semCopia}
        aoAlternar={() => {
          if (visivel) return ocultar();
          void pedir().then((v) => v !== null && mostrar(v));
        }}
        obterValor={async () => {
          const v = await pedir();
          if (v !== null) mostrar(v);
          return v;
        }}
      />
      </div>
      {pedido && <DialogoSenha obter={obter} aoConcluir={concluir} />}
    </>
  );
}

/** Diálogo da senha. Enter confirma, Esc cancela; a senha é apagada do estado assim que a chamada sai. */
export function DialogoSenha({ obter, aoConcluir }: { obter: ObterChave; aoConcluir: (chave: string | null, semCopia?: boolean) => void }) {
  const idForm = useId();
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [pendente, setPendente] = useState(false);

  const confirmar = async () => {
    if (senha === '') return setErro(ERRO_SENHA_VAZIA);
    const enviada = senha;
    setSenha('');
    setErro('');
    setPendente(true);
    const r = await obter(enviada);
    setPendente(false);
    if (r.ok) return aoConcluir(r.valor.chave);
    if (r.erro === ERRO_SEM_COPIA) return aoConcluir(null, true);
    setErro(r.campos.senha ?? r.erro);
  };

  return (
    <Dialogo
      titulo={TITULO_SENHA}
      aoFechar={() => aoConcluir(null)}
      rodape={
        <div className="barra-acoes">
          <button type="submit" form={idForm} className="mx-botao" disabled={pendente}>{ROTULO_CONFIRMAR}</button>
          <button type="button" className="mx-botao-secundario" onClick={() => aoConcluir(null)}>{ROTULO_CANCELAR}</button>
        </div>
      }
    >
      <form id={idForm} method="post" noValidate onSubmit={(ev) => { ev.preventDefault(); void confirmar(); }}>
        <p className="apoio">{AVISO_SENHA}</p>
        <label className="campo">
          <span>{ROTULO_SENHA}</span>
          <input
            type="password"
            name="senha_confirmacao"
            value={senha}
            onChange={(ev) => setSenha(ev.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={256}
            aria-invalid={erro ? true : undefined}
            aria-describedby={erro ? `${idForm}-erro` : undefined}
          />
        </label>
        <p id={`${idForm}-erro`} className="erro-campo" role="alert">{erro}</p>
      </form>
    </Dialogo>
  );
}
