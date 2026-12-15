'use strict';
// Run with sharp 0.34.5 available. The Helper ships only the compiled atlas.
// RhosGFX, CC0 https://github.com/lichess-org/lila/blob/4f6400fdb0fb67ab2373ac84a9d6b7760afce815/COPYING.md
const path = require('node:path');
const sharp = require('sharp');
const { Canvas } = require('../lib/tga');
const base = 'https://raw.githubusercontent.com/lichess-org/lila/4f6400fdb0fb67ab2373ac84a9d6b7760afce815/public/piece/rhosgfx';

async function build() {
	const atlas = new Canvas(512, 128);
	for (const [row, side] of ['w', 'b'].entries()) {
		for (const [col, piece] of [...'PNBRQK'].entries()) {
			const response = await fetch(`${base}/${side}${piece}.svg`);
			if (!response.ok) throw new Error(`${response.url} returned ${response.status}`);
			const pixels = await sharp(Buffer.from(await response.arrayBuffer()), { density: 288 })
				.resize(64, 64).ensureAlpha().raw().toBuffer();
			for (let y = 0; y < 64; y++) {
				const start = ((row * 64 + y) * atlas.width + col * 64) * 4;
				for (let i = 0; i < 256; i++) atlas.px[start + i] = pixels[y * 256 + i] / 255;
			}
		}
	}
	atlas.write(path.resolve(__dirname, '../../addon/BrotherstarChess/Pieces.tga'));
}

build().catch(error => { console.error(error); process.exitCode = 1; });
