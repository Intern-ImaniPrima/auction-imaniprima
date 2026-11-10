const HttpError = require('./http-error');

function isMissingValue(value) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

function normalizeText(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim().slice(0, 500);
  return JSON.stringify(value).slice(0, 500);
}

function normalizeBoolean(value, message = 'Boolean attribute value must be true or false') {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new HttpError(400, message);
}

function normalizeNumber(value, message = 'Numeric attribute value must be a valid number') {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) throw new HttpError(400, message);
  return numberValue;
}

function getFilterRawValue(filter) {
  if (filter.value !== undefined) return filter.value;
  if (filter.text !== undefined) return filter.text;
  if (filter.number !== undefined) return filter.number;
  if (filter.boolean !== undefined) return filter.boolean;
  return undefined;
}

module.exports = { isMissingValue, normalizeText, normalizeBoolean, normalizeNumber, getFilterRawValue };
