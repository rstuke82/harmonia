// Apple Music exports tab-delimited text with literal quotes and often CR-only lines.
export function appleText(bytes: Uint8Array) {
  const encoding =
    bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  const lines = new TextDecoder(encoding, { fatal: true }).decode(bytes).split(/\r\n?|\n/);
  const header = (lines.shift() || '').split('\t').map((s) => s.trim().toLowerCase());
  const [title, artist, album, time] = ['name', 'artist', 'album', 'time'].map((k) => header.indexOf(k));
  if (title < 0 || artist < 0 || album < 0)
    throw new Error('Choose a Music playlist exported as Text with Name, Artist and Album columns.');
  const rows = lines
    .filter((line) => line.trim())
    .map((line) => {
      const cells = line.split('\t');
      const seconds = Number(cells[time]);
      return {
        artist: cells[artist]?.trim() || '',
        title: cells[title]?.trim() || '',
        album: cells[album]?.trim() || '',
        duration: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
      };
    });
  if (!rows.length || rows.length > 10000)
    throw new Error('Choose an export containing 1 to 10,000 tracks. No rows were replaced.');
  return rows;
}
