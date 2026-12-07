'use client';
import { useRef, useState } from 'react';

export const TAMANHO_MAXIMO_IMAGEM_ASSINATURA = 350 * 1024;
export const TIPOS_IMAGEM_ASSINATURA = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

const RX_IMG_DATA_URL = /<img\b[^>]*?\bsrc=(["'])(data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=]+)\1/i;

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Extrai o data URL da imagem anexada em `assinatura_html`, se houver. Função pura. */
export function extrairImagemAssinaturaHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const match = RX_IMG_DATA_URL.exec(html);
  return match?.[2] ?? null;
}

/** Monta `assinatura_html` combinando texto escapado e imagem inline (se anexada). Função pura. */
export function montarAssinaturaHtml(texto: string, imagemDataUrl: string | null): string {
  const partes: string[] = [];
  const limpo = texto.trim();
  if (limpo) {
    const paragrafos = limpo
      .split(/\r?\n\r?\n/)
      .map((p) => `<p>${escaparHtml(p).replace(/\r?\n/g, '<br>')}</p>`)
      .join('');
    partes.push(paragrafos);
  }
  if (imagemDataUrl && /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=]+$/i.test(imagemDataUrl)) {
    partes.push(
      `<img src="${imagemDataUrl}" alt="Imagem da assinatura" style="max-width:360px;height:auto" />`,
    );
  }
  return partes.join('');
}

/** Valida tipo MIME e teto de 350 KB para imagem da assinatura. Função pura. */
export function validarArquivoImagemAssinatura(arquivo: { type: string; size: number }): string | null {
  const tipo = arquivo.type.trim().toLowerCase();
  if (!(TIPOS_IMAGEM_ASSINATURA as readonly string[]).includes(tipo)) {
    return 'Envie uma imagem PNG, JPG, WEBP ou GIF.';
  }
  if (arquivo.size > TAMANHO_MAXIMO_IMAGEM_ASSINATURA) {
    return 'A imagem ultrapassa o limite de 350 KB.';
  }
  return null;
}

export interface PropsCampoAssinaturaEmail {
  id: string;
  rotulo: string;
  rows?: number;
  texto: string;
  aoMudarTexto: (novoTexto: string) => void;
  imagemDataUrl: string | null;
  aoMudarImagem: (novaImagem: string | null) => void;
  desabilitado?: boolean;
}

export function CampoAssinaturaEmail({
  id,
  rotulo,
  rows = 3,
  texto,
  aoMudarTexto,
  imagemDataUrl,
  aoMudarImagem,
  desabilitado = false,
}: PropsCampoAssinaturaEmail) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [erroImagem, setErroImagem] = useState<string | null>(null);

  const aoSelecionarArquivo = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const arq = ev.target.files?.[0];
    ev.target.value = '';
    if (!arq) return;
    const erro = validarArquivoImagemAssinatura({ type: arq.type, size: arq.size });
    if (erro) {
      setErroImagem(erro);
      return;
    }
    const leitor = new FileReader();
    leitor.onload = () => {
      if (typeof leitor.result === 'string' && leitor.result.startsWith('data:image/')) {
        setErroImagem(null);
        aoMudarImagem(leitor.result);
      } else {
        setErroImagem('Não foi possível ler a imagem selecionada.');
      }
    };
    leitor.onerror = () => {
      setErroImagem('Não foi possível ler a imagem selecionada.');
    };
    leitor.readAsDataURL(arq);
  };

  return (
    <div className="campo">
      <label htmlFor={id}>{rotulo}</label>
      <textarea
        id={id}
        className="bd-textarea-ca"
        rows={rows}
        value={texto}
        disabled={desabilitado}
        onChange={(e) => aoMudarTexto(e.target.value)}
      />
      <div className="mail-assinatura-imagem-barra">
        <input
          ref={inputRef}
          id={`${id}-imagem`}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="so-leitor"
          disabled={desabilitado}
          onChange={aoSelecionarArquivo}
        />
        <button
          type="button"
          className="mx-botao-secundario"
          disabled={desabilitado}
          onClick={() => inputRef.current?.click()}
        >
          Anexar imagem
        </button>
        {imagemDataUrl ? (
          <button
            type="button"
            className="mx-botao-secundario"
            disabled={desabilitado}
            onClick={() => {
              setErroImagem(null);
              aoMudarImagem(null);
            }}
          >
            Remover imagem
          </button>
        ) : null}
        <span className="mail-assinatura-nota">PNG, JPG, WEBP ou GIF até 350 KB.</span>
      </div>
      {erroImagem ? (
        <div className="mail-assinatura-erro" role="alert">
          {erroImagem}
        </div>
      ) : null}
      {imagemDataUrl ? (
        <div className="mail-assinatura-preview">
          <img src={imagemDataUrl} alt="Pré-visualização da imagem da assinatura" />
        </div>
      ) : null}
    </div>
  );
}
