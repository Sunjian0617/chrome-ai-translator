import { execFile } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const iconsDir = join(root, "public/icons");
const source = join(iconsDir, "icon.svg");
const sizes = [16, 32, 48, 128];

const runSips = async (args) => {
  try {
    await exec("sips", args);
  } catch (error) {
    throw new Error(
      `导出图标需要 macOS sips 工具，但执行失败：${error.message}`
    );
  }
};

const tempDir = await mkdtemp(join(tmpdir(), "ai-translator-icons-"));

try {
  const fullSize = join(tempDir, "icon-128.png");
  await runSips(["-s", "format", "png", source, "--out", fullSize]);

  for (const size of sizes) {
    const output = join(iconsDir, `icon-${size}.png`);
    if (size === 128) {
      await cp(fullSize, output);
    } else {
      const resized = join(tempDir, `icon-${size}.png`);
      await cp(fullSize, resized);
      await runSips(["-z", String(size), String(size), resized]);
      await cp(resized, output);
    }
  }
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
