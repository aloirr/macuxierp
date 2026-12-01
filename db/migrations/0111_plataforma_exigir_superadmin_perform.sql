-- 0111 — Correção da exigir_superadmin() da 0110 quando a chamadora usa PERFORM (T-0165, etapa 2, onda B4).
-- Defeito: o Analista (consulta_equipe) recebia MXS13 nas rotas do /config com Idempotency-Key obrigatória que a
-- matriz permite (ex.: POST /v1/plataforma/empresas/:id/primeiro-admin/senha e .../usuarios/:usuario/senha,
-- usuarios_clientes × editar). A idem_plataforma_reservar e a idem_plataforma_concluir (0033) chamam
-- `PERFORM plataforma.exigir_superadmin()`; nesse caso a linha 2 do PG_CONTEXT é `SQL statement "SELECT ..."`, e não
-- `PL/pgSQL function ...`; a chamadora não era achada na permissao_da_funcao() e caía no padrão "só Master ou
-- Administrador".
-- Correção: a exigir_superadmin pula as linhas `SQL statement` depois da linha 1 e usa a primeira linha restante; só
-- casa se ela for `PL/pgSQL function <schema>.<nome>(`. Chamadora em LANGUAGE sql (linha `SQL function ...`) segue
-- sem casar e cai no padrão, como antes (nunca sobe para uma chamadora mais externa).
-- Avaliado e não feito: reescrever as duas idem_* para chamar exigir_membro_equipe() direto. A permissao_da_funcao()
-- já as mapeia para "qualquer membro da equipe" (assunto nulo) e, com o contexto lido certo, o efeito é o mesmo, sem
-- recopiar os corpos da 0033. A permissão real continua decidida pela função de negócio (empresa_primeiro_admin_senha,
-- empresa_usuario_redefinir_senha), e as travas da equipe (D3, MXS16) não mudam.
-- Aditiva e reexecutável: só CREATE OR REPLACE FUNCTION (mesma assinatura), COMMENT ON e REVOKE. SECURITY DEFINER,
-- search_path fixo e privilégios iguais aos da 0110 (interna: sem EXECUTE para ninguém). A API anterior roda sobre ela.
-- Rollback: reaplicar o CREATE OR REPLACE da exigir_superadmin(boolean) da 0110 (o defeito volta).

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION plataforma.exigir_superadmin(p_permitir_troca boolean DEFAULT false) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_ctx text;
  v_linhas text[];
  v_chamadora text;
  v_funcao text;
  m record;
  v_sa uuid;
BEGIN
  IF p_permitir_troca THEN
    RETURN plataforma.exigir_membro_equipe(true);
  END IF;
  -- Linha 1 do contexto = esta função. Depois dela, PERFORM acrescenta `SQL statement "SELECT ..."` antes da
  -- chamadora; a primeira linha que não é `SQL statement` é a chamadora (SECURITY DEFINER do /config).
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  v_linhas := string_to_array(v_ctx, E'\n');
  FOR i IN 2 .. coalesce(array_length(v_linhas, 1), 0) LOOP
    IF v_linhas[i] NOT LIKE 'SQL statement %' THEN
      v_chamadora := v_linhas[i];
      EXIT;
    END IF;
  END LOOP;
  v_funcao := substring(v_chamadora FROM '^PL/pgSQL function ([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)\(');
  SELECT p.assunto, p.verbo INTO m FROM plataforma.permissao_da_funcao() p WHERE p.funcao = v_funcao;
  IF FOUND THEN
    IF m.assunto IS NULL THEN
      RETURN plataforma.exigir_membro_equipe();
    END IF;
    RETURN plataforma.exigir_permissao_plataforma(m.assunto, m.verbo);
  END IF;
  v_sa := plataforma.exigir_membro_equipe();
  IF NOT EXISTS (SELECT 1 FROM plataforma.superadmin s
                  WHERE s.id = v_sa AND s.perfil IN ('superadmin', 'administrador')) THEN
    RAISE EXCEPTION 'perfil de plataforma sem permissão' USING ERRCODE = 'MXS13';
  END IF;
  RETURN v_sa;
END $$;
COMMENT ON FUNCTION plataforma.exigir_superadmin(boolean) IS
  'Interna (0033; perfil na 0093; matriz na 0110; PERFORM na 0111): com p_permitir_troca, a sessão válida de qualquer perfil (funções da própria conta). Sem ele, o par da função chamadora (primeira linha do PG_CONTEXT depois desta que não é "SQL statement") em permissao_da_funcao() vai à exigir_permissao_plataforma (MXS01, MXS13, MXS16); assunto nulo = qualquer membro da equipe; chamadora fora da lista: só Master e Administrador (senão MXS13). Função nova usa exigir_permissao_plataforma direto.';

REVOKE ALL ON FUNCTION plataforma.exigir_superadmin(boolean) FROM PUBLIC;
