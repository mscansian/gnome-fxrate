import GLib from 'gi://GLib';

export const DEFAULT_TEMPLATE = '{base} {quote_symbol} {value}';
export const DEFAULT_DECIMALS = 2;
export const MAX_DECIMALS = 10;

const FIELD_TYPES = {
    id: 's',
    base: 's',
    quote: 's',
    source: 's',
    template: 's',
    decimals: 'u',
};

/**
 * Return a new pair with a random id. An empty `source` means the pair uses
 * the global source.
 */
export function newPair({
    base,
    quote,
    source = '',
    template = DEFAULT_TEMPLATE,
    decimals = DEFAULT_DECIMALS,
}) {
    return {id: GLib.uuid_string_random(), base, quote, source, template, decimals};
}

function checkDecimals(decimals, where) {
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS)
        throw new RangeError(`${where} has invalid decimals: ${decimals}, expected 0 to ${MAX_DECIMALS}`);
}

/** Throw when two pairs share an id: rates and labels are keyed by id. */
function checkUniqueIds(ids) {
    const seen = new Set();
    ids.forEach((id, i) => {
        if (seen.has(id))
            throw new Error(`Pair ${i} repeats the id '${id}'`);
        seen.add(id);
    });
}

/** Return the source that serves `pair`: its own, or `globalSource`. */
export function effectiveSource(pair, globalSource) {
    return pair.source || globalSource;
}

/** Convert an `aa{sv}` variant to a list of plain pair objects. */
export function unpackPairs(variant) {
    const pairs = [];
    for (let i = 0; i < variant.n_children(); i++) {
        const dict = variant.get_child_value(i);
        const pair = {};
        for (const [field, type] of Object.entries(FIELD_TYPES)) {
            const value = dict.lookup_value(field, null);
            if (value === null)
                throw new Error(`Pair ${i} has no '${field}' field`);
            if (value.get_type_string() !== type)
                throw new TypeError(`Pair ${i} field '${field}' has type '${value.get_type_string()}', expected '${type}'`);
            pair[field] = value.unpack();
        }
        checkDecimals(pair.decimals, `Pair ${i}`);
        pairs.push(pair);
    }
    checkUniqueIds(pairs.map(pair => pair.id));
    return pairs;
}

/** Convert a list of pair objects to an `aa{sv}` variant. */
export function packPairs(pairs) {
    checkUniqueIds(pairs.map(pair => pair.id));
    return new GLib.Variant('aa{sv}', pairs.map(pair => {
        checkDecimals(pair.decimals, `Pair '${pair.id}'`);
        return {
            id: GLib.Variant.new_string(pair.id),
            base: GLib.Variant.new_string(pair.base),
            quote: GLib.Variant.new_string(pair.quote),
            source: GLib.Variant.new_string(pair.source),
            template: GLib.Variant.new_string(pair.template),
            decimals: GLib.Variant.new_uint32(pair.decimals),
        };
    }));
}

/** Read the `pairs` key of `settings` (a Gio.Settings). */
export function readPairs(settings) {
    return unpackPairs(settings.get_value('pairs'));
}

/** Write `pairs` to the `pairs` key of `settings` (a Gio.Settings). */
export function writePairs(settings, pairs) {
    settings.set_value('pairs', packPairs(pairs));
}
