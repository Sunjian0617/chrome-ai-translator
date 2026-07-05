import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const root = process.cwd();

const read = (path: string): string => readFileSync(join(root, path), "utf8");

const readPngSize = (path: string): { width: number; height: number } => {
  const buffer = readFileSync(join(root, path));
  expect(buffer.subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  );
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20)
  };
};

type DecodedPng = {
  width: number;
  height: number;
  pixels: Buffer;
};

const paethPredictor = (left: number, above: number, upperLeft: number): number => {
  const estimate = left + above - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const aboveDistance = Math.abs(estimate - above);
  const upperLeftDistance = Math.abs(estimate - upperLeft);
  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) {
    return left;
  }
  return aboveDistance <= upperLeftDistance ? above : upperLeft;
};

const decodeRgbaPng = (path: string): DecodedPng => {
  const buffer = readFileSync(join(root, path));
  expect(buffer.subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  );
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  expect(buffer[24]).toBe(8);
  expect(buffer[25]).toBe(6);

  const chunks: Buffer[] = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") {
      chunks.push(buffer.subarray(offset + 8, offset + 8 + length));
    }
    offset += length + 12;
    if (type === "IEND") break;
  }

  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const pixels = Buffer.alloc(width * height * 4);
  let rawOffset = 0;
  let pixelOffset = 0;

  for (let y = 0; y < height; y += 1) {
    const filter = raw[rawOffset];
    rawOffset += 1;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? pixels[pixelOffset - 4] : 0;
      const above = y > 0 ? pixels[pixelOffset - stride] : 0;
      const upperLeft = x >= 4 && y > 0 ? pixels[pixelOffset - stride - 4] : 0;
      let value = raw[rawOffset];
      rawOffset += 1;

      if (filter === 1) value = (value + left) & 0xff;
      else if (filter === 2) value = (value + above) & 0xff;
      else if (filter === 3) value = (value + Math.floor((left + above) / 2)) & 0xff;
      else if (filter === 4) {
        value = (value + paethPredictor(left, above, upperLeft)) & 0xff;
      } else {
        expect(filter).toBe(0);
      }

      pixels[pixelOffset] = value;
      pixelOffset += 1;
    }
  }

  return { width, height, pixels };
};

const getPixel = (
  image: DecodedPng,
  x: number,
  y: number
): [number, number, number, number] => {
  const offset = (y * image.width + x) * 4;
  return [
    image.pixels[offset],
    image.pixels[offset + 1],
    image.pixels[offset + 2],
    image.pixels[offset + 3]
  ];
};

const getVisibleBounds = (
  image: DecodedPng
): { minX: number; minY: number; maxX: number; maxY: number } => {
  let minX = image.width;
  let minY = image.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [, , , alpha] = getPixel(image, x, y);
      if (alpha > 16) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }

  return { minX, minY, maxX, maxY };
};

describe("extension icon assets", () => {
  it("uses the selected single spark mark as the source icon", () => {
    const svg = read("public/icons/icon.svg");

    expect(svg).toContain('aria-label="AI explanation spark icon"');
    expect(svg).toContain('id="primary-spark"');
    expect(svg).toContain('id="accent-spark"');
    expect(svg).not.toContain("AI context translation icon");
  });

  it("exports the required Chrome icon sizes", () => {
    for (const size of [16, 32, 48, 128]) {
      expect(readPngSize(`public/icons/icon-${size}.png`)).toEqual({
        width: size,
        height: size
      });
    }
  });

  it("exports transparent, centered icons without thumbnail padding", () => {
    for (const size of [16, 32, 48, 128]) {
      const image = decodeRgbaPng(`public/icons/icon-${size}.png`);
      const bounds = getVisibleBounds(image);
      const maxInset = Math.ceil(size * 0.1);

      expect(getPixel(image, 0, 0)[3]).toBe(0);
      expect(getPixel(image, size - 1, 0)[3]).toBe(0);
      expect(getPixel(image, 0, size - 1)[3]).toBe(0);
      expect(getPixel(image, size - 1, size - 1)[3]).toBe(0);
      expect(bounds.minX).toBeLessThanOrEqual(maxInset);
      expect(bounds.minY).toBeLessThanOrEqual(maxInset);
      expect(bounds.maxX).toBeGreaterThanOrEqual(size - 1 - maxInset);
      expect(bounds.maxY).toBeGreaterThanOrEqual(size - 1 - maxInset);
    }
  });
});
