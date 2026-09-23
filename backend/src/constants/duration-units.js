const DURATION_UNITS = Object.freeze({
  HOUR: 'hour',
  DAY: 'day',
  NIGHT: 'night',
  WEEK: 'week',
  BOOKING: 'booking',
  AUCTION: 'auction'
});

const BILLABLE_DURATION_MILLISECONDS = Object.freeze({
  [DURATION_UNITS.HOUR]: 60 * 60 * 1000,
  [DURATION_UNITS.DAY]: 24 * 60 * 60 * 1000,
  [DURATION_UNITS.NIGHT]: 24 * 60 * 60 * 1000,
  [DURATION_UNITS.WEEK]: 7 * 24 * 60 * 60 * 1000
});

const BILLABLE_DURATION_UNITS = Object.freeze(Object.keys(BILLABLE_DURATION_MILLISECONDS));

module.exports = {
  BILLABLE_DURATION_MILLISECONDS,
  BILLABLE_DURATION_UNITS,
  DURATION_UNITS
};
