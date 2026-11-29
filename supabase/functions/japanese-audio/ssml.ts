export const escapeXml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
export const voices = ['ja-JP-NanamiNeural', 'ja-JP-KeitaNeural'];
export function speechRequest(input: unknown) {
  const body = input as { text?: unknown; voice?: unknown } | null;
  if (
    !body ||
    typeof body.text !== 'string' ||
    !body.text.trim() ||
    body.text.length > 500 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body.text) ||
    typeof body.voice !== 'string' ||
    !voices.includes(body.voice)
  )
    throw new Error('Invalid speech request');
  return {
    characters: body.text.length,
    ssml: `<speak version="1.0" xml:lang="ja-JP"><voice name="${body.voice}">${escapeXml(body.text)}</voice></speak>`,
  };
}
