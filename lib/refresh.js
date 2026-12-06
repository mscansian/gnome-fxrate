import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {effectiveSource, readPairs} from './pair.js';
import {getSource as getRegisteredSource} from './sources/source.js';

export const MAX_RETRIES = 3;
export const RETRY_DELAY_SECONDS = 30;

/**
 * Fetches the rate of every pair in `settings` every `refresh-interval`
 * minutes and reports each result with `onRate(pair, sourceId, rate)`.
 * `rate` is a number, or null when the pair has no current rate: the source
 * does not support it, or the request failed after every retry.
 *
 * `getSource` and `retryDelaySeconds` exist for tests.
 */
export class RefreshLoop {
    constructor({
        session,
        settings,
        onRate,
        getSource = getRegisteredSource,
        retryDelaySeconds = RETRY_DELAY_SECONDS,
    }) {
        this._session = session;
        this._settings = settings;
        this._onRate = onRate;
        this._getSource = getSource;
        this._retryDelaySeconds = retryDelaySeconds;
        this._timerId = 0;
        this._retryIds = new Set();
        this._cancellable = null;
        // Groups of the current tick that failed at least once and have
        // not reported yet: {source, pairs}.
        this._failingGroups = new Set();
    }

    /** Fetch now, then every `refresh-interval` minutes. */
    restart() {
        this._tick();
        this.reschedule();
    }

    /** Restart the timer with the current `refresh-interval`, without fetching now. */
    reschedule() {
        if (this._timerId)
            GLib.Source.remove(this._timerId);
        const seconds = this._settings.get_uint('refresh-interval') * 60;
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            // GJS removes a timer whose callback throws, so errors stop here.
            try {
                this._tick();
            } catch (e) {
                console.error('fxrate: refresh failed', e);
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    /** Stop the timer, pending retries and requests in flight. */
    stop() {
        this._cancelTick();
        if (this._timerId)
            GLib.Source.remove(this._timerId);
        this._timerId = 0;
    }

    /**
     * Cancel the current tick. Its groups that already failed report no
     * rate, because the next tick starts their retries over and a request
     * that keeps failing must still end as `--`.
     */
    _cancelTick() {
        this._cancellable?.cancel();
        this._cancellable = null;
        for (const id of this._retryIds)
            GLib.Source.remove(id);
        this._retryIds.clear();

        const failingGroups = [...this._failingGroups];
        this._failingGroups.clear();
        for (const {source, pairs} of failingGroups) {
            try {
                this._report(source.id, pairs, new Map());
            } catch (e) {
                console.error(`fxrate: reporting no rate from ${source.label} failed`, e);
            }
        }
    }

    _tick() {
        this._cancelTick();
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        let pairs;
        try {
            pairs = readPairs(this._settings);
        } catch (e) {
            console.error('fxrate: cannot read pairs, skipping this refresh', e);
            return;
        }
        const globalSource = this._settings.get_string('source');
        const pairsBySource = Map.groupBy(pairs, pair => effectiveSource(pair, globalSource));

        for (const [sourceId, sourcePairs] of pairsBySource) {
            let source;
            try {
                source = this._getSource(sourceId);
            } catch (e) {
                console.error(`fxrate: no source '${sourceId}' for pairs ${describe(sourcePairs)}: ${e.message}`);
                this._report(sourceId, sourcePairs, new Map());
                continue;
            }
            if (typeof source.batched !== 'boolean')
                throw new TypeError(`Source '${sourceId}' has no boolean 'batched' field`);
            // A source that sends one request per pair is called once per
            // pair, so one pair's failure retries and blanks only that pair.
            const groups = source.batched ? [sourcePairs] : sourcePairs.map(pair => [pair]);
            for (const pairs of groups)
                this._fetch({source, pairs}, cancellable, 0);
        }
    }

    _fetch(group, cancellable, attempt) {
        const {source, pairs} = group;
        source.fetchRates(this._session, pairs, this._settings, cancellable).then(
            rates => {
                if (cancellable.is_cancelled())
                    return;
                this._failingGroups.delete(group);
                this._report(source.id, pairs, rates);
            },
            error => {
                if (cancellable.is_cancelled())
                    return;
                if (attempt < MAX_RETRIES) {
                    console.warn(`fxrate: ${source.label} failed for ${describe(pairs)}, retrying in ${this._retryDelaySeconds} s: ${error.message}`);
                    this._failingGroups.add(group);
                    this._scheduleRetry(group, cancellable, attempt + 1);
                } else {
                    console.warn(`fxrate: ${source.label} failed for ${describe(pairs)} after ${MAX_RETRIES} retries: ${error.message}`);
                    this._failingGroups.delete(group);
                    this._report(source.id, pairs, new Map());
                }
            }
        ).catch(e => console.error(`fxrate: reporting rates from ${source.label} failed`, e));
    }

    _scheduleRetry(group, cancellable, attempt) {
        const delayMs = this._retryDelaySeconds * 1000;
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._retryIds.delete(id);
            this._fetch(group, cancellable, attempt);
            return GLib.SOURCE_REMOVE;
        });
        this._retryIds.add(id);
    }

    _report(sourceId, pairs, rates) {
        for (const pair of pairs)
            this._onRate(pair, sourceId, rates.get(pair.id) ?? null);
    }
}

function describe(pairs) {
    return pairs.map(pair => `${pair.base}-${pair.quote}`).join(', ');
}
