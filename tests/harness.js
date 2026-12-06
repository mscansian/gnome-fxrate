const tests = [];

/** Register a test. `fn` may be async. */
export function test(name, fn) {
    tests.push({name, fn});
}

export function assertEqual(actual, expected, message = '') {
    if (actual !== expected)
        throw new Error(`${message ? `${message}: ` : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** Compare two JSON-serializable values by structure. */
export function assertDeepEqual(actual, expected, message = '') {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e)
        throw new Error(`${message ? `${message}: ` : ''}expected ${e}, got ${a}`);
}

export function assertTrue(value, message = 'expected true') {
    if (!value)
        throw new Error(message);
}

/** Assert that `fn` throws an instance of `errorClass`. */
export function assertThrows(fn, errorClass = Error, message = '') {
    try {
        fn();
    } catch (e) {
        if (!(e instanceof errorClass))
            throw new Error(`${message ? `${message}: ` : ''}expected ${errorClass.name}, got ${e}`);
        return;
    }
    throw new Error(`${message ? `${message}: ` : ''}expected ${errorClass.name}, nothing was thrown`);
}

/** Run every registered test in order and return the number of failures. */
export async function runTests() {
    let failures = 0;
    for (const {name, fn} of tests) {
        try {
            await fn();
            print(`ok   ${name}`);
        } catch (e) {
            failures++;
            print(`FAIL ${name}\n     ${e.message}`);
            if (e.stack)
                print(e.stack.replace(/^/gm, '     '));
        }
    }
    print(`\n${tests.length - failures} passed, ${failures} failed`);
    return failures;
}
