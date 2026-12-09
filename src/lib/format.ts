const compact = new Intl.NumberFormat('en-US', {notation:'compact',maximumSignificantDigits:3});
const dollars = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',notation:'compact',maximumSignificantDigits:3});
const cents = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',maximumSignificantDigits:2});
const exact = new Intl.NumberFormat('en-US', {maximumFractionDigits:20});
const valid = (value:number|null):value is number => value !== null && Number.isFinite(value);
export const formatNumber = (value:number|null) => valid(value) ? compact.format(value) : 'Unavailable';
// Amounts under $1 get 2 significant digits ($0.42), everything else 3.
export const formatDollars = (value:number|null) => !valid(value) ? 'Unavailable' : value !== 0 && Math.abs(value) < 1 ? cents.format(value) : dollars.format(value);
export const formatExactNumber = (value:number|null) => valid(value) ? exact.format(value) : 'Unavailable';
