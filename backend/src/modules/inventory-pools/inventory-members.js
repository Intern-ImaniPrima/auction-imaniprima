function inventoryWhere(asset) {
  return asset.inventoryPoolId
    ? { asset: { is: { inventoryPoolId: asset.inventoryPoolId } } }
    : { assetId: asset.id };
}

async function inventoryMembers(client, assets) {
  const poolIds = [...new Set(assets.map((asset) => asset.inventoryPoolId).filter(Boolean))];
  const members = poolIds.length
    ? await client.asset.findMany({
        where: { inventoryPoolId: { in: poolIds } },
        select: { id: true, inventoryPoolId: true }
      })
    : [];
  const byPool = new Map();
  for (const member of members) {
    if (!byPool.has(member.inventoryPoolId)) byPool.set(member.inventoryPoolId, []);
    byPool.get(member.inventoryPoolId).push(member.id);
  }
  const targetsByMember = new Map();
  for (const asset of assets) {
    const ids = asset.inventoryPoolId ? byPool.get(asset.inventoryPoolId) || [asset.id] : [asset.id];
    for (const id of ids) {
      if (!targetsByMember.has(id)) targetsByMember.set(id, []);
      targetsByMember.get(id).push(asset.id);
    }
  }
  return targetsByMember;
}

function eventsByAsset(rows, targetsByMember) {
  const result = new Map();
  for (const row of rows) {
    for (const id of targetsByMember.get(row.assetId) || []) {
      if (!result.has(id)) result.set(id, []);
      result.get(id).push(row);
    }
  }
  return result;
}

module.exports = { inventoryWhere, inventoryMembers, eventsByAsset };
