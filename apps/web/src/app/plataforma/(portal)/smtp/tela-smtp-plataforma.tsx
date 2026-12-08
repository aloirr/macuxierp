'use client';
import type { StatusSmtp } from '@macuxierp/platform-sdk';
import { TelaSmtp } from '@/components/plataforma/tela-smtp';
import {
  enviarTesteSmtpPlataformaAcao,
  marcarSmtpPendentePlataformaAcao,
  salvarSmtpPlataformaAcao,
  testarConexaoSmtpPlataformaAcao,
} from './acoes';

export function TelaSmtpPlataforma({ statusInicial }: { statusInicial: StatusSmtp }) {
  return (
    <TelaSmtp
      modo="plataforma"
      statusInicial={statusInicial}
      acoes={{
        testarConexao: testarConexaoSmtpPlataformaAcao,
        enviarTeste: enviarTesteSmtpPlataformaAcao,
        salvar: salvarSmtpPlataformaAcao,
        deixarPendente: marcarSmtpPendentePlataformaAcao,
      }}
    />
  );
}
