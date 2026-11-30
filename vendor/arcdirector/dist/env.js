export function envGet(key) {
    const g = globalThis;
    const value = g.process?.env?.[key];
    return value === undefined || value === '' ? undefined : value;
}
//# sourceMappingURL=env.js.map