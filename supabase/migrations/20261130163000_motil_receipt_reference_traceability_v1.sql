-- Preserve the operator-entered receipt document in the movement book's
-- reference_doc column. Keep the human note in reason, so the two fields are
-- independently searchable and auditable.
DO $motil_receipt_reference$
DECLARE
  fn_oid oid := to_regprocedure('public.motil_bodega_movement_command_v1(uuid,uuid,text,jsonb)');
  old_def text;
  new_def text;
  old_acl aclitem[];
  old_owner oid;
  old_secdef boolean;
  old_fragment constant text := $old$values(p_organization_id,v_stock.id,'receipt',v_quantity,'motil_manual_receipt',null,v_auth_actor,btrim(p_payload->>'reason')||' · '||btrim(p_payload->>'reference'),v_product.id,v_request,v_payload)$old$;
  new_fragment constant text := $new$values(p_organization_id,v_stock.id,'receipt',v_quantity,btrim(p_payload->>'reference'),null,v_auth_actor,btrim(p_payload->>'reason'),v_product.id,v_request,v_payload)$new$;
BEGIN
  IF fn_oid IS NULL THEN
    RAISE EXCEPTION 'MOTIL movement command RPC is missing';
  END IF;

  SELECT pg_get_functiondef(fn_oid), proacl, proowner, prosecdef
    INTO old_def, old_acl, old_owner, old_secdef
    FROM pg_proc WHERE oid=fn_oid;

  IF (length(old_def)-length(replace(old_def,old_fragment,'')))/length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'MOTIL receipt reference function drift detected';
  END IF;

  new_def := replace(old_def,old_fragment,new_fragment);
  EXECUTE new_def;

  IF strpos(pg_get_functiondef(fn_oid),old_fragment)>0
     OR strpos(pg_get_functiondef(fn_oid),new_fragment)=0
     OR EXISTS (
       SELECT 1 FROM pg_proc WHERE oid=fn_oid
         AND (proacl IS DISTINCT FROM old_acl OR proowner IS DISTINCT FROM old_owner OR prosecdef IS DISTINCT FROM old_secdef)
     ) THEN
    RAISE EXCEPTION 'MOTIL receipt reference verification failed';
  END IF;
END
$motil_receipt_reference$;
