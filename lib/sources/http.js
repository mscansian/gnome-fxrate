import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

/**
 * Send a GET request and return `{status, body}` with the body as text.
 * Throws on network failure, timeout and cancellation. Callers decide what
 * each status means.
 *
 * Redirects are not followed, so headers such as an API key only go to
 * `url`'s host. A 3xx comes back as the status, which no source accepts.
 */
export async function get(session, url, headers, cancellable) {
    const message = Soup.Message.new('GET', url);
    if (message === null)
        throw new Error(`Invalid URL: ${url}`);
    message.add_flags(Soup.MessageFlags.NO_REDIRECT);
    const requestHeaders = message.get_request_headers();
    for (const [name, value] of Object.entries(headers))
        requestHeaders.replace(name, value);
    const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
    // get_status() throws in GJS for codes missing from Soup.Status, such as
    // 429. The status_code property is a plain number.
    return {status: message.status_code, body: new TextDecoder().decode(bytes.toArray())};
}

/** Error for an HTTP answer the source does not expect, such as 429 or 500. */
export function unexpectedStatus(source, status, body) {
    return new Error(`${source}: unexpected HTTP ${status}: ${body.slice(0, 200)}`);
}
