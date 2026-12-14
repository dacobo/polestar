'use strict';
// node tools/media/chess.js — one 64px cell per piece, in PNBRQK order.
const path = require('node:path');
const { Canvas, sdf } = require('../lib/tga');
const { box, circle, polygon, segment, union, offset } = sdf;

const atlas = new Canvas(512, 128);
const ink = [0.075, 0.11, 0.18];
const ivory = [1, 0.97, 0.85];

function draw(column, black) {
	const c = new Canvas(64, 64);
	const detail = black ? ivory : ink;
	const fill = (x, y) => {
		const t = Math.max(0, (x + y - 43) / 70);
		return black ? [0.21 - t * 0.16, 0.27 - t * 0.2, 0.38 - t * 0.25] : [1 - t * 0.08, 0.99 - t * 0.16, 0.91 - t * 0.25];
	};
	const body = (shape) => {
		c.fill(offset(shape, 2.8), ink);
		c.fill(shape, fill);
	};
	const line = (x1, y1, x2, y2) => c.fill(segment(x1, y1, x2, y2, 1.35), detail);
	const stem = polygon([[24, 26], [40, 26], [42, 41], [49, 50], [15, 50], [22, 41]]);
	switch (column) {
		case 0: // Pawn
			body(union(stem, circle(32, 22, 11)));
			line(22, 33, 42, 33);
			break;
		case 1: // Knight
			body(polygon([[14, 51], [17, 44], [32, 30], [29, 26], [17, 35], [9, 32],
				[10, 26], [20, 14], [21, 6], [28, 11], [36, 7], [36, 12], [45, 17],
				[51, 29], [51, 50]]));
			c.fill(circle(23, 20, 2.4), detail);
			line(39, 21, 44, 31);
			line(44, 31, 44, 41);
			break;
		case 2: // Bishop
			body(union(stem, circle(32, 26, 14), polygon([[19, 21], [32, 7], [45, 21]])));
			line(41, 15, 31, 27);
			line(20, 37, 44, 37);
			body(circle(32, 9, 3));
			break;
		case 3: // Rook
			body(polygon([[13, 11], [20, 11], [20, 19], [28, 19], [28, 11], [36, 11],
				[36, 19], [44, 19], [44, 11], [51, 11], [51, 25], [44, 30], [44, 45],
				[50, 50], [14, 50], [20, 45], [20, 30], [13, 25]]));
			line(18, 27, 46, 27);
			break;
		case 4: // Queen
			body(polygon([[16, 49], [9, 18], [22, 29], [21, 13], [29, 26], [32, 9],
				[35, 26], [43, 13], [42, 29], [55, 18], [48, 49]]));
			for (const [x, y] of [[9, 18], [21, 13], [32, 9], [43, 13], [55, 18]]) body(circle(x, y, 3));
			line(15, 37, 49, 37);
			break;
		case 5: // King
			body(union(box(32, 15, 3, 10), box(32, 12, 9, 2.5), circle(32, 27, 9),
				circle(20, 31, 11), circle(44, 31, 11), box(32, 42, 16, 8)));
			line(23, 23, 32, 34);
			line(41, 23, 32, 34);
			line(16, 39, 48, 39);
			break;
	}
	body(box(32, 51, column === 0 ? 17 : 21, 5, 3));
	if (black) line(18, 48, 46, 48);
	for (let y = 0; y < 64; y++) {
		atlas.px.set(c.px.subarray(y * 256, (y + 1) * 256), ((y + black * 64) * 512 + column * 64) * 4);
	}
}

for (let i = 0; i < 6; i++) {
	draw(i, 0);
	draw(i, 1);
}
atlas.write(path.resolve(__dirname, '../../addon/BrotherstarChess/Pieces.tga'));
