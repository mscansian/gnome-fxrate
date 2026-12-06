/**
 * Return `value` (a number or a numeric string from an API body) as a
 * number, or null when it is anything else, such as a word, null or an
 * object.
 */
export function toNumber(value) {
    if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === ''))
        return null;
    const number = Number(value);
    return Number.isNaN(number) ? null : number;
}

/** Return true when `rate` is a finite positive number. */
export function isUsableRate(rate) {
    return Number.isFinite(rate) && rate > 0;
}

/**
 * Return `value` (a number or a numeric string from an API body) as a rate.
 * Throws when it is not a finite positive number, because the source answered
 * with something that is not a usable rate.
 */
export function parseRate(value, what) {
    const rate = toNumber(value);
    if (rate === null || !isUsableRate(rate))
        throw new RangeError(`${what}: expected a positive number, got ${JSON.stringify(value)}`);
    return rate;
}
