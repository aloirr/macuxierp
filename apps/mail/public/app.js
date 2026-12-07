(() => {
  'use strict';

  const PASTAS_ROTULO = {
    entrada: 'Caixa de Entrada',
    enviados: 'Enviados',
    rascunhos: 'Rascunhos',
    arquivados: 'Arquivados',
    lixeira: 'Lixeira',
  };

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
    modalTotp: null,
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

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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

  function formatarHora(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const agora = new Date();
    const mesmoDia = d.toDateString() === agora.toDateString();
    if (mesmoDia) {
      return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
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

  function caixaAtual() {
    return estado.caixas[estado.caixaAtivaIdx] || null;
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

  async function iniciar() {
    lerEmailDoHash();
    estado.carregando = true;
    estado.erro = '';
    render();
    try {
      estado.usuario = await api('/api/mail/auth/eu');
      if (!estado.usuario.deve_trocar_senha && !estado.usuario.segundo_fator_pendente) {
        await carregarCaixasEThreads();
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

  async function carregarCaixasEThreads() {
    const r = await api('/api/mail/caixas');
    estado.caixas = r.caixas || [];
    estado.dominio = r.dominio || 'macuxifdv.com.br';
    if (estado.caixaAtivaIdx >= estado.caixas.length) estado.caixaAtivaIdx = 0;
    await carregarThreads();
  }

  async function carregarThreads() {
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
    if (estado.threadSelecionadaId && !estado.threads.some((t) => t.id === estado.threadSelecionadaId)) {
      estado.threadSelecionadaId = null;
      estado.detalhe = null;
    }
    if (!estado.threadSelecionadaId && estado.threads.length > 0 && window.innerWidth > 820) {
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
    } catch (e) {
      estado.erro = e?.message || 'Erro ao carregar conversa.';
    }
    render();
  }

  function abrirModalCompor(opcoes = {}) {
    const cx = caixaAtual();
    estado.modalCompor = {
      deIdx: estado.caixaAtivaIdx,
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
      assinatura: cx?.assinatura_texto || '',
      enviando: false,
      erro: '',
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
              <div><strong>Macuxi Mail</strong><div style="font-size:11px;opacity:.8">${ehTemporaria ? 'Recuperação · Troca obrigatória' : 'Primeiro acesso · Troca obrigatória'}</div></div>
            </div>
            <div class="mail-auth-corpo">
              ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
              ${
                ehTemporaria
                  ? `<div class="mail-campo">
                      <label>Senha temporária</label>
                      <input class="mail-input" type="password" name="senha_atual" required autocomplete="current-password">
                    </div>`
                  : ''
              }
              <div class="mail-campo">
                <label>Nova senha (mínimo 8 caracteres)</label>
                <input class="mail-input" type="password" name="senha_nova" required minlength="8" autocomplete="new-password">
              </div>
              <div class="mail-campo">
                <label>Confirmar nova senha</label>
                <input class="mail-input" type="password" name="senha_conf" required minlength="8" autocomplete="new-password">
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
        const atual = String(fd.get('senha_atual') || '');
        const nova = String(fd.get('senha_nova') || '');
        const conf = String(fd.get('senha_conf') || '');
        if (nova !== conf) {
          estado.erro = 'As senhas não conferem.';
          render();
          return;
        }
        try {
          estado.erro = '';
          const payload = ehTemporaria ? { senha_atual: atual, senha_nova: nova } : { senha_nova: nova };
          await api('/api/mail/auth/trocar-senha', { method: 'POST', body: JSON.stringify(payload) });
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
              <div><strong>Macuxi Mail</strong><div style="font-size:11px;opacity:.8">Verificação em 2 etapas</div></div>
            </div>
            <div class="mail-auth-corpo">
              ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
              <div class="mail-campo">
                <label>Código do autenticador (6 dígitos)</label>
                <input class="mail-input mono" type="text" name="codigo" inputmode="numeric" maxlength="6" required>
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
      $app.innerHTML = `
        <div class="mail-auth-wrap">
          <form class="mail-auth-card" id="form-esqueci">
            <div class="mail-auth-topo">
              <img src="/icon.svg" alt="Macuxi Mail">
              <div><strong>Macuxi Mail</strong><div style="font-size:11px;opacity:.8">Recuperar acesso</div></div>
            </div>
            <div class="mail-auth-corpo">
              ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
              ${
                estado.esqueciEnviado
                  ? `<div class="mail-aviso">${esc(estado.esqueciMensagem || 'Se o e-mail estiver cadastrado, enviamos as instruções.')}</div>
                     <div class="mail-auth-acoes">
                       <button class="mx-botao" type="button" id="btn-voltar-entrar">Voltar para entrar</button>
                     </div>`
                  : `<div class="mail-campo">
                       <label>E-mail corporativo</label>
                       <input class="mail-input" type="email" name="email" value="${esc(estado.emailLogin)}" placeholder="nome@macuxifdv.com.br" required autocomplete="username">
                     </div>
                     <div class="mail-auth-acoes">
                       <button class="mx-botao" type="submit">Enviar senha temporária</button>
                       <button class="mx-botao-secundario" type="button" id="btn-voltar-entrar">Voltar para entrar</button>
                     </div>`
              }
            </div>
          </form>
        </div>`;
      const btnVoltar = document.getElementById('btn-voltar-entrar');
      if (btnVoltar) {
        btnVoltar.onclick = () => {
          estado.telaAuth = 'entrar';
          estado.esqueciEnviado = false;
          estado.esqueciMensagem = '';
          estado.erro = '';
          render();
        };
      }
      const formEsqueci = document.getElementById('form-esqueci');
      if (formEsqueci && !estado.esqueciEnviado) {
        formEsqueci.onsubmit = async (ev) => {
          ev.preventDefault();
          const email = String(new FormData(ev.currentTarget).get('email') || '').trim().toLowerCase();
          estado.emailLogin = email;
          try {
            estado.erro = '';
            const res = await api('/api/mail/auth/esqueci', {
              method: 'POST',
              body: JSON.stringify({ email }),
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
            <div><strong>Macuxi Mail</strong><div style="font-size:11px;opacity:.8">Webmail corporativo · @macuxifdv.com.br</div></div>
          </div>
          <div class="mail-auth-corpo">
            ${estado.erro ? `<div class="mail-erro">${esc(estado.erro)}</div>` : ''}
            <div class="mail-campo">
              <label>E-mail corporativo</label>
              <input class="mail-input" type="email" name="email" value="${esc(estado.emailLogin)}" placeholder="nome@macuxifdv.com.br" required autocomplete="username">
            </div>
            <div class="mail-campo">
              <label>Senha</label>
              <input class="mail-input" type="password" name="senha" required autocomplete="current-password">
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

  function renderWebmail() {
    const u = estado.usuario.conta;
    const cx = caixaAtual();
    const naoLidasPasta = estado.threads.filter((t) => Number(t.nao_lidas) > 0).length;
    const msgs = estado.detalhe?.mensagens || [];
    const ultimaMsg = msgs[msgs.length - 1] || null;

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

    const threadsHtml =
      estado.threads.length === 0
        ? `<div class="mail-vazio">Nenhuma conversa nesta pasta.</div>`
        : estado.threads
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

    const leituraHtml = !estado.detalhe
      ? `<div class="mail-vazio">Selecione uma conversa para ler.</div>`
      : `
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

    const modalComporHtml = !estado.modalCompor
      ? ''
      : (() => {
          const mc = estado.modalCompor;
          const totalBytes = mc.anexos.reduce((s, a) => s + a.tamanho_bytes, 0);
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
                    <label>De</label>
                    <select class="mail-select" id="cmp-de">
                      ${estado.caixas
                        .filter((c) => c.papel === 'envio')
                        .map(
                          (c, idx) =>
                            `<option value="${idx}" ${idx === mc.deIdx ? 'selected' : ''}>${esc(c.email)}${c.tipo === 'compartilhada' ? ' (Caixa compartilhada)' : ' (Pessoal)'}</option>`,
                        )
                        .join('')}
                    </select>
                  </div>
                  <div class="mail-campo">
                    <label>Para</label>
                    <input class="mail-input" id="cmp-para" value="${esc(mc.para)}" placeholder="destinatario@empresa.com.br">
                  </div>
                </div>
                <div class="mail-grid-2">
                  <div class="mail-campo">
                    <label>Cc</label>
                    <input class="mail-input" id="cmp-cc" value="${esc(mc.cc)}" placeholder="Opcional">
                  </div>
                  <div class="mail-campo">
                    <label>Cco</label>
                    <input class="mail-input" id="cmp-cco" value="${esc(mc.cco)}" placeholder="Opcional">
                  </div>
                </div>
                <div class="mail-campo">
                  <label>Assunto</label>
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
                  ${mc.assinatura ? `<div class="mail-editor-assinatura">${esc(mc.assinatura)}</div>` : ''}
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
          <div class="mail-rail-scroll">
            <div class="mail-rail-secao">CAIXAS · @${esc(estado.dominio.toUpperCase())}</div>
            ${listaCaixasHtml}
            <div class="mail-rail-secao" style="margin-top:10px">PASTAS</div>
            ${listaPastasHtml}
          </div>
          <div class="mail-rail-footer">
            <button class="mx-botao" id="btn-escrever">+ Escrever</button>
          </div>
        </aside>

        <section class="mail-lista-col">
          <div class="mail-lista-topo">
            <span class="mail-lista-titulo">${esc(PASTAS_ROTULO[estado.pasta])}</span>
            <div class="mail-filtro-abas">
              <button class="mail-filtro-aba ${estado.filtro === 'todas' ? 'ativo' : ''}" data-filtro="todas">Todas</button>
              <button class="mail-filtro-aba ${estado.filtro === 'nao_lidas' ? 'ativo' : ''}" data-filtro="nao_lidas">Não lidas (${naoLidasPasta})</button>
            </div>
          </div>
          <div class="mail-lista-itens">${threadsHtml}</div>
          <div class="mail-mobile-nav">
            <button class="mx-botao" id="btn-escrever-mobile">+ Escrever</button>
            <div class="mail-mobile-tabs">
              <button class="mail-mobile-tab ${estado.pasta === 'entrada' ? 'ativo' : ''}" data-pasta="entrada">Entrada</button>
              <button class="mail-mobile-tab ${estado.pasta === 'enviados' ? 'ativo' : ''}" data-pasta="enviados">Enviados</button>
              <button class="mail-mobile-tab ${estado.pasta === 'rascunhos' ? 'ativo' : ''}" data-pasta="rascunhos">Rascunhos</button>
              <button class="mail-mobile-tab ${estado.pasta === 'arquivados' || estado.pasta === 'lixeira' ? 'ativo' : ''}" data-pasta="${estado.pasta === 'arquivados' ? 'lixeira' : 'arquivados'}">Mais</button>
            </div>
          </div>
        </section>

        <section class="mail-leitura-col">${leituraHtml}</section>
      </main>
      ${modalComporHtml}
    `;

    const executarAcao = async (fn) => {
      try {
        estado.erro = '';
        await fn();
      } catch (e) {
        estado.erro = e?.message || 'Serviço temporariamente indisponível. Tente novamente em instantes.';
      }
      render();
    };

    // Bind eventos
    document.getElementById('btn-sair').onclick = () =>
      executarAcao(async () => {
        await api('/api/mail/auth/sair', { method: 'POST' });
        estado.usuario = null;
      });
    const buscaEl = document.getElementById('mail-busca');
    if (buscaEl) {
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
    document.querySelectorAll('[data-caixa-idx]').forEach((el) => {
      el.onclick = () =>
        executarAcao(async () => {
          estado.caixaAtivaIdx = Number(el.getAttribute('data-caixa-idx'));
          estado.threadSelecionadaId = null;
          estado.detalhe = null;
          estado.mobileLeitura = false;
          await carregarThreads();
        });
    });
    document.querySelectorAll('[data-pasta]').forEach((el) => {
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
    document.querySelectorAll('[data-thread-id]').forEach((el) => {
      el.onclick = () => abrirThread(el.getAttribute('data-thread-id'));
    });
    document.querySelectorAll('[data-expandir-msg]').forEach((el) => {
      el.onclick = () => {
        estado.mensagensExpandidas.add(el.getAttribute('data-expandir-msg'));
        render();
      };
    });
    document.querySelectorAll('[data-carregar-img]').forEach((el) => {
      el.onclick = () => {
        estado.imagensLiberadas.add(el.getAttribute('data-carregar-img'));
        render();
      };
    });
    const btnEscrever = document.getElementById('btn-escrever');
    if (btnEscrever) btnEscrever.onclick = () => abrirModalCompor();
    const btnEscreverMob = document.getElementById('btn-escrever-mobile');
    if (btnEscreverMob) btnEscreverMob.onclick = () => abrirModalCompor();
    const btnVoltar = document.getElementById('btn-mobile-voltar');
    if (btnVoltar) {
      btnVoltar.onclick = () => {
        estado.mobileLeitura = false;
        render();
      };
    }

    if (estado.detalhe && ultimaMsg) {
      document.getElementById('btn-responder').onclick = () =>
        abrirModalCompor({
          para: ultimaMsg.remetente_email,
          assunto: /^re:/i.test(estado.detalhe.thread.assunto)
            ? estado.detalhe.thread.assunto
            : `Re: ${estado.detalhe.thread.assunto}`,
          threadId: estado.detalhe.thread.id,
          inReplyTo: ultimaMsg.message_id || undefined,
          references: [...(ultimaMsg.references_ids || []), ...(ultimaMsg.message_id ? [ultimaMsg.message_id] : [])],
        });
      document.getElementById('btn-responder-todos').onclick = () => {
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
      document.getElementById('btn-encaminhar').onclick = () =>
        abrirModalCompor({
          assunto: /^enc:/i.test(estado.detalhe.thread.assunto)
            ? estado.detalhe.thread.assunto
            : `Enc: ${estado.detalhe.thread.assunto}`,
          corpo: `\n\n--- Mensagem encaminhada ---\nDe: ${ultimaMsg.remetente_email}\n\n${ultimaMsg.corpo_texto || ''}`,
        });
      document.getElementById('btn-arquivar').onclick = () =>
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
      document.getElementById('btn-excluir').onclick = () =>
        executarAcao(async () => {
          await api(`/api/mail/threads/${estado.detalhe.thread.id}`, { method: 'DELETE' });
          estado.threadSelecionadaId = null;
          estado.detalhe = null;
          estado.mobileLeitura = false;
          await carregarCaixasEThreads();
        });
    }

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
        const envCaixas = estado.caixas.filter((c) => c.papel === 'envio');
        mc.assinatura = envCaixas[mc.deIdx]?.assinatura_texto || '';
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
        const envCaixas = estado.caixas.filter((c) => c.papel === 'envio');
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
          await carregarCaixasEThreads();
          render();
        } catch (e) {
          mc.erro = e.message;
          render();
        }
      };
      document.getElementById('btn-enviar-email').onclick = async () => {
        sincronizarCampos();
        const envCaixas = estado.caixas.filter((c) => c.papel === 'envio');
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
          await api('/api/mail/enviar', {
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
          estado.modalCompor = null;
          await carregarCaixasEThreads();
          render();
        } catch (e) {
          mc.enviando = false;
          mc.erro = e.message;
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
