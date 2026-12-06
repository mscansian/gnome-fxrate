import {get, unexpectedStatus} from './http.js';
import {isUsableRate, toNumber} from './rate.js';

export const id = 'coinbase';
export const label = 'Coinbase';
export const batched = true;

const URL = 'https://api.coinbase.com/v2/exchange-rates?currency=USD';

/**
 * Return a Map from pair id to rate, read from a Coinbase exchange-rates body.
 * The body lists units per 1 USD, so base→quote is rates[quote] / rates[base].
 * A pair whose base or quote is not in the body is left out of the map. A
 * pair whose base or quote is listed without a positive number maps to null.
 * Throws when the body has no `data.rates` object.
 */
export function parse(body, pairs) {
    const rates = JSON.parse(body)?.data?.rates;
    if (typeof rates !== 'object' || rates === null || Array.isArray(rates))
        throw new Error(`${label}: response has no data.rates object`);
    const result = new Map();
    for (const pair of pairs) {
        if (!Object.hasOwn(rates, pair.base) || !Object.hasOwn(rates, pair.quote))
            continue;
        const base = toNumber(rates[pair.base]);
        const quote = toNumber(rates[pair.quote]);
        const usable = isUsableRate(base) && isUsableRate(quote) && isUsableRate(quote / base);
        result.set(pair.id, usable ? quote / base : null);
    }
    return result;
}

export async function fetchRates(session, pairs, _settings, cancellable) {
    const {status, body} = await get(session, URL, {}, cancellable);
    if (status !== 200)
        throw unexpectedStatus(label, status, body);
    const parsed = parse(body, pairs);
    const rates = new Map();
    for (const pair of pairs) {
        const rate = parsed.get(pair.id);
        if (rate === undefined)
            console.warn(`fxrate: ${label} does not support ${pair.base}-${pair.quote}`);
        else if (rate === null)
            console.warn(`fxrate: ${label} has no usable rate for ${pair.base}-${pair.quote}`);
        else
            rates.set(pair.id, rate);
    }
    return rates;
}
