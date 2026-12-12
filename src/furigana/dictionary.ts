/**
 * The bundled furigana dictionary (v0.14.9, D22): Lindera's build of IPADIC, served as static
 * gzip files from the app's own origin under a versioned path. The version names both the
 * dictionary build and the cache that holds it, so a release that keeps the dictionary keeps
 * the device's download and a new dictionary replaces it. `scripts/furigana-dictionary.mjs`
 * generates the files from the pinned release archive and checks them against the manifest.
 */
export const dictionary = {
  id: 'ipadic-7.1.0',
  /** Files in the order `loadDictionaryFromBytes` takes them, each stored as `<name>.gz`. */
  files: [
    'metadata.json',
    'dict.trie',
    'dict.valsidx',
    'dict.vals',
    'dict.wordsidx',
    'dict.words',
    'matrix.mtx',
    'char_def.bin',
    'unk.bin',
  ],
} as const;

/** The Cache Storage name that keeps the dictionary and the analyzer between releases. */
export const furiganaCache = 'kotoba-furigana';
