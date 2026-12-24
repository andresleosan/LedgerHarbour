/**
 * Width and height as the header of a JPEG or PNG declares them; null for anything else, which is never decoded.
 * Only this is read of a picture outside the process of its own. No imports: that process loads this file too.
 */
export function declaredSize(bytes: Uint8Array): { width: number; height: number } | null {
  const at = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (at.length > 24 && at.readUInt32BE(0) === 0x89504e47) return some(at.readUInt32BE(16), at.readUInt32BE(20));
  if (at.length < 4 || at[0] !== 0xff || at[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < at.length; ) {
    if (at[i] !== 0xff) return null;
    const marker = at[i + 1];
    if (marker === 0xff) i++;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) i += 2;
    // Start of frame: every kind but the tables that share the range (DHT, JPG, DAC).
    else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return some(at.readUInt16BE(i + 7), at.readUInt16BE(i + 5));
    else if (marker === 0xda || marker === 0xd9) return null;
    else i += 2 + at.readUInt16BE(i + 2);
  }
  return null;
}
const some = (width: number, height: number) => (width && height ? { width, height } : null);
