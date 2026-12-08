'use client';
import { useActionState, useEffect, useRef, useState } from 'react';
import { MENSAGEM_SENHA_IGUAL, type RegraSenhaId } from '@macuxierp/platform-sdk';
import { CampoSenha, ResultadoAcao, useResultado } from '@macuxierp/ui';
import { resultadoErro } from '@/lib/resultado-acao';
import { RegrasSenha } from '@/components/regras-senha';
import { TEXTOS_DESBLOQUEIO } from '@/lib/login-regras';
import { estadoDaTroca, SENHAS_NAO_CONFEREM } from '@/lib/troca-senha';

export interface EstadoTrocaSenha {
  ok?: boolean;
  mensagem?: string;
  erro?: string;
  regras?: RegraSenhaId[];
  campos?: { senha_atual?: string; senha_nova?: string; confirmacao?: string };
}

/** Formulário único de troca de senha (BKO `/senha`, portal `/plataforma/senha` e popup voluntário ERP-UI-08): atual, nova e confirmação, regras e envio bloqueado até tudo conferir. */
export function FormularioTrocaSenha({
  acao: acaoServidor,
  destino,
  rotuloAtual = 'Senha atual',
  rotuloBotao = 'Trocar senha',
  semSenhaAtual = false,
  modoPopup = false,
  idForm,
  aoAlterar,
  aoMudarEstadoEnvio,
  aoSucesso,
}: {
  acao: (estado: EstadoTrocaSenha, dados: FormData) => Promise<EstadoTrocaSenha>;
  destino?: string;
  rotuloAtual?: string;
  rotuloBotao?: string;
  /** Troca da senha temporária (RN-CORE-13, `motivo_troca: 'temporaria'`): sem o campo da senha atual. */
  semSenhaAtual?: boolean;
  /** Quando true, envia `modo=popup` para a Server Action renovar a sessão sem dar `redirect` e entrega o rodapé ao `Dialogo`. */
  modoPopup?: boolean;
  idForm?: string;
  aoAlterar?: (alterado: boolean) => void;
  aoMudarEstadoEnvio?: (estadoEnvio: { podeEnviar: boolean; pendente: boolean }) => void;
  aoSucesso?: (mensagem: string) => void;
}) {
  const [estado, acao, pendente] = useActionState<EstadoTrocaSenha, FormData>(acaoServidor, {});
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [visivel, setVisivel] = useState(false);
  const [enviada, setEnviada] = useState<string | null>(null);
  const [resultado, chave, mostrar, limpar] = useResultado();
  const sucessoDisparadoRef = useRef(false);

  const { difere, igualAtual, podeEnviar } = estadoDaTroca(atual, nova, confirmacao, !semSenhaAtual);
  const alterado = atual.length > 0 || nova.length > 0 || confirmacao.length > 0;

  useEffect(() => {
    aoAlterar?.(alterado && !estado.ok);
  }, [alterado, estado.ok, aoAlterar]);

  useEffect(() => {
    aoMudarEstadoEnvio?.({ podeEnviar, pendente });
  }, [podeEnviar, pendente, aoMudarEstadoEnvio]);

  useEffect(() => {
    if (estado.ok && !sucessoDisparadoRef.current) {
      sucessoDisparadoRef.current = true;
      limpar();
      aoAlterar?.(false);
      aoSucesso?.(estado.mensagem ?? 'Senha alterada com sucesso.');
      return;
    }
    if (estado.erro) mostrar(resultadoErro(estado.erro));
    else limpar();
  }, [estado, mostrar, limpar, aoAlterar, aoSucesso]);

  return (
    <form id={idForm} action={(dados) => { setEnviada(nova); acao(dados); }}>
      {destino !== undefined && <input type="hidden" name="destino" value={destino} />}
      {modoPopup && <input type="hidden" name="modo" value="popup" />}
      {!semSenhaAtual && <div className="campo-senha-bloco"><CampoSenha id={modoPopup ? 'popup-troca-atual' : 'troca-atual'} rotulo={rotuloAtual} nome="senha_atual" valor={atual} aoMudar={setAtual} visivel={false} erro={estado.campos?.senha_atual} /></div>}
      <div className="campo-senha-bloco"><CampoSenha id={modoPopup ? 'popup-troca-nova' : 'troca-nova'} rotulo={semSenhaAtual ? TEXTOS_DESBLOQUEIO.rotuloNova : 'Senha nova'} nome="senha_nova" valor={nova} aoMudar={setNova} visivel={visivel} aoAlternar={() => setVisivel((v) => !v)} finalidade="criacao" descrito="regras-lista" erro={igualAtual ? MENSAGEM_SENHA_IGUAL : estado.campos?.senha_nova} /></div>
      <RegrasSenha senha={nova} faltamNaApi={nova === enviada ? estado.regras : undefined} />
      <div className="campo-senha-bloco"><CampoSenha id={modoPopup ? 'popup-troca-confirmacao' : 'troca-confirmacao'} rotulo={semSenhaAtual ? TEXTOS_DESBLOQUEIO.rotuloRepita : 'Confirme a senha nova'} nome="confirmacao" valor={confirmacao} aoMudar={setConfirmacao} visivel={visivel} finalidade="criacao" erro={confirmacao.length > 0 && difere ? SENHAS_NAO_CONFEREM : estado.campos?.confirmacao} /></div>
      {!modoPopup && <button className="mx-botao" type="submit" disabled={!podeEnviar || pendente}>{pendente ? 'Salvando…' : semSenhaAtual ? TEXTOS_DESBLOQUEIO.botao : rotuloBotao}</button>}
      <ResultadoAcao resultado={resultado} chave={chave} />
    </form>
  );
}
