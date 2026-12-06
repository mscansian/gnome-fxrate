import GLib from 'gi://GLib';

import {newPair, packPairs} from '../lib/pair.js';
import {MAX_RETRIES, RefreshLoop} from '../lib/refresh.js';
import {assertDeepEqual, assertEqual, test} from './harness.js';

const RETRY_DELAY_SECONDS = 0.02;

function wait(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

/** The part of Gio.Settings that RefreshLoop and readPairs read. */
function fakeSettings(pairs, globalSource) {
    const values = {source: globalSource, 'refresh-interval': 30};
    return {
        get_value: key => {
            if (key !== 'pairs')
                throw new Error(`Unexpected key '${key}'`);
            return packPairs(pairs);
        },
        get_string: key => values[key],
        get_uint: key => values[key],
    };
}

/**
 * A source that records each call's pair ids and answers with
 * `answer(pairs)`: a Map of rates, or an Error to reject with.
 */
function fakeSource(id, batched, answer, delayMs = 0) {
    const calls = [];
    return {
        calls,
        id,
        label: id,
        batched,
        async fetchRates(session, pairs) {
            calls.push(pairs.map(pair => pair.id));
            if (delayMs)
                await wait(delayMs);
            const result = answer(pairs);
            if (result instanceof Error)
                throw result;
            return result;
        },
    };
}

function rateForEach(rate) {
    return pairs => new Map(pairs.map(pair => [pair.id, rate]));
}

function startLoop(pairs, sources) {
    const reports = [];
    const loop = new RefreshLoop({
        session: null,
        settings: fakeSettings(pairs, 'batch'),
        onRate: (pair, sourceId, rate) => reports.push([pair.id, sourceId, rate]),
        getSource: id => sources[id],
        retryDelaySeconds: RETRY_DELAY_SECONDS,
    });
    loop.restart();
    return {loop, reports};
}

test('RefreshLoop calls a batched source once and an unbatched source once per pair', async () => {
    const pairs = [
        newPair({base: 'EUR', quote: 'BRL'}),
        newPair({base: 'USD', quote: 'BRL'}),
        newPair({base: 'EUR', quote: 'JPY', source: 'single'}),
        newPair({base: 'USD', quote: 'JPY', source: 'single'}),
    ];
    const batch = fakeSource('batch', true, rateForEach(1.5));
    const single = fakeSource('single', false, rateForEach(2.5));
    const {loop, reports} = startLoop(pairs, {batch, single});
    await wait(20);
    loop.stop();

    assertDeepEqual(batch.calls, [[pairs[0].id, pairs[1].id]]);
    assertDeepEqual(single.calls, [[pairs[2].id], [pairs[3].id]]);
    assertEqual(reports.length, 4);
    assertDeepEqual(reports.find(([id]) => id === pairs[2].id), [pairs[2].id, 'single', 2.5]);
});

test('RefreshLoop reports a pair missing from the answer as having no rate', async () => {
    const pairs = [newPair({base: 'XQZ', quote: 'BRL'})];
    const batch = fakeSource('batch', true, () => new Map());
    const {loop, reports} = startLoop(pairs, {batch});
    await wait(20);
    loop.stop();

    assertEqual(batch.calls.length, 1);
    assertDeepEqual(reports, [[pairs[0].id, 'batch', null]]);
});

test('RefreshLoop retries a failure 3 times, then reports no rate', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, () => new Error('timeout'));
    const {loop, reports} = startLoop(pairs, {batch});
    await wait(RETRY_DELAY_SECONDS * 1000 * (MAX_RETRIES + 3));
    loop.stop();

    assertEqual(batch.calls.length, 1 + MAX_RETRIES);
    assertDeepEqual(reports, [[pairs[0].id, 'batch', null]]);
});

test('RefreshLoop retries only the failing pair of an unbatched source', async () => {
    const pairs = [
        newPair({base: 'EUR', quote: 'BRL', source: 'single'}),
        newPair({base: 'GBP', quote: 'BRL', source: 'single'}),
    ];
    const single = fakeSource('single', false, ([pair]) =>
        pair.base === 'GBP' ? new Error('timeout') : new Map([[pair.id, 6.2]]));
    const {loop, reports} = startLoop(pairs, {single});
    await wait(RETRY_DELAY_SECONDS * 1000 * (MAX_RETRIES + 3));
    loop.stop();

    assertEqual(single.calls.filter(([id]) => id === pairs[0].id).length, 1);
    assertEqual(single.calls.filter(([id]) => id === pairs[1].id).length, 1 + MAX_RETRIES);
    assertDeepEqual(reports, [[pairs[0].id, 'single', 6.2], [pairs[1].id, 'single', null]]);
});

test('RefreshLoop cancels pending retries when a new tick starts', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, () => new Error('timeout'));
    const {loop, reports} = startLoop(pairs, {batch});
    await wait(5);
    assertEqual(batch.calls.length, 1, 'first attempt');
    loop.restart();
    await wait(RETRY_DELAY_SECONDS * 1000 * (MAX_RETRIES + 3));
    loop.stop();

    // The first tick made 1 attempt; the second made 1 plus every retry.
    assertEqual(batch.calls.length, 1 + 1 + MAX_RETRIES);
    assertEqual(reports.length, 1);
});

test('RefreshLoop drops results that arrive after stop()', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, rateForEach(6.2), 30);
    const {loop, reports} = startLoop(pairs, {batch});
    loop.stop();
    await wait(60);

    assertEqual(batch.calls.length, 1);
    assertDeepEqual(reports, []);
});

test('RefreshLoop sends no retry after stop()', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, () => new Error('timeout'));
    const {loop, reports} = startLoop(pairs, {batch});
    await wait(5);
    loop.stop();
    await wait(RETRY_DELAY_SECONDS * 1000 * (MAX_RETRIES + 3));

    assertEqual(batch.calls.length, 1);
    assertDeepEqual(reports, []);
});
