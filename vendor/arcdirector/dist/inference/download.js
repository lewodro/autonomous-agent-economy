/** How a download that was canceled ({@link ModelDownload.cancel}) ends: not a failure to show anyone. */
export class DownloadCanceled extends Error {
    constructor() {
        super('the download was canceled');
        this.name = 'DownloadCanceled';
    }
}
/**
 * A model's download and load. It is an Observable (the TC39 shape, so `from(download)` in RxJS takes it): progress
 * as `next`, then `complete` once the model answers, or `error`. A late subscriber gets the last progress at once,
 * then the end if it came. `done` is the same as a promise. {@link cancel} stops it.
 */
export class ModelDownload {
    /** Starts `job`, which reports its progress to `report` and stops when `signal` aborts. */
    constructor(job) {
        this._observers = new Set();
        this._progress = { progress: 0, text: '' };
        this._state = 'pending';
        this._done = null;
        this._settle = null;
        this._abort = new AbortController();
        void job((progress) => this.emit(progress), this._abort.signal).then(() => this.finish('done'), (err) => this.finish('failed', err));
    }
    /**
     * Stops it while it is under way: it ends at once, failed with a {@link DownloadCanceled}, and what was fetched so
     * far is dropped. Every model sharing it stops too. Nothing once it has ended.
     */
    cancel() {
        if (this._state === 'pending') {
            this._abort.abort();
            this.finish('failed', new DownloadCanceled());
        }
    }
    /** Whether it ended by {@link cancel}. */
    get canceled() {
        return this._error instanceof DownloadCanceled;
    }
    get progress() {
        return this._progress;
    }
    get state() {
        return this._state;
    }
    /** Resolves once the model answers; rejects if it never will. */
    get done() {
        if (!this._done) {
            this._done = this._state === 'done' ? Promise.resolve()
                : this._state === 'failed' ? Promise.reject(this._error)
                    : new Promise((resolve, reject) => {
                        this._settle = { resolve, reject };
                    });
        }
        return this._done;
    }
    /** `next` alone, or an observer with any of `next`, `error` and `complete`. */
    subscribe(observer) {
        const own = typeof observer === 'function' ? { next: observer } : observer;
        own.next?.(this._progress);
        if (this._state === 'done') {
            own.complete?.();
        }
        else if (this._state === 'failed') {
            own.error?.(this._error);
        }
        else {
            this._observers.add(own);
        }
        const observers = this._observers;
        return {
            unsubscribe: () => {
                observers.delete(own);
            },
            get closed() {
                return !observers.has(own);
            },
        };
    }
    /** Interop: RxJS and other Observable libraries find it by this key where `Symbol.observable` is absent. */
    ['@@observable']() {
        return this;
    }
    emit(progress) {
        this._progress = progress;
        for (const observer of this._observers) {
            observer.next?.(progress);
        }
    }
    finish(state, err) {
        // A canceled one has ended already; its job ending after is nothing new.
        if (this._state !== 'pending') {
            return;
        }
        this._state = state;
        this._error = err;
        const observers = [...this._observers];
        this._observers.clear();
        for (const observer of observers) {
            if (state === 'done') {
                observer.complete?.();
            }
            else {
                observer.error?.(err);
            }
        }
        if (state === 'done') {
            this._settle?.resolve();
        }
        else {
            this._settle?.reject(err);
        }
    }
}
/** Interop: where `Symbol.observable` exists, it finds the download as `@@observable` does. */
const observableKey = Symbol.observable;
if (observableKey) {
    Object.defineProperty(ModelDownload.prototype, observableKey, {
        value() {
            return this;
        },
    });
}
//# sourceMappingURL=download.js.map