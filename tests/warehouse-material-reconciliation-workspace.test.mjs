import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {filterMaterialReviews, resolveMaterialReview, materialReviewReason,materialCountHref} from '../lib/bodega/material-review-workspace.mjs';
const rows=[{id:'a',sku:'R001',description:'Bomba hidráulica'},{id:'b',sku:'R002',description:'Filtro'}];
test('filter uses material code and name, without losing accents or selecting an unrelated case',()=>{
 assert.deepEqual(filterMaterialReviews(rows,' HIDRAULICA '),[rows[0]]);
 assert.deepEqual(filterMaterialReviews(rows,'R002'),[rows[1]]);
 assert.equal(resolveMaterialReview(rows,'b'),rows[1]);
 assert.equal(resolveMaterialReview([rows[0]],'b'),null);
 assert.equal(resolveMaterialReview(rows,null),rows[0]);
 assert.equal(resolveMaterialReview([],null),null);
});
test('a reason cannot carry over to another material after background refresh',()=>{
 const draft={reviewId:'b',text:'Conteo verificado'};
 assert.equal(materialReviewReason(draft,'b'),'Conteo verificado');
 assert.equal(materialReviewReason(draft,'a'),'');
 assert.equal(materialReviewReason(null,'a'),'');
});
test('count link requires the exact canonical product identity and is never a write',()=>{
 const id='20000000-0000-4000-8000-000000000001';
 assert.equal(materialCountHref(id),'/dashboard/bodega/conteo-motil?productId='+id);
 assert.equal(materialCountHref('codigo ambiguo'),null);
 assert.equal(materialCountHref(null),null);
 const api=readFileSync('app/api/bodega/motil-counts/route.ts','utf8');
 const get=api.slice(api.indexOf('export async function GET'),api.indexOf('export async function POST'));
 assert.match(get,/productId && !UUID\.test\(productId\)/);
 assert.match(get,/catalogQuery\.eq\('canonical_product_id', productId\)/);
 assert.match(get,/countQuery\.eq\('canonical_product_id', productId\)/);
 assert.match(get,/\.eq\('organization_id', context\.organizationId\)/);
 assert.doesNotMatch(get,/\.insert\(|\.update\(|\.delete\(/);
});
test('the material queue shows numbers, permits a real physical count and requires a human decision',()=>{
 const ui=readFileSync('components/integrations/laudus-inventory-reconciliation-queue.tsx','utf8');
 assert.match(ui,/maximumFractionDigits: 6/);
 assert.match(ui,/MOTIL menos Laudus/);
 assert.match(ui,/Registrar conteo físico de este material/);
 assert.match(ui,/body:JSON\.stringify\(\{reviewId,decision,reason:reason\.trim\(\)\}\)/);
 assert.match(ui,/payload\?\.autoWrite!==false/);
 assert.match(ui,/Ver respaldo del material/);
 assert.match(ui,/reviewId:row\.id,text:event\.target\.value/);
});
