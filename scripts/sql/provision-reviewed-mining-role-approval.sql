-- Reviewed operational provisioning only; do not run as part of routine schema deployment.
-- Requires an owner-approved release and a verified production target.
-- Does not create, approve, reject, modify or apply a permission request.
do $scope$
declare v_org uuid; v_admin uuid; v_target uuid; v_cargo uuid; v_policy uuid;
begin
  lock table public.profiles,public.user_roles in share row exclusive mode;
  select id into strict v_org from public.organizations where slug='n3uralia';
  select p.id into strict v_admin from public.profiles p
    where p.organization_id=v_org and p.full_name='Juan Admin'
      and p.status='active' and lower(p.role)='superadmin'
      and exists(select 1 from public.user_roles ur where ur.user_id=p.id
        and ur.organization_id=v_org and lower(ur.role)='admin');
  select p.id,p.cargo_id into strict v_target,v_cargo from public.profiles p
    join public.cargos c on c.id=p.cargo_id
    where p.organization_id=v_org and p.full_name='Fernando Maldonado'
      and p.status='active' and lower(p.role)='viewer' and c.name='JEFE ING. PLA MINA'
      and exists(select 1 from public.user_roles ur where ur.user_id=p.id
        and ur.organization_id=v_org and lower(ur.role)='viewer');
  if v_target=v_admin or v_cargo is null then raise exception 'invalid target scope'; end if;
  if (select count(*) from public.profiles where cargo_id=v_cargo)<>1 then
    raise exception 'target cargo must remain exclusive'; end if;
  perform public.assert_single_role_matrix_approver(v_org,v_admin);
  perform public.assert_single_role_matrix_cargo(v_cargo,v_org,v_admin);
  if exists(select 1 from public.role_matrix_single_approval_policies where organization_id=v_org)
    then raise exception 'policy already configured; inspect instead of overwriting'; end if;
  insert into public.role_matrix_single_approval_policies(organization_id,approver_profile_id,allowed_modules,approval_reference,enabled)
    values(v_org,v_admin,array['prod_operaciones','prod_sondaje_produccion','prod_sondaje_exploracion'],
      'Reviewed MOTIL scope: PR #419 and subsequent cargo isolation release; explicit decision in authenticated MOTIL',false)
    returning id into v_policy;
  insert into public.role_matrix_single_approval_cargos(cargo_id,organization_id) values(v_cargo,v_org);
  update public.role_matrix_single_approval_policies set enabled=true where id=v_policy;
end
$scope$;
