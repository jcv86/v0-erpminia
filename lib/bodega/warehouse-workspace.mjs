// Presentation only. Never grants access or replaces server-side permission checks.
export function isWarehouseChief(cargoName) {
  const normalized = String(cargoName ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
  return normalized === 'jefe bodega' || normalized === 'jefe de bodega';
}
export const warehousePrimaryTasks = [
  { href: '/dashboard/bodega/vales', title: 'Vales', description: 'Aprueba solicitudes y entrega materiales con QR.' },
  { href: '/dashboard/bodega/recepciones', title: 'Recepciones', description: 'Registra los materiales que realmente llegan.' },
  { href: '/dashboard/bodega/materiales-mantenimiento', title: 'Materiales de OT', description: 'Revisa faltantes y necesidades de compra.' },
];
export const warehouseInventoryTasks = [
  { href: '/dashboard/bodega/inventario', title: 'Buscar inventario', description: 'Consulta existencias por código o nombre.' },
  { href: '/dashboard/bodega/conteo-motil', title: 'Contar stock', description: 'Verifica cantidades físicas.' },
  { href: '/dashboard/bodega/conciliar', title: 'Conciliar diferencias', description: 'Resuelve los casos que necesitan tu decisión.' },
];

// Operational queues must not silently inherit a historical month.
const warehouseOperationalRoutes = new Set([
  '/dashboard', '/dashboard/bodega', '/dashboard/bodega/vales',
  '/dashboard/bodega/movimientos',
  '/dashboard/bodega/recepciones', '/dashboard/bodega/inventario',
  '/dashboard/bodega/conteo-motil', '/dashboard/bodega/materiales-mantenimiento',
  '/dashboard/bodega/conciliar', '/dashboard/bodega/repuestos-criticos',
]);
export function isWarehouseOperationalRoute(pathname, detail) {
  if (pathname === '/dashboard/bodega' && detail === 'fuentes') return false;
  return warehouseOperationalRoutes.has(pathname);
}
export function hideWarehouseOperationalPeriod({pathname, detail, ready, accessError, canViewInventory, cargoName}) {
  if (!isWarehouseOperationalRoute(pathname, detail)) return false;
  if (!ready) return !accessError; // Avoid a flash while the verified role is loading.
  return Boolean(canViewInventory && isWarehouseChief(cargoName));
}

// The same three activity groups drive the chief's home and area navigation.
export const warehouseWorkGroups = [
  { key:'movements', label:'Movimientos', description:'Registrar saldos y trazar las entradas y entregas.', tasks:warehousePrimaryTasks.slice(0,2) },
  { key:'inventory', label:'Inventario', description:'Buscar, contar y conciliar materiales.', tasks:[warehouseInventoryTasks[2],warehouseInventoryTasks[0],warehouseInventoryTasks[1]] },
  { key:'supply', label:'Abastecimiento', description:'Resolver faltantes y repuestos críticos.', tasks:[warehousePrimaryTasks[2],{href:'/dashboard/bodega/repuestos-criticos',title:'Repuestos críticos',description:'Revisa repuestos que afectan la operación.'}] },
];
