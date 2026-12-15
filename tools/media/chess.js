'use strict';
// Run with sharp 0.34.5 and chess==2.0.0 (the puzzle importer's Python library).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { encodeTGA } = require('../lib/tga');
const addon = path.resolve(__dirname, '../../addon/BrotherstarChess');

async function build() {
	// Keep the editable diagrams next to the packed texture, with the same
	// eight-column layout and empty trailing columns as the board's UVs.
	const svg = execFileSync('python3', ['-c', `
import chess.svg
print('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 90">')
print('<!-- Chess symbols copyright Colin M.L. Burnett, GPL-2.0-or-later. See LICENSE. -->')
print('<!-- Arranged for Brotherstar with python-chess 2.0.0, https://python-chess.readthedocs.io/en/latest/svg.html -->')
for i, symbol in enumerate("PNBRQKpnbrqk"):
    print(f'<g transform="translate({i % 6 * 45} {i // 6 * 45})">')
    print(chess.svg.piece(chess.Piece.from_symbol(symbol), size=45))
    print('</g>')
print('</svg>')
`]);
	const width = 512, height = 128;
	const rgba = await sharp(svg, { density: 512 }).resize(width, height).ensureAlpha().raw().toBuffer();
	for (let i = 0; i < rgba.length; i += 4) {
		[rgba[i], rgba[i + 2]] = [rgba[i + 2], rgba[i]];
	}
	fs.writeFileSync(path.join(addon, 'Pieces.svg'), svg);
	fs.writeFileSync(path.join(addon, 'Pieces.tga'), encodeTGA(width, height, rgba));
}

build().catch(error => { console.error(error); process.exitCode = 1; });
