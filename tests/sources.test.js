import GLib from 'gi://GLib';

import * as awesomeapi from '../lib/sources/awesomeapi.js';
import * as coinbase from '../lib/sources/coinbase.js';
import * as yahoo from '../lib/sources/yahoo.js';
import {parseRate} from '../lib/sources/rate.js';
import {SOURCES, getSource} from '../lib/sources/source.js';
import {assertDeepEqual, assertEqual, assertThrows, assertTrue, test} from './harness.js';

function fixture(name) {
    const path = GLib.build_filenamev([GLib.get_current_dir(), 'tests', 'fixtures', name]);
    const [, contents] = GLib.file_get_contents(path);
    return new TextDecoder().decode(contents);
}

function pair(id, base, quote) {
    return {id, base, quote, source: '', template: '{value}', decimals: 2};
}

function assertClose(actual, expected, message) {
    assertTrue(Math.abs(actual - expected) < 1e-9 * Math.abs(expected),
        `${message}: expected ${expected}, got ${actual}`);
}

test('SOURCES lists the schema sources in order', () => {
    assertDeepEqual(SOURCES, [
        {id: 'coinbase', label: 'Coinbase'},
        {id: 'awesomeapi', label: 'AwesomeAPI'},
        {id: 'yahoo', label: 'Yahoo Finance'},
    ]);
});

test('getSource returns fetchRates and rejects an unknown id', () => {
    for (const {id, label} of SOURCES) {
        const source = getSource(id);
        assertEqual(source.id, id);
        assertEqual(source.label, label);
        assertEqual(typeof source.fetchRates, 'function');
    }
    assertThrows(() => getSource('nope'), Error);
});

test('getSource says which sources cover all pairs in one request', () => {
    assertEqual(getSource('coinbase').batched, true);
    assertEqual(getSource('awesomeapi').batched, false);
    assertEqual(getSource('yahoo').batched, false);
});

test('parseRate accepts numbers and numeric strings', () => {
    assertEqual(parseRate('5.7034', 'x'), 5.7034);
    assertEqual(parseRate(46869.1, 'x'), 46869.1);
});

test('parseRate rejects values that are not positive finite numbers', () => {
    for (const value of [0, -1, '0', '', 'abc', NaN, Infinity, null, undefined, {}])
        assertThrows(() => parseRate(value, 'x'), Error, JSON.stringify(value));
});

test('coinbase parse divides quote by base', () => {
    const rates = coinbase.parse(fixture('coinbase-usd.json'), [
        pair('a', 'EUR', 'USD'),
        pair('b', 'USD', 'BRL'),
        pair('c', 'BTC', 'BRL'),
    ]);
    assertClose(rates.get('a'), 1 / 0.923536, 'EUR-USD');
    assertClose(rates.get('b'), 5.7009233333333332, 'USD-BRL');
    assertClose(rates.get('c'), 5.7009233333333332 / 0.0000214057773337, 'BTC-BRL');
});

test('coinbase parse leaves out a pair with an unknown code', () => {
    const rates = coinbase.parse(fixture('coinbase-usd.json'), [
        pair('a', 'EUR', 'USD'),
        pair('b', 'XXX', 'USD'),
        pair('c', 'USD', 'XXX'),
    ]);
    assertDeepEqual([...rates.keys()], ['a']);
});

test('coinbase parse throws on a body without rates', () => {
    assertThrows(() => coinbase.parse('{"errors":[]}', [pair('a', 'EUR', 'USD')]), Error);
    assertThrows(() => coinbase.parse('<html>', [pair('a', 'EUR', 'USD')]), SyntaxError);
});

test('coinbase parse maps a pair with an unusable rate to null and keeps the others', () => {
    const body = JSON.stringify({data: {currency: 'USD', rates: {
        USD: '1.0', BRL: '5.7', ZERO: '0', NEG: '-2', WORD: 'abc', NUL: null,
    }}});
    const rates = coinbase.parse(body, [
        pair('ok', 'USD', 'BRL'),
        pair('zero-base', 'ZERO', 'USD'),
        pair('zero-quote', 'USD', 'ZERO'),
        pair('negatives', 'NEG', 'NEG'),
        pair('word', 'WORD', 'USD'),
        pair('null', 'USD', 'NUL'),
    ]);
    assertDeepEqual([...rates], [
        ['ok', 5.7],
        ['zero-base', null],
        ['zero-quote', null],
        ['negatives', null],
        ['word', null],
        ['null', null],
    ]);
});

test('coinbase parse throws when data.rates is not an object', () => {
    assertThrows(() => coinbase.parse('{"data":{"rates":"x"}}', [pair('a', 'EUR', 'USD')]), Error);
    assertThrows(() => coinbase.parse('{"data":{"rates":[]}}', [pair('a', 'EUR', 'USD')]), Error);
});

test('awesomeapi parse reads bid', () => {
    assertEqual(awesomeapi.parse(200, fixture('awesomeapi-usd-brl.json'), pair('a', 'USD', 'BRL')), 5.7034);
    assertEqual(awesomeapi.parse(200, fixture('awesomeapi-btc-brl.json'), pair('a', 'BTC', 'BRL')), 269862);
});

test('awesomeapi parse returns null for CoinNotExists', () => {
    assertEqual(awesomeapi.parse(404, fixture('awesomeapi-not-found.json'), pair('a', 'XXX', 'YYY')), null);
});

test('awesomeapi parse returns null for an answer about a different pair', () => {
    assertEqual(awesomeapi.parse(200, fixture('awesomeapi-other-pair.json'), pair('a', 'USDT', 'BRL')), null);
});

test('awesomeapi parse throws on other answers', () => {
    const usdBrl = pair('a', 'USD', 'BRL');
    assertThrows(() => awesomeapi.parse(429, '{"status":429}', usdBrl), Error, '429');
    assertThrows(() => awesomeapi.parse(500, '', usdBrl), Error, '500');
    assertThrows(() => awesomeapi.parse(308, '', usdBrl), Error, 'redirect');
    assertThrows(() => awesomeapi.parse(404, '{"code":"Other"}', usdBrl), Error, 'other 404');
    assertThrows(() => awesomeapi.parse(200, '[]', usdBrl), Error, 'array body');
    assertThrows(() => awesomeapi.parse(200, '{"USDBRL":"5.7"}', usdBrl), Error, 'entry not an object');
    assertThrows(() => awesomeapi.parse(200, '<html>', usdBrl), SyntaxError, 'not JSON');
});

test('yahoo symbols try the forex form first', () => {
    assertDeepEqual(yahoo.symbols(pair('a', 'EUR', 'BRL')), ['EURBRL=X', 'EUR-BRL']);
});

test('yahoo parse reads regularMarketPrice', () => {
    assertDeepEqual(yahoo.parse(200, fixture('yahoo-eurbrl.json')), {symbol: 'EURBRL=X', price: 6.1618});
    assertDeepEqual(yahoo.parse(200, fixture('yahoo-btc-usd.json')), {symbol: 'BTC-USD', price: 46869.1});
});

test('yahoo parse returns a null price when the price is zero or missing', () => {
    assertDeepEqual(yahoo.parse(200, fixture('yahoo-zero-price.json')), {symbol: 'XAU-USD', price: null});
    const missing = fixture('yahoo-eurbrl.json').replace('"regularMarketPrice":6.1618,', '');
    assertDeepEqual(yahoo.parse(200, missing), {symbol: 'EURBRL=X', price: null});
    const negative = fixture('yahoo-eurbrl.json').replace('"regularMarketPrice":6.1618', '"regularMarketPrice":-1');
    assertDeepEqual(yahoo.parse(200, negative), {symbol: 'EURBRL=X', price: null});
});

test('yahoo parse returns null for its not-found answer', () => {
    assertEqual(yahoo.parse(404, fixture('yahoo-not-found.json')), null);
});

test('yahoo parse throws on other answers', () => {
    assertThrows(() => yahoo.parse(429, 'Too Many Requests'), Error, '429');
    assertThrows(() => yahoo.parse(404, '{"chart":{"result":null,"error":null}}'), Error, 'other 404');
    assertThrows(() => yahoo.parse(200, '{"chart":{"result":[],"error":null}}'), Error, 'no result');
    assertThrows(() => yahoo.parse(200, '<html>'), SyntaxError, 'not JSON');
    const text = fixture('yahoo-eurbrl.json').replace('"regularMarketPrice":6.1618', '"regularMarketPrice":"abc"');
    assertThrows(() => yahoo.parse(200, text), RangeError, 'price is text');
});
