import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    DEFAULT_DECIMALS,
    DEFAULT_TEMPLATE,
    MAX_DECIMALS,
    effectiveSource,
    newPair,
    packPairs,
    readPairs,
    unpackPairs,
    writePairs,
} from '../lib/pair.js';
import {assertDeepEqual, assertEqual, assertThrows, assertTrue, test} from './harness.js';

const SCHEMA_ID = 'org.gnome.shell.extensions.fxrate';
const SCHEMA_DIR = GLib.build_filenamev([GLib.get_current_dir(), 'schemas']);

const EUR_USD = {
    id: 'default',
    base: 'EUR',
    quote: 'USD',
    source: '',
    template: '{base} {quote_symbol} {value}',
    decimals: 2,
};

/**
 * Return a Gio.Settings for the repository schema, backed by memory so the
 * test touches neither dconf nor an installed schema.
 */
function memorySettings() {
    const tmpDir = GLib.dir_make_tmp('fxrate-test-XXXXXX');
    try {
        const [, , stderr, status] = GLib.spawn_sync(null,
            ['glib-compile-schemas', '--strict', `--targetdir=${tmpDir}`, SCHEMA_DIR],
            null, GLib.SpawnFlags.SEARCH_PATH, null);
        if (status !== 0)
            throw new Error(`glib-compile-schemas failed: ${new TextDecoder().decode(stderr)}`);
        const source = Gio.SettingsSchemaSource.new_from_directory(tmpDir, null, false);
        return new Gio.Settings({
            settings_schema: source.lookup(SCHEMA_ID, false),
            backend: Gio.memory_settings_backend_new(),
        });
    } finally {
        GLib.unlink(GLib.build_filenamev([tmpDir, 'gschemas.compiled']));
        GLib.rmdir(tmpDir);
    }
}

test('newPair fills defaults and a random id', () => {
    const a = newPair({base: 'USD', quote: 'BRL'});
    const b = newPair({base: 'USD', quote: 'BRL'});
    assertEqual(a.base, 'USD');
    assertEqual(a.quote, 'BRL');
    assertEqual(a.source, '');
    assertEqual(a.template, DEFAULT_TEMPLATE);
    assertEqual(a.decimals, DEFAULT_DECIMALS);
    assertTrue(a.id.length > 0, 'id is empty');
    assertTrue(a.id !== b.id, 'two new pairs share an id');
});

test('effectiveSource prefers the pair source', () => {
    assertEqual(effectiveSource({source: 'yahoo'}, 'coinbase'), 'yahoo');
    assertEqual(effectiveSource({source: ''}, 'coinbase'), 'coinbase');
});

test('packPairs and unpackPairs round-trip', () => {
    const pairs = [EUR_USD, newPair({base: 'BTC', quote: 'BRL', source: 'awesomeapi', decimals: 0})];
    assertDeepEqual(unpackPairs(packPairs(pairs)), pairs);
});

test('packPairs stores decimals as uint32', () => {
    const variant = packPairs([EUR_USD]);
    assertEqual(variant.get_type_string(), 'aa{sv}');
    const decimals = variant.get_child_value(0).lookup_value('decimals', null);
    assertEqual(decimals.get_type_string(), 'u');
});

test('packPairs rejects invalid decimals', () => {
    assertThrows(() => packPairs([{...EUR_USD, decimals: -1}]), RangeError);
    assertThrows(() => packPairs([{...EUR_USD, decimals: 1.5}]), RangeError);
    assertThrows(() => packPairs([{...EUR_USD, decimals: MAX_DECIMALS + 1}]), RangeError);
});

test('packPairs accepts decimals from 0 to MAX_DECIMALS', () => {
    for (const decimals of [0, MAX_DECIMALS]) {
        const [pair] = unpackPairs(packPairs([{...EUR_USD, decimals}]));
        assertEqual(pair.decimals, decimals);
    }
});

/** Assert that `fn` throws an Error whose message contains `text`. */
function assertThrowsMessage(fn, text) {
    assertThrows(() => {
        try {
            fn();
        } catch (e) {
            assertTrue(e.message.includes(text), `expected '${text}' in '${e.message}'`);
            throw e;
        }
    }, Error);
}

test('unpackPairs rejects a repeated pair id', () => {
    const dict = packPairs([EUR_USD]).get_child_value(0).deepUnpack();
    const variant = new GLib.Variant('aa{sv}', [dict, {...dict, base: GLib.Variant.new_string('USD')}]);
    assertThrowsMessage(() => unpackPairs(variant), "repeats the id 'default'");
});

test('packPairs rejects a repeated pair id', () => {
    assertThrowsMessage(() => packPairs([EUR_USD, {...EUR_USD, quote: 'BRL'}]), "repeats the id 'default'");
});

test('unpackPairs rejects decimals above MAX_DECIMALS', () => {
    const variant = packPairs([EUR_USD]).deepUnpack();
    variant[0].decimals = GLib.Variant.new_uint32(MAX_DECIMALS + 1);
    assertThrows(() => unpackPairs(new GLib.Variant('aa{sv}', variant)), RangeError);
});

test('unpackPairs rejects a pair with a missing field', () => {
    const variant = new GLib.Variant('aa{sv}', [{id: GLib.Variant.new_string('x')}]);
    assertThrows(() => unpackPairs(variant), Error);
});

test('unpackPairs rejects a field with the wrong type', () => {
    const variant = packPairs([EUR_USD]).deepUnpack();
    variant[0].decimals = GLib.Variant.new_int32(2);
    assertThrows(() => unpackPairs(new GLib.Variant('aa{sv}', variant)), TypeError);
});

test('readPairs returns the schema default pair', () => {
    assertDeepEqual(readPairs(memorySettings()), [EUR_USD]);
});

test('writePairs and readPairs round-trip through GSettings', () => {
    const settings = memorySettings();
    const pairs = [newPair({base: 'USD', quote: 'BRL'}), EUR_USD];
    writePairs(settings, pairs);
    assertDeepEqual(readPairs(settings), pairs);
});

test('an empty pair list stays empty', () => {
    const settings = memorySettings();
    writePairs(settings, []);
    assertDeepEqual(readPairs(settings), []);
});
