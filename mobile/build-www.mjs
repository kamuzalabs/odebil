// Depo kökündeki web dosyalarını www/ içine toplar ve APK'ya özel parçaları ekler.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url), www = new URL('./www/', import.meta.url);
const { version } = JSON.parse(await readFile(new URL('./package.json', import.meta.url)));

await rm(www, { recursive: true, force: true });
await mkdir(new URL('vendor/firebase/', www), { recursive: true });
for (const f of ['index.html', 'gizlilik.html', 'styles.css', 'firebase-config.js', 'js', 'icons', 'fonts']) {
  await cp(new URL(f, root), new URL(f, www), { recursive: true });
}

// Firebase internetten değil uygulamanın içinden yüklenir.
for (const m of ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js']) {
  const src = await readFile(new URL(`node_modules/firebase/${m}`, import.meta.url), 'utf8');
  await writeFile(new URL(`vendor/firebase/${m}`, www),
    src.replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\//g, './').replace(/\/\/# sourceMappingURL=.*$/m, ''));
}

await build({
  entryPoints: [new URL('src/native.js', import.meta.url).pathname],
  outfile: new URL('native.js', www).pathname,
  bundle: true, format: 'iife', minify: true, target: 'chrome111',
});

function replace(html, from, to) {
  if (!html.includes(from)) throw new Error(`index.html içinde bulunamadı: ${from}`);
  return html.replace(from, () => to);
}
let html = await readFile(new URL('index.html', www), 'utf8');
html = replace(html, '  <link rel="manifest" href="manifest.webmanifest">\n', '');
html = replace(html, '<script type="module" src="js/app.js">', '<script src="native.js"></script>\n  <script type="module" src="js/app.js">');
html = replace(html, 'Paylaş → ÖdeBil<', 'Paylaş → ÖdeBil Mobil<');
html = html.replace(/(Sürüm [\d.]+)/, `$1 (Android ${version})`);
await writeFile(new URL('index.html', www), html);
