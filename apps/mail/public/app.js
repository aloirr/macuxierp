(() => {
  'use strict';

  const PASTAS_ROTULO = {
    entrada: 'Caixa de Entrada',
    enviados: 'Enviados',
    rascunhos: 'Rascunhos',
    arquivados: 'Arquivados',
    lixeira: 'Lixeira',
  };

  const TAMANHO_MAXIMO_IMAGEM_ASSINATURA = 350 * 1024;
  const TIPOS_IMAGEM_ASSINATURA = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const RX_IMG_DATA_URL = /<img\b[^>]*?\bsrc=(["'])(data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=]+)\1/i;
  const RX_DATA_URL_SEGURA = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=]+$/i;
  const INTERVALO_SINCRONIZACAO_MS = 120_000;
  const INTERVALO_VISIBILIDADE_MS = 15_000;
  const DEBOUNCE_SSE_MS = 400;

  const estado = {
    carregando: true,
    usuario: null,
    caixas: [],
    dominio: 'macuxifdv.com.br',
    caixaAtivaIdx: 0,
    pasta: 'entrada',
    filtro: 'todas',
    busca: '',
    threads: [],
    threadSelecionadaId: null,
    detalhe: null,
    mensagensExpandidas: new Set(),
    imagensLiberadas: new Set(),
    modalCompor: null,
    modalAssinatura: null,
    modalTotp: null,
    atualizandoManual: false,
    erro: '',
    aviso: '',
    mobileLeitura: false,
    telaAuth: 'entrar',
    esqueciDisponivel: false,
    esqueciEnviado: false,
    esqueciMensagem: '',
    emailLogin: '',
  };

  const $app = document.getElementById('app');

  let fonteEventos = null;
  let timerSincronizacao = null;
  let timerDebounceSse = null;
  let sincronizandoEmFundo = false;
  let sincronizacaoPendente = false;
  let ultimaSincronizacaoMs = 0;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function iniciais(nome) {
    const p = String(nome || '?').trim().split(/\s+/).filter(Boolean);
    return ((p[0]?.[0] || '') + (p[1]?.[0] || p[0]?.[1] || '')).toUpperCase() || 'MX';
  }

  function formatarBytes(b) {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  }

  function parseDataUtc(valor) {
    if (!valor) return null;
    if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
    const s = String(valor).trim();
    if (!s) return null;
    const semFuso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(s);
    const isoNormalizado = semFuso ? `${s.replace(' ', 'T')}Z` : s;
    const d = new Date(isoNormalizado);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatarHora(iso) {
    const d = parseDataUtc(iso);
    if (!d) return '';
    const agora = new Date();
    const mesmoDia =
      d.getFullYear() === agora.getFullYear() &&
      d.getMonth() === agora.getMonth() &&
      d.getDate() === agora.getDate();
    if (mesmoDia) {
      return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }

  function extrairImagemAssinaturaHtml(html) {
    if (!html) return null;
    const match = RX_IMG_DATA_URL.exec(String(html));
    return match && match[2] ? match[2] : null;
  }

  function extrairTextoAssinaturaHtml(html) {
    if (!html) return '';
    const semImg = String(html)
      .replace(/<img\b[^>]*>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n');
    try {
      const doc = new DOMParser().parseFromString(semImg, 'text/html');
      return String(doc.body?.textContent || '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch {
      return semImg
        .replace(/<[^>]+>/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
  }

  function montarAssinaturaHtml(texto, imagemDataUrl) {
    const partes = [];
    const limpo = String(texto || '').trim();
    if (limpo) {
      const paragrafos = limpo
        .split(/\r?\n\r?\n/)
        .map((p) => `<p>${esc(p).replace(/\r?\n/g, '<br>')}</p>`)
        .join('');
      partes.push(paragrafos);
    }
    if (imagemDataUrl && RX_DATA_URL_SEGURA.test(imagemDataUrl)) {
      partes.push(
        `<img src="${imagemDataUrl}" alt="Imagem da assinatura" style="max-width:360px;height:auto" />`,
      );
    }
    return partes.join('');
  }

  function renderizarPreviewAssinatura(texto, html) {
    const img = extrairImagemAssinaturaHtml(html);
    const textoEfetivo = String(texto || '').trim() || extrairTextoAssinaturaHtml(html);
    return montarAssinaturaHtml(textoEfetivo, img);
  }

  function validarArquivoImagemAssinatura(arq) {
    if (!arq) return 'Selecione uma imagem válida.';
    const tipo = String(arq.type || '').trim().toLowerCase();
    if (!TIPOS_IMAGEM_ASSINATURA.includes(tipo)) {
      return 'Envie uma imagem PNG, JPG, WebP ou GIF.';
    }
    if (arq.size > TAMANHO_MAXIMO_IMAGEM_ASSINATURA) {
      return 'A imagem ultrapassa o limite de 350 KB.';
    }
    return null;
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: opts.body instanceof FormData ? undefined : { 'content-type': 'application/json' },
      ...opts,
    });
    if (res.status === 204) return null;
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const mensagem =
        json && typeof json.mensagem === 'string' && json.mensagem.trim()
          ? json.mensagem.trim()
          : `Erro HTTP ${res.status}`;
      const err = new Error(mensagem);
      err.status = res.status;
      err.codigo = json?.codigo;
      throw err;
    }
    return json;
  }

  function sessaoPronta() {
    return Boolean(estado.usuario && !estado.usuario.deve_trocar_senha && !estado.usuario.segundo_fator_pendente);
  }

  function caixaAtual() {
    return estado.caixas[estado.caixaAtivaIdx] || null;
  }

  function caixaPessoal() {
    return estado.caixas.find((c) => c.tipo === 'pessoal') || caixaAtual();
  }

  function caixasEnvio() {
    return estado.caixas.filter((c) => c.papel === 'envio');
  }

  function lerEmailDoHash() {
    const bruto = (window.location.hash || '').replace(/^#/, '');
    if (!bruto) return;
    const params = new URLSearchParams(bruto);
    const email = (params.get('email') || '').trim().toLowerCase();
    if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      estado.emailLogin = email;
    }
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      // ignora em contextos sem history API
    }
  }

  function desconectarTempoReal() {
    if (fonteEventos) {
      try {
        fonteEventos.close();
      } catch {
        // ignora
      }
      fonteEventos = null;
    }
    if (timerSincronizacao) {
      clearInterval(timerSincronizacao);
      timerSincronizacao = null;
    }
    if (timerDebounceSse) {
      clearTimeout(timerDebounceSse);
      timerDebounceSse = null;
    }
  }

  function agendarSincronizacaoSse() {
    if (!sessaoPronta()) return;
    if (timerDebounceSse) clearTimeout(timerDebounceSse);
    timerDebounceSse = setTimeout(() => {
      timerDebounceSse = null;
      void sincronizarSilencioso();
    }, DEBOUNCE_SSE_MS);
  }

  function conectarTempoReal() {
    desconectarTempoReal();
    if (!sessaoPronta()) return;
    if (typeof EventSource !== 'undefined') {
      fonteEventos = new EventSource('/api/mail/eventos');
      fonteEventos.addEventListener('atualizar', () => {
        agendarSincronizacaoSse();
      });
    }
    timerSincronizacao = setInterval(() => {
      if (document.visibilityState === 'visible' && sessaoPronta()) {
        void sincronizarSilencioso();
      }
    }, INTERVALO_SINCRONIZACAO_MS);
  }

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      sessaoPronta() &&
      Date.now() - ultimaSincronizacaoMs >= INTERVALO_VISIBILIDADE_MS
    ) {
      void sincronizarSilencioso();
    }
  });

  window.addEventListener('beforeunload', () => {
    desconectarTempoReal();
  });

  async function iniciar() {
    lerEmailDoHash();
    desconectarTempoReal();
    estado.carregando = true;
    estado.erro = '';
    render();
    try {
      estado.usuario = await api('/api/mail/auth/eu');
      if (sessaoPronta()) {
        await carregarCaixasEThreads();
        conectarTempoReal();
      }
    } catch (e) {
      if (e && e.status === 401) {
        estado.usuario = null;
      } else {
        estado.erro = e?.message || 'Serviço temporariamente indisponível. Tente novamente em instantes.';
        if (!estado.usuario) estado.usuario = null;
      }
      if (!estado.usuario) {
        try {
          const sit = await api('/api/mail/auth/esqueci/situacao');
          estado.esqueciDisponivel = Boolean(sit && sit.esqueci_disponivel);
        } catch {
          estado.esqueciDisponivel = false;
        }
      }
    } finally {
      estado.carregando = false;
      render();
    }
  }

  async function carregarCaixasEThreads(opcoes = {}) {
    const r = await api('/api/mail/caixas');
    estado.caixas = r.caixas || [];
    estado.dominio = r.dominio || 'macuxifdv.com.br';
    if (estado.caixaAtivaIdx >= estado.caixas.length) estado.caixaAtivaIdx = 0;
    await carregarThreads(opcoes);
    ultimaSincronizacaoMs = Date.now();
  }

  async function carregarThreads(opcoes = {}) {
    const cx = caixaAtual();
    if (!cx) {
      estado.threads = [];
      estado.detalhe = null;
      return;
    }
    const qs = new URLSearchParams({
      caixa_tipo: cx.tipo,
      caixa_id: cx.id,
      pasta: estado.pasta,
      filtro: estado.filtro,
      q: estado.busca,
    });
    const r = await api(`/api/mail/threads?${qs.toString()}`);
    estado.threads = r.threads || [];
    if (opcoes.selecionarThreadId && estado.threads.some((t) => t.id === opcoes.selecionarThreadId)) {
      estado.threadSelecionadaId = opcoes.selecionarThreadId;
    }
    if (estado.threadSelecionadaId && !estado.threads.some((t) => t.id === estado.threadSelecionadaId)) {
      estado.threadSelecionadaId = null;
      estado.detalhe = null;
    }
    if (estado.threadSelecionadaId && opcoes.recarregarDetalhe) {
      const det = await api(`/api/mail/threads/${estado.threadSelecionadaId}`).catch(() => null);
      if (det) {
        estado.detalhe = det;
        const msgs = det.mensagens || [];
        if (msgs.length > 0) estado.mensagensExpandidas.add(msgs[msgs.length - 1].id);
      }
      return;
    }
    if (!estado.threadSelecionadaId && estado.threads.length > 0 && window.innerWidth > 820 && !opcoes.silencioso) {
      await abrirThread(estado.threads[0].id);
    }
  }

  async function abrirThread(id) {
    try {
      estado.erro = '';
      estado.threadSelecionadaId = id;
      estado.detalhe = await api(`/api/mail/threads/${id}`);
      estado.mensagensExpandidas = new Set();
      const msgs = estado.detalhe?.mensagens || [];
      if (msgs.length > 0) estado.mensagensExpandidas.add(msgs[msgs.length - 1].id);
      estado.mobileLeitura = true;
      // Atualiza contadores sem reabrir a thread
      const r = await api('/api/mail/caixas').catch(() => null);
      if (r?.caixas) estado.caixas = r.caixas;
      estado.threads = estado.threads.map((t) => (t.id === id ? { ...t, nao_lidas: 0 } : t));
      ultimaSincronizacaoMs = Date.now();
    } catch (e) {
      estado.erro = e?.message || 'Erro ao carregar conversa.';
    }
    render();
  }

  function usuarioEstaEditando() {
    if (estado.modalCompor || estado.modalAssinatura) return true;
    const ativo = document.activeElement;
    return Boolean(ativo && ativo.id === 'mail-busca');
  }

  async function sincronizarSilencioso(opcoes = {}) {
    if (!sessaoPronta()) return;
    if (sincronizandoEmFundo) {
      sincronizacaoPendente = true;
      return;
    }
    sincronizandoEmFundo = true;
    if (opcoes.feedbackManual) {
      estado.atualizandoManual = true;
      atualizarEstadoBotoesAtualizar();
    }
    try {
      const totalAntes = Number(estado.detalhe?.mensagens?.length || 0);
      const rCaixas = await api('/api/mail/caixas');
      estado.caixas = rCaixas.caixas || [];
      estado.dominio = rCaixas.dominio || estado.dominio;
      if (estado.caixaAtivaIdx >= estado.caixas.length) estado.caixaAtivaIdx = 0;

      // Sincroniza assinatura do compositor caso aberta e salva em outra aba
      if (estado.modalCompor) {
        const env = caixasEnvio();
        const cxSel = env[estado.modalCompor.deIdx] || caixaAtual();
        if (cxSel) {
          estado.modalCompor.assinaturaTexto = cxSel.assinatura_texto || '';
          estado.modalCompor.assinaturaHtml = cxSel.assinatura_html || '';
        }
      }

      const cx = caixaAtual();
      let detalheAtualizado = false;
      if (cx) {
        const qs = new URLSearchParams({
          caixa_tipo: cx.tipo,
          caixa_id: cx.id,
          pasta: estado.pasta,
          filtro: estado.filtro,
          q: estado.busca,
        });
        const rThreads = await api(`/api/mail/threads?${qs.toString()}`);
        estado.threads = rThreads.threads || [];
        if (estado.threadSelecionadaId) {
          const itemAtual = estado.threads.find((t) => t.id === estado.threadSelecionadaId);
          if (!itemAtual) {
            estado.threadSelecionadaId = null;
            estado.detalhe = null;
            detalheAtualizado = true;
          } else if (opcoes.forcarDetalhe || Number(itemAtual.total_mensagens) !== totalAntes) {
            const det = await api(`/api/mail/threads/${estado.threadSelecionadaId}`).catch(() => null);
            if (det) {
              estado.detalhe = det;
              const msgs = det.mensagens || [];
              if (msgs.length > 0) estado.mensagensExpandidas.add(msgs[msgs.length - 1].id);
              detalheAtualizado = true;
            }
          }
        }
      } else {
        estado.threads = [];
        estado.detalhe = null;
      }

      ultimaSincronizacaoMs = Date.now();

      if (usuarioEstaEditando()) {
        atualizarPaineisEmSegundoPlano(detalheAtualizado);
      } else {
        const listaEl = document.querySelector('.mail-lista-itens');
        const leituraEl = document.querySelector('.mail-leitura-corpo');
        const scrollLista = listaEl ? listaEl.scrollTop : 0;
        const scrollLeitura = leituraEl ? leituraEl.scrollTop : 0;
        render();
        const novaListaEl = document.querySelector('.mail-lista-itens');
        const novaLeituraEl = document.querySelector('.mail-leitura-corpo');
        if (novaListaEl) novaListaEl.scrollTop = scrollLista;
        if (novaLeituraEl) novaLeituraEl.scrollTop = scrollLeitura;
      }
    } catch (e) {
      if (e && e.status === 401) {
        desconectarTempoReal();
        estado.usuario = null;
        render();
      } else if (opcoes.feedbackManual) {
        estado.erro = e?.message || 'Não foi possível atualizar agora.';
        if (!usuarioEstaEditando()) render();
      }
    } finally {
      sincronizandoEmFundo = false;
      if (opcoes.feedbackManual) {
        estado.atualizandoManual = false;
        atualizarEstadoBotoesAtualizar();
      }
      if (sincronizacaoPendente) {
        sincronizacaoPendente = false;
        void sincronizarSilencioso();
      }
    }
  }

  function atualizarEstadoBotoesAtualizar() {
    ['btn-atualizar', 'btn-atualizar-mobile'].forEach((id) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = estado.atualizandoManual;
      btn.textContent = estado.atualizandoManual ? 'Atualizando...' : 'Atualizar';
    });
  }

  function abrirModalCompor(opcoes = {}) {
    const env = caixasEnvio();
    const cxAtiva = caixaAtual();
    const idxEncontrado = cxAtiva ? env.findIndex((c) => c.tipo === cxAtiva.tipo && c.id === cxAtiva.id) : -1;
    const deIdx = idxEncontrado >= 0 ? idxEncontrado : 0;
    const origem = env[deIdx] || cxAtiva;
    estado.modalAssinatura = null;
    estado.modalCompor = {
      deIdx,
      para: opcoes.para || '',
      cc: opcoes.cc || '',
      cco: opcoes.cco || '',
      assunto: opcoes.assunto || '',
      corpo: opcoes.corpo || '',
      threadId: opcoes.threadId || null,
      inReplyTo: opcoes.inReplyTo || null,
      references: opcoes.references || [],
      rascunhoId: null,
      anexos: [],
      assinaturaTexto: origem?.assinatura_texto || '',
      assinaturaHtml: origem?.assinatura_html || '',
      enviando: false,
      erro: '',
    };
    render();
  }

  function abrirModalAssinatura() {
    const pessoal = caixaPessoal();
    const imagemDataUrl = extrairImagemAssinaturaHtml(pessoal?.assinatura_html);
    const texto = String(pessoal?.assinatura_texto || '').trim() || extrairTextoAssinaturaHtml(pessoal?.assinatura_html);
    estado.modalAssinatura = {
      texto,
      imagemDataUrl,
      erroImagem: '',
      erro: '',
      salvando: false,
    };
    render();
  }

  function renderAuth() {
    if (estado.usuario && estado.usuario.deve_trocar_senha) {
      const ehTemporaria = estado.usuario.motivo_troca === 'temporaria';
      $app.innerHTML = `
        <div class="mail-auth-wrap">
          <form class="mail-auth-card" id="form-troca-senha">
            <div class="mail-auth-topo">
              <img src="/icon.svg" alt="Macuxi Mail">
              <div><strong>Macuxi Mail</strong><div class="mail-auth-sub">${ehTemporaria ? 'Recuperação · Troca obrigatória' : 'Primeiro acesso · Troca obrigatória'}</div></div>
            </div>
            <div class="mail-auth-corpo">
              ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
              <div class="mail-campo">
                <label>Nova senha (mínimo 8 caracteres)<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
                <input class="mail-input" type="password" name="senha_nova" required aria-required="true" minlength="8" autocomplete="new-password">
              </div>
              <div class="mail-campo">
                <label>Confirmar nova senha<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
                <input class="mail-input" type="password" name="senha_conf" required aria-required="true" minlength="8" autocomplete="new-password">
              </div>
              <div class="mail-auth-acoes">
                <button class="mx-botao" type="submit">Salvar nova senha</button>
              </div>
            </div>
          </form>
        </div>`;
      document.getElementById('form-troca-senha').onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.currentTarget);
        const nova = String(fd.get('senha_nova') || '');
        const conf = String(fd.get('senha_conf') || '');
        if (nova !== conf) {
          estado.erro = 'As senhas não conferem.';
          render();
          return;
        }
        try {
          estado.erro = '';
          await api('/api/mail/auth/trocar-senha', { method: 'POST', body: JSON.stringify({ senha_nova: nova }) });
          await iniciar();
        } catch (e) {
          estado.erro = e.message;
          render();
        }
      };
      return;
    }

    if (estado.usuario && estado.usuario.segundo_fator_pendente) {
      $app.innerHTML = `
        <div class="mail-auth-wrap">
          <form class="mail-auth-card" id="form-2fa">
            <div class="mail-auth-topo">
              <img src="/icon.svg" alt="Macuxi Mail">
              <div><strong>Macuxi Mail</strong><div class="mail-auth-sub">Verificação em 2 etapas</div></div>
            </div>
            <div class="mail-auth-corpo">
              ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
              <div class="mail-campo">
                <label>Código do autenticador (6 dígitos)<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
                <input class="mail-input mono" type="text" name="codigo" inputmode="numeric" maxlength="6" required aria-required="true">
              </div>
              <div class="mail-auth-acoes">
                <button class="mx-botao" type="submit">Verificar</button>
              </div>
            </div>
          </form>
        </div>`;
      document.getElementById('form-2fa').onsubmit = async (ev) => {
        ev.preventDefault();
        const codigo = String(new FormData(ev.currentTarget).get('codigo') || '').trim();
        try {
          estado.erro = '';
          await api('/api/mail/auth/totp/verificar', { method: 'POST', body: JSON.stringify({ codigo }) });
          await iniciar();
        } catch (e) {
          estado.erro = e.message;
          render();
        }
      };
      return;
    }

    if (estado.telaAuth === 'esqueci') {
      const passo = estado.esqueciPasso || 'email';
      const dica = estado.esqueciEmailMascarado || '';
      const corpoEsqueci = estado.esqueciEnviado
        ? `<div class="mail-aviso">${esc(estado.esqueciMensagem || 'Se o e-mail estiver cadastrado, enviamos as instruções.')}</div>
           <div class="mail-auth-acoes">
             <button class="mx-botao" type="button" id="btn-voltar-entrar">Voltar para entrar</button>
           </div>`
        : passo === 'confirmar_email'
          ? `<div class="mail-aviso">${
              dica
                ? `Informe seu e-mail pessoal de recuperação (${esc(dica)}) para receber a senha temporária.`
                : 'Informe seu e-mail pessoal de recuperação cadastrado para receber a senha temporária.'
            }</div>
             <div class="mail-campo">
               <label>Repita o e-mail de recuperação<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
               <input class="mail-input" type="email" name="email_recuperacao" value="${esc(estado.esqueciEmailRecuperacao || '')}" placeholder="nome@exemplo.com.br" required aria-required="true" autocomplete="email">
             </div>
             <div class="mail-auth-acoes">
               <button class="mx-botao" type="submit">Enviar senha temporária</button>
               <button class="mx-botao-secundario" type="button" id="btn-voltar-passo-email">Voltar</button>
             </div>`
          : passo === 'cadastrar_recuperacao'
            ? `<div class="mail-aviso">Ainda não há e-mail pessoal de recuperação cadastrado. Valide sua data de nascimento para cadastrar e receber a senha temporária.</div>
               <div class="mail-campo">
                 <label>Data de nascimento<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
                 <input class="mail-input" type="text" name="data_nascimento" value="${esc(estado.esqueciDataNascimento || '')}" placeholder="DD/MM/AAAA" maxlength="10" inputmode="numeric" required aria-required="true">
               </div>
               <div class="mail-campo">
                 <label>E-mail pessoal de recuperação<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
                 <input class="mail-input" type="email" name="email_recuperacao" value="${esc(estado.esqueciEmailRecuperacao || '')}" placeholder="nome@exemplo.com.br" required aria-required="true" autocomplete="email">
               </div>
               <div class="mail-auth-acoes">
                 <button class="mx-botao" type="submit">Validar e enviar senha temporária</button>
                 <button class="mx-botao-secundario" type="button" id="btn-voltar-passo-email">Voltar</button>
               </div>`
            : `<div class="mail-campo">
                 <label>E-mail de acesso<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
                 <input class="mail-input" type="email" name="email" value="${esc(estado.emailLogin)}" placeholder="nome@macuxifdv.com.br" required aria-required="true" autocomplete="username">
               </div>
               <div class="mail-auth-acoes">
                 <button class="mx-botao" type="submit">Continuar</button>
                 <button class="mx-botao-secundario" type="button" id="btn-voltar-entrar">Voltar para entrar</button>
               </div>`;

      $app.innerHTML = `
        <div class="mail-auth-wrap">
          <form class="mail-auth-card" id="form-esqueci">
            <div class="mail-auth-topo">
              <img src="/icon.svg" alt="Macuxi Mail">
              <div><strong>Macuxi Mail</strong><div class="mail-auth-sub">Recuperar acesso</div></div>
            </div>
            <div class="mail-auth-corpo">
              ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
              ${corpoEsqueci}
            </div>
          </form>
        </div>`;

      const inputData = document.querySelector('#form-esqueci input[name="data_nascimento"]');
      if (inputData) {
        inputData.addEventListener('input', (ev) => {
          const dig = String(ev.target.value || '').replace(/\D/g, '').slice(0, 8);
          let fmt = dig;
          if (dig.length > 4) fmt = `${dig.slice(0, 2)}/${dig.slice(2, 4)}/${dig.slice(4)}`;
          else if (dig.length > 2) fmt = `${dig.slice(0, 2)}/${dig.slice(2)}`;
          ev.target.value = fmt;
        });
      }

      const btnVoltar = document.getElementById('btn-voltar-entrar');
      if (btnVoltar) {
        btnVoltar.onclick = () => {
          estado.telaAuth = 'entrar';
          estado.esqueciEnviado = false;
          estado.esqueciMensagem = '';
          estado.esqueciPasso = 'email';
          estado.esqueciEmailMascarado = '';
          estado.esqueciEmailRecuperacao = '';
          estado.esqueciDataNascimento = '';
          estado.erro = '';
          render();
        };
      }
      const btnVoltarPasso = document.getElementById('btn-voltar-passo-email');
      if (btnVoltarPasso) {
        btnVoltarPasso.onclick = () => {
          estado.esqueciPasso = 'email';
          estado.esqueciEmailMascarado = '';
          estado.erro = '';
          render();
        };
      }
      const formEsqueci = document.getElementById('form-esqueci');
      if (formEsqueci && !estado.esqueciEnviado) {
        formEsqueci.onsubmit = async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.currentTarget);
          try {
            estado.erro = '';
            if (passo === 'email') {
              const email = String(fd.get('email') || '').trim().toLowerCase();
              estado.emailLogin = email;
              const consulta = await api('/api/mail/auth/esqueci/consultar', {
                method: 'POST',
                body: JSON.stringify({ email }),
              });
              estado.esqueciPasso = consulta && consulta.modo === 'cadastrar_recuperacao' ? 'cadastrar_recuperacao' : 'confirmar_email';
              estado.esqueciEmailMascarado = (consulta && consulta.email_mascarado) || '';
              render();
              return;
            }
            const emailRecuperacao = String(fd.get('email_recuperacao') || '').trim().toLowerCase();
            const dataNascimento = String(fd.get('data_nascimento') || '').trim();
            estado.esqueciEmailRecuperacao = emailRecuperacao;
            estado.esqueciDataNascimento = dataNascimento;
            const payload = {
              email: estado.emailLogin,
              email_recuperacao: emailRecuperacao,
              ...(passo === 'cadastrar_recuperacao' ? { data_nascimento: dataNascimento } : {}),
            };
            const res = await api('/api/mail/auth/esqueci', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            estado.esqueciEnviado = true;
            estado.esqueciMensagem = (res && res.mensagem) || 'Se o e-mail estiver cadastrado, enviamos as instruções.';
            render();
          } catch (e) {
            estado.erro = e.message;
            render();
          }
        };
      }
      return;
    }

    $app.innerHTML = `
      <div class="mail-auth-wrap">
        <form class="mail-auth-card" id="form-login">
          <div class="mail-auth-topo">
            <img src="/icon.svg" alt="Macuxi Mail">
            <div><strong>Macuxi Mail</strong><div class="mail-auth-sub">Webmail corporativo · *.macuxifdv.com.br</div></div>
          </div>
          <div class="mail-auth-corpo">
            ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
            <div class="mail-campo">
              <label>E-mail corporativo<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
              <input class="mail-input" type="email" name="email" value="${esc(estado.emailLogin)}" placeholder="usuario@empresa.macuxifdv.com.br" required aria-required="true" autocomplete="username">
            </div>
            <div class="mail-campo">
              <label>Senha<span class="mx-obrigatorio-ast" aria-hidden="true"></span></label>
              <input class="mail-input" type="password" name="senha" required aria-required="true" autocomplete="current-password">
            </div>
            <div class="mail-auth-acoes">
              <button class="mx-botao" type="submit">Entrar</button>
              ${
                estado.esqueciDisponivel
                  ? '<button class="mx-botao-secundario" type="button" id="btn-esqueci-senha">Esqueci minha senha</button>'
                  : ''
              }
            </div>
          </div>
        </form>
      </div>`;
    const btnEsqueci = document.getElementById('btn-esqueci-senha');
    if (btnEsqueci) {
      btnEsqueci.onclick = () => {
        const inputEmail = document.querySelector('#form-login input[name="email"]');
        if (inputEmail && inputEmail.value) estado.emailLogin = String(inputEmail.value).trim().toLowerCase();
        estado.telaAuth = 'esqueci';
        estado.esqueciEnviado = false;
        estado.esqueciMensagem = '';
        estado.esqueciPasso = 'email';
        estado.esqueciEmailMascarado = '';
        estado.esqueciEmailRecuperacao = '';
        estado.esqueciDataNascimento = '';
        estado.erro = '';
        render();
      };
    }
    document.getElementById('form-login').onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.currentTarget);
      const emailDigitado = String(fd.get('email') || '').trim().toLowerCase();
      estado.emailLogin = emailDigitado;
      try {
        estado.erro = '';
        await api('/api/mail/auth/entrar', {
          method: 'POST',
          body: JSON.stringify({ email: emailDigitado, senha: fd.get('senha') }),
        });
        await iniciar();
      } catch (e) {
        estado.erro = e.message;
        render();
      }
    };
  }

  function executarAcao(fn) {
    return (async () => {
      try {
        estado.erro = '';
        await fn();
      } catch (e) {
        estado.erro = e?.message || 'Serviço temporariamente indisponível. Tente novamente em instantes.';
      }
      render();
    })();
  }

  function montarRailScrollHtml() {
    const cx = caixaAtual();
    const listaCaixasHtml = estado.caixas
      .map((c, idx) => {
        const local = c.email.split('@')[0] + '@';
        const rotulo = c.tipo === 'pessoal' ? `${local} (pessoal)` : local;
        return `<button class="mail-rail-item ${idx === estado.caixaAtivaIdx ? 'ativo' : ''}" data-caixa-idx="${idx}">
          <span>${esc(rotulo)}</span>
          ${c.nao_lidas > 0 ? `<span class="mail-badge num">${c.nao_lidas}</span>` : ''}
        </button>`;
      })
      .join('');

    const listaPastasHtml = ['entrada', 'enviados', 'rascunhos', 'arquivados', 'lixeira']
      .map((p) => {
        const cont = cx?.pastas?.[p];
        const num = p === 'entrada' ? cont?.nao_lidas || 0 : p === 'rascunhos' ? cont?.total || 0 : 0;
        return `<button class="mail-rail-item ${estado.pasta === p ? 'ativo' : ''}" data-pasta="${p}">
          <span>${esc(PASTAS_ROTULO[p])}</span>
          ${num > 0 ? `<span class="mail-badge num">${num}</span>` : ''}
        </button>`;
      })
      .join('');

    return `
      <div class="mail-rail-secao">CAIXAS · @${esc(estado.dominio.toUpperCase())}</div>
      ${listaCaixasHtml}
      <div class="mail-rail-secao" style="margin-top:10px">PASTAS</div>
      ${listaPastasHtml}
    `;
  }

  function montarThreadsHtml() {
    if (estado.threads.length === 0) {
      return `<div class="mail-vazio">Nenhuma conversa nesta pasta.</div>`;
    }
    return estado.threads
      .map((t) => {
        const naoLida = Number(t.nao_lidas) > 0;
        const sel = t.id === estado.threadSelecionadaId;
        const rem = t.ultimo_remetente_nome || t.ultimo_remetente_email || 'Desconhecido';
        const qtd = Number(t.total_mensagens) > 1 ? ` (${t.total_mensagens})` : '';
        return `<button class="mail-thread-item ${naoLida ? 'nao-lida' : ''} ${sel ? 'selecionada' : ''}" data-thread-id="${t.id}">
          <div class="mail-thread-l1">
            <span class="mail-thread-rem">${esc(rem + qtd)}</span>
            <span class="mail-thread-hora num">${t.tem_anexo ? '📎 ' : ''}${esc(formatarHora(t.ultima_mensagem_em))}</span>
          </div>
          <div class="mail-thread-assunto">${esc(t.assunto || '(sem assunto)')}</div>
          <div class="mail-thread-trecho">${esc(t.trecho || '')}</div>
        </button>`;
      })
      .join('');
  }

  function montarLeituraHtml() {
    const cx = caixaAtual();
    const msgs = estado.detalhe?.mensagens || [];
    if (!estado.detalhe) {
      return `<div class="mail-vazio">Selecione uma conversa para ler.</div>`;
    }
    return `
      <div class="mail-leitura-topo">
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <button class="mx-botao-secundario mail-mobile-voltar" id="btn-mobile-voltar">← Voltar</button>
          <h1 class="mail-leitura-assunto">${esc(estado.detalhe.thread.assunto)}</h1>
        </div>
        <span class="mail-leitura-meta">${esc(cx?.email || '')} · ${msgs.length} ${msgs.length === 1 ? 'mensagem' : 'mensagens'}</span>
      </div>
      <div class="mail-leitura-corpo">
        ${msgs
          .map((m) => {
            const expandida = estado.mensagensExpandidas.has(m.id);
            const remNome = m.remetente_nome || m.remetente_email;
            if (!expandida) {
              return `<div class="mail-msg-card">
                <button class="mail-msg-colapsada" data-expandir-msg="${m.id}">
                  <span class="mail-avatar-escuro">${esc(iniciais(remNome))}</span>
                  <strong>${esc(remNome)}</strong>
                  <span class="mail-msg-colapsada-trecho">${esc(String(m.corpo_texto || '').slice(0, 120))}</span>
                  <span class="mail-thread-hora num">${esc(formatarHora(m.enviada_em))}</span>
                </button>
              </div>`;
            }
            const paraStr = (m.para || []).map((x) => x.email).join(', ');
            const ccStr = (m.cc || []).map((x) => x.email).join(', ');
            const liberada = estado.imagensLiberadas.has(m.id);
            let htmlCorpo = m.corpo_html_sanitizado || `<p>${esc(m.corpo_texto || '')}</p>`;
            if (liberada) {
              htmlCorpo = htmlCorpo.replace(/data-mx-src="([^"]+)"\s*data-mx-bloqueada="1"/g, 'src="$1"');
            }
            const anexosHtml =
              (m.anexos || []).length === 0
                ? ''
                : `<div class="mail-msg-anexos">${m.anexos
                    .map(
                      (a) => `<div class="mail-anexo-card">
                        <div>
                          <div class="mail-anexo-nome">${esc(a.nome_arquivo)}</div>
                          <div class="mail-anexo-tam num">${esc(formatarBytes(a.tamanho_bytes))}</div>
                        </div>
                        <a class="mail-anexo-link" href="/api/mail/anexos/${a.id}" target="_blank" rel="noopener">Baixar</a>
                      </div>`,
                    )
                    .join('')}</div>`;
            return `<div class="mail-msg-card">
              <div class="mail-msg-cab">
                <div class="mail-msg-cab-esq">
                  <span class="mail-avatar-escuro">${esc(iniciais(remNome))}</span>
                  <div>
                    <div><strong>${esc(remNome)}</strong> <span class="mail-msg-dest">&lt;${esc(m.remetente_email)}&gt;</span></div>
                    <div class="mail-msg-dest">Para: ${esc(paraStr)}${ccStr ? ` · Cc: ${esc(ccStr)}` : ''}</div>
                  </div>
                </div>
                <span class="mail-thread-hora num">${esc(formatarHora(m.enviada_em))}</span>
              </div>
              ${
                m.tem_imagem_externa && !liberada
                  ? `<div class="mail-aviso-imagens">
                      <span>Imagens externas bloqueadas nesta mensagem.</span>
                      <button class="mx-botao-secundario" style="height:28px;font-size:12px" data-carregar-img="${m.id}">Carregar imagens</button>
                    </div>`
                  : ''
              }
              <div class="mail-msg-html">${htmlCorpo}</div>
              ${anexosHtml}
            </div>`;
          })
          .join('')}
      </div>
      <div class="mail-barra-acoes">
        <div class="mail-barra-esq">
          <button class="mx-botao" id="btn-responder">Responder</button>
          <button class="mx-botao-secundario" id="btn-responder-todos">Responder a todos</button>
          <button class="mx-botao-secundario" id="btn-encaminhar">Encaminhar</button>
          <button class="mx-botao-secundario" id="btn-arquivar">Arquivar</button>
        </div>
        <button class="mx-botao-destrutivo" id="btn-excluir">Excluir</button>
      </div>`;
  }

  function vincularEventosRail(raiz) {
    if (!raiz) return;
    raiz.querySelectorAll('[data-caixa-idx]').forEach((el) => {
      el.onclick = () =>
        executarAcao(async () => {
          estado.caixaAtivaIdx = Number(el.getAttribute('data-caixa-idx'));
          estado.threadSelecionadaId = null;
          estado.detalhe = null;
          estado.mobileLeitura = false;
          await carregarThreads();
        });
    });
    raiz.querySelectorAll('[data-pasta]').forEach((el) => {
      el.onclick = () =>
        executarAcao(async () => {
          estado.pasta = el.getAttribute('data-pasta');
          estado.threadSelecionadaId = null;
          estado.detalhe = null;
          estado.mobileLeitura = false;
          await carregarThreads();
        });
    });
  }

  function vincularEventosThreads(raiz) {
    if (!raiz) return;
    raiz.querySelectorAll('[data-thread-id]').forEach((el) => {
      el.onclick = () => abrirThread(el.getAttribute('data-thread-id'));
    });
  }

  function vincularEventosLeitura(raiz) {
    if (!raiz) return;
    const cx = caixaAtual();
    const msgs = estado.detalhe?.mensagens || [];
    const ultimaMsg = msgs[msgs.length - 1] || null;

    raiz.querySelectorAll('[data-expandir-msg]').forEach((el) => {
      el.onclick = () => {
        estado.mensagensExpandidas.add(el.getAttribute('data-expandir-msg'));
        render();
      };
    });
    raiz.querySelectorAll('[data-carregar-img]').forEach((el) => {
      el.onclick = () => {
        estado.imagensLiberadas.add(el.getAttribute('data-carregar-img'));
        render();
      };
    });
    const btnVoltar = raiz.querySelector('#btn-mobile-voltar');
    if (btnVoltar) {
      btnVoltar.onclick = () => {
        estado.mobileLeitura = false;
        render();
      };
    }

    if (estado.detalhe && ultimaMsg) {
      const btnResp = raiz.querySelector('#btn-responder');
      if (btnResp) {
        btnResp.onclick = () =>
          abrirModalCompor({
            para: ultimaMsg.remetente_email,
            assunto: /^re:/i.test(estado.detalhe.thread.assunto)
              ? estado.detalhe.thread.assunto
              : `Re: ${estado.detalhe.thread.assunto}`,
            threadId: estado.detalhe.thread.id,
            inReplyTo: ultimaMsg.message_id || undefined,
            references: [...(ultimaMsg.references_ids || []), ...(ultimaMsg.message_id ? [ultimaMsg.message_id] : [])],
          });
      }
      const btnRespTodos = raiz.querySelector('#btn-responder-todos');
      if (btnRespTodos) {
        btnRespTodos.onclick = () => {
          const todosCc = [...(ultimaMsg.para || []), ...(ultimaMsg.cc || [])]
            .map((x) => x.email)
            .filter((e) => e !== cx?.email && e !== ultimaMsg.remetente_email);
          abrirModalCompor({
            para: ultimaMsg.remetente_email,
            cc: [...new Set(todosCc)].join(', '),
            assunto: /^re:/i.test(estado.detalhe.thread.assunto)
              ? estado.detalhe.thread.assunto
              : `Re: ${estado.detalhe.thread.assunto}`,
            threadId: estado.detalhe.thread.id,
            inReplyTo: ultimaMsg.message_id || undefined,
            references: [...(ultimaMsg.references_ids || []), ...(ultimaMsg.message_id ? [ultimaMsg.message_id] : [])],
          });
        };
      }
      const btnEnc = raiz.querySelector('#btn-encaminhar');
      if (btnEnc) {
        btnEnc.onclick = () =>
          abrirModalCompor({
            assunto: /^enc:/i.test(estado.detalhe.thread.assunto)
              ? estado.detalhe.thread.assunto
              : `Enc: ${estado.detalhe.thread.assunto}`,
            corpo: `\n\n--- Mensagem encaminhada ---\nDe: ${ultimaMsg.remetente_email}\n\n${ultimaMsg.corpo_texto || ''}`,
          });
      }
      const btnArq = raiz.querySelector('#btn-arquivar');
      if (btnArq) {
        btnArq.onclick = () =>
          executarAcao(async () => {
            await api(`/api/mail/threads/${estado.detalhe.thread.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ pasta: 'arquivados' }),
            });
            estado.threadSelecionadaId = null;
            estado.detalhe = null;
            estado.mobileLeitura = false;
            await carregarCaixasEThreads();
          });
      }
      const btnExc = raiz.querySelector('#btn-excluir');
      if (btnExc) {
        btnExc.onclick = () =>
          executarAcao(async () => {
            await api(`/api/mail/threads/${estado.detalhe.thread.id}`, { method: 'DELETE' });
            estado.threadSelecionadaId = null;
            estado.detalhe = null;
            estado.mobileLeitura = false;
            await carregarCaixasEThreads();
          });
      }
    }
  }

  /**
   * Atualiza rail, contadores, lista de threads e painel de leitura em segundo plano
   * SEM destruir modais abertos (compositor / assinatura) nem tirar o foco da busca.
   */
  function atualizarPaineisEmSegundoPlano(detalheAtualizado) {
    const railScroll = document.getElementById('mail-rail-scroll-body');
    if (railScroll) {
      const scrollRail = railScroll.scrollTop;
      railScroll.innerHTML = montarRailScrollHtml();
      railScroll.scrollTop = scrollRail;
      vincularEventosRail(railScroll);
    }

    const mobileSel = document.getElementById('mobile-caixa-sel');
    if (mobileSel) {
      mobileSel.innerHTML = estado.caixas
        .map(
          (c, idx) =>
            `<option value="${idx}" ${idx === estado.caixaAtivaIdx ? 'selected' : ''}>${esc(c.email.split('@')[0] + '@')}${c.nao_lidas > 0 ? ` (${c.nao_lidas})` : ''}</option>`,
        )
        .join('');
    }

    const naoLidasBtn = document.getElementById('mail-filtro-nao-lidas');
    if (naoLidasBtn) {
      const naoLidasPasta = estado.threads.filter((t) => Number(t.nao_lidas) > 0).length;
      naoLidasBtn.textContent = `Não lidas (${naoLidasPasta})`;
    }

    const listaEl = document.getElementById('mail-lista-itens-body');
    if (listaEl) {
      const scrollLista = listaEl.scrollTop;
      listaEl.innerHTML = montarThreadsHtml();
      listaEl.scrollTop = scrollLista;
      vincularEventosThreads(listaEl);
    }

    if (detalheAtualizado) {
      const leituraCol = document.getElementById('mail-leitura-col');
      if (leituraCol) {
        const corpoAntes = leituraCol.querySelector('.mail-leitura-corpo');
        const scrollLeitura = corpoAntes ? corpoAntes.scrollTop : 0;
        leituraCol.innerHTML = montarLeituraHtml();
        const corpoDepois = leituraCol.querySelector('.mail-leitura-corpo');
        if (corpoDepois) corpoDepois.scrollTop = scrollLeitura;
        vincularEventosLeitura(leituraCol);
      }
    }

    // Se o compositor estiver aberto, atualiza também o bloco de assinatura sem mexer nos inputs
    if (estado.modalCompor) {
      const prevEl = document.getElementById('cmp-assinatura-preview');
      if (prevEl) {
        const htmlAss = renderizarPreviewAssinatura(
          estado.modalCompor.assinaturaTexto,
          estado.modalCompor.assinaturaHtml,
        );
        prevEl.innerHTML = htmlAss;
        prevEl.style.display = htmlAss ? '' : 'none';
      }
    }
  }

  function renderWebmail() {
    const u = estado.usuario.conta;
    const naoLidasPasta = estado.threads.filter((t) => Number(t.nao_lidas) > 0).length;
    const railScrollHtml = montarRailScrollHtml();
    const threadsHtml = montarThreadsHtml();
    const leituraHtml = montarLeituraHtml();

    const modalComporHtml = !estado.modalCompor
      ? ''
      : (() => {
          const mc = estado.modalCompor;
          const totalBytes = mc.anexos.reduce((s, a) => s + a.tamanho_bytes, 0);
          const assinaturaPreviewHtml = renderizarPreviewAssinatura(mc.assinaturaTexto, mc.assinaturaHtml);
          return `<div class="mail-modal-fundo" id="modal-compor-fundo">
            <div class="mail-modal">
              <div class="mail-modal-cab">
                <h2>Novo e-mail</h2>
                <button class="mail-modal-fechar" id="btn-fechar-compor" aria-label="Fechar">×</button>
              </div>
              <div class="mail-modal-corpo">
                ${mc.erro ? `<div class="mail-erro">${esc(mc.erro)}</div>` : ''}
                <div class="mail-grid-2">
                  <div class="mail-campo">
                    <label for="cmp-de">De</label>
                    <select class="mail-select" id="cmp-de">
                      ${caixasEnvio()
                        .map(
                          (c, idx) =>
                            `<option value="${idx}" ${idx === mc.deIdx ? 'selected' : ''}>${esc(c.email)}${c.tipo === 'compartilhada' ? ' (Caixa compartilhada)' : ' (Pessoal)'}</option>`,
                        )
                        .join('')}
                    </select>
                  </div>
                  <div class="mail-campo">
                    <label for="cmp-para">Para</label>
                    <input class="mail-input" id="cmp-para" value="${esc(mc.para)}" placeholder="destinatario@empresa.com.br">
                  </div>
                </div>
                <div class="mail-grid-2">
                  <div class="mail-campo">
                    <label for="cmp-cc">Cc</label>
                    <input class="mail-input" id="cmp-cc" value="${esc(mc.cc)}" placeholder="Opcional">
                  </div>
                  <div class="mail-campo">
                    <label for="cmp-cco">Cco</label>
                    <input class="mail-input" id="cmp-cco" value="${esc(mc.cco)}" placeholder="Opcional">
                  </div>
                </div>
                <div class="mail-campo">
                  <label for="cmp-assunto">Assunto</label>
                  <input class="mail-input" id="cmp-assunto" value="${esc(mc.assunto)}">
                </div>
                <div class="mail-editor-box">
                  <div class="mail-editor-toolbar">
                    <button type="button" class="mail-editor-btn" data-fmt="bold">N</button>
                    <button type="button" class="mail-editor-btn" data-fmt="italic">I</button>
                    <button type="button" class="mail-editor-btn" data-fmt="list">• Lista</button>
                    <button type="button" class="mail-editor-btn" data-fmt="link">Link</button>
                  </div>
                  <textarea class="mail-editor-area" id="cmp-corpo" placeholder="Escreva sua mensagem...">${esc(mc.corpo)}</textarea>
                  <div class="mail-editor-assinatura" id="cmp-assinatura-preview" ${assinaturaPreviewHtml ? '' : 'style="display:none"'}>${assinaturaPreviewHtml}</div>
                </div>
                <div class="mail-anexos-barra">
                  <div style="display:flex;flex-wrap:wrap;gap:6px">
                    ${mc.anexos
                      .map(
                        (a, idx) =>
                          `<span class="mail-chip-anexo">${esc(a.nome_arquivo)} <span class="num">${esc(formatarBytes(a.tamanho_bytes))}</span> <button type="button" data-rem-anexo="${idx}">×</button></span>`,
                      )
                      .join('') || '<span style="color:var(--mx-cor-texto-apoio);font-size:12px">Nenhum anexo selecionado</span>'}
                  </div>
                  <span class="num" style="font-size:12px;color:var(--mx-cor-texto-apoio)">${esc(formatarBytes(totalBytes))} de 25 MB</span>
                </div>
                <input type="file" id="cmp-file" style="display:none">
              </div>
              <div class="mail-modal-rodape">
                <div class="mail-barra-esq">
                  <button class="mx-botao" id="btn-enviar-email" ${mc.enviando ? 'disabled' : ''}>${mc.enviando ? 'Enviando...' : 'Enviar'}</button>
                  <button class="mx-botao-secundario" id="btn-salvar-rascunho">Salvar rascunho</button>
                  <button class="mx-botao-secundario" id="btn-anexar">Anexar</button>
                </div>
                <button class="mx-botao-destrutivo" id="btn-descartar">Descartar</button>
              </div>
            </div>
          </div>`;
        })();

    const modalAssinaturaHtml = !estado.modalAssinatura
      ? ''
      : (() => {
          const ma = estado.modalAssinatura;
          const previewFinal = montarAssinaturaHtml(ma.texto, ma.imagemDataUrl);
          return `<div class="mail-modal-fundo" id="modal-assinatura-fundo">
            <div class="mail-modal mail-modal-assinatura" role="dialog" aria-modal="true" aria-labelledby="titulo-modal-assinatura">
              <div class="mail-modal-cab">
                <h2 id="titulo-modal-assinatura">Minha assinatura</h2>
                <button class="mail-modal-fechar" id="btn-fechar-assinatura" aria-label="Fechar" ${ma.salvando ? 'disabled' : ''}>×</button>
              </div>
              <div class="mail-modal-corpo">
                ${ma.erro ? `<div class="mail-erro" role="alert">${esc(ma.erro)}</div>` : ''}
                <div class="mail-campo">
                  <label for="ass-texto">Texto da assinatura</label>
                  <textarea class="mail-textarea" id="ass-texto" rows="4" maxlength="4000" placeholder="Ex.: João Silva&#10;Comercial · Macuxi" ${ma.salvando ? 'disabled' : ''}>${esc(ma.texto)}</textarea>
                  <div class="mail-assinatura-imagem-barra">
                    <input type="file" id="ass-file" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none" ${ma.salvando ? 'disabled' : ''}>
                    <button type="button" class="mx-botao-secundario" id="btn-ass-anexar-img" ${ma.salvando ? 'disabled' : ''}>Anexar imagem</button>
                    ${
                      ma.imagemDataUrl
                        ? `<button type="button" class="mx-botao-secundario" id="btn-ass-remover-img" ${ma.salvando ? 'disabled' : ''}>Remover imagem</button>`
                        : ''
                    }
                    <span class="mail-assinatura-nota">PNG, JPG, WebP ou GIF até 350 KB.</span>
                  </div>
                  ${ma.erroImagem ? `<div class="mail-erro" role="alert" style="margin-top:8px">${esc(ma.erroImagem)}</div>` : ''}
                  ${
                    ma.imagemDataUrl
                      ? `<div class="mail-assinatura-preview-img">
                          <img src="${ma.imagemDataUrl}" alt="Pré-visualização da imagem da assinatura">
                        </div>`
                      : ''
                  }
                </div>
                <div class="mail-assinatura-preview-box">
                  <div class="mail-assinatura-preview-titulo">Pré-visualização da assinatura</div>
                  <div class="mail-assinatura-preview-conteudo" id="ass-preview-final">
                    ${previewFinal || '<span class="mail-assinatura-preview-vazia">Nenhuma assinatura configurada.</span>'}
                  </div>
                </div>
              </div>
              <div class="mail-modal-rodape">
                <div class="mail-barra-esq">
                  <button type="button" class="mx-botao" id="btn-salvar-assinatura" ${ma.salvando ? 'disabled' : ''}>${ma.salvando ? 'Salvando...' : 'Salvar assinatura'}</button>
                </div>
                <button type="button" class="mx-botao-secundario" id="btn-cancelar-assinatura" ${ma.salvando ? 'disabled' : ''}>Cancelar</button>
              </div>
            </div>
          </div>`;
        })();

    $app.innerHTML = `
      <header class="mail-topbar">
        <div class="mail-brand">
          <img src="/icon.svg" alt="Macuxi Mail">
          <span class="mail-brand-texto">Macuxi <span class="mail-brand-sub">MAIL</span></span>
        </div>
        <select class="mail-mobile-switcher" id="mobile-caixa-sel" aria-label="Caixa">
          ${estado.caixas
            .map(
              (c, idx) =>
                `<option value="${idx}" ${idx === estado.caixaAtivaIdx ? 'selected' : ''}>${esc(c.email.split('@')[0] + '@')}${c.nao_lidas > 0 ? ` (${c.nao_lidas})` : ''}</option>`,
            )
            .join('')}
        </select>
        <div class="mail-search-wrap">
          <input class="mail-search" id="mail-busca" type="search" value="${esc(estado.busca)}" placeholder="Buscar por assunto, remetente ou anexo">
        </div>
        <div class="mail-user">
          <span class="mail-avatar">${esc(iniciais(u.nome))}</span>
          <div class="mail-user-meta">
            <span class="mail-user-nome">${esc(u.nome)}</span>
            <span class="mail-user-email">${esc(u.email)}</span>
          </div>
          <button class="mail-link-sair" id="btn-sair">Sair</button>
        </div>
      </header>
      ${estado.erro ? `<div class="mail-erro" role="alert" style="margin:8px 16px 0">${esc(estado.erro)}</div>` : ''}

      <main class="mail-shell ${estado.mobileLeitura ? 'mobile-leitura' : ''}">
        <aside class="mail-rail">
          <div class="mail-rail-scroll" id="mail-rail-scroll-body">
            ${railScrollHtml}
          </div>
          <div class="mail-rail-footer">
            <button class="mx-botao" id="btn-escrever">+ Escrever</button>
            <div class="mail-rail-footer-sec">
              <button class="mx-botao-secundario" id="btn-assinatura">Assinatura</button>
              <button class="mx-botao-secundario" id="btn-atualizar" ${estado.atualizandoManual ? 'disabled' : ''}>${estado.atualizandoManual ? 'Atualizando...' : 'Atualizar'}</button>
            </div>
          </div>
        </aside>

        <section class="mail-lista-col">
          <div class="mail-lista-topo">
            <span class="mail-lista-titulo">${esc(PASTAS_ROTULO[estado.pasta])}</span>
            <div class="mail-filtro-abas">
              <button class="mail-filtro-aba ${estado.filtro === 'todas' ? 'ativo' : ''}" data-filtro="todas">Todas</button>
              <button class="mail-filtro-aba ${estado.filtro === 'nao_lidas' ? 'ativo' : ''}" id="mail-filtro-nao-lidas" data-filtro="nao_lidas">Não lidas (${naoLidasPasta})</button>
            </div>
          </div>
          <div class="mail-lista-itens" id="mail-lista-itens-body">${threadsHtml}</div>
          <div class="mail-mobile-nav">
            <div class="mail-mobile-acoes">
              <button class="mx-botao" id="btn-escrever-mobile">+ Escrever</button>
              <button class="mx-botao-secundario" id="btn-assinatura-mobile">Assinatura</button>
              <button class="mx-botao-secundario" id="btn-atualizar-mobile" ${estado.atualizandoManual ? 'disabled' : ''}>${estado.atualizandoManual ? 'Atualizando...' : 'Atualizar'}</button>
            </div>
            <div class="mail-mobile-tabs">
              <button class="mail-mobile-tab ${estado.pasta === 'entrada' ? 'ativo' : ''}" data-pasta="entrada">Entrada</button>
              <button class="mail-mobile-tab ${estado.pasta === 'enviados' ? 'ativo' : ''}" data-pasta="enviados">Enviados</button>
              <button class="mail-mobile-tab ${estado.pasta === 'rascunhos' ? 'ativo' : ''}" data-pasta="rascunhos">Rascunhos</button>
              <button class="mail-mobile-tab ${estado.pasta === 'arquivados' || estado.pasta === 'lixeira' ? 'ativo' : ''}" data-pasta="${estado.pasta === 'arquivados' ? 'lixeira' : 'arquivados'}">Mais</button>
            </div>
          </div>
        </section>

        <section class="mail-leitura-col" id="mail-leitura-col">${leituraHtml}</section>
      </main>
      ${modalComporHtml}
      ${modalAssinaturaHtml}
    `;

    // Bind eventos
    document.getElementById('btn-sair').onclick = () =>
      executarAcao(async () => {
        desconectarTempoReal();
        await api('/api/mail/auth/sair', { method: 'POST' });
        estado.usuario = null;
        estado.modalCompor = null;
        estado.modalAssinatura = null;
      });
    const buscaEl = document.getElementById('mail-busca');
    if (buscaEl) {
      buscaEl.oninput = () => {
        estado.busca = buscaEl.value;
      };
      buscaEl.onkeydown = async (ev) => {
        if (ev.key === 'Enter') {
          estado.busca = buscaEl.value.trim();
          await executarAcao(() => carregarThreads());
        }
      };
    }
    const mobileSel = document.getElementById('mobile-caixa-sel');
    if (mobileSel) {
      mobileSel.onchange = () =>
        executarAcao(async () => {
          estado.caixaAtivaIdx = Number(mobileSel.value);
          estado.threadSelecionadaId = null;
          estado.detalhe = null;
          estado.mobileLeitura = false;
          await carregarThreads();
        });
    }

    vincularEventosRail(document.getElementById('mail-rail-scroll-body'));
    document.querySelectorAll('.mail-mobile-tabs [data-pasta]').forEach((el) => {
      el.onclick = () =>
        executarAcao(async () => {
          estado.pasta = el.getAttribute('data-pasta');
          estado.threadSelecionadaId = null;
          estado.detalhe = null;
          estado.mobileLeitura = false;
          await carregarThreads();
        });
    });
    document.querySelectorAll('[data-filtro]').forEach((el) => {
      el.onclick = () =>
        executarAcao(async () => {
          estado.filtro = el.getAttribute('data-filtro');
          await carregarThreads();
        });
    });
    vincularEventosThreads(document.getElementById('mail-lista-itens-body'));
    vincularEventosLeitura(document.getElementById('mail-leitura-col'));

    const btnEscrever = document.getElementById('btn-escrever');
    if (btnEscrever) btnEscrever.onclick = () => abrirModalCompor();
    const btnEscreverMob = document.getElementById('btn-escrever-mobile');
    if (btnEscreverMob) btnEscreverMob.onclick = () => abrirModalCompor();
    const btnAssinatura = document.getElementById('btn-assinatura');
    if (btnAssinatura) btnAssinatura.onclick = () => abrirModalAssinatura();
    const btnAssinaturaMob = document.getElementById('btn-assinatura-mobile');
    if (btnAssinaturaMob) btnAssinaturaMob.onclick = () => abrirModalAssinatura();
    const btnAtualizar = document.getElementById('btn-atualizar');
    if (btnAtualizar) btnAtualizar.onclick = () => void sincronizarSilencioso({ forcarDetalhe: true, feedbackManual: true });
    const btnAtualizarMob = document.getElementById('btn-atualizar-mobile');
    if (btnAtualizarMob) btnAtualizarMob.onclick = () => void sincronizarSilencioso({ forcarDetalhe: true, feedbackManual: true });

    if (estado.modalCompor) {
      const mc = estado.modalCompor;
      const sincronizarCampos = () => {
        mc.deIdx = Number(document.getElementById('cmp-de').value);
        mc.para = document.getElementById('cmp-para').value;
        mc.cc = document.getElementById('cmp-cc').value;
        mc.cco = document.getElementById('cmp-cco').value;
        mc.assunto = document.getElementById('cmp-assunto').value;
        mc.corpo = document.getElementById('cmp-corpo').value;
      };
      ['cmp-para', 'cmp-cc', 'cmp-cco', 'cmp-assunto', 'cmp-corpo'].forEach((id) => {
        const campo = document.getElementById(id);
        if (campo) campo.oninput = sincronizarCampos;
      });
      const parseLista = (s) =>
        String(s || '')
          .split(/[,;\s]+/)
          .map((x) => x.trim().toLowerCase())
          .filter((x) => x.includes('@'));

      document.getElementById('btn-fechar-compor').onclick = () => {
        estado.modalCompor = null;
        render();
      };
      document.getElementById('btn-descartar').onclick = async () => {
        if (mc.rascunhoId) {
          await api(`/api/mail/rascunhos/${mc.rascunhoId}`, { method: 'DELETE' }).catch(() => undefined);
        }
        estado.modalCompor = null;
        render();
      };
      document.getElementById('cmp-de').onchange = () => {
        sincronizarCampos();
        const envCaixas = caixasEnvio();
        const selecionada = envCaixas[mc.deIdx];
        mc.assinaturaTexto = selecionada?.assinatura_texto || '';
        mc.assinaturaHtml = selecionada?.assinatura_html || '';
        render();
      };
      document.getElementById('btn-anexar').onclick = () => document.getElementById('cmp-file').click();
      document.getElementById('cmp-file').onchange = async (ev) => {
        sincronizarCampos();
        const arq = ev.currentTarget.files?.[0];
        if (!arq) return;
        const fd = new FormData();
        fd.append('file', arq);
        try {
          mc.erro = '';
          const up = await api('/api/mail/anexos', { method: 'POST', body: fd });
          mc.anexos.push(up);
        } catch (e) {
          mc.erro = e.message;
        }
        render();
      };
      document.querySelectorAll('[data-rem-anexo]').forEach((btn) => {
        btn.onclick = () => {
          sincronizarCampos();
          mc.anexos.splice(Number(btn.getAttribute('data-rem-anexo')), 1);
          render();
        };
      });
      document.getElementById('btn-salvar-rascunho').onclick = async () => {
        sincronizarCampos();
        const envCaixas = caixasEnvio();
        const origem = envCaixas[mc.deIdx] || caixaAtual();
        try {
          mc.erro = '';
          const r = await api('/api/mail/rascunhos', {
            method: 'POST',
            body: JSON.stringify({
              ...(mc.rascunhoId ? { rascunho_id: mc.rascunhoId } : {}),
              de_caixa_tipo: origem.tipo,
              de_caixa_id: origem.id,
              para: parseLista(mc.para),
              cc: parseLista(mc.cc),
              cco: parseLista(mc.cco),
              assunto: mc.assunto,
              corpo_texto: mc.corpo,
              ...(mc.threadId ? { thread_id: mc.threadId } : {}),
            }),
          });
          mc.rascunhoId = r.rascunho_id;
          await carregarCaixasEThreads({ silencioso: true });
          render();
        } catch (e) {
          mc.erro = e.message;
          render();
        }
      };
      document.getElementById('btn-enviar-email').onclick = async () => {
        sincronizarCampos();
        const envCaixas = caixasEnvio();
        const origem = envCaixas[mc.deIdx] || caixaAtual();
        const para = parseLista(mc.para);
        if (para.length === 0) {
          mc.erro = 'Informe ao menos um destinatário válido em Para.';
          render();
          return;
        }
        try {
          mc.enviando = true;
          mc.erro = '';
          render();
          const enviado = await api('/api/mail/enviar', {
            method: 'POST',
            body: JSON.stringify({
              de_caixa_tipo: origem.tipo,
              de_caixa_id: origem.id,
              para,
              cc: parseLista(mc.cc),
              cco: parseLista(mc.cco),
              assunto: mc.assunto || '(sem assunto)',
              corpo_texto: mc.corpo,
              ...(mc.threadId ? { thread_id: mc.threadId } : {}),
              ...(mc.inReplyTo ? { in_reply_to: mc.inReplyTo } : {}),
              references: mc.references,
              ...(mc.rascunhoId ? { rascunho_id: mc.rascunhoId } : {}),
              anexos_ids: mc.anexos.map((a) => a.id),
            }),
          });
          const eraRespostaAberta = Boolean(mc.threadId && mc.threadId === estado.threadSelecionadaId);
          estado.modalCompor = null;
          await carregarCaixasEThreads({
            recarregarDetalhe: eraRespostaAberta || estado.pasta === 'enviados',
            selecionarThreadId:
              estado.pasta === 'enviados' && window.innerWidth > 820 ? enviado?.thread_id : undefined,
          });
          render();
        } catch (e) {
          mc.enviando = false;
          mc.erro = e.message;
          render();
        }
      };
    }

    if (estado.modalAssinatura) {
      const ma = estado.modalAssinatura;
      const fecharAssinatura = () => {
        if (ma.salvando) return;
        estado.modalAssinatura = null;
        render();
      };

      const txtEl = document.getElementById('ass-texto');
      if (txtEl) {
        txtEl.oninput = () => {
          ma.texto = txtEl.value;
          const prevEl = document.getElementById('ass-preview-final');
          if (prevEl) {
            const html = montarAssinaturaHtml(ma.texto, ma.imagemDataUrl);
            prevEl.innerHTML = html || '<span class="mail-assinatura-preview-vazia">Nenhuma assinatura configurada.</span>';
          }
        };
      }

      document.getElementById('btn-fechar-assinatura').onclick = fecharAssinatura;
      document.getElementById('btn-cancelar-assinatura').onclick = fecharAssinatura;

      const btnAnexarImg = document.getElementById('btn-ass-anexar-img');
      const inputArqImg = document.getElementById('ass-file');
      if (btnAnexarImg && inputArqImg) {
        btnAnexarImg.onclick = () => inputArqImg.click();
        inputArqImg.onchange = (ev) => {
          const arq = ev.currentTarget.files?.[0];
          ev.currentTarget.value = '';
          if (!arq) return;
          const erroImg = validarArquivoImagemAssinatura(arq);
          if (erroImg) {
            ma.erroImagem = erroImg;
            render();
            return;
          }
          const leitor = new FileReader();
          leitor.onload = () => {
            if (typeof leitor.result === 'string' && RX_DATA_URL_SEGURA.test(leitor.result)) {
              ma.imagemDataUrl = leitor.result;
              ma.erroImagem = '';
            } else {
              ma.erroImagem = 'Não foi possível ler a imagem selecionada.';
            }
            render();
          };
          leitor.onerror = () => {
            ma.erroImagem = 'Não foi possível ler a imagem selecionada.';
            render();
          };
          leitor.readAsDataURL(arq);
        };
      }

      const btnRemImg = document.getElementById('btn-ass-remover-img');
      if (btnRemImg) {
        btnRemImg.onclick = () => {
          ma.imagemDataUrl = null;
          ma.erroImagem = '';
          render();
        };
      }

      document.getElementById('btn-salvar-assinatura').onclick = async () => {
        if (txtEl) ma.texto = txtEl.value;
        const textoLimpo = String(ma.texto || '').trim();
        const htmlMontado = montarAssinaturaHtml(textoLimpo, ma.imagemDataUrl);
        try {
          ma.salvando = true;
          ma.erro = '';
          render();
          const res = await api('/api/mail/assinatura', {
            method: 'PUT',
            body: JSON.stringify({
              assinatura_texto: textoLimpo,
              assinatura_html: htmlMontado,
            }),
          });
          const pessoal = estado.caixas.find((c) => c.tipo === 'pessoal');
          if (pessoal) {
            pessoal.assinatura_texto = res.assinatura_texto ?? '';
            pessoal.assinatura_html = res.assinatura_html ?? '';
          }
          if (estado.modalCompor) {
            const envCaixas = caixasEnvio();
            const origem = envCaixas[estado.modalCompor.deIdx];
            if (origem && origem.tipo === 'pessoal') {
              estado.modalCompor.assinaturaTexto = res.assinatura_texto ?? '';
              estado.modalCompor.assinaturaHtml = res.assinatura_html ?? '';
            }
          }
          estado.modalAssinatura = null;
          render();
        } catch (e) {
          ma.salvando = false;
          ma.erro = e?.message || 'Não foi possível salvar a assinatura.';
          render();
        }
      };
    }
  }

  function render() {
    if (estado.carregando) {
      $app.innerHTML = `<div class="mail-vazio">Carregando Macuxi Mail...</div>`;
      return;
    }
    if (!estado.usuario || estado.usuario.deve_trocar_senha || estado.usuario.segundo_fator_pendente) {
      renderAuth();
      return;
    }
    renderWebmail();
  }

  iniciar();
})();
