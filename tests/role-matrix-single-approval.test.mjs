import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const migration = await readFile(new URL('../supabase/migrations/20261203170000_reviewed_single_role_matrix_approval.sql', import.meta.url), 'utf8');
const scopeMigration = await readFile(new URL('../supabase/migrations/20261203171000_preserve_unscoped_role_matrix_approval.sql', import.meta.url), 'utf8');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const [org,other,admin,worker,otherUser,cargo,adminCargo,otherAdmin] = Array.from({length:8},(_,i)=>id(i+1));
test('single approval is opt-in, scoped, explicit and preserves dual-stage history', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table organizations(id uuid primary key);
      create table cargos(id uuid primary key);
      create table profiles(id uuid primary key,organization_id uuid,cargo_id uuid,role text,status text);
      create table user_roles(user_id uuid,organization_id uuid,role text);
      create table role_matrix(cargo_id uuid,module_key text,access_level text,updated_at timestamptz,primary key(cargo_id,module_key));
      create table role_matrix_change_requests(
        id uuid primary key default gen_random_uuid(),organization_id uuid,cargo_id uuid,module_key text,requested_access_level text,operation text,reason text,
        requested_by uuid,requested_at timestamptz default now(),status text default 'pending_area_manager',area_manager_approved_by uuid,management_approved_by uuid,
        management_approval_bypassed_by uuid,applied_at timestamptz,updated_at timestamptz,rejected_by uuid,rejected_at timestamptz,rejection_reason text);
      insert into organizations values ('${org}'),('${other}');
      insert into cargos values ('${cargo}'),('${adminCargo}');
      insert into profiles values ('${admin}','${org}','${adminCargo}','superadmin','active'),
      ('${worker}','${org}','${cargo}','viewer','active'),('${otherAdmin}','${org}',null,'superadmin','active');
      insert into user_roles values ('${admin}','${org}','admin'),('${worker}','${org}','viewer'),('${otherAdmin}','${org}','admin');
      create function guard_role_matrix() returns trigger language plpgsql as $$
      begin if coalesce(current_setting('app.role_matrix_approved_change',true),'0')<>'1' then raise exception 'approved request required'; end if; return new; end $$;
      create trigger guard_role_matrix before insert or update on role_matrix for each row execute function guard_role_matrix();
    `);
    await db.exec(migration);
    await db.exec(scopeMigration);
    const request = async (moduleKey,requestOrg=org,target=cargo) => {
      const r=await db.query('insert into role_matrix_change_requests(organization_id,cargo_id,module_key,requested_access_level,operation,reason,requested_by) values($1,$2,$3,$4,$5,$6,$7) returning id,single_approver_id',[requestOrg,target,moduleKey,'ED','upsert','fixture approval',admin]);
      return r.rows[0];
    };
    const decide = (actor,requestOrg,requestId,approve=true,reason=null) => db.query('select decide_single_role_matrix_change_as($1,$2,$3,$4,$5) as result',[actor,requestOrg,requestId,approve,reason]);
    const historical=await request('prod_operaciones');
    assert.equal(historical.single_approver_id,null);
    await db.query('insert into role_matrix_single_approval_policies(organization_id,approver_profile_id,allowed_modules,approval_reference) values($1,$2,$3,$4)',[org,admin,['prod_operaciones','prod_sondaje_produccion'],'fixture reviewed policy']);
    await assert.rejects(db.query('insert into role_matrix_single_approval_cargos values($1,$2)',[adminCargo,org]),/exclusive non-admin/);
    await db.query('insert into role_matrix_single_approval_cargos values($1,$2)',[cargo,org]);
    assert.equal((await request('prod_operaciones')).single_approver_id,null);
    await db.query('update role_matrix_single_approval_policies set enabled=true where organization_id=$1',[org]);
    assert.equal((await request('contratos_autorizar')).single_approver_id,null);
    await assert.rejects(request('prod_operaciones',other),/owned by another organization/);
    await db.query('insert into profiles values($1,$2,$3,$4,$5)',[otherUser,other,null,'viewer','active']);
    await assert.rejects(db.query('update profiles set cargo_id=$1 where id=$2',[cargo,otherUser]),/scoped cargo/);
    assert.equal((await request('prod_operaciones',other,adminCargo)).single_approver_id,null);
    // Unscoped cargos use legacy review; none can enter the single-approval RPC.
    const unscopedCargo=id(9);
    await db.query('insert into cargos values ($1)',[unscopedCargo]);
    const unscoped=await request('prod_operaciones',org,unscopedCargo);
    assert.equal(unscoped.single_approver_id,null);
    assert.equal((await request('prod_operaciones',org,adminCargo)).single_approver_id,null);
    await assert.rejects(decide(admin,org,unscoped.id),/not available/);
    const fresh=await request('prod_operaciones');
    assert.equal(fresh.single_approver_id,admin);
    assert.equal((await db.query('select count(*)::int as n from role_matrix')).rows[0].n,0);
    await assert.rejects(decide(admin,org,historical.id),/not available/);
    await assert.rejects(decide(otherAdmin,org,fresh.id),/designated approval required/);
    await assert.rejects(decide(admin,other,fresh.id),/not available/);
    await assert.rejects(db.query("update role_matrix_change_requests set status='pending_management',area_manager_approved_by=$1 where id=$2",[otherAdmin,fresh.id]),/single approval requires/);
    await assert.rejects(db.query('insert into user_roles values($1,$2,$3)',[worker,other,'viewer']),/scoped cargo/);
    await assert.rejects(db.query('update profiles set organization_id=$1 where id=$2',[other,worker]),/scoped cargo/);
    await assert.rejects(db.query("update profiles set role='admin' where id=$1",[worker]),/scoped cargo/);
    await db.query("update profiles set status='inactive' where id=$1",[admin]);
    await assert.rejects(decide(admin,org,fresh.id),/active designated superadmin/);
    await db.query("update profiles set status='active' where id=$1",[admin]);
    await db.query('update role_matrix_single_approval_policies set enabled=false where organization_id=$1',[org]);
    await assert.rejects(decide(admin,org,fresh.id),/designated approval required/);
    await db.query('update role_matrix_single_approval_policies set enabled=true where organization_id=$1',[org]);
    assert.equal((await decide(admin,org,fresh.id)).rows[0].result,'applied');
    const receipt=(await db.query('select status,single_decided_by,single_decided_at,area_manager_approved_by,management_approved_by from role_matrix_change_requests where id=$1',[fresh.id])).rows[0];
    assert.equal(receipt.status,'applied'); assert.equal(receipt.single_decided_by,admin); assert.ok(receipt.single_decided_at);
    assert.equal(receipt.area_manager_approved_by,null); assert.equal(receipt.management_approved_by,null);
    assert.equal((await db.query('select access_level from role_matrix where cargo_id=$1 and module_key=$2',[cargo,'prod_operaciones'])).rows[0].access_level,'ED');
    await assert.rejects(decide(admin,org,fresh.id),/not available/);
    const declined=await request('prod_sondaje_produccion');
    await assert.rejects(decide(admin,org,declined.id,false),/rejection reason required/);
    assert.equal((await decide(admin,org,declined.id,false,'fixture rejection')).rows[0].result,'rejected');
    assert.equal((await db.query("select count(*)::int as n from role_matrix where module_key='prod_sondaje_produccion'")).rows[0].n,0);
    assert.equal((await db.query("select has_function_privilege('authenticated','public.decide_single_role_matrix_change_as(uuid,uuid,uuid,boolean,text)','execute') as allowed")).rows[0].allowed,false);
    assert.equal((await db.query("select has_function_privilege('service_role','public.decide_single_role_matrix_change_as(uuid,uuid,uuid,boolean,text)','execute') as allowed")).rows[0].allowed,true);
  } finally { await db.close(); }
});
