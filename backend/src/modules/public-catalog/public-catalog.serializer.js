function imageUrl(value) {
  return typeof value === 'string' &&
    /^\/(?:images\/|uploads\/listings\/)[a-zA-Z0-9/_.-]+$/.test(value) &&
    !value.split('/').includes('..')
    ? value
    : null;
}

function serializePublicAttributeValues(asset) {
  return (asset.attributeValues || [])
    .filter(
      (value) =>
        value.categoryAttribute &&
        value.categoryAttribute?.isActive !== false &&
        value.categoryAttribute?.attributeType?.code !== 'LOCATION'
    )
    .map(({ id, categoryAttributeId, value, categoryAttribute }) => ({
      id,
      assetId: asset.id,
      categoryAttributeId,
      value,
      categoryAttribute: {
        id: categoryAttribute.id,
        label: categoryAttribute.label,
        options: categoryAttribute.options,
        sortOrder: categoryAttribute.sortOrder ?? 0,
        attributeType: categoryAttribute.attributeType
      }
    }));
}

function serializePublicListing({ asset, slots }) {
  const address = asset.metadata?.address;
  const area =
    address && typeof address === 'object'
      ? {
          provinceCode: address.provinceCode,
          province: address.province,
          regencyCode: address.regencyCode,
          regency: address.regency
        }
      : null;
  const point = asset.mapPoint;
  const photoCredit = asset.metadata?.photoCredit;
  const credit =
    photoCredit && typeof photoCredit === 'object'
      ? Object.fromEntries(
          ['author', 'licence', 'sourceUrl', 'licenceUrl']
            .filter((key) => typeof photoCredit[key] === 'string' && photoCredit[key].length <= 500)
            .map((key) => [key, photoCredit[key]])
        )
      : null;
  return {
    asset: {
      id: asset.id,
      ownerId: asset.ownerId,
      categoryId: asset.categoryId,
      name: asset.name,
      description: asset.description,
      assetType: asset.assetType,
      totalQuantity: asset.totalQuantity ?? 1,
      status: 'ACTIVE',
      baseLocation: area?.regency || area?.province || 'Indonesia',
      locationMode: asset.locationMode,
      mapPoint: point
        ? {
            latitude: Math.round(point.latitude * 50) / 50,
            longitude: Math.round(point.longitude * 50) / 50
          }
        : null,
      mapPointPrecision: point ? 'APPROXIMATE' : null,
      metadata: {
        ...(area ? { address: area } : {}),
        ...(imageUrl(asset.metadata?.imageUrl) ? { imageUrl: imageUrl(asset.metadata.imageUrl) } : {}),
        ...(credit?.licence ? { photoCredit: credit } : {})
      },
      createdAt: asset.createdAt,
      owner: asset.owner
        ? {
            id: asset.owner.id,
            name: asset.owner.name,
            verificationStatus: asset.owner.verificationStatus
          }
        : null,
      category: asset.category
        ? {
            id: asset.category.id,
            name: asset.category.name,
            slug: asset.category.slug,
            durationUnit: asset.category.durationUnit,
            status: 'ACTIVE'
          }
        : null,
      media: (asset.media || [])
        .filter((media) => imageUrl(media.url))
        .map((media) => ({
          id: media.id,
          assetId: asset.id,
          url: imageUrl(media.url),
          thumbnailUrl: imageUrl(media.thumbnailUrl),
          sortOrder: media.sortOrder,
          createdAt: media.createdAt
        })),
      attributeValues: serializePublicAttributeValues(asset)
    },
    slots: slots
      .filter((slot) => slot.status === 'AVAILABLE')
      .map((slot) => ({
        id: slot.id,
        assetId: asset.id,
        status: 'AVAILABLE',
        startAt: slot.startAt,
        endAt: slot.endAt,
        priceAmount: slot.priceAmount,
        currency: slot.currency,
        totalQuantity: slot.totalQuantity ?? asset.totalQuantity ?? 1,
        operatingHours: slot.operatingHours || null,
        ...(slot.capacitySegments ? { capacitySegments: slot.capacitySegments } : {}),
        ...(slot.inventorySegments ? { inventorySegments: slot.inventorySegments } : {}),
        ...(slot.bufferBeforeMinutes ? { bufferBeforeMinutes: slot.bufferBeforeMinutes } : {}),
        ...(slot.bufferAfterMinutes ? { bufferAfterMinutes: slot.bufferAfterMinutes } : {})
      }))
  };
}

function serializePublicListingDetail(asset) {
  const result = serializePublicListing({ asset, slots: [] }).asset;
  return {
    ...result,
    totalQuantity: asset.totalQuantity ?? 1,
    depositAmount: asset.depositAmount ?? 0,
    terms: asset.terms || [],
    trackingMode: asset.trackingMode,
    attributeValues: serializePublicAttributeValues(asset)
  };
}

function serializePublicAuction(auction) {
  const request = auction.serviceRequest;
  const address = request.metadata?.address;
  return {
    id: auction.id,
    title: auction.title,
    description: request.description,
    category: request.category ? { id: request.category.id, name: request.category.name } : null,
    status: 'OPEN',
    startAt: request.startAt,
    endAt: request.endAt,
    biddingEndAt: auction.endAt,
    quantity: request.quantity,
    maxQuantity: request.maxQuantity,
    maxBudget: request.maxBudget == null ? null : Number(request.maxBudget),
    currency: request.currency,
    area: address?.regency || address?.province || null,
    images: (Array.isArray(request.metadata?.referenceImages) ? request.metadata.referenceImages : [])
      .filter(
        (photo) =>
          typeof photo?.url === 'string' && /^\/images\/curated\/[a-z0-9-]+\.(jpg|webp)$/.test(photo.url)
      )
      .slice(0, 8)
      .map((photo) => ({ url: photo.url, alt: String(photo.alt || auction.title).slice(0, 240) }))
  };
}

module.exports = { serializePublicListing, serializePublicListingDetail, serializePublicAuction };
