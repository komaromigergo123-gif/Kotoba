// The package exports only its glue, so the WebAssembly file is addressed by path.
import wasmUrl from '../../node_modules/lindera-wasm/lindera_wasm_bg.wasm?url';
import { dictionary } from './dictionary';

/** Held while a device downloads the analyzer, so pages and tabs never download it twice. */
export const downloadLock = 'kotoba-furigana-download';

/** The analyzer's WebAssembly and dictionary files, in the order the worker reads them. */
export const analyzerFiles = () => {
  const base = new URL(import.meta.env.BASE_URL, self.location.origin);
  return [
    new URL(wasmUrl, self.location.href).href,
    ...dictionary.files.map((name) => new URL(`furigana/${dictionary.id}/${name}.gz`, base).href),
  ];
};
