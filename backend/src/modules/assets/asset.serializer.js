function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function serializeOwner(owner) {
  if (!owner) {
    return null;
  }

  return {
    id: owner.id,
    name: owner.name,
    email: owner.email,
    verificationStatus: owner.verificationStatus,
    status: owner.status
  };
}

function serializeAsset(asset) {
  return {
    id: asset.id,
    ownerId: asset.ownerId,
    name: asset.name,
    description: asset.description,
    assetType: asset.assetType,
    status: asset.status,
    baseLocation: asset.baseLocation,
    serviceArea: asset.serviceArea,
    capacityValue: decimalToNumber(asset.capacityValue),
    capacityUnit: asset.capacityUnit,
    metadata: asset.metadata || null,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    owner: serializeOwner(asset.owner)
  };
}

const assetInclude = {
  owner: {
    select: {
      id: true,
      name: true,
      email: true,
      verificationStatus: true,
      status: true
    }
  }
};

module.exports = {
  assetInclude,
  serializeAsset
};
