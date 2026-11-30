// Simulação do menu Empresa/Acesso (ERP e FDV). Só HTML estático + PNG; nada de produção.
// Uso: node gerar.mjs  (a partir desta pasta). Tokens: packages/ui/src/tokens.css (a marca do ERP vale para os dois produtos).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const RAIZ = new URL('../../../../', import.meta.url).pathname;
const TOKENS = readFileSync(RAIZ + 'packages/ui/src/tokens.css', 'utf8');
const svgUri = (p) => 'data:image/svg+xml;base64,' + readFileSync(RAIZ + p).toString('base64');
const LOGO = {
  erp: svgUri('docs/marca/ativos/2026-11-22-v1/macuxi-erp-a-negativo-azul-noite.svg'),
  fdv: svgUri('docs/marca/ativos/fdv-2026-11-12-v1/macuxi-logo-negativo-azul-noite.svg'),
  erpGrafite: svgUri('docs/marca/ativos/2026-11-22-v1/macuxi-erp-a-negativo-grafite.svg'),
  fdvGrafite: svgUri('docs/marca/ativos/fdv-2026-11-12-v1/macuxi-logo-negativo-grafite.svg'),
};

const CSS = `
:root{--mx-cor-veu:rgba(22,32,42,.45);--mx-sombra-janela:0 12px 40px rgba(22,32,42,.35);--mx-sombra-flutuante:0 6px 16px rgba(22,32,42,.18);--mx-sombra-rodape:0 -4px 12px rgba(22,32,42,.06);--mx-janela-media:640px;--mx-janela-grande:960px;--mx-medida-canto-controle:6px}
*{box-sizing:border-box}
html,body{margin:0}
body{font-family:var(--mx-fonte-texto);font-size:var(--mx-tamanho-texto);color:var(--mx-cor-grafite);background:var(--mx-cor-perola);min-height:100vh;display:flex;flex-direction:column;position:relative}
.m body{font-size:var(--mx-tamanho-base)}
.topo{background:var(--mx-cor-azul-noite);color:var(--mx-cor-branco);height:48px;display:flex;align-items:center;padding:0 16px;gap:16px;flex:none;position:relative}
.topo.plat{background:var(--mx-cor-grafite)}
.topo img{height:22px;display:block}
.topo .usuario{margin-left:auto;color:var(--mx-cor-borda-cinza);font-size:var(--mx-tamanho-micro);display:flex;align-items:center;gap:8px}
.topo .av{width:26px;height:26px;border-radius:50%;background:var(--mx-cor-azul-medio);color:var(--mx-cor-branco);display:inline-flex;align-items:center;justify-content:center;font-weight:600;font-size:var(--mx-tamanho-micro)}
.m .topo{height:52px}
.hamb{width:44px;height:44px;margin-left:-12px;display:inline-flex;align-items:center;justify-content:center;font-size:22px;color:var(--mx-cor-branco)}
.sw{position:relative}
.seletor{display:inline-flex;align-items:center;gap:8px;height:30px;padding:0 10px;border:1px solid var(--mx-cor-azul-claro);border-radius:var(--mx-medida-canto-controle);color:var(--mx-cor-branco);font-size:var(--mx-tamanho-micro);white-space:nowrap}
.seletor b{font-weight:600}.seletor small{color:var(--mx-cor-borda-cinza);font-size:var(--mx-tamanho-micro)}
.selo-plat{display:inline-block;border:1px solid var(--mx-cor-azul-claro);color:var(--mx-cor-branco);border-radius:10px;padding:1px 7px;font-size:var(--mx-tamanho-micro);font-weight:600}
.casca{display:flex;flex:1;min-height:0}
.menu{width:260px;background:var(--mx-cor-grafite);color:var(--mx-cor-branco);padding:16px 0;flex:none}
.menu>*+*{border-top:1px solid var(--mx-cor-grafite-menu);margin-top:8px;padding-top:8px}
.menu h2{margin:0;font-size:var(--mx-tamanho-rotulo-menu);font-weight:var(--mx-peso-rotulo-pequeno);text-transform:uppercase;letter-spacing:.06em;color:var(--mx-cor-sol-claro)}
.menu h2 .gb{display:flex;align-items:center;justify-content:space-between;min-height:32px;padding:4px 20px}
.menu .seta{font-size:1.25em;line-height:1}
.menu .item{display:flex;align-items:center;min-height:32px;padding:4px 20px;color:var(--mx-cor-branco);font-weight:var(--mx-peso-medio)}
.menu .item.ativo{margin:0 8px;padding:4px 12px 4px 16px;border-radius:8px;background:linear-gradient(var(--mx-cor-sol-claro) 0 0) 6px 50% / 4px 60% no-repeat,var(--mx-cor-grafite-menu)}
.m .menu{width:100%}.m .menu h2 .gb,.m .menu .item{min-height:44px}
.gaveta{position:fixed;left:0;top:52px;bottom:0;width:86%;max-width:340px;z-index:20;overflow:auto;box-shadow:var(--mx-sombra-flutuante);background:var(--mx-cor-grafite)}
.veu{position:fixed;inset:52px 0 0 0;background:var(--mx-cor-veu);z-index:10}
main{flex:1;min-width:0;padding:20px 24px;display:flex;flex-direction:column;gap:16px}
.m main{padding:16px 14px;gap:14px}
h1{font-size:var(--mx-tamanho-h1);margin:0;line-height:1.2;font-weight:var(--mx-peso-titulo);color:var(--mx-cor-azul-noite)}
.cab{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.apoio{color:var(--mx-cor-texto-apoio)}
.abas{display:flex;gap:4px;border-bottom:1px solid var(--mx-cor-borda-tabela)}
.abas span{padding:0 16px;height:36px;line-height:36px;color:var(--mx-cor-texto-secundario)}
.m .abas span{height:44px;line-height:44px;flex:1;text-align:center}
.m .abas{gap:0}.m .abas span{padding:0 2px;white-space:nowrap}
.abas span.ativa{color:var(--mx-cor-azul-noite);font-weight:var(--mx-peso-aba-ativa);border-bottom:3px solid var(--mx-cor-sol-laranja);margin-bottom:-1px}
.grade{display:grid;grid-template-columns:repeat(12,1fr);gap:12px;align-items:start}
.m .grade>*{grid-column:span 12!important;grid-row:auto!important}
.bloco{background:var(--mx-cor-branco);border:1px solid var(--mx-cor-borda-tabela);border-radius:var(--mx-medida-canto-cartao);position:relative}
.bloco>h3{font-size:var(--mx-tamanho-titulo-cartao);text-transform:uppercase;letter-spacing:var(--mx-letras-caixa-alta);margin:0;padding:0 16px;height:38px;display:flex;align-items:center;gap:10px;color:var(--mx-cor-rotulo-destaque);font-weight:var(--mx-peso-titulo);border-bottom:1px solid var(--mx-cor-borda-tabela)}
.bloco>h3 .apoio{text-transform:none;letter-spacing:0;font-weight:400}
.bloco>h3 .selo{text-transform:none;letter-spacing:0}
.corpo{padding:14px 16px}
.campo label{display:block;font-size:var(--mx-tamanho-rotulo-dado);font-weight:var(--mx-peso-rotulo-campo);color:var(--mx-cor-rotulo-destaque);margin-bottom:4px}
.campo .in{height:var(--mx-medida-altura-campo);border:1px solid var(--mx-cor-borda-campo);border-radius:var(--mx-medida-canto-controle);padding:0 10px;display:flex;align-items:center;background:var(--mx-cor-branco);white-space:nowrap;overflow:hidden}
.m .campo .in{height:44px}
.campo .in.sel{justify-content:space-between}
.campos{display:grid;grid-template-columns:repeat(12,1fr);gap:12px}
.m .campos>*{grid-column:span 12!important}.m .campos>.m6{grid-column:span 6!important}.m .campos>.o1{order:1}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-weight:var(--mx-peso-cabecalho-tabela);color:var(--mx-cor-rotulo-destaque);font-size:var(--mx-tamanho-micro);padding:0 12px;height:var(--mx-medida-altura-linha-tabela);border-bottom:1px solid var(--mx-cor-borda-tabela);background:var(--mx-cor-nevoa);white-space:nowrap}
td{padding:0 12px;height:var(--mx-medida-altura-linha-tabela);border-bottom:1px solid var(--mx-cor-borda-tabela);white-space:nowrap}
tbody tr:last-child td{border-bottom:0}
tr:nth-child(even) td{background:var(--mx-cor-linha-alternada)}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
td.fim,th.fim{text-align:right;width:1%}
.mono{font-family:var(--mx-fonte-codigo);font-size:var(--mx-tamanho-micro)}
.erro-n{color:var(--mx-cor-erro-texto);font-weight:700}
.selo{display:inline-block;border-radius:999px;padding:2px 10px;font-size:var(--mx-tamanho-selo);font-weight:600;white-space:nowrap}
.selo-ok{background:var(--mx-cor-ativo-fundo);color:var(--mx-cor-verde-sucesso)}.selo-erro{background:var(--mx-cor-erro-fundo);color:var(--mx-cor-erro-texto)}.selo-aviso{background:var(--mx-cor-aviso-fundo);color:var(--mx-cor-aviso-texto)}.selo-neutro{background:var(--mx-cor-nevoa);color:var(--mx-cor-texto-secundario)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--mx-medida-altura-campo);padding:0 14px;border-radius:var(--mx-medida-canto-controle);font:inherit;font-weight:var(--mx-peso-botao-principal);border:1px solid var(--mx-cor-borda-campo);background:var(--mx-cor-branco);color:var(--mx-cor-grafite);white-space:nowrap}
.btn.prin{background:var(--mx-cor-azul-noite);border-color:var(--mx-cor-azul-noite);color:var(--mx-cor-branco)}
.btn.perigo{border-color:var(--mx-cor-erro-texto);color:var(--mx-cor-erro-texto)}
.btn.peq{height:26px;padding:0 10px;font-size:var(--mx-tamanho-micro)}
.btn.fantasma{border:1.5px dashed var(--mx-cor-borda-cinza);color:var(--mx-cor-texto-apoio);background:repeating-linear-gradient(135deg,var(--mx-cor-branco) 0 6px,var(--mx-cor-nevoa) 6px 12px);font-weight:500}
.m .btn{height:44px}.m .btn.peq{height:44px;font-size:var(--mx-tamanho-base);padding:0 14px}
.barra{display:flex;gap:8px;align-items:center;padding:10px 16px;border-top:1px solid var(--mx-cor-borda-tabela);flex-wrap:wrap}
.barra .dir{margin-left:auto}
.m .barra .btn{flex:1 1 40%}.m .barra .dir{margin-left:0}
.rodape{min-height:64px;position:sticky;bottom:0;z-index:5;background:var(--mx-cor-branco);border-top:1px solid var(--mx-cor-borda-cinza);padding:10px 24px;display:flex;align-items:center;gap:8px;flex:none;box-shadow:var(--mx-sombra-rodape)}
.rodape .estado{color:var(--mx-cor-texto-apoio);margin-right:auto}
.m .rodape{padding:10px 14px;flex-wrap:wrap}.m .rodape .estado{width:100%}.m .rodape .btn{flex:1 1 30%}.m .rodape .btn.larga{flex:1 1 100%}
.acoes{position:relative;display:inline-block}
.menu-acoes{position:absolute;right:0;top:30px;background:var(--mx-cor-branco);border:1px solid var(--mx-cor-borda-tabela);border-radius:8px;box-shadow:var(--mx-sombra-flutuante);min-width:200px;z-index:6;padding:4px 0;text-align:left}
.m .menu-acoes{top:48px}
.menu-acoes div{padding:8px 14px;white-space:nowrap;font-weight:400}.menu-acoes div.foco{background:var(--mx-cor-nevoa);color:var(--mx-cor-grafite)}
.menu-acoes hr{border:0;border-top:1px solid var(--mx-cor-borda-tabela);margin:4px 0}.menu-acoes .perigo{color:var(--mx-cor-erro-texto)}
.m .bloco>h3{height:auto;min-height:38px;flex-wrap:wrap;padding-top:8px;padding-bottom:8px;gap:2px 10px}
.m .menu-acoes div{padding:0 14px;height:44px;display:flex;align-items:center}
.busca{display:flex;gap:8px;padding:10px 16px;border-bottom:1px solid var(--mx-cor-borda-tabela)}
.busca .in{height:var(--mx-medida-altura-campo);border:1px solid var(--mx-cor-borda-campo);border-radius:var(--mx-medida-canto-controle);padding:0 10px;display:flex;align-items:center;color:var(--mx-cor-texto-apoio);width:320px}
.m .busca .in{width:100%;height:44px}
.cartoes{display:flex;flex-direction:column}
.cartao{padding:12px 14px;border-bottom:1px solid var(--mx-cor-borda-tabela);display:flex;flex-direction:column;gap:6px;position:relative}
.cartao:last-child{border-bottom:0}
.cartao .l1{display:flex;justify-content:space-between;gap:8px;font-weight:600;align-items:center}
.cartao .l2{display:flex;justify-content:space-between;gap:8px;color:var(--mx-cor-texto-apoio);align-items:center}
.cartao .l3{display:flex;gap:8px;justify-content:flex-end;margin-top:2px}
.ficha{display:grid;gap:10px 16px;padding:14px 16px;margin:0}
.ficha dt{font-size:var(--mx-tamanho-rotulo-dado);font-weight:var(--mx-peso-rotulo-pequeno);color:var(--mx-cor-rotulo-destaque);text-transform:uppercase;letter-spacing:var(--mx-letras-caixa-alta);margin:0}
.ficha dd{margin:3px 0 0;min-height:22px}
.ajuda{margin-top:4px;color:var(--mx-cor-texto-apoio);font-size:var(--mx-tamanho-micro);line-height:1.35}
.campo .txt{min-height:var(--mx-medida-altura-campo);display:flex;align-items:center}
.m .campo .txt{min-height:44px}
.quebra th,.quebra td{white-space:normal}.quebra td{height:auto;padding:8px 12px}
td:has(.sub){padding:6px 12px;line-height:1.3}
.sub{display:block;color:var(--mx-cor-texto-apoio);font-size:var(--mx-tamanho-micro)}
.mapa{border-left:3px solid var(--mx-cor-rotulo-destaque);padding:2px 0 2px 12px;color:var(--mx-cor-texto-secundario);line-height:1.5}
.mapa b{color:var(--mx-cor-azul-noite)}
.dropsel{position:absolute;z-index:30;background:var(--mx-cor-branco);color:var(--mx-cor-grafite);border:1px solid var(--mx-cor-borda-cinza);border-radius:8px;box-shadow:var(--mx-sombra-flutuante);width:360px;padding:8px 0;font-size:var(--mx-tamanho-texto);top:38px;left:0}
.dropsel .bus{margin:0 10px 8px;height:34px;border:1px solid var(--mx-cor-borda-campo);border-radius:var(--mx-medida-canto-controle);padding:0 10px;display:flex;align-items:center;color:var(--mx-cor-texto-apoio)}
.dropsel .e{display:flex;justify-content:space-between;align-items:center;padding:0 14px;height:36px}
.dropsel .e.at{background:var(--mx-cor-nevoa);font-weight:600;color:var(--mx-cor-azul-noite)}
.dropsel .e small{color:var(--mx-cor-texto-apoio);font-weight:400}
.dropsel .rod{border-top:1px solid var(--mx-cor-borda-tabela);margin-top:6px;padding:10px 14px 4px;font-weight:600;color:var(--mx-cor-azul-noite)}
.m .dropsel{position:fixed;left:0;right:0;bottom:0;top:auto;width:auto;border-radius:12px 12px 0 0;padding-bottom:12px;z-index:30}
.faixa-emp{background:var(--mx-cor-grafite);color:var(--mx-cor-branco);height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 14px;font-size:var(--mx-tamanho-base);flex:none;border-top:1px solid var(--mx-cor-grafite-menu)}.faixa-emp small{color:var(--mx-cor-borda-cinza);font-size:var(--mx-tamanho-micro)}
.m .dropsel .e{height:44px}.m .dropsel .bus{height:44px}
.cx{width:18px;height:18px;border:1.5px solid var(--mx-cor-borda-campo);border-radius:4px;background:var(--mx-cor-branco);display:inline-flex;align-items:center;justify-content:center;font-size:13px;line-height:1;color:var(--mx-cor-branco);vertical-align:middle;flex:none}
.cx.on{background:var(--mx-cor-azul-noite);border-color:var(--mx-cor-azul-noite)}
.cxa{display:inline-flex;align-items:center;justify-content:center;flex:none}
.m .cxa{width:44px;height:44px;margin-left:-12px}
th.cb,td.cb{width:1%;padding-right:0}
.quebra td.fim,.quebra th.fim{white-space:nowrap}
tr.sel .selo-neutro,.cartao.sel .selo-neutro{box-shadow:inset 0 0 0 1px var(--mx-cor-borda-cinza)}
tr.sel td{background:var(--mx-cor-nevoa)}.cartao.sel{background:var(--mx-cor-nevoa)}
.faixa-sel{display:flex;align-items:center;gap:10px;padding:8px 16px;border-bottom:1px solid var(--mx-cor-borda-tabela);background:var(--mx-cor-nevoa)}
.faixa-sel b{color:var(--mx-cor-azul-noite)}
.btn.off{background:var(--mx-cor-nevoa);border-color:var(--mx-cor-borda-cinza);color:var(--mx-cor-texto-apoio)}
.vsel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.campo .in.vend{justify-content:space-between;gap:8px}
.m .campo .in.vend{height:auto;min-height:44px;padding-top:6px;padding-bottom:6px}.m .vsel{white-space:normal}
/* Janela (modal) sobre a lista. TOKENS PROPOSTOS (só declarados aqui; ainda não existem em packages/ui): o designer-ux publica depois do "aprovo". */
html.com-janela body{height:100vh;overflow:hidden}
html.com-janela main{overflow:hidden}
.veu-j{position:fixed;inset:48px 0 0 0;background:var(--mx-cor-veu);z-index:40;display:flex;align-items:center;justify-content:center;padding:0 16px}
.janela{width:var(--mx-janela-grande);max-width:100%;max-height:88vh;display:flex;flex-direction:column;background:var(--mx-cor-branco);border-radius:var(--mx-medida-canto-cartao);box-shadow:var(--mx-sombra-janela);overflow:hidden}
.janela.media{width:var(--mx-janela-media)}
.j-cab{display:flex;align-items:center;gap:12px;padding:0 12px 0 20px;min-height:56px;flex:none;border-bottom:1px solid var(--mx-cor-borda-tabela)}
.j-cab h2{margin:0;flex:1;min-width:0;font-size:var(--mx-tamanho-titulo-dialogo);font-weight:var(--mx-peso-titulo);color:var(--mx-cor-azul-noite);line-height:1.25}
.j-x,.j-volta{display:inline-flex;align-items:center;justify-content:center;border:0;background:transparent;color:var(--mx-cor-grafite);font:inherit;flex:none}
.j-x{width:36px;height:36px;border-radius:var(--mx-medida-canto-controle);font-size:18px}
.j-volta{display:none}
.j-abas{display:flex;gap:4px;padding:0 20px;flex:none;border-bottom:1px solid var(--mx-cor-borda-tabela);background:var(--mx-cor-branco);overflow-x:auto}
.j-abas span{padding:0 16px;height:40px;line-height:40px;color:var(--mx-cor-texto-secundario);white-space:nowrap;flex:none}
.j-abas span.ativa{color:var(--mx-cor-azul-noite);font-weight:var(--mx-peso-aba-ativa);border-bottom:3px solid var(--mx-cor-sol-laranja);margin-bottom:-1px}
.j-abas span.dis{display:inline-flex;align-items:center;gap:6px;color:var(--mx-cor-texto-apoio);cursor:not-allowed}
.j-abas span.dis svg{width:12px;height:12px;flex:none}
.j-corpo{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;background:var(--mx-cor-branco);padding:16px 20px;display:flex;flex-direction:column;gap:20px}
/* Seção sem moldura dentro da janela (a janela já é o cartão): só o título e o conteúdo. */
.sec>h3{margin:0 0 8px;padding:0 0 6px;font-size:var(--mx-tamanho-titulo-cartao);text-transform:uppercase;letter-spacing:var(--mx-letras-caixa-alta);color:var(--mx-cor-rotulo-destaque);font-weight:var(--mx-peso-titulo);border-bottom:1px solid var(--mx-cor-borda-tabela)}
.sec .busca{padding:0 0 10px;border-bottom:0}
.sec .faixa-sel{border:1px solid var(--mx-cor-borda-tabela);border-bottom:0}
html.com-janela .rodape>*{visibility:hidden}
.j-rod{display:flex;align-items:center;gap:8px;padding:12px 20px;flex:none;border-top:1px solid var(--mx-cor-borda-cinza);background:var(--mx-cor-branco);box-shadow:var(--mx-sombra-rodape)}
.campo.foco .in{outline:2px solid var(--mx-cor-azul-medio);outline-offset:1px;border-color:var(--mx-cor-azul-medio)}
.in .ph{color:var(--mx-cor-texto-apoio)}
.btn.foco{outline:2px solid var(--mx-cor-azul-medio);outline-offset:2px}
tr.real td{background:var(--mx-cor-nevoa)}tr.real td:first-child{box-shadow:inset 3px 0 0 var(--mx-cor-azul-medio)}
.cartao.real{background:var(--mx-cor-nevoa);box-shadow:inset 3px 0 0 var(--mx-cor-azul-medio)}
.aviso-ancora{position:sticky;bottom:72px;height:0;margin-top:auto;z-index:30}
.aviso-salvo{position:absolute;left:0;bottom:0;display:flex;align-items:center;gap:8px;padding:10px 16px;border:1px solid var(--mx-cor-verde-sucesso);border-radius:var(--mx-medida-canto-cartao);background:var(--mx-cor-ativo-fundo);color:var(--mx-cor-verde-sucesso);font-weight:600;box-shadow:var(--mx-sombra-flutuante)}
.m .veu-j{inset:52px 0 0 0;padding:0;display:block;background:var(--mx-cor-branco)}
.m .janela,.m .janela.media{width:100%;max-height:none;height:100%;border-radius:0;box-shadow:none}
.m .j-cab{padding:0 8px 0 4px;min-height:56px;gap:4px;flex-wrap:nowrap}
.m .j-x{display:none}
.m .j-volta{display:inline-flex;height:44px;padding:0 12px;gap:6px;font-weight:var(--mx-peso-botao-principal);color:var(--mx-cor-azul-noite);white-space:nowrap}
.m .j-cab h2{font-size:var(--mx-tamanho-medio);padding:8px 0}
.m .j-abas{padding:0 8px;gap:0}.m .j-abas span{height:44px;line-height:44px;padding:0 14px;flex:1 0 auto;text-align:center}
.m .j-corpo{padding:14px}
.m .j-rod{padding:10px 14px;flex-wrap:wrap}.m .j-rod .btn{flex:1 1 40%}
.m .aviso-salvo{right:0}
.campo label.ac{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px}
.campo label .selo{font-weight:600}
.campos.fim{align-items:end}
.dis .in{background:var(--mx-cor-nevoa);border-color:var(--mx-cor-borda-cinza);color:var(--mx-cor-texto-apoio)}
.cxgrade{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px 12px}
.m .cxgrade{grid-template-columns:1fr}
.cxi{display:flex;align-items:center;gap:10px;min-height:var(--mx-medida-altura-campo);padding:4px 12px;border:1px solid var(--mx-cor-borda-tabela);border-radius:var(--mx-medida-canto-controle);background:var(--mx-cor-branco)}
.m .cxi{min-height:44px}
.faixa-aviso{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 16px;border:1px solid var(--mx-cor-aviso-texto);border-radius:var(--mx-medida-canto-cartao);background:var(--mx-cor-aviso-fundo);color:var(--mx-cor-aviso-texto)}
.farol{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.m .farol{grid-template-columns:1fr}
.linha-f{display:flex;align-items:center;gap:10px;min-height:var(--mx-medida-altura-campo)}.m .linha-f{min-height:44px}
.linha-f .in{height:var(--mx-medida-altura-campo);border:1px solid var(--mx-cor-borda-campo);border-radius:var(--mx-medida-canto-controle);padding:0 10px;display:flex;align-items:center;width:96px;background:var(--mx-cor-branco)}.m .linha-f .in{height:44px}
.linha-f .selo{min-width:84px;text-align:center}
.compacta th,.compacta td{padding:0 8px}
.compacta td.fim{padding-right:12px}
`;

// ---------------------------------------------------------------- dados
const HORA = '30/11/2026';
const P = {
  erp: {
    nome: 'Macuxi ERP', logo: LOGO.erp, logoPlat: LOGO.erpGrafite, empresa: 'Distribuidora Exemplo Ltda', usuario: 'Ana Souza',
    negocio: [
      { n: 'Início' },
      { n: 'Cadastros', i: ['Clientes', 'Produtos', 'Tabelas de preço', 'Estoque', 'Condições de pagamento', 'Filiais', 'Tabelas oficiais'] },
      { n: 'Vendas', i: ['Pedidos'] },
      { n: 'Faturamento', i: ['Pedidos a faturar', 'Notas fiscais', 'Rejeições', 'Títulos a receber', 'Regras fiscais'] },
    ],
    plataforma: ['Empresas', 'Diagnósticos', 'Frases da carga', 'Equipe Macuxi'],
    licencas: [
      ['Cadastros', 'Ativa', 'ok', '14/03/2026', ''],
      ['Pedidos', 'Ativa', 'ok', '14/03/2026', '8 de 20'],
      ['Faturamento', 'Ativa', 'ok', '02/06/2026', '3 de 5'],
      ['Fiscal', 'Ativa', 'ok', '02/06/2026', ''],
      ['Integração Macuxi FDV', 'Em teste até 15/12/2026', 'aviso', '16/11/2026', ''],
    ],
  },
  fdv: {
    nome: 'Macuxi FDV', logo: LOGO.fdv, logoPlat: LOGO.fdvGrafite, empresa: 'Distribuidora Exemplo Ltda', usuario: 'Ana Souza',
    negocio: [
      { n: 'Início' },
      { n: 'Vendas', i: ['Pedidos', 'Roteiro e visitas'] },
      { n: 'Cadastros', i: ['Clientes', 'Produtos', 'Preços e estoque'] },
      { n: 'Relatórios' },
    ],
    plataforma: ['Empresas', 'Diagnósticos', 'Frases da carga', 'Equipe Macuxi'],
    licencas: [
      ['Força de vendas (pedidos)', 'Ativa', 'ok', '20/03/2026', '12 de 15'],
      ['Roteiro e visitas', 'Ativa', 'ok', '20/03/2026', '12 de 15'],
      ['Promotores', 'Ativa', 'ok', '11/05/2026', '4 de 6'],
      ['Relatórios gerenciais', 'Ativa', 'ok', '20/03/2026', ''],
      ['Integração com o ERP', 'Em teste até 15/12/2026', 'aviso', '16/11/2026', ''],
    ],
  },
};

const ENT = ['Filiais', 'Clientes', 'Produtos', 'Preços', 'Estoque', 'Vendedores', 'Carteira', 'Títulos'];
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ /g, '-');
const SIT = { ok: ['Em dia', 'selo-ok'], erro: ['Com erro', 'selo-erro'], par: ['Parado', 'selo-aviso'] };
// [cadastro, situação, último envio, com erro]
const LINHAS = {
  erpApi: ENT.map((e, i) => [e, ['ok', 'erro', 'erro', 'ok', 'ok', 'ok', 'ok', 'par'][i], ['09:40', '09:40', '09:40', '09:41', '09:41', '06:00', '06:00', '29/11/2026 18:05'][i], [0, 3, 12, 0, 0, 0, 0, 0][i]]),
  erpCon: [['Filiais', 'ok', '09:44', 0], ['Clientes', 'ok', '09:44', 0], ['Produtos', 'erro', '09:44', 2], ['Preços', 'ok', '09:45', 0], ['Estoque', 'ok', '09:45', 0], ['Vendedores', 'ok', '06:02', 0], ['Carteira', 'ok', '06:02', 0], ['Títulos', 'ok', '09:50', 0], ['Status de pedido', 'ok', '09:51', 0], ['Status de nota', 'ok', '09:51', 0], ['Pedidos', 'ok', '09:48', 0]],
  fdvApi: [['Filiais', 'ok', '09:44', 0], ['Clientes', 'ok', '09:44', 0], ['Produtos', 'erro', '09:44', 2], ['Preços', 'ok', '09:45', 0], ['Estoque', 'ok', '09:45', 0], ['Vendedores', 'ok', '06:02', 0], ['Carteira', 'ok', '06:02', 0], ['Títulos', 'par', '29/11/2026 18:05', 0], ['Status de pedido', 'ok', '09:51', 0], ['Status de nota', 'ok', '09:51', 0], ['Pedidos', 'ok', '09:48', 0]],
  fdvCon: [['Filiais', 'ok', '09:30', 0], ['Clientes', 'ok', '09:30', 0], ['Produtos', 'ok', '09:30', 0], ['Preços', 'ok', '09:31', 0], ['Estoque', 'erro', '09:31', 4], ['Vendedores', 'ok', '06:00', 0], ['Carteira', 'ok', '06:00', 0], ['Títulos', 'ok', '09:35', 0], ['Pedidos', 'ok', '09:36', 0]],
};
const QUANDO = (h) => (h.length > 5 ? h : `${HORA} ${h}`);
const selo = (k) => `<span class="selo ${SIT[k][1]}">${SIT[k][0]}</span>`;

// Grupos de configuração, na ordem do menu (depois do negócio e antes da Plataforma).
// Para acrescentar uma seção de Parâmetros, basta incluir o nome na lista.
const GRUPOS_CONFIG = {
  erp: [
    ['Empresa', ['Dados cadastrais', 'Licenças', 'Integração']],
    ['Parâmetros', ['Geral', 'Vendas e pedido', 'Faturamento e NF-e', 'Fiscal', 'Integração', 'Cadastros', 'Carteira']],
    ['Acesso', ['Usuários']],
  ],
  // Ilustrativo: as seções do FDV seguem a descrição do PO; o time do FDV confirma.
  fdv: [
    ['Empresa', ['Dados cadastrais', 'Licenças', 'Integração']],
    ['Parâmetros', ['Geral', 'Clientes', 'Metas e RV', 'Pesquisa', 'Alertas do gestor', 'Integração', 'Carteira']],
    ['Acesso', ['Usuários']],
  ],
};

// ---------------------------------------------------------------- peças
function menuHtml(prod, { aberto, ativo, plat, todosAbertos, semNegocio, itemExtra }) {
  const p = P[prod];
  let h = '';
  const grupo = (nome, itens, ab) => {
    const aberta = todosAbertos || ab;
    h += `<div class="gm"><h2><span class="gb">${nome}<span class="seta">${aberta ? '⌄' : '›'}</span></span></h2>${aberta ? itens.map((it) => `<span class="item ${it === ativo ? 'ativo' : ''}">${it}</span>`).join('') : ''}</div>`;
  };
  if (!semNegocio) {
    for (const g of p.negocio) {
      if (!g.i) h += `<div class="gm"><span class="item">${g.n}</span></div>`;
      else grupo(g.n, itemExtra && g.n === 'Cadastros' ? [...g.i, itemExtra] : g.i, aberto === g.n);
    }
  }
  for (const [nome, itens] of GRUPOS_CONFIG[prod]) grupo(nome, itens, aberto === nome);
  if (plat) grupo('Plataforma', p.plataforma, true);
  return `<nav class="menu lateral" aria-label="Menu">${h}</nav>`;
}

function dropEmpresas() {
  const linhas = [['Distribuidora Exemplo Ltda', 1], ['Atacado Boa Vista'], ['Comercial Rio Negro'], ['Bebidas do Norte'], ['Mercantil Amazonas']];
  return `<div class="dropsel"><div class="bus">Buscar empresa…</div>${linhas.map(([n, a]) => `<div class="e ${a ? 'at' : ''}"><span>${n}</span>${a ? '<span>✓</span>' : ''}</div>`).join('')}</div>`;
}

function topo(prod, { m, plat }) {
  const p = P[prod];
  const usuario = plat
    ? `<span class="usuario"><span class="selo-plat">Plataforma</span>${m ? '' : 'Equipe Macuxi · Bruno Lima'}<span class="av">B</span></span>`
    : `<span class="usuario">${m ? '' : `${p.empresa} · ${p.usuario}`}<span class="av">A</span></span>`;
  const sl = plat && !m ? `<span class="sw"><span class="seletor"><b>${p.empresa}</b> ▾</span>${dropEmpresas()}</span>` : '';
  return `<header class="topo ${plat ? 'plat' : ''}">${m ? '<span class="hamb">☰</span>' : ''}<img src="${plat ? p.logoPlat : p.logo}" alt="${p.nome}">${sl}${usuario}</header>${plat && m ? `<div class="faixa-emp"><span><b>${p.empresa}</b></span><span>▾</span></div>` : ''}`;
}

const ACONF = '<span class="selo selo-neutro">a confirmar</span>';
// o.ac: selo "a confirmar" no título do painel (um por painel); o.linhas: ocupa N linhas da grade.
const painel = (tit, span, inner, semCorpo = false, o = {}) => `<section class="bloco" style="grid-column:span ${span}${o.linhas ? `;grid-row:span ${o.linhas}` : ''}"><h3>${tit}${o.ac ? ACONF : ''}</h3>${semCorpo ? inner : `<div class="corpo">${inner}</div>`}</section>`;
const camposFim = (inner) => `<div class="campos fim">${inner}</div>`;
const campo = (rot, val, span, o = {}) => `<div class="campo ${o.m6 ? 'm6' : ''} ${o.o1 ? 'o1' : ''} ${o.dis ? 'dis' : ''} ${o.foco ? 'foco' : ''}" style="grid-column:span ${span}"><label${o.ac || o.ap ? ' class="ac"' : ''}>${rot}${o.ap ? `<span class="apoio" style="font-weight:400">${o.ap}</span>` : ''}${o.ac ? ACONF : ''}</label>${o.txt ? `<div class="txt">${val}</div>` : `<div class="in ${o.sel ? 'sel' : ''}">${val}${o.sel ? '<span>▾</span>' : ''}</div>`}${o.aj ? `<div class="ajuda">${o.aj}</div>` : ''}</div>`;
const rodape = (estado, botoes) => `<footer class="rodape"><span class="estado">${estado}</span>${botoes.join('')}</footer>`;

const ph = (t) => `<span class="ph">${t}</span>`;
// Janela (modal) sobre a lista: título, X (no celular, "← Voltar"), abas dentro, corpo com rolagem e rodapé próprio sempre à vista.
// o.tam: 'grande' (960 px) ou 'media' (640 px, tokens propostos --mx-janela-grande e --mx-janela-media).
// abas: [{ t, ativa, dis }]; botoes: HTML do rodapé (Salvar à esquerda, Cancelar ao lado).
const CADEADO = '<svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="5.5" width="8" height="5.5" rx="1" fill="currentColor"/><path d="M3.75 5.5V3.75a2.25 2.25 0 0 1 4.5 0V5.5"/></svg>';
function janela({ id, titulo, tam, abas, corpo, botoes }) {
  const ab = abas ? `<div class="j-abas" role="tablist">${abas.map((a) => `<span role="tab" aria-selected="${a.ativa ? 'true' : 'false'}"${a.dis ? ' aria-disabled="true" title="Disponível depois de salvar"' : ''} class="${a.ativa ? 'ativa' : ''} ${a.dis ? 'dis' : ''}">${a.dis ? CADEADO : ''}${a.t}</span>`).join('')}</div>` : '';
  return `<div class="veu-j"><div class="janela ${tam === 'media' ? 'media' : ''}" role="dialog" aria-modal="true" aria-labelledby="${id}"><header class="j-cab"><button class="j-volta" aria-label="Voltar para a lista">← Voltar</button><h2 id="${id}">${titulo}</h2><button class="j-x" aria-label="Fechar">✕</button></header>${ab}<div class="j-corpo">${corpo}</div><footer class="j-rod">${botoes}</footer></div></div>`;
}
const botoesSalvar = '<button class="btn prin">Salvar</button><button class="btn">Cancelar</button>';
// Ancorado no fim da área do main (acima do rodapé da página), não em posição fixa da janela.
const avisoSalvo = (txt) => `<div class="aviso-ancora"><div class="aviso-salvo" role="status"><span aria-hidden="true">✓</span>${txt}</div></div>`;
const buscaLista = (txt) => `<div class="busca"><div class="in">${txt}</div></div>`;

function tabelaStatus(m, titulo, sub, linhas, endpPref, opts) {
  const menuHtml_ = () => `<div class="menu-acoes">${opts.acoes.map((a) => (a === '---' ? '<hr>' : a.startsWith('!') ? `<div class="perigo">${a.slice(1)}</div>` : `<div class="${a === 'Visualizar log' ? 'foco' : ''}">${a}</div>`)).join('')}</div>`;
  if (!m) {
    const rows = linhas.map(([n, s, q, e], i) => `<tr><td>${n}</td><td class="mono apoio">${endpPref}/${slug(n)}</td><td>${selo(s)}</td><td>${QUANDO(q)}</td><td class="n">${e ? `<span class="erro-n">${e}</span>` : 0}</td><td class="fim"><span class="acoes"><button class="btn peq">Ações ▾</button>${opts.menuAberto === i ? menuHtml_() : ''}</span></td></tr>`).join('');
    return `<section class="bloco"><h3>${titulo} <span class="apoio">${sub}</span></h3><table><thead><tr><th>Cadastro</th><th>Endpoint</th><th>Situação</th><th>Último envio</th><th class="n">Com erro</th><th class="fim">Ações</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }
  const cards = linhas.map(([n, s, q, e], i) => `<div class="cartao"><div class="l1"><span>${n}</span><span class="acoes"><button class="btn peq">Ações ▾</button>${opts.menuAberto === i ? menuHtml_() : ''}</span></div><div class="l2"><span>${selo(s)}</span><span>${QUANDO(q)}</span><span>Com erro: ${e ? `<b class="erro-n">${e}</b>` : 0}</span></div></div>`).join('');
  return `<section class="bloco"><h3>${titulo} <span class="apoio">${sub}</span></h3><div class="cartoes">${cards}</div></section>`;
}

function fichaChave(m, { cod, sit, ultimo, chave, barra }) {
  const cols = m ? 'grid-template-columns:1fr 1fr' : 'grid-template-columns:1.4fr 1fr 1.2fr 1.6fr';
  return `<section class="bloco"><h3>Chave e status</h3><dl class="ficha" style="${cols}"><div><dt>Código</dt><dd class="mono">${cod}</dd></div><div><dt>Situação</dt><dd><span class="selo selo-ok">${sit}</span></dd></div><div><dt>Último contato</dt><dd>${ultimo}</dd></div><div><dt>Chave começa com</dt><dd><span class="mono">${chave}</span>…</dd></div></dl><div class="barra">${barra}</div></section>`;
}
const barraChave = (extra = '') => `${extra}<button class="btn">Trocar chave</button><button class="btn fantasma" aria-disabled="true">Copiar chave · em breve</button><button class="btn perigo dir">Revogar chave</button>`;

// Carteira: a mesma tabela, o mesmo histórico e o mesmo vocabulário na aba Carteira do usuário e em Parâmetros › Carteira.
// [código, cliente, cidade/UF, situação]
const CLIENTES_CART = [['10231', 'Mercadinho Boa Esperança', 'Manaus/AM', 'ok'], ['10244', 'Supermercado Rio Negro', 'Manaus/AM', 'ok'], ['10298', 'Padaria Pão Dourado', 'Manaus/AM', 'ok'], ['10317', 'Mini Box Compensa', 'Manaus/AM', 'par'], ['10352', 'Atacadão Amazonas Norte', 'Manacapuru/AM', 'ok'], ['10389', 'Bar do Zé', 'Iranduba/AM', 'ok']];
const HIST_CART = [['03/11/2026', 'Recebeu de Rui Almeida', '12'], ['15/09/2026', 'Recebeu de João Ribeiro', '5'], ['18/05/2026', 'Passou para Paula Nogueira', '3']];
const VEND_ATUAL = 'Fulano de Tal · Vendedor · Supervisor Carlos Pereira';
const VEND_DESTINO = 'Paula Nogueira · Vendedor · Supervisor Marta Lima';

// Campo de busca de vendedor com uma escolha já feita.
const campoVendedor = (rot, valor, span) => `<div class="campo" style="grid-column:span ${span}"><label>${rot}</label><div class="in vend"><span class="vsel">${valor}</span><span aria-label="Limpar">✕</span></div></div>`;

function historicoCarteira(m, janela = false) {
  const tab = m
    ? `<div class="cartoes">${HIST_CART.map((h) => `<div class="cartao"><div class="l1"><span>${h[1]}</span></div><div class="l2"><span>${h[0]}</span><span>${h[2]} clientes</span></div></div>`).join('')}</div>`
    : `<table class="quebra"><thead><tr><th>Quando</th><th>Movimento</th><th class="n">Clientes</th></tr></thead><tbody>${HIST_CART.map((h) => `<tr><td>${h[0]}</td><td>${h[1]}</td><td class="n">${h[2]}</td></tr>`).join('')}</tbody></table>`;
  return janela ? `<section class="sec" style="grid-column:span 4"><h3>Histórico</h3>${tab}</section>` : `<section class="bloco" style="grid-column:span 4"><h3>Histórico</h3>${tab}</section>`;
}

// As três ações da carteira: no bloco da página (tela 10) e no rodapé da janela (tela 9).
const botoesCarteira = (sel) => `<button class="btn${sel.length ? '' : ' off'}">Transferir selecionados</button><button class="btn">Acrescentar cliente</button><button class="btn perigo${sel.length ? '' : ' off'}">Retirar selecionados</button>`;
// opts: vendedor (mostra a busca de vendedor no topo), busca (busca de cliente), sel (linhas marcadas), menuAberto (linha com Ações aberto)
function blocoCarteira(m, { vendedor = false, busca = false, sel = [], menuAberto = -1, janela = false }) {
  const C = CLIENTES_CART;
  const marcada = (i) => sel.includes(i);
  const seloC = (k) => (k === 'par' ? '<span class="selo selo-neutro">Bloqueado</span>' : '');
  const menu = '<div class="menu-acoes"><div class="foco">Transferir</div><hr><div class="perigo">Retirar da carteira</div></div>';
  const acoes = (i) => `<span class="acoes"><button class="btn peq">Ações ▾</button>${i === menuAberto ? menu : ''}</span>`;
  const caixa = (i) => `<span class="cx ${marcada(i) ? 'on' : ''}">${marcada(i) ? '✓' : ''}</span>`;
  const topoV = vendedor ? `<div class="corpo" style="border-bottom:1px solid var(--mx-cor-borda-tabela)"><div class="campos">${campoVendedor('Buscar vendedor…', VEND_ATUAL, 8)}</div></div>` : '';
  const buscaC = busca ? '<div class="busca"><div class="in">Buscar cliente…</div></div>' : '';
  const faixa = `<div class="faixa-sel"><b>${sel.length ? `${sel.length} selecionados` : 'Nenhum selecionado'}</b><span class="apoio">· 6 de 14</span></div>`;
  const tab = m
    ? `<div class="cartoes">${C.map((c, i) => `<div class="cartao ${marcada(i) ? 'sel' : ''}"><div class="l1"><span class="cxa">${caixa(i)}</span><span style="flex:1">${c[1]}</span>${seloC(c[3])}</div><div class="l2"><span class="mono">${c[0]}</span><span>${c[2]}</span></div><div class="l3"><button class="btn peq">Editar</button>${acoes(i)}</div></div>`).join('')}</div>`
    : `<table class="quebra"><thead><tr><th class="cb"><span class="cx ${sel.length ? 'on' : ''}">${sel.length ? '–' : ''}</span></th><th>Código</th><th>Cliente</th><th>Cidade/UF</th><th class="fim">Ações</th></tr></thead><tbody>${C.map((c, i) => `<tr class="${marcada(i) ? 'sel' : ''}"><td class="cb">${caixa(i)}</td><td class="mono">${c[0]}</td><td>${c[1]} ${seloC(c[3])}</td><td>${c[2]}</td><td class="fim"><button class="btn peq">Editar</button> ${acoes(i)}</td></tr>`).join('')}</tbody></table>`;
  const barra = `<div class="barra">${botoesCarteira(sel)}</div>`;
  if (janela) {
    // Dentro da janela: linha só com a caixa e o nome (sem Editar e sem Ações ▾, para não abrir janela sobre janela); a barra é o rodapé da janela.
    const tabJ = m
      ? `<div class="cartoes">${C.map((c, i) => `<div class="cartao ${marcada(i) ? 'sel' : ''}"><div class="l1"><span class="cxa">${caixa(i)}</span><span style="flex:1">${c[1]}</span>${seloC(c[3])}</div></div>`).join('')}</div>`
      : `<table class="quebra"><thead><tr><th class="cb"><span class="cx ${sel.length ? 'on' : ''}">${sel.length ? '–' : ''}</span></th><th>Cliente</th></tr></thead><tbody>${C.map((c, i) => `<tr class="${marcada(i) ? 'sel' : ''}"><td class="cb">${caixa(i)}</td><td>${c[1]} ${seloC(c[3])}</td></tr>`).join('')}</tbody></table>`;
    return `<section class="sec" style="grid-column:span 8">${buscaC}${faixa}${tabJ}</section>`;
  }
  return `<section class="bloco" style="grid-column:span 8"><h3>Clientes</h3>${topoV}${buscaC}${faixa}${tab}${barra}</section>`;
}

// ---------------------------------------------------------------- telas
function pagina(prod, vp, tela) {
  const m = vp === 'm';
  const p = P[prod];
  let plat = false;
  let cfg = { aberto: 'Empresa', ativo: 'Dados cadastrais' };
  let corpo = '';
  let foot = '';
  let extra = '';

  if (tela === 'menu') {
    cfg = { todosAbertos: true, ativo: '' };
    const mapaErp = `<b>Empresa</b> reúne o que estava em Empresa, Integrações › Macuxi FDV e Sistema do cliente → ERP.<br><b>Acesso</b> reúne Usuários e perfis; vendedor, supervisor e gerente são usuários, com a hierarquia na aba Dados cadastrais e a carteira na aba Carteira.<br><b>Parâmetros</b> reúne o que a empresa ajusta, em seções por assunto (Geral, Vendas e pedido, Faturamento e NF-e, Fiscal, Integração, Cadastros e Carteira); cada seção grava só os parâmetros do seu módulo.<br>O grupo <b>Integrações</b> e o portal <b>/config</b> deixam de existir para a empresa.`;
    const mapaFdv = `<b>Empresa</b> reúne a aba Empresa e a aba Integração do portal /config.<br><b>Acesso</b> reúne os usuários; vendedor e promotor são perfis, com o superior na aba Dados cadastrais e a carteira na aba Carteira. O grupo Equipe deixa de existir.<br><b>Parâmetros</b> reúne o que a empresa ajusta, em seções por assunto (Geral, Clientes, Metas e RV, Pesquisa, Alertas do gestor, Integração e Carteira); cada seção grava só os parâmetros do seu módulo.<br>O portal <b>/config</b> deixa de existir para a empresa.`;
    const antes = prod === 'erp'
      ? [['Empresa › Empresa', 'Empresa › Dados cadastrais'], ['(não existia)', 'Empresa › Licenças'], ['Integrações › Macuxi FDV', 'Empresa › Integração › Conector'], ['Sistema do cliente → ERP', 'Empresa › Integração › API'], ['Usuários e perfis', 'Acesso › Usuários (Dados cadastrais, com o Superior imediato)'], ['Equipe e carteira', 'Parâmetros › Carteira (editar carteira de qualquer vendedor) e Acesso › Usuários (aba Carteira do vendedor)'], ['Fuso (Dados cadastrais)', 'Parâmetros › Geral'], ['Série, número inicial e emissora (formulário da Filial)', 'Parâmetros › Faturamento e NF-e'], ['Ambiente fiscal e bandeira da NF-e simulada', 'Parâmetros › Faturamento e NF-e'], ['Registros por lote e cadastros enviados (/config › Integrações)', 'Parâmetros › Integração'], ['Tabela e filial padrão (cadastros)', 'Parâmetros › Vendas e pedido']]
      : [['/config › Empresa (gaveta)', 'Empresa › Dados cadastrais'], ['(não existia)', 'Empresa › Licenças'], ['/config › Integração via Conector', 'Empresa › Integração › Conector'], ['/config › Integração via API', 'Empresa › Integração › API'], ['/config › Acesso', 'Acesso › Usuários (Dados cadastrais, com o Superior imediato)'], ['Equipe › Vendedores e Promotores', 'Parâmetros › Carteira (editar carteira de qualquer vendedor) e Acesso › Usuários (aba Carteira do vendedor)'], ['Registros por lote e cadastros enviados (/config › Integração)', 'Parâmetros › Integração']];
    const linhasM = antes.map(([a, b]) => m
      ? `<div class="cartao"><div class="l2"><span>${a}</span></div><div class="l1"><span>→ ${b}</span></div></div>`
      : `<tr><td class="apoio">${a}</td><td>→</td><td><b>${b}</b></td></tr>`).join('');
    const tab = m ? `<section class="bloco"><h3>Para onde foi cada item</h3><div class="cartoes">${linhasM}</div></section>`
      : `<section class="bloco" style="grid-column:span 8"><h3>Para onde foi cada item</h3><table class="quebra"><thead><tr><th>Antes</th><th></th><th>Agora, no menu</th></tr></thead><tbody>${linhasM}</tbody></table></section>`;
    const regra = `<section class="bloco" style="grid-column:span 4"><h3>O que muda</h3><div class="corpo"><div class="mapa">${prod === 'erp' ? mapaErp : mapaFdv}</div></div></section>`;
    corpo = `<div class="cab"><h1>Início</h1><span class="apoio">Menu completo, com todos os grupos abertos. No uso, só o grupo da tela atual fica aberto.</span></div><div class="grade">${tab}${regra}</div>`;
  }

  if (tela === 'dados') {
    const r1 = campo('CNPJ', '12.345.678/0001-90', 3) + campo('Inscrição estadual', '04.123.456-7', 2, { m6: true }) + campo('Razão social', 'Distribuidora Exemplo Ltda', 4) + campo('Nome fantasia', 'Distribuidora Exemplo', 3);
    // O fuso horário não fica aqui: vai para Parâmetros › Geral, nos dois produtos.
    const r2 = campo('E-mail', 'financeiro@exemplo.com.br', 8) + campo('Telefone', '(92) 3000-0000', 4, { m6: true });
    const e1 = campo('Logradouro', 'Av. Djalma Batista', 6) + campo('Número', '1661', 2, { m6: true }) + campo('Complemento', 'Sala 402', 4, { m6: true });
    const e2 = campo('CEP', '69050-010', 2, { m6: true }) + campo('Bairro', 'Chapada', 4, { m6: true, o1: true }) + campo('Cidade', 'Manaus', 4, { m6: true, o1: true }) + campo('UF', 'AM', 2, { sel: true, m6: true });
    corpo = `<div class="cab"><h1>Dados cadastrais</h1></div>
<section class="bloco"><h3>Identificação</h3><div class="corpo"><div class="campos">${r1}${r2}</div></div></section>
<section class="bloco"><h3>Endereço</h3><div class="corpo"><div class="campos">${e1}${e2}</div></div></section>`;
    foot = rodape('2 alterações não salvas', ['<button class="btn larga">Trazer dados da Receita Federal</button>', '<button class="btn">Descartar</button>', '<button class="btn prin">Salvar</button>']);
  }

  if (tela === 'licencas') {
    cfg = { aberto: 'Empresa', ativo: 'Licenças' };
    const L = p.licencas;
    const tipo = (k) => (k === 'ok' ? 'selo-ok' : 'selo-aviso');
    const tab = m
      ? `<section class="bloco"><div class="cartoes">${L.map((l) => `<div class="cartao"><div class="l1"><span>${l[0]}</span><span class="selo ${tipo(l[2])}">${l[1]}</span></div><div class="l2"><span>Desde ${l[3]}</span>${l[4] ? `<span>Usuários: ${l[4]}</span>` : ''}</div></div>`).join('')}</div></section>`
      : `<section class="bloco"><table><thead><tr><th>Módulo</th><th>Situação</th><th>Desde</th><th class="n">Usuários</th></tr></thead><tbody>${L.map((l) => `<tr><td>${l[0]}</td><td><span class="selo ${tipo(l[2])}">${l[1]}</span></td><td>${l[3]}</td><td class="n">${l[4]}</td></tr>`).join('')}</tbody></table></section>`;
    corpo = `<div class="cab"><h1>Licenças</h1></div>${tab}`;
  }

  if (tela === 'api' || tela === 'conector') {
    cfg = { aberto: 'Empresa', ativo: 'Integração' };
    const ehApi = tela === 'api';
    const abas = `<div class="abas" role="tablist"><span class="${ehApi ? 'ativa' : ''}">API</span><span class="${ehApi ? '' : 'ativa'}">Conector</span></div>`;
    let ficha, tabela;
    const SUB = '· ERP → FDV · Pedidos: FDV → ERP';
    if (prod === 'erp' && ehApi) {
      ficha = fichaChave(m, { cod: 'bancocliente', sit: 'Ativa', ultimo: `${HORA} 09:52`, chave: 'mxe_7Hk2', barra: barraChave() });
      tabela = tabelaStatus(m, 'Cadastros', '· Sistema do cliente → ERP', LINHAS.erpApi, '/v1/entrada', { menuAberto: 2, acoes: ['Visualizar log', 'Importar arquivo', 'Baixar modelo', '---', '!Zerar cadastro…'] });
    } else if (prod === 'erp') {
      ficha = fichaChave(m, { cod: 'fdv-distribuidora', sit: 'Ativa', ultimo: `${HORA} 09:51`, chave: 'mxf_Q93d', barra: barraChave() });
      tabela = tabelaStatus(m, 'Cadastros', SUB, LINHAS.erpCon, '/integracao/v1', { menuAberto: 2, acoes: ['Visualizar log', 'Reprocessar', '---', '!Reenviar tudo ao FDV…'] });
    } else if (ehApi) {
      ficha = fichaChave(m, { cod: 'erp-distribuidora', sit: 'Ativa', ultimo: `${HORA} 09:51`, chave: 'mxh_4Wp8', barra: barraChave() });
      tabela = tabelaStatus(m, 'Cadastros', SUB, LINHAS.fdvApi, '/integracao/v1', { menuAberto: 2, acoes: ['Visualizar log', 'Reprocessar'] });
    } else {
      ficha = fichaChave(m, { cod: 'conector-matriz', sit: 'Ativa', ultimo: `${HORA} 09:36`, chave: 'mxc_Zb61', barra: `<button class="btn prin">Baixar o Conector</button>${barraChave()}` });
      tabela = tabelaStatus(m, 'Cadastros', '· base da empresa → FDV', LINHAS.fdvCon, '/conector', { menuAberto: 4, acoes: ['Visualizar log', 'Reprocessar'] });
    }
    corpo = `<div class="cab"><h1>Integração</h1></div>${abas}${ficha}${tabela}`;
  }

  // Telas com janela sobre a lista (modo "janela": véu, página parada atrás, rolagem só dentro da janela).
  let janelaOn = false;
  const TELAS_USU = ['usuarios', 'usuario-editar', 'usuario-editar-cart', 'usuario-novo', 'usuario-salvo'];
  if (TELAS_USU.includes(tela)) {
    cfg = { aberto: 'Acesso', ativo: 'Usuários' };
    // [nome, perfil, superior, gerente, acessa, situação, observação]
    const U = [
      ['Ana Souza', 'Administrador', '—', '—', true, 'ok', ''],
      ['Renato Campos', 'Gerente', '—', '—', true, 'ok', ''],
      ['Carlos Pereira', 'Supervisor', 'Renato Campos', 'Renato Campos', true, 'ok', ''],
      ['Marta Lima', 'Supervisor', 'Renato Campos', 'Renato Campos', true, 'ok', ''],
      ['Fulano de Tal', 'Vendedor', 'Carlos Pereira', 'Renato Campos', true, 'ok', ''],
      ['João Ribeiro', 'Vendedor', 'Marta Lima', 'Renato Campos', true, 'ok', ''],
      ['Paula Nogueira', 'Vendedor', 'Carlos Pereira', 'Renato Campos', true, 'par', ''],
      ['Rui Almeida', 'Vendedor', 'Marta Lima', 'Renato Campos', false, 'ok', ''],
    ];
    const FOCO = 4;
    const abertaTela6 = tela === 'usuarios';
    const salvo = tela === 'usuario-salvo';
    const sitU = { ok: ['Ativo', 'selo-ok'], par: ['Convite enviado', 'selo-aviso'], bl: ['Bloqueado', 'selo-neutro'] };
    const menuAcoes = '<div class="menu-acoes"><div class="foco">Duplicar</div><div>Redefinir senha</div><div>Transferir carteira</div><hr><div class="perigo">Bloquear</div><div class="perigo">Excluir</div></div>';
    const busca = buscaLista('Buscar por nome, perfil ou superior…');
    const sim = (v) => (v ? 'Sim' : '<span class="apoio">Não</span>');
    // O foco volta ao botão "Editar" que abriu a janela (tela 16).
    const editar = (i) => `<button class="btn peq ${salvo && i === FOCO ? 'foco' : ''}">Editar</button>`;
    const lista = m
      ? `<section class="bloco">${busca}<div class="cartoes">${U.map((u, i) => `<div class="cartao ${salvo && i === FOCO ? 'real' : ''}"><div class="l1"><span>${u[0]}</span><span class="selo ${sitU[u[5]][1]}">${sitU[u[5]][0]}</span></div><div class="l2"><span>Perfil</span><span>${u[1]}</span></div><div class="l2"><span>Superior</span><span>${u[2]}</span></div><div class="l2"><span>Gerente</span><span>${u[3]}</span></div><div class="l2"><span>Acessa o sistema</span><span>${sim(u[4])}</span></div>${u[6] ? `<div class="l2"><span>${u[6]}</span></div>` : ''}<div class="l3">${editar(i)}<span class="acoes"><button class="btn peq">Ações ▾</button>${abertaTela6 && i === FOCO ? menuAcoes : ''}</span></div></div>`).join('')}</div></section>`
      : `<section class="bloco">${busca}<table><thead><tr><th>Nome</th><th>Perfil</th><th>Superior</th><th>Gerente</th><th>Acessa o sistema</th><th>Situação</th><th class="fim">Ações</th></tr></thead><tbody>${U.map((u, i) => `<tr class="${salvo && i === FOCO ? 'real' : ''}"><td>${u[0]}${u[6] ? `<span class="sub">${u[6]}</span>` : ''}</td><td>${u[1]}</td><td>${u[2]}</td><td>${u[3]}</td><td>${sim(u[4])}</td><td><span class="selo ${sitU[u[5]][1]}">${sitU[u[5]][0]}</span></td><td class="fim">${editar(i)} <span class="acoes"><button class="btn peq">Ações ▾</button>${abertaTela6 && i === FOCO ? menuAcoes : ''}</span></td></tr>`).join('')}</tbody></table></section>`;
    corpo = `<div class="cab"><h1>Usuários</h1></div>${lista}`;
    foot = rodape('', ['<button class="btn prin">+ Novo</button>']);
    if (salvo) corpo += avisoSalvo('Usuário salvo.');
    if (tela === 'usuario-editar' || tela === 'usuario-editar-cart') {
      janelaOn = true;
      const cart = tela === 'usuario-editar-cart';
      const abas = [{ t: 'Dados cadastrais', ativa: !cart }, { t: 'Carteira', ativa: cart }];
      let conteudo = '';
      if (!cart) {
        const r1 = campo('Nome', 'Fulano de Tal', 6, { foco: true }) + campo('E-mail', 'fulano@exemplo.com.br', 6);
        const r2 = campo('Perfil', 'Vendedor', 5, { sel: true, m6: true }) + campo('Telefone', '(92) 99100-0000', 3, { m6: true }) + campo('Acessa o sistema', 'Sim', 2, { sel: true, m6: true, aj: 'Usa 1 licença.' }) + campo('Situação', 'Ativo', 2, { sel: true, m6: true });
        const H = [['12/10/2026', 'Marta Lima → Carlos Pereira', 'Ana Souza'], ['18/05/2026', '— → Marta Lima', 'Ana Souza'], ['18/05/2026', 'Criado (Vendedor)', 'Ana Souza']];
        const hier = `<section class="sec" style="grid-column:span 5"><h3>Hierarquia</h3><div class="campos">${campo('Superior imediato', 'Carlos Pereira', 7, { sel: true })}${campo('Gerente', 'Renato Campos', 5, { txt: true })}</div></section>`;
        const tab = m
          ? `<div class="cartoes">${H.map((h) => `<div class="cartao"><div class="l1"><span>${h[1]}</span></div><div class="l2"><span>${h[0]}</span><span>${h[2]}</span></div></div>`).join('')}</div>`
          : `<table class="quebra"><thead><tr><th>Quando</th><th>Superior (de → para)</th><th>Quem alterou</th></tr></thead><tbody>${H.map((h) => `<tr><td>${h[0]}</td><td>${h[1]}</td><td>${h[2]}</td></tr>`).join('')}</tbody></table>`;
        conteudo = `<div class="campos">${r1}${r2}</div><div class="grade">${hier}<section class="sec" style="grid-column:span 7"><h3>Histórico</h3>${tab}</section></div>`;
      } else {
        conteudo = `<div class="grade">${blocoCarteira(m, { busca: true, janela: true })}${historicoCarteira(m, true)}</div>`;
      }
      // A carteira grava na própria ação: nesta aba o rodapé da janela troca Salvar · Cancelar pelas ações da aba (uma barra só); X, Esc e ← Voltar fecham.
      extra = janela({ id: 'jt-usuario', titulo: 'Editar usuário · Fulano de Tal', tam: 'grande', abas, corpo: conteudo, botoes: cart ? botoesCarteira([]) : botoesSalvar });
    }
    if (tela === 'usuario-novo') {
      janelaOn = true;
      const abas = [{ t: 'Dados cadastrais', ativa: true }, { t: 'Carteira', dis: true }];
      const r1 = campo('Nome', ph('Nome completo'), 6, { foco: true }) + campo('E-mail', ph('nome@empresa.com.br'), 6);
      const r2 = campo('Perfil', ph('Selecione'), 5, { sel: true, m6: true }) + campo('Telefone', ph('(00) 00000-0000'), 4, { m6: true }) + campo('Acessa o sistema', 'Sim', 3, { sel: true, m6: true, aj: 'Usa 1 licença.' });
      // O Gerente só aparece depois de escolher o superior (herdado dele).
      const hier = `<section class="sec" style="grid-column:span 12"><h3>Hierarquia</h3><div class="campos">${campo('Superior imediato', ph('Selecione'), 6, { sel: true })}</div></section>`;
      const conteudo = `<div class="campos">${r1}${r2}</div><div class="grade">${hier}</div>`;
      extra = janela({ id: 'jt-usuario', titulo: 'Novo usuário', tam: 'grande', abas, corpo: conteudo, botoes: botoesSalvar });
    }
  }

  if (tela === 'parametros' || tela === 'parametros-transf') {
    cfg = { aberto: 'Parâmetros', ativo: 'Carteira' };
    const aberta = tela === 'parametros-transf';
    corpo = `<div class="cab"><h1>Carteira</h1></div><div class="grade">${blocoCarteira(m, { vendedor: true, sel: [0, 2, 3], menuAberto: aberta ? -1 : 1 })}${historicoCarteira(m)}</div>`;
    if (aberta) {
      janelaOn = true;
      extra = janela({ id: 'jt-transferir', titulo: 'Transferir 3 clientes de Fulano de Tal', tam: 'media', corpo: `<div class="campos">${campoVendedor('Para', VEND_DESTINO, 12).replace('class="campo"', 'class="campo foco"')}</div>`, botoes: '<button class="btn prin">Transferir</button><button class="btn">Cancelar</button>' });
    }
  }

  // ---- Cadastros com lista + janela (clientes e condições de pagamento): mesmo molde da tela de usuários.
  if (tela === 'cliente-editar' || tela === 'condicao-nova') {
    janelaOn = true;
    const cliente = tela === 'cliente-editar';
    cfg = { aberto: 'Cadastros', ativo: cliente ? 'Clientes' : 'Condições de pagamento' };
    if (!cliente && prod === 'fdv') cfg.itemExtra = 'Condições de pagamento';
    const traco = '<span class="apoio">—</span>';
    const sitC = { ok: ['Ativo', 'selo-ok'], bl: ['Bloqueado', 'selo-neutro'], in: ['Inativa', 'selo-neutro'] };
    const acoesBtn = '<button class="btn peq">Editar</button> <span class="acoes"><button class="btn peq">Ações ▾</button></span>';
    let cab; let cols; let linhas; let titulo;
    if (cliente) {
      titulo = 'Clientes';
      // [código, cliente, CNPJ, cidade/UF, vendedor, situação]
      const C = [['10231', 'Mercadinho Boa Esperança', '11.222.333/0001-81', 'Manaus/AM', 'Fulano de Tal', 'ok'], ['10244', 'Supermercado Rio Negro', '22.333.444/0001-72', 'Manaus/AM', 'João Ribeiro', 'ok'], ['10298', 'Padaria Pão Dourado', '33.444.555/0001-63', 'Manaus/AM', 'Fulano de Tal', 'ok'], ['10317', 'Mini Box Compensa', '44.555.666/0001-54', 'Manaus/AM', 'Paula Nogueira', 'bl'], ['10352', 'Atacadão Amazonas Norte', '55.666.777/0001-45', 'Manacapuru/AM', 'João Ribeiro', 'ok'], ['10389', 'Bar do Zé', '66.777.888/0001-36', 'Iranduba/AM', 'Fulano de Tal', 'ok'], ['10412', 'Mercado Rio Branco Ltda', '23.456.789/0001-01', 'Manaus/AM', 'Fulano de Tal', 'ok'], ['10437', 'Distribuidora Tapajós', '77.888.999/0001-27', 'Itacoatiara/AM', 'Paula Nogueira', 'ok']];
      cols = ['Código', 'Cliente', 'CNPJ', 'Cidade/UF', 'Vendedor', 'Situação'];
      linhas = C.map((c) => [c[0], c[1], c[2], c[3], c[4], sitC[c[5]]]);
      cab = buscaLista('Buscar por código, nome ou CNPJ…');
    } else {
      titulo = 'Condições de pagamento';
      // [descrição, tipo, parcelas, prazo, situação]
      const D = [['À vista', 'À vista', '1', '0', 'ok'], ['30 dias', 'Boleto', '1', '30', 'ok'], ['30/60 dias', 'Boleto', '2', '30/60', 'ok'], ['30/60/90 dias', 'Boleto', '3', '30/60/90', 'ok'], ['Cartão em 2x', 'Cartão', '2', '30/60', 'ok'], ['28 dias', 'Boleto', '1', '28', 'ok'], ['45 dias', 'Boleto', '1', '45', 'in']];
      cols = ['Descrição', 'Tipo', 'Parcelas', 'Prazo (dias)', 'Situação'];
      linhas = D.map((d) => [d[0], d[1], d[2], d[3], d[4] === 'ok' ? ['Ativa', 'selo-ok'] : sitC.in]);
      cab = buscaLista('Buscar por descrição…');
    }
    const lista = m
      ? `<section class="bloco">${cab}<div class="cartoes">${linhas.map((l) => `<div class="cartao"><div class="l1"><span>${l[cliente ? 1 : 0]}</span><span class="selo ${l[l.length - 1][1]}">${l[l.length - 1][0]}</span></div>${cols.slice(cliente ? 2 : 1, -1).map((c, i) => `<div class="l2"><span>${c}</span><span>${l[i + (cliente ? 2 : 1)]}</span></div>`).join('')}<div class="l3"><button class="btn peq">Editar</button><span class="acoes"><button class="btn peq">Ações ▾</button></span></div></div>`).join('')}</div></section>`
      : `<section class="bloco">${cab}<table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}<th class="fim">Ações</th></tr></thead><tbody>${linhas.map((l) => `<tr>${l.slice(0, -1).map((v, i) => `<td${i === 0 && cliente ? ' class="mono"' : ''}>${v}</td>`).join('')}<td><span class="selo ${l[l.length - 1][1]}">${l[l.length - 1][0]}</span></td><td class="fim">${acoesBtn}</td></tr>`).join('')}</tbody></table></section>`;
    corpo = `<div class="cab"><h1>${titulo}</h1></div>${lista}`;
    foot = rodape('', ['<button class="btn prin">+ Novo</button>']);
    if (cliente) {
      const dados = campo('CNPJ', '23.456.789/0001-01', 3, { foco: true, m6: true }) + campo('Inscrição estadual', '04.234.567-8', 3, { m6: true }) + campo('Razão social', 'Mercado Rio Branco Ltda', 6)
        + campo('Nome fantasia', 'Mercado Rio Branco', 4) + campo('E-mail', 'compras@mercadoriobranco.com.br', 5) + campo('Telefone', '(92) 3234-5678', 3, { m6: true });
      const conteudo = `<div class="campos">${dados}</div>`;
      extra = janela({ id: 'jt-cliente', titulo: 'Editar cliente · Mercado Rio Branco Ltda', tam: 'grande', abas: [{ t: 'Dados cadastrais', ativa: true }, { t: 'Endereço' }, { t: 'Comercial' }], corpo: conteudo, botoes: botoesSalvar });
    } else {
      const f = campo('Descrição', ph('Ex.: 30/60 dias'), 12, { foco: true }) + campo('Tipo', ph('Selecione'), 5, { sel: true }) + campo('Parcelas', '1', 2, { m6: true }) + campo('Prazo (dias)', ph('Ex.: 30'), 3, { m6: true }) + campo('Situação', 'Ativa', 2, { sel: true, m6: true });
      extra = janela({ id: 'jt-condicao', titulo: 'Nova condição de pagamento', tam: 'media', corpo: `<div class="campos">${f}</div>`, botoes: botoesSalvar });
    }
  }

  // ---- Parâmetros: seções por assunto. Só rótulo e controle; "a confirmar" marca o que ainda não existe no sistema.
  const rodapeParam = () => rodape('', ['<button class="btn">Descartar</button>', '<button class="btn prin">Salvar</button>']);
  const pagParam = (ativo, titulo, conteudo) => { cfg = { aberto: 'Parâmetros', ativo }; corpo = `<div class="cab"><h1>${titulo}</h1></div>${conteudo}`; };
  const caixas = (lista) => `<div class="cxgrade">${lista.map(([n, on]) => `<span class="cxi"><span class="cx ${on ? 'on' : ''}">${on ? '✓' : ''}</span>${n}</span>`).join('')}</div>`;

  if (tela === 'par-vendas') {
    const padroes = painel('Padrões', 4, camposFim(campo('Tabela de preço padrão', 'Tabela Atacado', 6, { sel: true, m6: true }) + campo('Filial padrão', 'Matriz Manaus', 6, { sel: true, m6: true })));
    const pedido = painel('Pedido', 4, camposFim(campo('Prefixo da numeração', 'PV-', 6, { m6: true }) + campo('Próximo número', '1843', 6, { m6: true })), false, { ac: true });
    const novo = painel('Cliente novo', 4, camposFim(campo('Condição de pagamento', '30 dias', 7, { sel: true }) + campo('Limite de crédito', 'R$ 5.000,00', 5)), false, { ac: true });
    pagParam('Vendas e pedido', 'Vendas e pedido', `<div class="grade">${padroes}${pedido}${novo}</div>`);
    foot = rodapeParam();
  }

  if (tela === 'par-fat') {
    // [filial, emite, série, número inicial, ambiente, simulada]
    const F = [['Matriz Manaus', true, '1', '1.500', 'prod', false], ['Filial Boa Vista', true, '2', '1', 'hom', true], ['CD Itacoatiara', false, '', '', '', false]];
    const ambiente = (a) => (a === 'prod' ? '<span class="selo selo-ok">Produção</span>' : a === 'hom' ? '<span class="selo selo-aviso">Homologação</span>' : '<span class="apoio">—</span>');
    const sn = (v) => (v ? 'Sim' : '<span class="apoio">Não</span>');
    const traco = '<span class="apoio">—</span>';
    const FOCO_F = 0;
    // O ambiente é só o selo; a única ação é voltar da produção para a homologação (a ida para produção não tem item de menu).
    const menuF = () => '<div class="menu-acoes"><div class="foco">Voltar para homologação</div></div>';
    const acoesF = (f, i) => (f[4] === 'prod' ? `<span class="acoes"><button class="btn peq">Ações ▾</button>${i === FOCO_F ? menuF() : ''}</span>` : '');
    const tab = m
      ? `<div class="cartoes">${F.map((f, i) => `<div class="cartao"><div class="l1"><span>${f[0]}</span>${ambiente(f[4])}</div><div class="l2"><span>Emite NF-e</span><span>${sn(f[1])}</span></div>${f[1] ? `<div class="l2"><span>Série</span><span>${f[2]}</span></div><div class="l2"><span>Número inicial</span><span>${f[3]}</span></div><div class="l2"><span>NF-e simulada</span><span>${sn(f[5])}</span></div>` : ''}<div class="l3"><button class="btn peq">Editar</button>${acoesF(f, i)}</div></div>`).join('')}</div>`
      : `<table class="compacta"><thead><tr><th>Filial</th><th>Emite NF-e</th><th class="n">Série</th><th class="n">Número inicial</th><th>Ambiente fiscal</th><th>NF-e simulada</th><th class="fim">Ações</th></tr></thead><tbody>${F.map((f, i) => `<tr><td>${f[0]}</td><td>${sn(f[1])}</td><td class="n">${f[1] ? f[2] : traco}</td><td class="n">${f[1] ? f[3] : traco}</td><td>${ambiente(f[4])}</td><td>${f[1] ? sn(f[5]) : traco}</td><td class="fim"><button class="btn peq">Editar</button> ${acoesF(f, i)}</td></tr>`).join('')}</tbody></table>`;
    const filiais = painel('Filiais emissoras', 9, tab, true);
    const padroes = painel('Padrões', 3, camposFim(campo('Natureza da operação padrão', 'VENDA DE MERCADORIA', 12)), false, { ac: true });
    pagParam('Faturamento e NF-e', 'Faturamento e NF-e', `<div class="grade">${filiais}${padroes}</div>`);
    foot = rodapeParam();
  }

  if (tela === 'par-integ') {
    // [nome, ligado]. "Pedidos" não entra em "Cadastros enviados": o pedido do FDV tem painel próprio (só a frequência).
    const ERP_E = [['Filiais', 1], ['Clientes', 1], ['Produtos', 1], ['Preços', 1], ['Estoque', 1], ['Vendedores', 1], ['Carteira', 1], ['Títulos', 0], ['Condições de pagamento', 1], ['Status de pedido', 1], ['Status de nota', 1]];
    const FDV_E = [['Filiais', 1], ['Clientes', 1], ['Produtos', 1], ['Preços', 1], ['Estoque', 1], ['Vendedores', 1], ['Carteira', 1], ['Títulos', 0]];
    const erp = prod === 'erp';
    const envio = painel(erp ? 'Envio ao FDV' : 'Envio de cadastros', 4, camposFim(campo('Registros por lote', '1.000', 6, { m6: true, ap: 'máx. 5.000' })));
    const cads = painel('Cadastros enviados', 8, caixas(erp ? ERP_E : FDV_E), false, { linhas: 2 });
    const pedidos = painel(erp ? 'Pedidos do FDV' : 'Pedidos para o ERP', 4, camposFim(campo('Frequência de busca', '60', 6, { m6: true, ap: 'em segundos' })), false, { ac: true });
    pagParam('Integração', 'Integração', `<div class="grade">${envio}${cads}${pedidos}</div>`);
    foot = rodapeParam();
  }

  if (tela === 'par-clientes') {
    const faixa = (selo_, lab, corpoF) => `<div class="campo"><div class="linha-f"><span class="selo ${selo_}">${lab}</span>${corpoF}</div></div>`;
    const farol = `<div class="farol">${faixa('selo-ok', 'Verde', 'até <div class="in">15</div> dias')}${faixa('selo-aviso', 'Amarelo', 'até <div class="in">30</div> dias')}${faixa('selo-erro', 'Vermelho', 'acima de 30 dias')}</div>`;
    pagParam('Clientes', 'Clientes', `<div class="grade">${painel('Farol (dias sem compra)', 12, farol)}</div>`);
    foot = rodapeParam();
  }

  if (tela === 'par-pesquisa') {
    // Módulo sem licença: só o título e a faixa; sem cartão, sem campos e sem rodapé.
    const aviso = '<div class="faixa-aviso" role="status"><span><b>Módulo Pesquisa não licenciado</b> · Fale com a Macuxi</span></div>';
    cfg = { aberto: 'Parâmetros', ativo: 'Pesquisa' };
    corpo = `<div class="cab"><h1>Pesquisa</h1></div>${aviso}`;
  }

  if (tela === 'plataforma') {
    plat = true;
    cfg = { aberto: '', ativo: 'Empresas', plat: true, semNegocio: true };
    const E = [
      ['distribuidora-exemplo', 'Distribuidora Exemplo Ltda', 'ok', prod === 'erp' ? 'Cadastros, Pedidos, Faturamento, Fiscal, Integração FDV' : 'Pedidos, Roteiro, Promotores, Relatórios, Integração'],
      ['atacado-boa-vista', 'Atacado Boa Vista', 'ok', prod === 'erp' ? 'Cadastros, Pedidos' : 'Pedidos, Roteiro'],
      ['comercial-rio-negro', 'Comercial Rio Negro', 'par', prod === 'erp' ? 'Cadastros, Pedidos, Faturamento, Fiscal' : 'Pedidos, Relatórios'],
      ['bebidas-do-norte', 'Bebidas do Norte', 'ok', prod === 'erp' ? 'Cadastros, Pedidos, Integração FDV' : 'Pedidos, Roteiro, Integração'],
      ['mercantil-amazonas', 'Mercantil Amazonas', 'ok', prod === 'erp' ? 'Cadastros' : 'Pedidos'],
    ];
    const sitE = { ok: ['Ativo', 'selo-ok'], par: ['Suspenso', 'selo-aviso'] };
    const busca = '<div class="busca"><div class="in">Buscar por nome ou slug…</div></div>';
    const lista = m
      ? `<section class="bloco">${busca}<div class="cartoes">${E.map((u) => `<div class="cartao"><div class="l1"><span>${u[1]}</span><span class="selo ${sitE[u[2]][1]}">${sitE[u[2]][0]}</span></div><div class="l2"><span class="mono">${u[0]}</span></div><div class="l3"><button class="btn peq">Abrir empresa</button><button class="btn peq">Ações ▾</button></div></div>`).join('')}</div></section>`
      : `<section class="bloco">${busca}<table><thead><tr><th>Slug</th><th>Nome</th><th>Situação</th><th>Módulos</th><th class="fim">Ações</th></tr></thead><tbody>${E.map((u) => `<tr><td class="mono">${u[0]}</td><td>${u[1]}</td><td><span class="selo ${sitE[u[2]][1]}">${sitE[u[2]][0]}</span></td><td class="apoio">${u[3]}</td><td class="fim"><button class="btn peq">Abrir empresa</button> <button class="btn peq">Ações ▾</button></td></tr>`).join('')}</tbody></table></section>`;
    corpo = `<div class="cab"><h1>Empresas</h1></div>${lista}`;
    foot = rodape('', ['<button class="btn prin">+ Nova empresa</button>']);
    extra = m ? `<div class="veu" style="top:96px"></div>${dropEmpresas()}` : '';
  }

  const menu = menuHtml(prod, cfg);
  const gav = tela === 'menu' && m;
  const lateral = m ? (gav ? `<div class="veu"></div><div class="gaveta">${menu}</div>` : '') : menu;
  return `<!doctype html><html lang="pt-BR" class="${m ? 'm' : ''} ${janelaOn ? 'com-janela' : ''}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${p.nome} — simulação ${tela}</title><style>${TOKENS}\n${CSS}</style></head><body>${topo(prod, { m, plat })}<div class="casca">${m ? '' : lateral}<main>${corpo}</main></div>${m ? lateral : ''}${foot}${extra}</body></html>`;
}

// ---------------------------------------------------------------- execução
const TELAS = [['menu', '1-menu'], ['dados', '2-dados-cadastrais'], ['licencas', '3-licencas'], ['api', '4-integracao-api'], ['conector', '5-integracao-conector'], ['usuarios', '6-acesso-usuarios'], ['plataforma', '7-plataforma-time-macuxi'], ['usuario-editar', '8-usuario-editar'], ['usuario-editar-cart', '9-usuario-editar-carteira'], ['parametros', '10-parametros-carteira'], ['parametros-transf', '11-parametros-carteira-transferir'], ['usuario-novo', '15-usuario-novo'], ['usuario-salvo', '16-usuario-salvo'], ['cliente-editar', '17-cliente-editar'], ['condicao-nova', '18-condicao-nova']];
// Telas 12 a 14: seções de Parâmetros, por produto (as do FDV são ilustrativas).
const TELAS_PROD = {
  erp: [['par-vendas', '12-parametros-vendas-pedido'], ['par-fat', '13-parametros-faturamento-nfe'], ['par-integ', '14-parametros-integracao']],
  fdv: [['par-clientes', '12-parametros-clientes'], ['par-pesquisa', '13-parametros-pesquisa'], ['par-integ', '14-parametros-integracao']],
};
const VPS = [['erp', 'erp-1366', 1366, 768, 'd'], ['erp', 'erp-1920', 1920, 1080, 'd'], ['fdv', 'fdv-1366', 1366, 768, 'd'], ['fdv', 'fdv-390', 390, 844, 'm']];
mkdirSync('html', { recursive: true });
const b = await chromium.launch();
for (const [prod, nome, w, h, vp] of VPS) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  const pg = await ctx.newPage();
  for (const [tela, rot] of [...TELAS, ...TELAS_PROD[prod]]) {
    const html = pagina(prod, vp, tela);
    writeFileSync(`html/${nome}-${rot}.html`, html);
    await pg.setViewportSize({ width: w, height: vp === 'm' && tela === 'menu' ? 1400 : h });
    await pg.setContent(html, { waitUntil: 'load' });
    const alt = await pg.evaluate(() => document.documentElement.scrollHeight);
    if (vp === 'm' && alt > h) await pg.setViewportSize({ width: w, height: alt });
    const larg = await pg.evaluate(() => document.documentElement.scrollWidth);
    if (larg > w) console.log(`ROLAGEM HORIZONTAL: ${nome}-${rot} (${larg} > ${w})`);
    await pg.screenshot({ path: `${nome}-${rot}.png`, fullPage: true });
  }
  await ctx.close();
}
await b.close();
console.log('ok');
