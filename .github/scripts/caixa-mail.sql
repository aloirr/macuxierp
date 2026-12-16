-- Operador do ambiente PRODUCAO. Nenhum endereço, ID do titular ou segredo em claro sai do banco.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';
SELECT set_config('app.tenant_id', plataforma.tenant_referencia()::text, true) AS referencia \gset

-- O cliente determina a fase. As cifras (hex) vêm do SDK no serviço, nunca de inputs do workflow.
\if :gravar
LOCK TABLE plataforma.superadmin, plataforma.usuario, plataforma.tenant, mail.conta,
    mail.caixa_compartilhada, mail.caixa_membro, mail.config_resend IN SHARE ROW EXCLUSIVE MODE;
\endif
SELECT set_config('app.mail_gravar', :'gravar', true) AS fase,
       set_config('app.mail_versao', :'versao', true) AS esperado,
       set_config('app.mail_api', :'api', true) AS api_local,
       set_config('app.mail_svix', :'svix', true) AS svix_local \gset
DO $operacao$
DECLARE
  mestre record;
  conta record;
  caixa record;
  cfg record;
  situacao text;
  cofre text;
  versao text;
  api text;
  svix text;
  gravar boolean := current_setting('app.mail_gravar')::boolean;
  alvo text;
  destinos int;
  anterior jsonb;
  resultado jsonb;
BEGIN
  IF row_security_active('plataforma.superadmin') OR row_security_active('plataforma.usuario')
     OR row_security_active('plataforma.tenant') OR row_security_active('mail.conta')
     OR row_security_active('mail.caixa_compartilhada') OR row_security_active('mail.caixa_membro')
     OR row_security_active('mail.config_resend') OR row_security_active('plataforma.auditoria') THEN
    RAISE EXCEPTION 'visibilidade limitada';
  END IF;
  SELECT id, email, nome, revisao INTO mestre FROM (
    SELECT s.id, s.email, s.nome, s.xmin AS revisao, count(*) OVER () AS total
      FROM plataforma.superadmin s
     WHERE s.ativo AND s.deleted_at IS NULL AND s.perfil = 'superadmin'
  ) m WHERE total = 1;
  alvo := mestre.email;
  SELECT id, ativa, nome, tenant_id, deleted_at, xmin AS revisao INTO conta
    FROM mail.conta WHERE email = alvo ORDER BY deleted_at NULLS FIRST LIMIT 1;
  SELECT id, ativa, deleted_at, xmin AS revisao INTO caixa
    FROM mail.caixa_compartilhada WHERE email = alvo ORDER BY deleted_at NULLS FIRST LIMIT 1;
  SELECT count(*) INTO destinos FROM mail.resolver_destinatarios(ARRAY[alvo]);
  situacao := CASE
    WHEN mestre.id IS NULL OR alvo IS NULL OR alvo !~ '^[a-z0-9._+%-]+@macuxifdv\.com\.br$'
      THEN 'titular_indefinido'
    WHEN EXISTS (SELECT 1 FROM plataforma.conta_por_email(alvo) WHERE tipo = 'usuario')
      THEN 'login_em_conflito'
    WHEN (conta.id IS NOT NULL AND caixa.id IS NOT NULL) OR conta.deleted_at IS NOT NULL
         OR caixa.deleted_at IS NOT NULL THEN 'conflito'
    WHEN caixa.id IS NOT NULL THEN CASE
      WHEN caixa.ativa AND destinos = 1 AND NOT EXISTS (
        SELECT 1 FROM mail.caixa_membro WHERE caixa_compartilhada_id = caixa.id
      ) THEN 'reservada' ELSE 'compartilhada' END
    WHEN conta.id IS NULL AND destinos = 0 THEN 'ausente'
    WHEN conta.id IS NULL OR conta.tenant_id IS NOT NULL OR lower(btrim(conta.nome)) <> lower(btrim(mestre.nome))
      THEN 'titular_nao_confirmado'
    WHEN conta.ativa AND destinos = 1 THEN 'individual'
    WHEN NOT conta.ativa AND destinos = 0 THEN 'inativa'
    ELSE 'conflito' END;

  SELECT id, dominio, xmin AS revisao, api_key_cifrada, webhook_secret_cifrado,
         dominio_verificado, mx_ativo INTO cfg
    FROM mail.config_resend WHERE ativa AND deleted_at IS NULL;
  cofre := CASE
    WHEN cfg.id IS NULL AND EXISTS (SELECT 1 FROM mail.config_resend) THEN 'arquivado'
    WHEN cfg.id IS NULL THEN 'ausente'
    WHEN cfg.dominio <> 'macuxifdv.com.br' THEN 'outro_dominio'
    WHEN cfg.api_key_cifrada IS NULL AND cfg.webhook_secret_cifrado IS NULL AND EXISTS (
      SELECT 1 FROM plataforma.auditoria WHERE acao = 'plataforma.email.config_revogar'
        AND entidade = 'mail_config_resend' AND entidade_id = cfg.id
    ) THEN 'revogado'
    WHEN cfg.api_key_cifrada IS NOT NULL AND cfg.webhook_secret_cifrado IS NOT NULL
         AND cfg.dominio_verificado AND cfg.mx_ativo THEN 'configurado'
    ELSE 'incompleto' END;
  versao := encode(sha256(convert_to(concat_ws('|', mestre.id, mestre.revisao, mestre.nome, alvo, conta.id,
    conta.revisao, caixa.id, caixa.revisao, cfg.id, cfg.revisao, situacao, cofre), 'UTF8')), 'hex');
  api := encode(cfg.api_key_cifrada, 'hex');
  svix := encode(cfg.webhook_secret_cifrado, 'hex');

  anterior := jsonb_build_object('caixa', situacao, 'cofre', cofre, 'destinos', destinos);
  IF gravar THEN
    IF versao <> current_setting('app.mail_versao')
       OR situacao NOT IN ('individual', 'ausente', 'reservada')
       OR cofre NOT IN ('ausente', 'incompleto', 'configurado') THEN
      RAISE EXCEPTION 'alvo indisponível ou divergente';
    END IF;
    IF (api IS NOT NULL AND api <> current_setting('app.mail_api'))
       OR (svix IS NOT NULL AND svix <> current_setting('app.mail_svix')) THEN
      RAISE EXCEPTION 'configuração divergente';
    END IF;
    api := current_setting('app.mail_api');
    svix := current_setting('app.mail_svix');
    IF length(api) NOT BETWEEN 94 AND 600 OR length(svix) NOT BETWEEN 112 AND 600
       OR api !~ '^([0-9a-f]{2})+$' OR svix !~ '^([0-9a-f]{2})+$' THEN
      RAISE EXCEPTION 'cifra inválida';
    END IF;
    IF situacao = 'ausente' THEN
      -- Recepção restrita sem login, membros ou delegação de leitura. Não cria credencial.
      INSERT INTO mail.caixa_compartilhada (nome, email) VALUES ('Administração institucional', alvo);
      situacao := 'reservada';
    END IF;
    SELECT count(*) INTO destinos FROM mail.resolver_destinatarios(ARRAY[alvo]);
    IF destinos <> 1 THEN RAISE EXCEPTION 'destino não exclusivo'; END IF;
    IF cfg.id IS NULL THEN
      INSERT INTO mail.config_resend (dominio, api_key_cifrada, api_key_mascara,
        webhook_secret_cifrado, webhook_secret_mascara, dominio_verificado, mx_ativo)
      VALUES ('macuxifdv.com.br', decode(api,'hex'), '****', decode(svix,'hex'), '****', true, true);
    ELSIF cofre = 'incompleto' THEN
      UPDATE mail.config_resend SET
        api_key_cifrada = coalesce(api_key_cifrada, decode(api,'hex')),
        api_key_mascara = CASE WHEN api_key_cifrada IS NULL THEN '****' ELSE api_key_mascara END,
        webhook_secret_cifrado = coalesce(webhook_secret_cifrado, decode(svix,'hex')),
        webhook_secret_mascara = CASE WHEN webhook_secret_cifrado IS NULL THEN '****' ELSE webhook_secret_mascara END,
        dominio_verificado = true, mx_ativo = true
      WHERE id = cfg.id;
    END IF;
    cofre := 'configurado';
  END IF;

  resultado := jsonb_build_object('caixa', situacao, 'cofre', cofre, 'destinos', destinos);
  INSERT INTO plataforma.auditoria (tenant_id, acao, entidade, antes, depois, request_id)
  VALUES (plataforma.tenant_referencia(),
    CASE WHEN gravar THEN 'operador.mail.configurar' ELSE 'operador.mail.verificar' END,
    'mail_config_resend', CASE WHEN gravar THEN anterior END,
    resultado || jsonb_build_object('operador','aloirr'), 'operador-' || gen_random_uuid()::text);
  PERFORM set_config('app.mail_resultado', (resultado || jsonb_build_object(
    'versao', versao, 'api', api, 'svix', svix))::text, true);
END
$operacao$;
SELECT current_setting('app.mail_resultado');
COMMIT;
