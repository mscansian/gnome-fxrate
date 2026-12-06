import {get, unexpectedStatus} from './http.js';
import {parseRate} from './rate.js';

export const id = 'coinbase';
export const label = 'Coinbase';
export const batched = true;

const URL = 'https://api.coinbase.com/v2/exchange-rates?currency=USD';

/**
 * Return a Map from pair id to rate, read from a Coinbase exchange-rates body.
 * The body lists units per 1 USD, so base→quote is rates[quote] / rates[base].
 * A pair whose base or quote is not in the body is left out of the map.
 */
export function parse(body, pairs) {
    const rates = JSON.parse(body)?.data?.rates;
    if (typeof rates !== 'object' || rates === null)
        throw new Error(`${label}: response has no data.rates`);
    const result = new Map();
    for (const pair of pairs) {
        if (!Object.hasOwn(rates, pair.base) || !Object.hasOwn(rates, pair.quote))
            continue;
        const base = parseRate(rates[pair.base], `${label} rate of ${pair.base}`);
        const quote = parseRate(rates[pair.quote], `${label} rate of ${pair.quote}`);
        result.set(pair.id, parseRate(quote / base, `${label} rate of ${pair.base}-${pair.quote}`));
    }
    return result;
}

export async function fetchRates(session, pairs, _settings, cancellable) {
    const {status, body} = await get(session, URL, {}, cancellable);
    if (status !== 200)
        throw unexpectedStatus(label, status, body);
    const rates = parse(body, pairs);
    for (const pair of pairs) {
        if (!rates.has(pair.id))
            console.warn(`fxrate: ${label} does not support ${pair.base}-${pair.quote}`);
    }
    return rates;
}
