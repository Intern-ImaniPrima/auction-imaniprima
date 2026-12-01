function isNoPreference(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    value.preference === 'ANY'
  );
}

module.exports = { isNoPreference };
