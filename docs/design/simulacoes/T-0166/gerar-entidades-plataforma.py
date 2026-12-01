# Simulação T-0166 (entidades da plataforma). Uso: python3 gerar-entidades-plataforma.py && node gerar-entidades-plataforma.mjs
import re
def ler(a): return open(a,encoding='utf-8').read()
def gravar(a,t): open(a,'w',encoding='utf-8').write(t)
ENT=ler('entidades.html')
head=ENT[:ENT.index('<main>')]            # cabeça, topo e menu
head=head.replace('<li><a href="#empresas">Empresas</a></li>','<li><a href="#empresas">Empresas</a></li><li><a href="#entidades">Entidades</a></li>')
CSS='''.selo.pa{background:var(--mx-cor-aviso-fundo);color:var(--mx-cor-aviso-texto);border:1px solid var(--mx-cor-aviso-texto)}.mot{display:block;font-size:var(--mx-tamanho-micro);font-weight:400;color:var(--mx-cor-aviso-texto)}.atu{font-size:var(--mx-tamanho-micro);color:var(--mx-cor-texto-secundario);margin-left:4px}.corpo-ent{min-height:0}.mx-janela-corpo.corpo-ent{flex:none;overflow:visible}.mx-janela.mx-janela-grande{max-height:none}@media (max-width:640px){.mx-janela.mx-janela-grande{height:auto;min-height:0}table.resp tr{grid-template-columns:1fr 1fr}table.resp td.col-ac{grid-column:2}table.resp td.nome{grid-column:1}}
.tab{overflow:visible}.mot2{display:block;font-size:var(--mx-tamanho-micro);font-weight:400;color:var(--mx-cor-aviso-texto)}
.nome .selo{margin-left:8px;vertical-align:1px}
.cod{width:100%;min-height:0;max-width:100%;border:1px solid var(--mx-cor-borda-campo);border-radius:var(--mx-medida-canto-controle);padding:10px;font-family:var(--mx-fonte-codigo);font-size:var(--mx-tamanho-texto);line-height:1.5;color:var(--mx-cor-grafite);background:var(--mx-cor-branco);white-space:pre;overflow:auto;tab-size:2}
.valid{display:flex;gap:6px;align-items:center;margin-top:6px;color:var(--mx-cor-verde-sucesso);font-weight:var(--mx-peso-medio);font-size:var(--mx-tamanho-texto)}
.avis1{display:flex;gap:8px;align-items:flex-start;background:var(--mx-cor-aviso-fundo);color:var(--mx-cor-aviso-texto);border-radius:var(--mx-medida-canto-controle);padding:8px 12px;font-weight:var(--mx-peso-medio);font-size:var(--mx-tamanho-texto)}
.lido{margin:0;font-size:var(--mx-tamanho-texto)}.foco-btn{outline:3px solid var(--mx-cor-sol-claro);outline-offset:2px}
.mx-janela-corpo.corpo-ent{overflow:visible}.mx-janela-corpo>*{min-width:0}
@media (max-width:640px){.cod{white-space:pre-wrap;font-size:var(--mx-tamanho-micro)}}
'''
head=head.replace('</style>',CSS+'</style>',1)
MENU='<div class="menu" role="menu"><div class="mx-acoes-item foco" role="menuitem">Editar</div><div class="mx-acoes-item" role="menuitem">Baixar JSON</div><hr><div class="mx-acoes-item mx-acoes-perigo" role="menuitem">Desativar</div></div>'
PAD='<span class="selo neu">Padrão</span>'
L=[('Árvore do catálogo','v1','2 integrações',1),('Carteira','v1','1 integração',1),('Clientes','v2','3 integrações',1),('Condições de pagamento','v1','2 integrações',1),('Endereços','v1','Nenhuma',1),('Estoque','v1','2 integrações',1),('Filiais','v1','3 integrações',1),('Formas de pagamento','v1','1 integração',1),('Pedidos de devolução','v2','3 integrações',0),('Produtos','v2','3 integrações',1),('Tabelas de preço','v1','2 integrações',1),('Vendedores','v1','1 integração',1)]
def tabela(menu):
    r=''
    for n,v,u,p in L:
        m=MENU if (menu and not p) else ''
        r+=f'<tr><td class="nome" data-r="Nome">{n}{PAD if p else ""}</td><td data-r="Modelo">{v}</td><td data-r="Em uso">{u}</td><td class="col-ac" data-r="Ações"><span class="aco"><button class="mx-botao-secundario gat" aria-haspopup="menu">Ações ▾</button>{m}</span></td></tr>'
    return '<table class="resp"><thead><tr><th>Nome</th><th>Modelo</th><th>Em uso</th><th class="col-ac">Ações</th></tr></thead><tbody>'+r+'</tbody></table>'
def pagina(menu):
    h=head.replace(' aria-current="page">Integração',' >Integração').replace('<a href="#entidades">','<a href="#entidades" aria-current="page">').replace('class="modal-aberto"','')
    return h+'<main><div class="trilha"><a href="#plataforma">Plataforma</a> › Entidades</div><h1>Entidades</h1><section class="cartao tab" aria-label="Entidades">'+tabela(menu)+'</section><div class="rodape"><button class="mx-botao">+ Nova entidade</button></div></main></div></body></html>'
gravar('plat-entidades.html',pagina(False)); gravar('plat-entidades-acoes.html',pagina(True))

# integração: sem olho nem Copiar, com Editar (IN1), menu com Entidades
def ajusta(a,extra=lambda t:t):
    t=ler(a)
    t=t.replace('<li><a href="#empresas">Empresas</a></li><li><a href="#entidades">Entidades</a></li>','<li><a href="#empresas">Empresas</a></li>').replace('<li><a href="#empresas">Empresas</a></li>','<li><a href="#empresas">Empresas</a></li><li><a href="#entidades">Entidades</a></li>')
    t=re.sub(r'<button class="olho".*?</button>','',t,flags=re.S)
    t=t.replace('<button class="mx-botao-secundario peq">Copiar</button>','')
    if 'Editar</button><button class="mx-botao-secundario">Testar' not in t:
        t=t.replace('<button class="mx-botao">Entidades</button>','<button class="mx-botao">Entidades</button><button class="mx-botao-secundario">Editar</button>')
    t=t.replace('</style>',CSS+'</style>',1) if '.cod{' not in t else t
    gravar(a,extra(t))
ajusta('integracao.html'); ajusta('teste-falhou.html')
ajusta('teste-ok.html',lambda t:t.replace('Conexão funcionando. Resposta às 06:57.','Conexão funcionando. Último uso da chave às 06:57.'))
ENTS=['Árvore do catálogo','Carteira','Clientes','Condições de pagamento','Endereços','Estoque','Filiais','Formas de pagamento','Pedidos de devolução','Produtos','Tabelas de preço','Vendedores']
MARC={'Clientes','Produtos','Estoque','Pedidos de devolução'}
lista=''.join(f'<label class="op"><input type="checkbox"{" checked" if n in MARC else ""}>{n}</label>' for n in ENTS)
ajusta('nova.html',lambda t:re.sub(r'<div class="ents">.*?</div></div></div>','<div class="ents">'+lista+'</div></div></div>',t,count=1,flags=re.S))
t=ler('nova.html'); t=t.replace('<div class="c8"><label class="rot">Nome</label>','<div class="c8"><label class="rot">Nome</label>'); gravar('nova.html',t)

# base de janelas: integração com Editar
base=ler('integracao.html'); corte=base.index('<div class="mx-janela-veu') if '<div class="mx-janela-veu' in base else base.index('</main>')+7
base_pg=base[:base.index('</main>')+7]
base_pg=base_pg.replace('</style>',CSS+'</style>',1) if '.mot{display:block' not in base_pg else base_pg
base_pg=base_pg.replace('<body>','<body class="modal-aberto">',1)
def jan(rotulo,titulo,corpo,rodape,larg='mx-janela-media'):
    return f'<div class="mx-janela-veu"><div class="mx-janela {larg}" role="dialog" aria-modal="true" aria-label="{rotulo}"><div class="mx-janela-cab"><h2 class="mx-janela-titulo">{titulo}</h2><button class="mx-janela-x" aria-label="Fechar">✕</button></div>{corpo}<div class="mx-janela-rodape">{rodape}</div></div></div></div></body></html>'
SC='<button class="mx-botao">Salvar</button><button class="mx-botao-secundario">Cancelar</button>'
def json_(extra=''):
    return '{\n  "tabela": "pedidos_devolucao",\n  "campos": [\n    { "nome": "numero", "tipo": "texto" },\n    { "nome": "cliente_id", "tipo": "uuid" },\n'+extra+'    { "nome": "valor", "tipo": "centavos" }\n  ]\n}'
def corpo_ent(nome,js,avis=''):
    return f'<div class="mx-janela-corpo"><div class="grade12"><div class="c8"><label class="rot" for="n">Nome</label><input id="n" class="cmp" value="{nome}"></div></div><div><label class="rot" for="j">Modelo JSON</label><div class="cod" id="j" role="textbox" aria-multiline="true">{js}</div><div class="valid"><span aria-hidden="true">✓</span>JSON válido</div></div>{avis}</div>'
pe=ler('plat-entidades.html'); base_ent=pe[:pe.index('</main>')+7].replace('<body >','<body class="modal-aberto">',1)
gravar('nova-entidade.html',base_ent+jan('Nova entidade','Nova entidade',corpo_ent('Pedidos de devolução',json_()),SC))
av='<div class="avis1" role="status"><span aria-hidden="true">⚠</span>Salvar cria a versão v3. As 3 integrações seguem na v2.</div>'
gravar('editar-entidade-versao.html',base_ent+jan('Editar entidade','Editar entidade',corpo_ent('Pedidos de devolução',json_('    { "nome": "motivo", "tipo": "texto" },\n'),av),SC))
ed=base_pg.replace('<button class="mx-botao-secundario">Editar</button>','<button class="mx-botao-secundario foco-btn">Editar</button>',1)
c=f'<div class="mx-janela-corpo"><div class="grade12"><div class="c4"><span class="rot">Identificador</span><p class="lido">SCE-7K2Q</p></div><div class="c8"><label class="rot" for="n">Nome</label><input id="n" class="cmp" value="Sistema do cliente → ERP"></div></div></div>'
ed=ed.replace('</style>','@media (min-width:801px){.mx-janela-veu{align-items:flex-start;padding-top:440px}}</style>',1)
gravar('editar-integracao.html',ed+jan('Editar integração','Editar integração',c,SC))
# entidades sem tabela
MENU2=''
def lin(n,sit,mot,dt,rg):
    s='<span class="selo pa">⚠ Sem tabela no banco</span>' if sit else '<span class="selo ok">Em dia</span>'
    nm=n+(f'<small class="mot">{mot}</small>' if mot else '')
    return f'<tr><td class="nome" data-r="Entidade">{nm}</td><td data-r="Situação">{s}</td><td data-r="Último recebimento">{dt}</td><td data-r="Registros">{rg}</td><td class="col-ac" data-r="Ações"><span class="aco"><button class="mx-botao-secundario gat" aria-haspopup="menu">Ações ▾</button></span></td></tr>'
rows=lin('Clientes',1,'Falta: campo clientes.limite_credito','01/12 06:40','4.812')+lin('Estoque',0,'','01/12 06:55','9.340')+lin('Pedidos de devolução',1,'Falta: tabela pedidos_devolucao','—','0')+lin('Produtos',0,'','01/12 06:52','9.340')
tb='<div class="mx-janela-corpo tabela corpo-ent"><table class="resp"><thead><tr><th>Entidade</th><th>Situação</th><th>Último recebimento</th><th>Registros</th><th class="col-ac">Ações</th></tr></thead><tbody>'+rows+'</tbody></table></div>'
gravar('entidades-sem-tabela.html',base_pg+jan('Entidades · Sistema do cliente → ERP','Entidades · Sistema do cliente → ERP',tb,'<button class="mx-botao">Fechar</button><button class="mx-botao-secundario">↻ Atualizar</button><span class="atu">Atualizado às 06:58</span>','mx-janela-grande'))
