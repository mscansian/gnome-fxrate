// A source implements:
//
//   async fetchRates(session, pairs, settings, cancellable)
//
// It returns a Map from pair id to rate (a finite positive number). A pair
// missing from the map is unsupported by the source, as the source's own
// answer says. It throws on any other failure: network, timeout,
// cancellation, an HTTP status other than success or the source's not-found
// (429, 5xx), or a body it cannot parse.
//
// A source also exports `batched`: true when one request covers all pairs,
// false when it sends one request per pair.
import * as awesomeapi from './awesomeapi.js';
import * as coinbase from './coinbase.js';
import * as yahoo from './yahoo.js';

const MODULES = [coinbase, awesomeapi, yahoo];

/** Every source as `{id, label}`, in the order the settings window lists them. */
export const SOURCES = Object.freeze(MODULES.map(({id, label}) => Object.freeze({id, label})));

/** Return `{id, label, batched, fetchRates}` of the source `id`. Throws on an unknown id. */
export function getSource(id) {
    const module = MODULES.find(m => m.id === id);
    if (!module)
        throw new Error(`Unknown source '${id}'`);
    return {id: module.id, label: module.label, batched: module.batched, fetchRates: module.fetchRates};
}
