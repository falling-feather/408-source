const path = require("node:path");
const sharp = require("sharp");

const outputDirectory = path.resolve(
  __dirname,
  "..",
  "miniprogram",
  "images",
  "icons",
);

const icons = {
  home: '<path d="M10 27V15.5L20 7l10 8.5V27a2 2 0 0 1-2 2h-5v-8h-6v8h-5a2 2 0 0 1-2-2Z"/>',
  examples: '<path d="M14 8h12v5c0 5-2.7 9-6 9s-6-4-6-9V8Z"/><path d="M14 11H9v2c0 3.3 2 5 5 5M26 11h5v2c0 3.3-2 5-5 5M20 22v5M15 30h10"/>',
  business: '<path d="M6 13h11l2 3h15v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V13Z"/><path d="M6 17h28"/>',
  goods: '<path d="M8 31V20M16 31V12M24 31V16M32 31V7"/><path d="M5 31h30"/>',
  usercenter: '<circle cx="20" cy="14" r="6"/><path d="M8 32c1.2-6.2 5.2-9 12-9s10.8 2.8 12 9"/>',
};

function svg(body, color) {
  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 40 40">
      <g fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        ${body}
      </g>
    </svg>
  `);
}

async function generate() {
  const jobs = [];
  for (const [name, body] of Object.entries(icons)) {
    jobs.push(
      sharp(svg(body, "#718096"))
        .png({ compressionLevel: 9, palette: true })
        .toFile(path.join(outputDirectory, `${name}.png`)),
    );
    jobs.push(
      sharp(svg(body, "#4A83F3"))
        .png({ compressionLevel: 9, palette: true })
        .toFile(path.join(outputDirectory, `${name}-active.png`)),
    );
  }
  await Promise.all(jobs);
}

generate().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
