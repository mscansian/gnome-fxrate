import Clutter from 'gi://Clutter';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {renderLabel} from './lib/display.js';
import {effectiveSource, readPairs} from './lib/pair.js';
import {RefreshLoop} from './lib/refresh.js';

const HTTP_TIMEOUT_SECONDS = 20;

// Keys whose change can change which rate a pair needs.
const FETCH_KEYS = new Set(['pairs', 'source', 'awesomeapi-api-key']);

export default class FxRateExtension extends Extension {
    enable() {
        // GNOME Shell does not call disable() after enable() throws, so a
        // failed enable() must undo its own work.
        try {
            this._enable();
        } catch (e) {
            this.disable();
            throw e;
        }
    }

    _enable() {
        this._settings = this.getSettings();
        this._session = new Soup.Session({timeout: HTTP_TIMEOUT_SECONDS});
        this._buttons = [];
        // pairId -> {fetchKey, rate}. A rate is shown only while the pair
        // still has the fetch key it was fetched with.
        this._rates = new Map();

        this._refreshLoop = new RefreshLoop({
            session: this._session,
            settings: this._settings,
            onRate: (pair, sourceId, rate) => this._setRate(pair, sourceId, rate),
        });

        this._buildButtons();

        this._settingsChangedId = this._settings.connect('changed',
            (settings, key) => this._onSettingsChanged(key));

        this._refreshLoop.restart();
    }

    disable() {
        if (this._settingsChangedId)
            this._settings.disconnect(this._settingsChangedId);
        this._refreshLoop?.stop();
        this._session?.abort();
        if (this._buttons)
            this._destroyButtons();

        this._settings = null;
        this._session = null;
        this._refreshLoop = null;
        this._buttons = null;
        this._rates = null;
        this._fetchKeys = null;
        this._settingsChangedId = 0;
    }

    _onSettingsChanged(key) {
        // The settings window reads and clears this key; nothing shown depends on it.
        if (key === 'pair-to-show')
            return;

        if (key === 'refresh-interval')
            this._refreshLoop.reschedule();

        const previousFetchKeys = this._fetchKeys;
        this._buildButtons();

        if (!FETCH_KEYS.has(key))
            return;
        // Template and decimals edits reuse the rates already shown.
        if (key !== 'pairs' || hasNewFetchKey(previousFetchKeys, this._fetchKeys))
            this._refreshLoop.restart();
    }

    _buildButtons() {
        this._destroyButtons();
        // Empty until the pairs are read, so after a failed build every pair
        // counts as new and the next good settings change refetches.
        this._fetchKeys = new Map();

        const globalSource = this._settings.get_string('source');
        const box = this._settings.get_string('panel-position');
        let pairs;
        try {
            pairs = readPairs(this._settings);
        } catch (e) {
            // A rate kept from before the bad settings could be hours old
            // by the time good settings come back.
            this._rates.clear();
            throw e;
        }

        this._fetchKeys = new Map(pairs.map(pair =>
            [pair.id, fetchKey(pair, effectiveSource(pair, globalSource))]));
        for (const pairId of this._rates.keys()) {
            if (this._rates.get(pairId).fetchKey !== this._fetchKeys.get(pairId))
                this._rates.delete(pairId);
        }

        pairs.forEach((pair, index) => {
            const text = renderLabel(pair, this._rates.get(pair.id)?.rate ?? null);
            const button = new PanelMenu.Button(0.5, `${pair.base} ${pair.quote}`, true);
            const label = new St.Label({text, y_align: Clutter.ActorAlign.CENTER});
            button.add_child(label);

            const click = new Clutter.ClickGesture();
            click.connect('recognize', () => this._showPairSettings(pair.id));
            button.add_action(click);

            Main.panel.addToStatusArea(`${this.uuid}-${index}`, button, index, box);
            this._buttons.push({pair, button, label});
        });
    }

    _destroyButtons() {
        for (const {button} of this._buttons)
            button.destroy();
        this._buttons = [];
    }

    _showPairSettings(pairId) {
        this._settings.set_string('pair-to-show', pairId);
        this.openPreferences();
    }

    _setRate(fetchedPair, sourceId, rate) {
        const key = fetchKey(fetchedPair, sourceId);
        if (this._fetchKeys.get(fetchedPair.id) !== key)
            return;

        if (rate === null)
            this._rates.delete(fetchedPair.id);
        else
            this._rates.set(fetchedPair.id, {fetchKey: key, rate});

        for (const {pair, label} of this._buttons) {
            if (pair.id === fetchedPair.id)
                label.text = renderLabel(pair, rate);
        }
    }
}

/** Identify what a pair fetches: two pairs with the same key show the same rate. */
function fetchKey(pair, sourceId) {
    return `${sourceId}:${pair.base}:${pair.quote}`;
}

function hasNewFetchKey(previous, current) {
    for (const [pairId, key] of current) {
        if (previous.get(pairId) !== key)
            return true;
    }
    return false;
}
