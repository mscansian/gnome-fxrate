import GLib from 'gi://GLib';

import {newPair, packPairs} from '../lib/pair.js';
import {MAX_RETRIES, RefreshLoop} from '../lib/refresh.js';
import {assertDeepEqual, assertEqual, test} from './harness.js';

const RETRY_DELAY_SECONDS = 0.02;

const RETRY_DELAY_MS = RETRY_DELAY_SECONDS * 1000;
const WAIT_CAP_MS = 2000;

function wait(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

/** Wait until `condition()` is true. Throws after WAIT_CAP_MS. */
async function waitFor(condition, what) {
    const deadline = Date.now() + WAIT_CAP_MS;
    while (!condition()) {
        if (Date.now() > deadline)
            throw new Error(`Timed out waiting for ${what}`);
        await wait(5);
    }
}

/**
 * Wait until `condition()` is true, then one more retry delay, so a call
 * or report that should not happen has time to show up.
 */
async function settle(condition, what) {
    await waitFor(condition, what);
    await wait(RETRY_DELAY_MS * 2);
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
    await settle(() => reports.length >= 4, '4 reports');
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
    await settle(() => reports.length >= 1, 'a report');
    loop.stop();

    assertEqual(batch.calls.length, 1);
    assertDeepEqual(reports, [[pairs[0].id, 'batch', null]]);
});

test('RefreshLoop retries a failure 3 times, then reports no rate', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, () => new Error('timeout'));
    const {loop, reports} = startLoop(pairs, {batch});
    await settle(() => reports.length >= 1, 'a report');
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
    await settle(() => reports.length >= 2, '2 reports');
    loop.stop();

    assertEqual(single.calls.filter(([id]) => id === pairs[0].id).length, 1);
    assertEqual(single.calls.filter(([id]) => id === pairs[1].id).length, 1 + MAX_RETRIES);
    assertDeepEqual(reports, [[pairs[0].id, 'single', 6.2], [pairs[1].id, 'single', null]]);
});

test('RefreshLoop reports no rate for a failing group when a new tick cancels its retries', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, () => new Error('timeout'));
    const {loop, reports} = startLoop(pairs, {batch});
    await waitFor(() => batch.calls.length >= 1, 'the first attempt');
    // Let the first attempt's failure schedule its retry.
    await wait(1);
    loop.restart();

    assertDeepEqual(reports, [[pairs[0].id, 'batch', null]], 'report from the cancelled tick');
    await settle(() => reports.length >= 2, 'the second tick to give up');
    loop.stop();

    // The first tick made 1 attempt; the second made 1 plus every retry.
    assertEqual(batch.calls.length, 1 + 1 + MAX_RETRIES);
    assertEqual(reports.length, 2);
});

test('RefreshLoop reports nothing for a cancelled group that has not failed yet', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, rateForEach(6.2), 30);
    const {loop, reports} = startLoop(pairs, {batch});
    loop.restart();
    await settle(() => reports.length >= 1, 'a report');
    loop.stop();

    assertEqual(batch.calls.length, 2);
    assertDeepEqual(reports, [[pairs[0].id, 'batch', 6.2]]);
});

test('RefreshLoop drops results that arrive after stop()', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, rateForEach(6.2), 30);
    const {loop, reports} = startLoop(pairs, {batch});
    loop.stop();
    await wait(30 + RETRY_DELAY_MS * 2);

    assertEqual(batch.calls.length, 1);
    assertDeepEqual(reports, []);
});

test('RefreshLoop sends no retry after stop() and reports no rate for the failing group', async () => {
    const pairs = [newPair({base: 'EUR', quote: 'BRL'})];
    const batch = fakeSource('batch', true, () => new Error('timeout'));
    const {loop, reports} = startLoop(pairs, {batch});
    await waitFor(() => batch.calls.length >= 1, 'the first attempt');
    await wait(1);
    loop.stop();
    await wait(RETRY_DELAY_MS * (MAX_RETRIES + 2));

    assertEqual(batch.calls.length, 1);
    assertDeepEqual(reports, [[pairs[0].id, 'batch', null]]);
});
