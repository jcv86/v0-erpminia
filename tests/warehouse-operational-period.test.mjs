import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {hideWarehouseOperationalPeriod,isWarehouseOperationalRoute} from '../lib/bodega/warehouse-workspace.mjs';
const chief={ready:true,accessError:false,canViewInventory:true,cargoName:'JEFE BODEGA',detail:null};
test('warehouse chief has no historical selector on the daily workflows',()=>{
  for(const pathname of ['/dashboard','/dashboard/bodega','/dashboard/bodega/vales','/dashboard/bodega/recepciones','/dashboard/bodega/inventario','/dashboard/bodega/conteo-motil','/dashboard/bodega/materiales-mantenimiento','/dashboard/bodega/conciliar','/dashboard/bodega/repuestos-criticos']){
    assert.equal(hideWarehouseOperationalPeriod({...chief,pathname}),true,pathname);
  }
});
test('historical and other roles retain the period selector; no broad prefix match',()=>{
  for(const pathname of ['/dashboard/bodega/fuentes','/dashboard/bodega/documentos','/dashboard/bodega/inteligencia','/dashboard/finanzas','/dashboard/mantenimiento','/dashboard/bodega-extra','/dashboard/bodega/vales-extra']){
    assert.equal(hideWarehouseOperationalPeriod({...chief,pathname}),false,pathname);
  }
  assert.equal(hideWarehouseOperationalPeriod({...chief,pathname:'/dashboard/bodega',detail:'fuentes'}),false);
  for(const cargoName of ['Gerente de Finanzas','Jefe de Planificación','Mecánico',null]){
    assert.equal(hideWarehouseOperationalPeriod({...chief,pathname:'/dashboard/bodega',cargoName}),false);
  }
  assert.equal(hideWarehouseOperationalPeriod({...chief,pathname:'/dashboard/bodega',canViewInventory:false}),false);
  assert.equal(isWarehouseOperationalRoute('/dashboard/bodega/conciliar',null),true);
});
test('role loading avoids flash without interpreting failed access as chief',()=>{
  assert.equal(hideWarehouseOperationalPeriod({...chief,pathname:'/dashboard/bodega',ready:false,cargoName:null}),true);
  assert.equal(hideWarehouseOperationalPeriod({...chief,pathname:'/dashboard/bodega',ready:false,accessError:true}),false);
});
test('hidden month is neutralized in context without changing URL or permissions',()=>{
  const source=readFileSync('components/dashboard/dashboard-period-provider.tsx','utf8');
  assert.match(source,/const month=!hideWarehousePeriod&&raw/);
  assert.match(source,/if\(hideWarehousePeriod\)return/);
  assert.match(source,/hideWarehousePeriod \|\| pathname\.startsWith\('\/dashboard\/mensajes'\)/);
  assert.match(source,/params\.set\('month',next\)/);
  assert.match(source,/new URLSearchParams\(searchParams\.toString\(\)\)/);
  assert.match(source,/canView\('bodega_inventario'\)/);
  assert.doesNotMatch(source,/fetch\(|localStorage/);
});
