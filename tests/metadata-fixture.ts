// Pictures that carry what a camera or an editor leaves behind, and a reader that finds it.
import { crc32 } from "node:zlib";

const COMMENT = "private-comment-marker", MAKER = "PhoneMakerMarker";

function segment(marker: number, data: Buffer) {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}

/** A JPEG with a maker, a place (GPS), a small preview of its own inside, and a comment. */
export function jpegWithNotes(jpeg: Uint8Array, preview: Uint8Array) {
  const IFD0 = 8, GPS = IFD0 + 2 + 2 * 12 + 4, IFD1 = GPS + 2 + 2 * 12 + 4, DATA = IFD1 + 2 + 2 * 12 + 4;
  const maker = Buffer.from(`${MAKER}\0`), place = Buffer.alloc(24);
  [13, 1, 45, 1, 30, 1].forEach((value, at) => place.writeUInt32LE(value, at * 4));
  const head = Buffer.alloc(DATA);
  head.write("II*\0", 0, "latin1");
  head.writeUInt32LE(IFD0, 4);
  const directory = (at: number, entries: [tag: number, type: number, count: number, value: number][], next: number) => {
    head.writeUInt16LE(entries.length, at);
    entries.forEach(([tag, type, count, value], index) => {
      const entry = at + 2 + index * 12;
      head.writeUInt16LE(tag, entry);
      head.writeUInt16LE(type, entry + 2);
      head.writeUInt32LE(count, entry + 4);
      head.writeUInt32LE(value, entry + 8);
    });
    head.writeUInt32LE(next, at + 2 + entries.length * 12);
  };
  directory(IFD0, [[0x010f, 2, maker.length, DATA], [0x8825, 4, 1, GPS]], IFD1);
  // GPSLatitudeRef "N" and GPSLatitude.
  directory(GPS, [[1, 2, 2, "N".charCodeAt(0)], [2, 5, 3, DATA + maker.length]], 0);
  directory(IFD1, [[0x0201, 4, 1, DATA + maker.length + place.length], [0x0202, 4, 1, preview.length]], 0);
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), head, maker, place, preview]);
  return new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), segment(0xe1, exif), segment(0xfe, Buffer.from(COMMENT)), jpeg.subarray(2)]));
}

/** A PNG with a line of text in it. */
export function pngWithText(png: Uint8Array) {
  const body = Buffer.from(`tEXtComment\0${COMMENT}`), length = Buffer.alloc(4), check = Buffer.alloc(4);
  length.writeUInt32BE(body.length - 4);
  check.writeUInt32BE(crc32(body));
  // After the 8 bytes of the signature and the 25 of the header chunk.
  return new Uint8Array(Buffer.concat([png.subarray(0, 33), length, body, check, png.subarray(33)]));
}

/** What a stored JPEG still carries beyond the picture. Empty for a clean one. */
export function notesIn(bytes: Uint8Array) {
  const found: string[] = [], text = Buffer.from(bytes).toString("latin1");
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return ["not a JPEG"];
  for (let at = 2; at + 4 <= bytes.length && bytes[at + 1] !== 0xda; at += 2 + (bytes[at + 2] << 8 | bytes[at + 3])) {
    const marker = bytes[at + 1];
    // JFIF, the tables, the frame and the restart interval are the picture itself.
    if (![0xe0, 0xdb, 0xc0, 0xc1, 0xc2, 0xc4, 0xdd].includes(marker)) found.push(`segment ${marker.toString(16)}`);
  }
  for (const word of [COMMENT, MAKER, "Exif", "tEXt"]) if (text.includes(word)) found.push(word);
  if (text.split("\xff\xd8\xff").length > 2) found.push("a second picture inside");
  return found;
}
