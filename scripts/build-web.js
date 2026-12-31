// Sestaví složku dist/ pro Cloudflare Pages.
// Publikuje se jen to, co je tady vyjmenované; zdrojový kód serveru a databáze zůstávají mimo web.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const output = path.join(root, 'dist');
const pages = ['index.html', 'zapas.html', 'privacy-policy.html', 'terms-of-service.html'];
// JS a CSS jdou do složky podle obsahu: po nasazení si prohlížeč nemůže smíchat nové HTML se starými soubory z cache.
const versioned = ['css', 'js'];

const listFiles = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? listFiles(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`])
    .sort();

// Skript sestavení je součástí otisku: jeho úpravou dostanou všechny soubory novou adresu.
const hash = crypto.createHash('sha256').update(fs.readFileSync(__filename));
for (const file of versioned.flatMap(listFiles)) hash.update(file).update(fs.readFileSync(path.join(root, file)));
const base = `/v/${hash.digest('hex').slice(0, 10)}`;

// Všechny moduly se stáhnou najednou, ne postupně podle importů.
const preloads = listFiles('js')
    .map(file => `    <link rel="modulepreload" href="${base}/${file}">`)
    .join('\n');

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output);
fs.cpSync(path.join(root, 'assets'), path.join(output, 'assets'), { recursive: true });
for (const directory of versioned) {
    fs.cpSync(path.join(root, directory), path.join(output, base, directory), { recursive: true });
}
for (const page of pages) {
    let html = fs.readFileSync(path.join(root, page), 'utf8')
        .replace(/(href|src)="\/(css|js)\//g, `$1="${base}/$2/`);
    if (page === 'index.html') html = html.replace('</head>', () => `${preloads}\n</head>`);
    fs.writeFileSync(path.join(output, page), html);
}
// Chybějící soubor pod /v/ (např. během nasazování) musí skončit chybou 404. Jinak by Cloudflare místo něj poslal
// index.html a ten by si pod adresou skriptu uložil na rok do cache.
fs.writeFileSync(path.join(output, 'v', '404.html'), '<!DOCTYPE html><title>404</title>Soubor nenalezen.\n');
fs.writeFileSync(path.join(output, '_headers'), '/v/*\n  Cache-Control: public, max-age=31536000, immutable\n');
console.log(`Web sestaven do ${output} (verze ${base})`);
