import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');
const ICON_PATH = path.join(ROOT_DIR, 'build', 'icon.ico');
const SHORTCUT_PATH = path.join(ROOT_DIR, 'Tarkov Tactical Companion.lnk');

async function main() {
  if (!fs.existsSync(ICON_PATH)) {
    throw new Error(`Missing icon at ${ICON_PATH}. Run "npm run generate-icon" first.`);
  }

  console.log('Packaging standalone Windows .exe with @electron/packager...');
  const appPaths = await packager({
    dir: ROOT_DIR,
    name: 'Tarkov Tactical Companion',
    platform: 'win32',
    arch: 'x64',
    out: RELEASE_DIR,
    overwrite: true,
    asar: {
      unpack: '{**/node_modules/tesseract.js/**,**/node_modules/tesseract.js-core/**,**/node_modules/wasm-feature-detect/**,**/node_modules/bmp-js/**,**/node_modules/zlibjs/**,**/node_modules/is-url/**,**/node_modules/node-fetch/**,**/node_modules/regenerator-runtime/**,**/build/tessdata/**}',
    },
    prune: true,
    icon: ICON_PATH,
    appVersion: '1.0.0',
    buildVersion: '1.0.0',
    win32metadata: {
      CompanyName: 'Tarkov Tactical Companion',
      FileDescription: 'Escape from Tarkov Tactical Companion',
      ProductName: 'Tarkov Tactical Companion',
    },
    ignore: [
      /^\/src($|\/)/,
      /^\/electron($|\/)/,
      /^\/tests($|\/)/,
      /^\/dist-test($|\/)/,
      /^\/scripts($|\/)/,
      /^\/release($|\/)/,
      /^\/tsconfig.*\.json$/,
      /^\/vite\.config\.ts$/,
      /^\/index\.html$/,
      /^\/Tarkov Tactical Companion\.lnk$/,
    ],
  });

  const outDir = appPaths[0];
  const exePath = path.join(outDir, 'Tarkov Tactical Companion.exe');
  if (!fs.existsSync(exePath)) {
    throw new Error(`Expected executable not found at ${exePath}`);
  }

  const stat = fs.statSync(exePath);
  console.log(`Built executable: ${exePath} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)`);

  // Create root Windows shortcut (.lnk) so user can launch or pin to Taskbar directly
  const psScript = [
    '$ws = New-Object -ComObject WScript.Shell',
    `$sc = $ws.CreateShortcut('${SHORTCUT_PATH.replace(/'/g, "''")}')`,
    `$sc.TargetPath = '${exePath.replace(/'/g, "''")}'`,
    `$sc.WorkingDirectory = '${outDir.replace(/'/g, "''")}'`,
    `$sc.IconLocation = '${ICON_PATH.replace(/'/g, "''")},0'`,
    "$sc.Description = 'Tarkov Tactical Companion - Economy, Maps & Quest Helper'",
    '$sc.Save()',
  ].join('; ');

  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], {
    stdio: 'inherit',
  });
  console.log(`Created shortcut: ${SHORTCUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
