import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const sql=readFileSync('supabase/migrations/20261211152000_motil_whatsapp_excel_report_links.sql','utf8');
test('live report evidence links are exact, tenant-scoped, non-canonical and distinguish sent and activity dates',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE public.canonical_assets_current(id uuid,organization_id uuid,license_plate text,is_active boolean);
      CREATE TABLE public.motil_whatsapp_groups(id uuid,organization_id uuid,enabled boolean);
      CREATE TABLE public.motil_whatsapp_messages(id bigint,organization_id uuid,group_id uuid,occurred_at timestamptz,body text);
      CREATE TABLE public.motil_email_source_manifest(id uuid,organization_id uuid,download_state text);
      CREATE TABLE public.maintenance_reported_availability_sources(id uuid,organization_id uuid,source_manifest_id uuid,reported_date date,status text,is_current boolean);
      CREATE TABLE public.maintenance_reported_availability_rows(id uuid,organization_id uuid,source_id uuid,canonical_asset_id uuid,evidence_role text,reconciliation_status text,validation_status text);
      CREATE TABLE public.motil_whatsapp_asset_360_history_v1(organization_id uuid,asset_id uuid,operation_date date,review_status text,message_id bigint);
    `);
    await db.exec(sql);
    const org='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
    const asset='00000000-0000-4000-8000-000000000003',foreign='00000000-0000-4000-8000-000000000004';
    const active='00000000-0000-4000-8000-000000000005',disabled='00000000-0000-4000-8000-000000000006';
    const manifest='00000000-0000-4000-8000-000000000007',source='00000000-0000-4000-8000-000000000008',row='00000000-0000-4000-8000-000000000009';
    const day="(now() AT TIME ZONE 'America/Santiago')::date";
    await db.exec(`
      INSERT INTO public.canonical_assets_current VALUES ('${asset}','${org}','ABCD-12',true),('${foreign}','${other}','ABCD-12',true);
      INSERT INTO public.motil_whatsapp_groups VALUES ('${active}','${org}',true),('${disabled}','${org}',false);
      INSERT INTO public.motil_email_source_manifest VALUES ('${manifest}','${org}','downloaded');
      INSERT INTO public.maintenance_reported_availability_sources VALUES ('${source}','${org}','${manifest}',${day},'review_required',false);
      INSERT INTO public.maintenance_reported_availability_rows VALUES ('${row}','${org}','${source}','${asset}','reported','matched','review');
      INSERT INTO public.motil_whatsapp_messages VALUES
        (1,'${org}','${active}',now(),'ABCD-12 y ABCD12'),
        (2,'${org}','${active}',now(),'XABCD-12'),
        (3,'${org}','${disabled}',now(),'ABCD-12'),
        (4,'${other}','${active}',now(),'ABCD-12'),
        (5,'${org}','${active}',now()-interval '1 day','ABCD-12');
      INSERT INTO public.motil_whatsapp_asset_360_history_v1 VALUES
        ('${org}','${asset}',${day},'auto_published',5);
    `);
    const links=await db.query('SELECT * FROM public.motil_whatsapp_excel_report_links_v1($1::uuid,$2::uuid) ORDER BY message_id',[org,asset]);
    assert.deepEqual(links.rows.map(r=>Number(r.message_id)),[1,5]);
    assert.deepEqual(links.rows.map(r=>r.match_basis),['plate_and_message_date','registered_activity_date']);
    assert(links.rows.every(r=>r.reconciliation_status==='review_required'&&r.changes_canonical_state===false));
    const all=await db.query('SELECT * FROM public.motil_whatsapp_excel_report_links_v1(p_organization_id=>$1::uuid) ORDER BY message_id',[org]);
    assert.deepEqual(all.rows.map(r=>Number(r.message_id)),[1,5]);
    const denied=await db.query('SELECT * FROM public.motil_whatsapp_excel_report_links_v1($1::uuid,$2::uuid)',[org,foreign]);
    assert.equal(denied.rows.length,0);
    await db.exec(`INSERT INTO public.canonical_assets_current VALUES ('${foreign}','${org}','ABCD12',true)`);
    const ambiguous=await db.query('SELECT * FROM public.motil_whatsapp_excel_report_links_v1($1::uuid,NULL)',[org]);
    assert.deepEqual(ambiguous.rows.map(r=>Number(r.message_id)),[5]);
    const grants=await db.query("SELECT has_function_privilege('anon','public.motil_whatsapp_excel_report_links_v1(uuid,uuid)','EXECUTE') AS anonymous,has_function_privilege('authenticated','public.motil_whatsapp_excel_report_links_v1(uuid,uuid)','EXECUTE') AS logged_in,has_function_privilege('service_role','public.motil_whatsapp_excel_report_links_v1(uuid,uuid)','EXECUTE') AS worker");
    assert.equal(grants.rows[0].anonymous,false);assert.equal(grants.rows[0].logged_in,false);assert.equal(grants.rows[0].worker,true);
  }finally{await db.close();}
});
