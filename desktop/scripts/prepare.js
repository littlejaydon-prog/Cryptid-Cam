// Copies the website build into desktop/game, with three.js bundled locally instead of loaded from a CDN,
// so the Steam version runs with no internet connection.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..'), out = path.join(__dirname, '..', 'game');
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const cdn = /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/three\.js\/r128\/three\.min\.js"><\/script>/;
if (!cdn.test(html)) throw new Error('three.js script tag not found in index.html');
html = html.replace(cdn, '<script src="vendor/three.min.js"></script>');
fs.writeFileSync(path.join(out, 'index.html'), html);
for (const f of ['config.js', 'net.js']) fs.copyFileSync(path.join(root, f), path.join(out, f));
fs.copyFileSync(path.join(__dirname, '..', 'vendor', 'three.min.js'), path.join(out, 'vendor', 'three.min.js'));
console.log('game prepared in', out);
