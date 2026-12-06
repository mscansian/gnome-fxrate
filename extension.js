import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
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

// Editing a pair in the settings window writes `pairs` on every keystroke,
// so the refresh waits until the edits stop.
const REFRESH_DELAY_MS = 1000;

export default class FxRateExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._session = new Soup.Session({timeout: HTTP_TIMEOUT_SECONDS});
        this._buttons = [];
        // pairId -> {fetchKey, rate}. A rate is shown only while the pair
        // still has the fetch key it was fetched with.
        this._rates = new Map();
        this._fetchKeys = new Map();
        this._refreshDelayId = 0;

        this._refreshLoop = new RefreshLoop({
            session: this._session,
            settings: this._settings,
            onRate: (pair, sourceId, rate) => this._setRate(pair, sourceId, rate),
        });

        this._settingsChangedId = this._settings.connect('changed',
            (settings, key) => this._onSettingsChanged(key));

        this._buildButtons();
        this._refreshLoop.restart();
    }

    disable() {
        this._settings.disconnect(this._settingsChangedId);
        if (this._refreshDelayId)
            GLib.Source.remove(this._refreshDelayId);
        this._refreshLoop.stop();
        this._session.abort();
        this._destroyButtons();

        this._settings = null;
        this._session = null;
        this._refreshLoop = null;
        this._buttons = null;
        this._rates = null;
        this._fetchKeys = null;
        this._settingsChangedId = 0;
        this._refreshDelayId = 0;
    }

    _onSettingsChanged(key) {
        // The settings window reads and clears this key; nothing shown depends on it.
        if (key === 'pair-to-show')
            return;

        const previousFetchKeys = this._fetchKeys;
        this._buildButtons();

        if (key === 'refresh-interval') {
            this._refreshLoop.reschedule();
        } else if (FETCH_KEYS.has(key)) {
            // Template and decimals edits reuse the rates already shown.
            if (key !== 'pairs' || hasNewFetchKey(previousFetchKeys, this._fetchKeys))
                this._scheduleRefresh();
        }
    }

    _scheduleRefresh() {
        this._refreshLoop.stop();
        if (this._refreshDelayId)
            GLib.Source.remove(this._refreshDelayId);
        this._refreshDelayId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REFRESH_DELAY_MS, () => {
            this._refreshDelayId = 0;
            this._refreshLoop.restart();
            return GLib.SOURCE_REMOVE;
        });
    }

    _buildButtons() {
        this._destroyButtons();

        const globalSource = this._settings.get_string('source');
        const box = this._settings.get_string('panel-position');
        const pairs = readPairs(this._settings);

        this._fetchKeys = new Map(pairs.map(pair =>
            [pair.id, fetchKey(pair, effectiveSource(pair, globalSource))]));
        for (const pairId of this._rates.keys()) {
            if (this._rates.get(pairId).fetchKey !== this._fetchKeys.get(pairId))
                this._rates.delete(pairId);
        }

        pairs.forEach((pair, index) => {
            const button = new PanelMenu.Button(0.5, `${pair.base} ${pair.quote}`, true);
            const label = new St.Label({
                text: renderLabel(pair, this._rates.get(pair.id)?.rate ?? null),
                y_align: Clutter.ActorAlign.CENTER,
            });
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
