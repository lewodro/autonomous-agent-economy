/** Who waits on the browser's channel, oldest first. */
const waiting = [];
let channel;
/**
 * One turn of the event loop, so whatever the last one woke runs first. Unlike `setTimeout(0)`, never clamped (a few
 * milliseconds a call, more on Windows) nor throttled in a background tab: `setImmediate` in Node, a
 * `MessageChannel` message in a browser.
 */
export function nextTurn() {
    return new Promise((resolve) => {
        if (typeof setImmediate === 'function') {
            setImmediate(resolve);
            return;
        }
        if (!channel) {
            channel = new MessageChannel();
            channel.port1.onmessage = () => waiting.shift()?.();
        }
        waiting.push(resolve);
        channel.port2.postMessage(undefined);
    });
}
/** Resolves after `ms` milliseconds. */
export function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
//# sourceMappingURL=turn.js.map