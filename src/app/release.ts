import pkg from '../../package.json' with { type: 'json' };

/** This build's version. The attribute lets the browser tests load it outside the bundler. */
export const release = pkg.version;
