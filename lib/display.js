export const NO_RATE = '--';

const PLACEHOLDER = /\{(\w+)\}/g;

/**
 * Return the narrow symbol of a currency code, like `R$` for BRL. Codes
 * without a symbol (BTC) and codes Intl rejects (USDT) return the code.
 */
export function currencySymbol(code) {
    let format;
    try {
        format = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: code,
            currencyDisplay: 'narrowSymbol',
        });
    } catch (e) {
        if (e instanceof RangeError)
            return code;
        throw e;
    }
    const symbol = format.formatToParts(0).find(part => part.type === 'currency')?.value;
    return symbol || code;
}

/**
 * Return `rate` with `decimals` decimals, `.` as the decimal separator and no
 * thousands separator. A missing rate (null or undefined) returns `--`.
 */
export function formatRate(rate, decimals) {
    if (rate === null || rate === undefined)
        return NO_RATE;
    if (!Number.isFinite(rate))
        throw new TypeError(`Rate must be a finite number, got ${rate}`);
    return rate.toFixed(decimals);
}

/**
 * Return the top bar text of `pair` for `rate`. Unknown placeholders stay in
 * the text as written so a typo in the template is visible.
 */
export function renderLabel(pair, rate) {
    const fields = {
        base: pair.base,
        quote: pair.quote,
        base_symbol: currencySymbol(pair.base),
        quote_symbol: currencySymbol(pair.quote),
        value: formatRate(rate, pair.decimals),
    };
    return pair.template.replace(PLACEHOLDER, (match, name) =>
        Object.hasOwn(fields, name) ? fields[name] : match);
}
