import {get, unexpectedStatus} from './http.js';
import {parseRate} from './rate.js';

export const id = 'awesomeapi';
export const label = 'AwesomeAPI';
export const batched = false;

function url(pair) {
    return `https://economia.awesomeapi.com.br/json/last/${encodeURIComponent(pair.base)}-${encodeURIComponent(pair.quote)}`;
}

/**
 * Return the rate of `pair` from one AwesomeAPI answer, or null when
 * AwesomeAPI says the pair does not exist. Throws on any other answer.
 */
export function parse(status, body, pair) {
    if (status === 404 && JSON.parse(body)?.code === 'CoinNotExists')
        return null;
    if (status !== 200)
        throw unexpectedStatus(label, status, body);
    const key = `${pair.base}${pair.quote}`;
    const quote = JSON.parse(body)?.[key];
    if (typeof quote !== 'object' || quote === null)
        throw new Error(`${label}: response has no '${key}' entry`);
    return parseRate(quote.bid, `${label} bid of ${pair.base}-${pair.quote}`);
}

export async function fetchRates(session, pairs, settings, cancellable) {
    const apiKey = settings.get_string('awesomeapi-api-key');
    const headers = apiKey ? {'x-api-key': apiKey} : {};
    const rates = new Map();
    // One request per pair: AwesomeAPI answers 404 for the whole request when
    // any pair in it is unknown.
    for (const pair of pairs) {
        const {status, body} = await get(session, url(pair), headers, cancellable);
        const rate = parse(status, body, pair);
        if (rate === null)
            console.warn(`fxrate: ${label} does not support ${pair.base}-${pair.quote}`);
        else
            rates.set(pair.id, rate);
    }
    return rates;
}
