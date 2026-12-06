import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {effectiveSource, readPairs} from './pair.js';
import {getSource} from './sources/source.js';

export const MAX_RETRIES = 3;
export const RETRY_DELAY_SECONDS = 30;

/**
 * Fetches the rate of every pair in `settings` every `refresh-interval`
 * minutes and reports each result with `onRate(pair, sourceId, rate)`.
 * `rate` is a number, or null when the pair has no current rate: the source
 * does not support it, or the request failed after every retry.
 */
export class RefreshLoop {
    constructor({session, settings, onRate}) {
        this._session = session;
        this._settings = settings;
        this._onRate = onRate;
        this._timerId = 0;
        this._retryIds = new Set();
        this._cancellable = null;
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
            this._tick();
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

    _cancelTick() {
        this._cancellable?.cancel();
        this._cancellable = null;
        for (const id of this._retryIds)
            GLib.Source.remove(id);
        this._retryIds.clear();
    }

    _tick() {
        this._cancelTick();
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        const globalSource = this._settings.get_string('source');
        const pairsBySource = Map.groupBy(readPairs(this._settings),
            pair => effectiveSource(pair, globalSource));

        for (const [sourceId, pairs] of pairsBySource) {
            let source;
            try {
                source = getSource(sourceId);
            } catch (e) {
                console.error(`fxrate: no source '${sourceId}' for pairs ${describe(pairs)}: ${e.message}`);
                this._report(sourceId, pairs, new Map());
                continue;
            }
            this._fetch(source, pairs, cancellable, 0);
        }
    }

    _fetch(source, pairs, cancellable, attempt) {
        source.fetchRates(this._session, pairs, this._settings, cancellable).then(
            rates => {
                if (!cancellable.is_cancelled())
                    this._report(source.id, pairs, rates);
            },
            error => {
                if (cancellable.is_cancelled())
                    return;
                if (attempt < MAX_RETRIES) {
                    console.warn(`fxrate: ${source.label} failed for ${describe(pairs)}, retrying in ${RETRY_DELAY_SECONDS} s: ${error.message}`);
                    this._scheduleRetry(source, pairs, cancellable, attempt + 1);
                } else {
                    console.warn(`fxrate: ${source.label} failed for ${describe(pairs)} after ${MAX_RETRIES} retries: ${error.message}`);
                    this._report(source.id, pairs, new Map());
                }
            }
        ).catch(e => console.error(`fxrate: reporting rates from ${source.label} failed`, e));
    }

    _scheduleRetry(source, pairs, cancellable, attempt) {
        const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RETRY_DELAY_SECONDS, () => {
            this._retryIds.delete(id);
            this._fetch(source, pairs, cancellable, attempt);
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
