/** Every two-device scenario of merge.test.ts once more, exchanged row by row (v0.17.7, D53). */
(globalThis as { KOTOBA_ROWS?: boolean }).KOTOBA_ROWS = true;
await import('./merge.test');
export {};
