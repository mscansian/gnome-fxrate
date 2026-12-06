/**
 * Return `value` (a number or a numeric string from an API body) as a rate.
 * Throws when it is not a finite positive number, because the source answered
 * with something that is not a usable rate.
 */
export function parseRate(value, what) {
    if (typeof value !== 'number' && typeof value !== 'string')
        throw new TypeError(`${what}: expected a number, got ${JSON.stringify(value)}`);
    const rate = Number(value);
    if (!Number.isFinite(rate) || rate <= 0)
        throw new RangeError(`${what}: expected a positive number, got ${JSON.stringify(value)}`);
    return rate;
}
