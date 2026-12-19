import { FS } from "./layout";
/** The faces the canvas draws with: the word (Instrument Serif Italic) and the status (Geist Mono 500) */
const FACES = [`italic 400 ${FS}px "Instrument Serif"`, '500 16px "Geist Mono"'];
const WAIT_AT_MOST = 2000; // ms: a slow or blocked font doesn't hold the piece back for longer
/** Resolves once the faces are in, or after 2 s, or at once if they fail to load */
export function fontsIn(): Promise<void> {
  return Promise.race([
    Promise.all(FACES.map((face) => document.fonts.load(face))),
    new Promise((done) => setTimeout(done, WAIT_AT_MOST)),
  ]).then(
    () => undefined,
    () => undefined,
  );
}
