// A daily report is evidence, not a change to an asset's validated state.
export function collectReportedEquipmentExceptions(rows, sourceMines, site = null) {
  const assets = new Map();
  for (const row of rows) {
    const mine = sourceMines.get(row.source_id);
    if (!mine || (site && mine !== site) || !row.canonical_asset_id ||
        row.reconciliation_status !== 'matched' || row.validation_status === 'rejected') continue;
    const current = assets.get(row.canonical_asset_id) || { assetId: row.canonical_asset_id, mines: new Set(), states: new Set() };
    current.mines.add(mine);
    current.states.add(row.normalized_state || 'unknown');
    assets.set(row.canonical_asset_id, current);
  }
  return [...assets.values()].filter(item => item.states.has('unavailable')).map(item => ({
    assetId: item.assetId,
    mine: item.mines.size === 1 ? [...item.mines][0] : null,
    conflict: item.mines.size > 1 || item.states.size > 1,
  }));
}

export function projectReportedEquipmentExceptions(candidates, assets, organizationId, site = null) {
  const master = new Map(assets.filter(asset => asset.organization_id === organizationId && asset.is_active === true).map(asset => [asset.id, asset]));
  const normalize = value => String(value || '').trim().toLowerCase().replace(/^mina\s+/, '');
  const entries = candidates.flatMap(candidate => {
    const asset = master.get(candidate.assetId);
    if (!asset || !asset.name || (site && normalize(asset.location) !== normalize(site))) return [];
    return [{ assetId: candidate.assetId, name: asset.name, mine: candidate.mine, conflict: candidate.conflict }];
  }).sort((a, b) => Number(b.conflict) - Number(a.conflict) || (a.mine || '').localeCompare(b.mine || '', 'es') || a.name.localeCompare(b.name, 'es'));
  return { total: candidates.length, hiddenCount: candidates.length - entries.length, entries };
}
