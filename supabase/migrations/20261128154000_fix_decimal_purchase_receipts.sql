-- Preserve accepted quantities in both existing receipt RPCs.
-- Narrow, transactional replacement of three stock casts per verified function.
-- No changes to tables, historical records, ownership, grants or receipt routing.
DO $receipt_decimal$
DECLARE
  target record;
  fn_oid oid;
  old_def text;
  new_def text;
  old_acl aclitem[];
  old_owner oid;
  old_secdef boolean;
  cast_count integer;
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema='public' AND data_type='numeric' AND numeric_scale=6
        AND ((table_name='warehouse_stock' AND column_name IN ('quantity_on_hand','quantity_reserved','quantity_available'))
          OR (table_name='stock_movements' AND column_name='quantity'))) <> 4 THEN
    RAISE EXCEPTION 'decimal receipt prerequisite: decimal stock migration not applied';
  END IF;

  FOR target IN SELECT * FROM (VALUES
    ('public.receive_purchase_order(uuid,jsonb,text,uuid,text,text)',
     'accepted::integer', 'accepted',
     'if qty<=0 or accepted<0 or rejected<0 or accepted+rejected<>qty then',
     'if qty is null or accepted is null or rejected is null or qty::text in (''NaN'',''Infinity'',''-Infinity'') or accepted::text in (''NaN'',''Infinity'',''-Infinity'') or rejected::text in (''NaN'',''Infinity'',''-Infinity'') or qty<=0 or accepted<0 or rejected<0 or qty>=100000000000000 or accepted+rejected<>qty or round(qty,6)<>qty or round(accepted,6)<>accepted or round(rejected,6)<>rejected then'),
    ('public.receive_operational_order(uuid,jsonb,text)',
     'v_accepted::integer', 'v_accepted',
     'if v_qty<=0 or v_accepted+v_rejected<>v_qty then',
     'if v_qty is null or v_accepted is null or v_rejected is null or v_qty::text in (''NaN'',''Infinity'',''-Infinity'') or v_accepted::text in (''NaN'',''Infinity'',''-Infinity'') or v_rejected::text in (''NaN'',''Infinity'',''-Infinity'') or v_qty<=0 or v_accepted<0 or v_rejected<0 or v_qty>=100000000000000 or v_accepted+v_rejected<>v_qty or round(v_qty,6)<>v_qty or round(v_accepted,6)<>v_accepted or round(v_rejected,6)<>v_rejected then')
  ) AS t(signature, cast_from, cast_to, guard_from, guard_to)
  LOOP
    fn_oid := to_regprocedure(target.signature);
    IF fn_oid IS NULL THEN RAISE EXCEPTION 'receipt RPC missing: %', target.signature; END IF;
    SELECT pg_get_functiondef(oid), proacl, proowner, prosecdef
      INTO old_def, old_acl, old_owner, old_secdef
      FROM pg_proc WHERE oid=fn_oid;
    cast_count := (length(old_def)-length(replace(old_def,target.cast_from,'')))/length(target.cast_from);
    IF cast_count <> 3 OR strpos(old_def,target.guard_from)=0 THEN
      RAISE EXCEPTION 'receipt RPC drift: % (casts=%)', target.signature, cast_count;
    END IF;
    IF has_function_privilege('anon',fn_oid,'EXECUTE') OR has_function_privilege('authenticated',fn_oid,'EXECUTE')
       OR NOT has_function_privilege('service_role',fn_oid,'EXECUTE') THEN
      RAISE EXCEPTION 'receipt RPC ACL unexpected: %', target.signature;
    END IF;
    new_def := replace(replace(old_def,target.cast_from,target.cast_to),target.guard_from,target.guard_to);
    EXECUTE new_def;
    IF strpos(pg_get_functiondef(fn_oid),target.cast_from)>0 OR strpos(pg_get_functiondef(fn_oid),target.guard_to)=0
       OR EXISTS (SELECT 1 FROM pg_proc WHERE oid=fn_oid AND
         (proacl IS DISTINCT FROM old_acl OR proowner IS DISTINCT FROM old_owner OR prosecdef IS DISTINCT FROM old_secdef)) THEN
      RAISE EXCEPTION 'receipt RPC verification failed: %', target.signature;
    END IF;
  END LOOP;
END
$receipt_decimal$;
