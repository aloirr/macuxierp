// Sem VM, Docker ou tráfego. Executa a cifra real do SDK e abre a remessa só com a privada de teste.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { constants, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const pasta = fileURLToPath(new URL('.', import.meta.url));
const ler = (nome) => readFileSync(pasta + nome, 'utf8');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 4096 });
const receptor = publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
const sdk = ler('../../packages/platform-sdk/src/cifra.ts');
const programa = ler('emitir-arturo.mjs');
const simulacao = String.raw`
const teste = process.env.CASO;
const provedor = 'https://api.resend.com/';
const idAlvo = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const novaId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const raiz = 're_' + 'r'.repeat(36);
const mestraTeste = Buffer.alloc(32, 6);
process.env.MACUXIERP_CHAVE_MAIL = mestraTeste.toString('hex');
const parametros = {
  receptor: process.env.PUBLICA,
  api: cifrarCampo({ tenantId: 'macuxi-mail/config-resend@v1',
    chave: derivarSubchave(mestraTeste, FINALIDADE_MAIL_RESEND_API_KEY), claro: raiz }).toString('hex'),
};
if (teste === 'cofre') parametros.api = '00'.repeat(75);
if (teste === 'receptor') parametros.receptor = 'AAAA';
globalThis.setTimeout = (fn) => fn();
let posts = 0;
const dominioTeste = {id:idAlvo, name:'macuxifdv.com.br', status:teste==='dominio'?'pending':'verified',
  capabilities:{sending:teste==='inativo'?'disabled':'enabled'}};
globalThis.fetch = async (url,o) => {
  if (o.headers.Authorization !== 'Bearer ' + raiz || o.redirect !== 'error' || !url.startsWith(provedor))
    throw new Error('acesso indevido');
  if (teste==='negado') return Response.json({}, {status:403});
  if (teste==='limite') return Response.json({}, {status:429});
  const rota=url.slice(provedor.length);
  if (o.method==='GET') {
    if (rota==='domains') return Response.json({data:teste==='repetido'?[dominioTeste,dominioTeste]:[dominioTeste],has_more:false});
    if (rota==='domains/'+idAlvo) return Response.json(dominioTeste);
    if (rota==='api-keys') return Response.json({data:[{name:teste==='duplicada'?'aRTuro Server':'Mail'}],has_more:teste==='pagina'});
  }
  posts++;
  if (o.method!=='POST' || rota!=='api-keys' ||
      o.body!==JSON.stringify({name:'Arturo Web',permission:'sending_access',domain_id:idAlvo})) throw new Error('escopo');
  if (teste==='incerta') throw new Error(raiz);
  return Response.json({id:novaId, token:teste==='mesma'?raiz:'re_'+'t'.repeat(32),
    permission:teste==='ampla'?'full_access':'sending_access',domain_id:teste==='outro'?novaId:idAlvo});
};
process.on('exit', () => {
  const esperado=['ok','mesma','ampla','outro','incerta'].includes(teste)?1:0;
  if (posts!==esperado) process.exitCode=3;
});
`;

function simular(caso) {
  const r = spawnSync(process.execPath, ['--input-type=module-typescript', '-'], {
    encoding: 'utf8',
    env: { CASO: caso, PUBLICA: receptor },
    input: [sdk, simulacao, programa].join('\n'),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /re_[rt]{16}/);
  return JSON.parse(r.stdout);
}

test('RN-MAIL-07 só permite enviar pelo domínio verificado, com remessa lacrada na origem', () => {
  const resultado = simular('ok');
  assert.deepEqual(Object.keys(resultado), ['selada']);
  const bytes = Buffer.from(resultado.selada, 'base64url');
  assert.equal(bytes.length, 512);
  const opcoes = { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
  assert.throws(() => privateDecrypt(opcoes, bytes));
  const aberta = privateDecrypt({ ...opcoes, oaepLabel: Buffer.from('arturo-mail/v1/resend') }, bytes);
  assert.ok(aberta.equals(Buffer.from('re_' + 't'.repeat(32))));
});

test('recusa origens, inventários ou escopos ambíguos e não repete o POST incerto', () => {
  for (const [caso, erro] of Object.entries({
    receptor: 'receptor',
    cofre: 'cofre',
    dominio: 'dominio',
    inativo: 'dominio',
    repetido: 'dominio',
    negado: 'permissao',
    limite: 'limite',
    duplicada: 'existente',
    pagina: 'inventario',
    ampla: 'emissao_incerta',
    outro: 'emissao_incerta',
    mesma: 'emissao_incerta',
    incerta: 'emissao_incerta',
  })) {
    assert.deepEqual(simular(caso), { erro }, caso);
  }
});

function python(trecho) {
  const r = spawnSync('python3', ['-I', '-B', '-'], {
    input:
      "import runpy,sys\nfrom unittest.mock import patch\nop=runpy.run_path('emitir_arturo.py')\n" + trecho,
    cwd: pasta,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, PUBLICA: receptor },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
}

test('o ID aponta para a execução oficial recente do BAP e a pública precisa corresponder ao artefato', () => {
  python(String.raw`
import contextlib,io,os,time
numero=12345678901
chave=os.environ['PUBLICA']
der=op['base64'].urlsafe_b64decode(chave+'==')
r=dict(id=numero,workflow_id=452294400,path='.github/workflows/bap-vm.yml',
       repository={'id':1465404255},head_repository={'id':1465404255},
       actor={'id':29822524},triggering_actor={'id':29822524},
       event='workflow_dispatch',head_branch='main',head_sha='a'*40,run_attempt=1,
       created_at=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),status='completed',conclusion='success')
item=dict(expired=False,name='arturo-receptor-'+op['hashlib'].sha256(der).hexdigest(),workflow_run=r.copy())
def montar(run=r,artefato=item):
    resp=io.StringIO()
    def github(caminho):
        if caminho==str(numero): return run
        assert caminho==str(numero)+'/artifacts'
        return dict(total_count=1,artifacts=[artefato])
    with patch.dict(op['montar'].__globals__,github=github),contextlib.redirect_stdout(resp):
        op['montar']('AE1.'+str(numero)+'.'+chave)
    return resp.getvalue()
codigo=montar()
compile(codigo,'remoto','exec')
assert codigo.endswith(" )\n") and chave in codigo
for caso in [dict(r,run_attempt=2),dict(r,head_branch='teste'),dict(r,conclusion='failure'),
             dict(r,actor={'id':1}),dict(r,created_at='2020-01-01T00:00:00Z')]:
    try: montar(caso)
    except ValueError: continue
    raise AssertionError()
for caso in [dict(item,expired=True),dict(item,name='troca'),dict(item,workflow_run=dict(r,head_sha='b'*40))]:
    try: montar(artefato=caso)
    except ValueError: continue
    raise AssertionError()
`);
});

test('leitura mínima, trava exclusiva e saída limitada antes do upload', () => {
  python(String.raw`
import contextlib,io,tempfile,os
from pathlib import Path
sql=op['CONSULTA']
assert 'BEGIN READ ONLY' in sql and 'api_key_cifrada' in sql and 'row_security_active' in sql
assert all(s not in sql for s in ['webhook','superadmin','smtp','password','UPDATE','INSERT'])
destino=io.StringIO()
with patch("builtins.open"),patch("fcntl.flock",side_effect=BlockingIOError),contextlib.redirect_stdout(destino):
    try: op['executar_arturo']('x','y','z')
    except SystemExit as e: assert e.code==1
    else: raise AssertionError()
assert destino.getvalue()=='bloqueio:trava\n'
with tempfile.TemporaryDirectory() as pasta:
    arq=Path(pasta)/'teste'
    for bruto in [b"re_"+b"x"*32, b"bloqueio:cofre\n", b"qualquer\n", b'a'*683+b'\nextra']:
        with patch('sys.stdin',io.TextIOWrapper(io.BytesIO(bruto))):
            try: op['guardar'](arq)
            except (ValueError,SystemExit): pass
            else: raise AssertionError()
        assert not arq.exists()
    saida=io.StringIO()
    with patch('sys.stdin',io.TextIOWrapper(io.BytesIO(b'A'*683+b'\n'))),contextlib.redirect_stdout(saida):
        op['guardar'](arq)
    assert arq.stat().st_size==512 and saida.getvalue().startswith('remessa=arturo-remessa-')
`);
  const fluxo = ler('../workflows/capacidade-vm.yml');
  assert.match(fluxo, /emitir-arturo\) coletor=operacao_arturo\.py; arquivo=remessa\.rsa/);
  assert.match(fluxo, /emitir_arturo\.py montar[\s\S]+secrets\.PROD_SSH_KEY/);
  assert.doesNotMatch(fluxo, /secrets\.(?:ARTURO|RESEND)|GITHUB_TOKEN/);
});
