import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {MAX_DECIMALS, newPair, readPairs, writePairs} from './lib/pair.js';
import {SOURCES} from './lib/sources/source.js';

const POSITIONS = [
    {id: 'left', label: 'Left'},
    {id: 'center', label: 'Center'},
    {id: 'right', label: 'Right'},
];

/** Return a currency code as stored: trimmed and uppercase. */
function normalizeCode(text) {
    return text.trim().toUpperCase();
}

function sourceLabel(id) {
    const source = SOURCES.find(s => s.id === id);
    if (!source)
        throw new Error(`Unknown source '${id}'`);
    return source.label;
}

/**
 * Return a combo row that shows `options` ({id, label}) and keeps the string
 * key `key` of `settings` in sync with the selection, both ways.
 */
function choiceRow(settings, key, title, options) {
    const row = new Adw.ComboRow({
        title,
        model: Gtk.StringList.new(options.map(o => o.label)),
    });
    const select = () => {
        const index = options.findIndex(o => o.id === settings.get_string(key));
        if (index === -1)
            throw new Error(`Setting '${key}' has unknown value '${settings.get_string(key)}'`);
        row.selected = index;
    };
    select();
    row.connect('notify::selected', () => {
        const id = options[row.selected].id;
        if (settings.get_string(key) !== id)
            settings.set_string(key, id);
    });
    const handlerId = settings.connect(`changed::${key}`, select);
    return {row, handlerId};
}

export default class FxRatePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const editor = new PairsEditor(window, settings);
        const handlerIds = [];

        const generalPage = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(generalPage);

        const generalGroup = new Adw.PreferencesGroup();
        generalPage.add(generalGroup);

        const source = choiceRow(settings, 'source', 'Source', SOURCES);
        source.row.subtitle = 'Used by pairs that do not set their own';
        generalGroup.add(source.row);
        handlerIds.push(source.handlerId);

        const intervalRow = new Adw.SpinRow({
            title: 'Refresh Interval',
            subtitle: 'Minutes between refreshes',
            adjustment: new Gtk.Adjustment({lower: 5, upper: 1440, step_increment: 5, page_increment: 30}),
        });
        // Typed text can hold a fraction, which the binding would store
        // truncated. This handler runs before the binding's, so the binding
        // stores the rounded value.
        intervalRow.connect('notify::value', () => {
            const minutes = Math.round(intervalRow.value);
            if (minutes !== intervalRow.value)
                intervalRow.value = minutes;
        });
        settings.bind('refresh-interval', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        generalGroup.add(intervalRow);

        const position = choiceRow(settings, 'panel-position', 'Position in Top Bar', POSITIONS);
        generalGroup.add(position.row);
        handlerIds.push(position.handlerId);

        generalPage.add(editor.group);

        const sourcesPage = new Adw.PreferencesPage({
            title: 'Sources',
            icon_name: 'network-server-symbolic',
        });
        window.add(sourcesPage);
        // The key is written on apply and on close, like the pair text fields,
        // so the extension does not refetch rates on every keystroke.
        const keyRow = new Adw.PasswordEntryRow({
            title: 'API Key (optional)',
            text: settings.get_string('awesomeapi-api-key'),
            show_apply_button: true,
        });
        let savedKey = keyRow.text;
        const saveKey = () => {
            savedKey = keyRow.text.trim();
            if (settings.get_string('awesomeapi-api-key') !== savedKey)
                settings.set_string('awesomeapi-api-key', savedKey);
        };
        keyRow.connect('apply', saveKey);
        for (const {id, label} of SOURCES) {
            const group = new Adw.PreferencesGroup({title: label});
            if (id === 'awesomeapi') {
                group.add(keyRow);
            } else {
                group.description = 'This source has no settings.';
            }
            sourcesPage.add(group);
        }

        /** Show the pair in `pair-to-show`, if any. Returns whether there was one. */
        const showRequestedPair = () => {
            const id = settings.get_string('pair-to-show');
            if (id === '')
                return false;
            settings.set_string('pair-to-show', '');
            editor.show(id);
            return true;
        };
        showRequestedPair();
        // The shell does not raise a settings window that is already open.
        handlerIds.push(settings.connect('changed::pair-to-show', () => {
            if (showRequestedPair())
                window.present();
        }));

        window.connect('close-request', () => {
            if (keyRow.text.trim() !== savedKey)
                saveKey();
            editor.close();
            for (const handlerId of handlerIds)
                settings.disconnect(handlerId);
            return false;
        });
    }
}

/**
 * The "Pairs" group: one row per pair, in order, plus an add button. A row
 * opens the pair's subpage. Rows are rebuilt whenever the `pairs` key changes.
 */
class PairsEditor {
    constructor(window, settings) {
        this._window = window;
        this._settings = settings;
        this._rows = [];
        this._subpage = null;

        this.group = new Adw.PreferencesGroup({
            title: 'Pairs',
            description: 'Drag a pair to change its place in the top bar.',
        });
        this._addRow = new Adw.ButtonRow({
            title: 'Add Pair',
            start_icon_name: 'list-add-symbolic',
        });
        this._addRow.connect('activated', () => this._add());
        this.group.add(this._addRow);

        this._rebuild();
        this._changedId = settings.connect('changed::pairs', () => this._rebuild());
    }

    /** Open the subpage of the pair with `id`, replacing any open subpage. */
    show(id) {
        const find = () => readPairs(this._settings).find(p => p.id === id);
        if (!find()) {
            console.warn(`fxrate: no pair with id '${id}' to show`);
            return;
        }
        // Popping saves the open page's unapplied text, so read the pair after.
        if (this._subpage)
            this._window.pop_subpage();
        const pair = find();
        if (!pair)
            throw new Error(`Pair '${id}' left the settings while its page opened`);
        this._subpage = new PairPage(this._settings, pair);
        this._subpage.page.connect('hidden', page => {
            if (this._subpage?.page === page)
                this._subpage = null;
        });
        this._window.push_subpage(this._subpage.page);
    }

    /** Save unapplied edits and stop listening to settings. */
    close() {
        this._subpage?.save();
        this._settings.disconnect(this._changedId);
    }

    _add() {
        const pair = newPair({base: 'USD', quote: 'EUR'});
        writePairs(this._settings, [...readPairs(this._settings), pair]);
        this.show(pair.id);
    }

    _move(id, targetId) {
        const pairs = readPairs(this._settings);
        const from = pairs.findIndex(p => p.id === id);
        const to = pairs.findIndex(p => p.id === targetId);
        if (from === -1 || to === -1 || from === to)
            return;
        const [pair] = pairs.splice(from, 1);
        pairs.splice(to, 0, pair);
        writePairs(this._settings, pairs);
    }

    _rebuild() {
        for (const row of this._rows)
            this.group.remove(row);
        this._rows = [];

        const pairs = readPairs(this._settings);
        for (const pair of pairs) {
            const row = this._pairRow(pair);
            this.group.remove(this._addRow);
            this.group.add(row);
            this.group.add(this._addRow);
            this._rows.push(row);
        }

        if (this._subpage && !pairs.some(p => p.id === this._subpage.pairId)) {
            this._subpage.discard();
            this._window.pop_subpage();
        }
    }

    _pairRow(pair) {
        const row = new Adw.ActionRow({
            title: `${pair.base} → ${pair.quote}`,
            subtitle: pair.source ? sourceLabel(pair.source) : 'Default source',
            use_markup: false,
            activatable: true,
        });
        row.add_prefix(new Gtk.Image({icon_name: 'list-drag-handle-symbolic'}));
        row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        row.connect('activated', () => this.show(pair.id));

        const dragSource = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
        dragSource.connect('prepare', () => Gdk.ContentProvider.new_for_value(pair.id));
        dragSource.connect('drag-begin', (source, _drag) => {
            source.set_icon(new Gtk.WidgetPaintable({widget: row}), 0, 0);
        });
        row.add_controller(dragSource);

        const dropTarget = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
        dropTarget.connect('drop', (_target, draggedId) => {
            this._move(draggedId, pair.id);
            return true;
        });
        row.add_controller(dropTarget);

        return row;
    }
}

/**
 * Subpage that edits one pair. Text fields are written on apply (Enter or the
 * apply button) and when the page closes, so the extension does not refetch
 * rates on every keystroke. The other fields are written on change.
 */
class PairPage {
    constructor(settings, pair) {
        this._settings = settings;
        this.pairId = pair.id;
        this._discarded = false;
        // Text field values as loaded or last saved. Closing the page writes
        // only fields whose text differs, so it does not overwrite changes
        // made outside this window.
        this._saved = {base: pair.base, quote: pair.quote, template: pair.template};

        const preferences = new Adw.PreferencesPage();

        const currencies = new Adw.PreferencesGroup({
            title: 'Currencies',
            description: 'The rate shows the price of one base unit in the quote currency.',
        });
        preferences.add(currencies);
        this._baseRow = this._codeRow('Base', pair.base, 'base');
        currencies.add(this._baseRow);
        this._quoteRow = this._codeRow('Quote', pair.quote, 'quote');
        currencies.add(this._quoteRow);

        const sourceOptions = [{id: '', label: 'Default (global source)'}, ...SOURCES];
        const sourceIndex = sourceOptions.findIndex(o => o.id === pair.source);
        if (sourceIndex === -1)
            throw new Error(`Pair '${pair.id}' has unknown source '${pair.source}'`);
        const sourceRow = new Adw.ComboRow({
            title: 'Source',
            model: Gtk.StringList.new(sourceOptions.map(o => o.label)),
            selected: sourceIndex,
        });
        sourceRow.connect('notify::selected', () =>
            this._update({source: sourceOptions[sourceRow.selected].id}));
        currencies.add(sourceRow);

        const display = new Adw.PreferencesGroup({
            title: 'Display',
            description: 'Placeholders: {base}, {quote}, {base_symbol}, {quote_symbol}, {value}',
        });
        preferences.add(display);
        this._templateRow = new Adw.EntryRow({
            title: 'Template',
            text: pair.template,
            show_apply_button: true,
        });
        this._templateRow.connect('apply', () => this._saveTemplate());
        display.add(this._templateRow);

        const decimalsRow = new Adw.SpinRow({
            title: 'Decimals',
            adjustment: new Gtk.Adjustment({lower: 0, upper: MAX_DECIMALS, step_increment: 1, page_increment: 1}),
            value: pair.decimals,
        });
        decimalsRow.connect('notify::value', () => {
            // Typed text can hold a fraction. Rounding the row sets the value
            // again, and that notification does the write.
            const decimals = Math.round(decimalsRow.value);
            if (decimals !== decimalsRow.value)
                decimalsRow.value = decimals;
            else
                this._update({decimals});
        });
        display.add(decimalsRow);

        const deleteGroup = new Adw.PreferencesGroup();
        preferences.add(deleteGroup);
        const deleteRow = new Adw.ButtonRow({
            title: 'Delete Pair',
            start_icon_name: 'user-trash-symbolic',
        });
        deleteRow.add_css_class('destructive-action');
        // PairsEditor closes this page when the pair leaves the settings.
        deleteRow.connect('activated', () => {
            const pairs = readPairs(this._settings).filter(p => p.id !== this.pairId);
            writePairs(this._settings, pairs);
        });
        deleteGroup.add(deleteRow);

        const toolbar = new Adw.ToolbarView({content: preferences});
        toolbar.add_top_bar(new Adw.HeaderBar());
        this.page = new Adw.NavigationPage({
            title: `${pair.base} → ${pair.quote}`,
            child: toolbar,
        });
        this.page.connect('hiding', () => this.save());
    }

    /** Write any text the user typed but did not apply. */
    save() {
        if (this._discarded)
            return;
        if (normalizeCode(this._baseRow.text) !== this._saved.base)
            this._toastIfNotSaved(this._baseRow, this._saveCode(this._baseRow, 'base'));
        if (normalizeCode(this._quoteRow.text) !== this._saved.quote)
            this._toastIfNotSaved(this._quoteRow, this._saveCode(this._quoteRow, 'quote'));
        if (this._templateRow.text !== this._saved.template)
            this._toastIfNotSaved(this._templateRow, this._saveTemplate());
    }

    _toastIfNotSaved(row, saved) {
        if (saved)
            return;
        this.page.get_root()?.add_toast(new Adw.Toast({
            title: `${row.title} was empty and was not saved`,
        }));
    }

    /** Stop writing: the pair no longer exists. */
    discard() {
        this._discarded = true;
    }

    _codeRow(title, code, field) {
        const row = new Adw.EntryRow({title, text: code, show_apply_button: true});
        row.connect('apply', () => this._saveCode(row, field));
        return row;
    }

    /** Write the code in `row`. Returns false, and writes nothing, if it is empty. */
    _saveCode(row, field) {
        const code = normalizeCode(row.text);
        if (code === '') {
            row.add_css_class('error');
            return false;
        }
        row.remove_css_class('error');
        if (row.text !== code) {
            row.text = code;
            // Adw.EntryRow treats any text change, ours included, as an
            // unapplied edit. Toggling the button clears that state.
            row.show_apply_button = false;
            row.show_apply_button = true;
        }
        this._update({[field]: code});
        this._saved[field] = code;
        return true;
    }

    /**
     * Write the template. Returns false, and writes nothing, if it is blank:
     * a blank template hides the top bar item, and clicking that item is how
     * the user opens this window.
     */
    _saveTemplate() {
        const template = this._templateRow.text;
        if (template.trim() === '') {
            this._templateRow.add_css_class('error');
            return false;
        }
        this._templateRow.remove_css_class('error');
        this._update({template});
        this._saved.template = template;
        return true;
    }

    /** Merge `changes` into the stored pair. Writes only when a field differs. */
    _update(changes) {
        if (this._discarded)
            return;
        const pairs = readPairs(this._settings);
        const pair = pairs.find(p => p.id === this.pairId);
        if (!pair)
            throw new Error(`Pair '${this.pairId}' is not in settings`);
        if (Object.entries(changes).every(([field, value]) => pair[field] === value))
            return;
        Object.assign(pair, changes);
        writePairs(this._settings, pairs);
        this.page.title = `${pair.base} → ${pair.quote}`;
    }
}
