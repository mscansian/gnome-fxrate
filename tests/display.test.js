import {currencySymbol, formatRate, renderLabel} from '../lib/display.js';
import {assertEqual, assertThrows, test} from './harness.js';

function pair(fields = {}) {
    return {
        id: 'x',
        base: 'EUR',
        quote: 'BRL',
        source: '',
        template: '{base} {quote_symbol} {value}',
        decimals: 2,
        ...fields,
    };
}

test('currencySymbol returns narrow symbols for fiat codes', () => {
    assertEqual(currencySymbol('BRL'), 'R$');
    assertEqual(currencySymbol('USD'), '$');
    assertEqual(currencySymbol('EUR'), '€');
    assertEqual(currencySymbol('JPY'), '¥');
});

test('currencySymbol returns the code when there is no symbol', () => {
    assertEqual(currencySymbol('BTC'), 'BTC');
});

test('currencySymbol returns the code when Intl rejects it', () => {
    assertEqual(currencySymbol('USDT'), 'USDT');
});

test('formatRate rounds to the given decimals', () => {
    assertEqual(formatRate(6.2149, 2), '6.21');
    assertEqual(formatRate(6.215, 0), '6');
    assertEqual(formatRate(0.000123456, 6), '0.000123');
    assertEqual(formatRate(5, 2), '5.00');
});

test('formatRate has no thousands separator', () => {
    assertEqual(formatRate(98765.4321, 2), '98765.43');
});

test('formatRate renders a missing rate as dashes', () => {
    assertEqual(formatRate(null, 2), '--');
    assertEqual(formatRate(undefined, 2), '--');
});

test('formatRate rejects a non-finite rate', () => {
    assertThrows(() => formatRate(NaN, 2), TypeError);
    assertThrows(() => formatRate(Infinity, 2), TypeError);
});

test('renderLabel renders the default template', () => {
    assertEqual(renderLabel(pair(), 6.2149), 'EUR R$ 6.21');
});

test('renderLabel fills every placeholder', () => {
    const p = pair({template: '{base}/{quote} {base_symbol}1 = {quote_symbol}{value}', decimals: 3});
    assertEqual(renderLabel(p, 6.2149), 'EUR/BRL €1 = R$6.215');
});

test('renderLabel repeats a placeholder', () => {
    assertEqual(renderLabel(pair({template: '{base}{base}'}), 1), 'EUREUR');
});

test('renderLabel keeps unknown placeholders as written', () => {
    assertEqual(renderLabel(pair({template: '{bse} {value} {}'}), 1), '{bse} 1.00 {}');
});

test('renderLabel shows dashes without a rate', () => {
    assertEqual(renderLabel(pair(), null), 'EUR R$ --');
});

test('renderLabel with a crypto pair', () => {
    const p = pair({base: 'BTC', quote: 'USDT', template: '{base_symbol} {quote_symbol} {value}', decimals: 0});
    assertEqual(renderLabel(p, 98765.4), 'BTC USDT 98765');
});
