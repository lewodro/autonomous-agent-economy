/// <reference lib="esnext.disposable" />
/**
 * Calls `tick(dt)` at a fixed interval. For games that don't call `tick(dt)` from their own loop.
 * It starts on construction and never keeps a Node process alive. Time is scaled by `timeScale`.
 * `using ticker = new Ticker(director)` stops it at the end of the scope.
 */
export class Ticker {
    constructor(director, { interval = 0.05, timeScale = 1 } = {}) {
        this._wall = performance.now();
        this.timeScale = timeScale;
        this._timer = setInterval(() => {
            const wall = performance.now();
            director.tick(((wall - this._wall) / 1000) * this.timeScale);
            this._wall = wall;
        }, interval * 1000);
        this._timer.unref?.();
    }
    get running() {
        return this._timer !== undefined;
    }
    stop() {
        clearInterval(this._timer);
        this._timer = undefined;
    }
    [Symbol.dispose]() {
        this.stop();
    }
}
//# sourceMappingURL=Ticker.js.map