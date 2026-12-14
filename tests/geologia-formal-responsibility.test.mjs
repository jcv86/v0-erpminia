import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('geology preserves draft authorship and excludes an earlier draft editor from final review', async () => {
  const db = new PGlite();
  const org = '00000000-0000-4000-8000-000000000001';
  const hole = '00000000-0000-4000-8000-000000000002';
  const author = '00000000-0000-4000-8000-000000000003';
  const contributor = '00000000-0000-4000-8000-000000000004';
  const reviewer = '00000000-0000-4000-8000-000000000005';
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table organizations(id uuid primary key);
      create table production_drill_holes(id uuid primary key, organization_id uuid not null);
      insert into organizations values ('${org}');
      insert into production_drill_holes values ('${hole}','${org}');
    `);
    await db.exec(readFileSync('supabase/migrations/20261112112000_production_geology_formal_logging.sql', 'utf8'));
    const created = await db.query(`
      insert into production_geology_formal_intervals
        (organization_id,drill_hole_id,from_m,to_m,observed_on,source_reference,created_by,last_actor_id)
      values ($1,$2,1,2,'2026-10-27','Documento de prueba local',$3,$3) returning id`, [org, hole, author]);
    const id = created.rows[0].id;
    const edit = 'update production_geology_formal_intervals set field_notes=$1,last_actor_id=$2 where id=$3';
    await db.query(edit, ['Observación previa de un colaborador', contributor, id]);
    await db.exec(readFileSync('supabase/migrations/20261129211100_separate_geology_draft_authorship_from_review.sql', 'utf8'));
    await assert.rejects(db.query(edit, ['Intento de edición ajena', reviewer, id]), /creó el borrador/);
    await db.query(edit, ['Corrección del autor', author, id]);
    await db.query("update production_geology_formal_intervals set status='submitted',last_actor_id=$1 where id=$2", [author, id]);
    await assert.rejects(db.query("update production_geology_formal_intervals set status='draft',last_actor_id=$1 where id=$2", [author, id]), /devolución corresponde/);
    const review = `update production_geology_formal_intervals set status='validated', last_actor_id=$1,
      reviewed_by=$1, reviewed_at=now(), reviewer_comment='Fuente revisada y comprobada' where id=$2`;
    await assert.rejects(db.query(review, [contributor, id]), /editó el intervalo/);
    await assert.rejects(db.query(review, [author, id]), /otro geólogo/);
    await db.query(review, [reviewer, id]);
    const events = await db.query('select event_type,actor_id from production_geology_formal_interval_events where interval_id=$1 order by id', [id]);
    assert.deepEqual(events.rows.map(row => row.event_type), ['create', 'revise', 'revise', 'submit', 'validate']);
    assert.equal(events.rows.at(-1).actor_id, reviewer);
  } finally {
    await db.close();
  }
});
