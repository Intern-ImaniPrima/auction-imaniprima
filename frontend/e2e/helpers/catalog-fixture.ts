// The Buyer home (/beranda) reads the catalog overview right after login; fixtures that do not
// test the catalog answer with an empty one.
export function emptyCatalog() {
  return {
    items: [],
    meta: { page: 1, limit: 1, total: 0, totalPages: 0 },
    facets: {
      availableSlotCount: 0,
      verifiedListingCount: 0,
      locationCount: 0,
      categoryCounts: {},
    },
  };
}
