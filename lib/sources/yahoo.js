import {get, unexpectedStatus} from './http.js';
import {isUsableRate, toNumber} from './rate.js';

export const id = 'yahoo';
export const label = 'Yahoo Finance';
export const batched = false;

// Yahoo answers 429 without a User-Agent and also for full browser
// User-Agent strings. A short one like this gets 200.
const HEADERS = {'User-Agent': 'Mozilla/5.0'};

/**
 * Return the Yahoo symbols to try for `pair`, in order. Yahoo names forex
 * pairs `EURBRL=X` and crypto pairs `BTC-USD`, and answers its not-found 404
 * for a crypto pair in the forex form (`BTCUSD=X`). The forex form goes
 * first because the crypto form can also name a token with a fiat code:
 * `EUR-USD` is a crypto token with its own price, not the EUR/USD rate.
 * A pair both forms miss is unsupported.
 */
export function symbols(pair) {
    const base = encodeURIComponent(pair.base);
    const quote = encodeURIComponent(pair.quote);
    return [`${base}${quote}=X`, `${base}-${quote}`];
}

/**
 * Read one Yahoo chart answer. Return null when Yahoo says the symbol does
 * not exist. Otherwise return `{symbol, name, type, price}`, where `price`
 * is null when Yahoo lists the symbol without a positive price (XAU-USD has
 * price 0). Throws on any other answer, including a price that is not a
 * number.
 */
export function parse(status, body) {
    if (status === 404 && JSON.parse(body)?.chart?.error)
        return null;
    if (status !== 200)
        throw unexpectedStatus(label, status, body);
    const meta = JSON.parse(body)?.chart?.result?.[0]?.meta;
    if (typeof meta !== 'object' || meta === null)
        throw new Error(`${label}: response has no chart.result[0].meta`);
    const quote = {symbol: meta.symbol, name: meta.longName, type: meta.instrumentType, price: null};
    const raw = meta.regularMarketPrice;
    if (raw === undefined || raw === null)
        return quote;
    const price = toNumber(raw);
    if (price === null)
        throw new RangeError(`${label}: price of ${meta.symbol} is not a number: ${JSON.stringify(raw)}`);
    return {...quote, price: isUsableRate(price) ? price : null};
}

/** Crypto-form symbols already logged, so each is logged once. */
const loggedCryptoSymbols = new Set();

/**
 * Return the rate of `pair`, or null when Yahoo does not have it or has no
 * price for it. Logs which of the two it is.
 * `request(url)` sends a GET and returns `{status, body}`.
 */
export async function fetchRate(pair, request) {
    const [forexSymbol] = symbols(pair);
    for (const symbol of symbols(pair)) {
        // range and interval only shrink the body; the price is the same.
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=1d&interval=1d`;
        const {status, body} = await request(url);
        const quote = parse(status, body);
        if (quote === null)
            continue;
        if (symbol !== forexSymbol && !loggedCryptoSymbols.has(symbol)) {
            loggedCryptoSymbols.add(symbol);
            const name = quote.name ?? 'no name';
            const type = quote.type ?? 'no instrument type';
            console.log(`fxrate: ${label} serves ${pair.base}-${pair.quote} from ${quote.symbol} (${name}, ${type})`);
        }
        // A symbol Yahoo found ends the search, even without a price: the
        // next form would be a different instrument.
        if (quote.price === null)
            console.warn(`fxrate: ${label} has no price for ${quote.symbol}`);
        return quote.price;
    }
    console.warn(`fxrate: ${label} does not support ${pair.base}-${pair.quote}`);
    return null;
}

export async function fetchRates(session, pairs, _settings, cancellable) {
    const request = url => get(session, url, HEADERS, cancellable);
    const rates = new Map();
    for (const pair of pairs) {
        const rate = await fetchRate(pair, request);
        if (rate !== null)
            rates.set(pair.id, rate);
    }
    return rates;
}
