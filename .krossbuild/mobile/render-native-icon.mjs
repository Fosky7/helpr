import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const app = path.resolve('mobile');
const plan = JSON.parse(fs.readFileSync(path.join(app, 'assets/icon-plan.json'), 'utf8'));
const require = createRequire(path.join(app, 'package.json'));
const { Resvg } = require('@resvg/resvg-js');
const source = fs.readFileSync(path.join(app, plan.source));
const isSvg = path.extname(plan.source).toLowerCase() === '.svg';
// Brand artwork must be self-contained: never read remote/private resources.
if (isSvg && /<!DOCTYPE|<!ENTITY|(?:href|xlink:href)\s*=\s*['"](?!#|data:image\/)|url\(\s*['"]?(?!#)/i.test(source.toString())) throw new Error('The phone icon SVG must be self-contained, without external images or fonts.');
const options = { fitTo: { mode: 'width', value: 1024 }, font: { loadSystemFonts: true } };
const square = (data, inset, background = '') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1024" height="1024" viewBox="0 0 1024 1024">${background ? `<rect width="1024" height="1024" fill="${background}"/>` : ''}<image x="${inset}" y="${inset}" width="${1024 - inset * 2}" height="${1024 - inset * 2}" preserveAspectRatio="xMidYMid meet" xlink:href="data:image/png;base64,${data.toString('base64')}"/></svg>`;
const png = isSvg ? new Resvg(source, options).render().asPng() : source;
if (plan.output) fs.writeFileSync(path.join(app, plan.output), new Resvg(square(png, 0, plan.background), options).render().asPng());
// Keep the complete emblem inside Android's central safe zone, for all masks.
if (plan.adaptive) fs.writeFileSync(path.join(app, plan.adaptive), new Resvg(square(png, 184), options).render().asPng());
console.log('Branded launcher icons ready (1024px; Android safe area preserved).');