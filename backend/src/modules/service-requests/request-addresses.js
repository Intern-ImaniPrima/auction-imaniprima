const { validateAddress, addressLabel } = require('../regions/region.service');

async function normalizeRequestAddresses(payload, existingMetadata = null) {
  const reserved = ['address', 'destinationAddress'];
  const hasAddresses = reserved.some((key) => payload[key] !== undefined);
  const metadataChanged = payload.metadata !== undefined;
  const destinationChanged = payload.destinationLocation !== undefined;
  if (!hasAddresses && !metadataChanged && !(destinationChanged && existingMetadata?.destinationAddress))
    return payload;

  const result = { ...payload };
  const metadata = { ...(hasAddresses || !metadataChanged ? existingMetadata : null), ...payload.metadata };
  for (const key of reserved) {
    if (existingMetadata?.[key]) metadata[key] = existingMetadata[key];
  }
  for (const [key, label] of [
    ['address', 'originLocation'],
    ['destinationAddress', 'destinationLocation']
  ]) {
    if (payload[key] === undefined) continue;
    if (payload[key] === null) {
      delete metadata[key];
      result[label] = null;
    } else {
      const address = await validateAddress(payload[key]);
      metadata[key] = address;
      result[label] = addressLabel(address);
    }
  }
  // A legacy free-text edit must not retain a different structured destination.
  if (destinationChanged && payload.destinationAddress === undefined) delete metadata.destinationAddress;
  result.metadata = Object.keys(metadata).length ? metadata : null;
  return result;
}

module.exports = { normalizeRequestAddresses };
