'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { decodeTGA } = require('../tools/lib/tga');
const { runAddon } = require('./helpers/lua');

test('the shipped texture has twelve distinct pieces in the two board rows', () => {
	const root = process.env.POLESTAR_ADDON_DIR || path.join(__dirname, '../addon');
	const { width, height, rgba } = decodeTGA(fs.readFileSync(path.join(root, 'BrotherstarChess/Pieces.tga')));
	assert.deepEqual([width, height], [512, 128]);
	const pieces = new Set();
	for (const row of [0, 1]) {
		for (let col = 0; col < 6; col++) {
			const pixels = [];
			for (let y = 0; y < 64; y++) {
				const start = ((row * 64 + y) * width + col * 64) * 4;
				pixels.push(rgba.subarray(start, start + 256));
			}
			const piece = Buffer.concat(pixels);
			assert(piece.some((byte, i) => i % 4 === 3 && byte === 255));
			for (let i = 0; i < piece.length; i += 4) {
				assert(piece[i] === piece[i + 1] && piece[i] === piece[i + 2], 'black and white pieces');
			}
			pieces.add(piece.toString('base64'));
		}
	}
	assert.equal(pieces.size, 12);
});

function run(script) {
	return runAddon({
		stubs: ['stub_world.lua', 'stub_maps.lua', 'stub_ui.lua', 'stub_gamepad.lua'],
		before: 'stub.maps.useWorld(); stub.maps.place(0, 800); stub.world.faction = "Alliance"',
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Nav/Nav.xml', 'Maps/Maps.xml', 'UI/UI.xml'] }],
		login: true,
		script: `
			local A, M, m = Polestar.Arcade, Polestar.Maps, stub.maps
			stub.addons[#stub.addons + 1] = { name = "BrotherstarChess", reason = "DEMAND_LOADED" }
			local function flight()
				Polestar.Nav.RegisterTravelData(m.travel, true)
				Polestar.CharState().flags.taxi = { [1] = true, [2] = true, [3] = true }
				M.CharTable("flightTimes")["1>3"] = 300
				m.openTaxi(1, { 3, 2 })
				TakeTaxiNode(2)
				m.board()
				stub.advance(1)
			end
			local function frame() return stub.frame("BrotherstarChessFrame") end
			local function cell(key)
				for _, b in ipairs(frame().Cells) do if b.key == key then return b end end
			end
			${script}`,
	}).emitted;
}

test('the flight card opens chess without loading Arcade and landing interrupts the opening move safely', () => {
	const results = run(`
		flight()
		local c = stub.frame("PolestarArcadeOffer")
		emit(A.Available("chess") and c and c.Ask.Games.chess:IsShown() or false)
		emit(C_AddOns.IsAddOnLoaded("BrotherstarChess"))
		c.Ask.Games.chess:Click()
		emit({ A.Active(), Polestar.Get("arcade.game"), C_AddOns.IsAddOnLoaded("Polestar_Arcade") })
		stub.advance(.44)
		M.GetFlight = function() return true, 9 end
		A.Tick()
		emit(A.IsOpen())
		m.land()
		M.GetFlight = function() return false end
		A.Landed()
		stub.advance(1)
		Polestar.RunCommand("chess")
		stub.advance(.6)
		emit({ A.Active(), frame().Turn:GetText() })
	`);
	assert.deepEqual(results, [true, false, ['chess', 'chess', false], false, ['chess', 'Black to move']]);
});

test('a clean solve advances faster only once and neither rating is visible', () => {
	const results = run(`
		Polestar.RunCommand("chess")
		local f, db = frame(), BrotherstarChessAccount
		stub.advance(.6)
		emit({ db.rating, db.index, rawget(f, "PlayerRating") == nil, rawget(f, "Rating") == nil })
		cell("e5"):Click()
		cell("d3"):Click()
		emit({ db.rating, f.Score:GetText(), f.Status:GetText() })
		f.Restart:Click()
		stub.advance(.6)
		cell("e5"):Click()
		cell("d3"):Click()
		f.Next:Click()
		stub.advance(.6)
		emit({ db.rating, db.index, f.Score:GetText() })
		f.Skip:Click()
		emit({ db.rating, db.index })
	`);
	assert.deepEqual(results, [
		[1200, '07Qdz', true, true], [1300, '1 of 1088 solved', ''],
		[1300, '05M2H', '1 of 1088 solved'], [1300, '05Qvq'],
	]);
});

test('clean gains taper as puzzles get harder and never lower a high legacy rating', () => {
	const results = run(`
		for _, rating in ipairs({ 1600, 2000, 2500 }) do
			BrotherstarChessAccount = { index = "07Qdz", rating = rating }
			A.Open("chess")
			stub.advance(.6)
			cell("e5"):Click()
			cell("d3"):Click()
			emit(BrotherstarChessAccount.rating)
			A.PutAway()
		end
	`);
	assert.deepEqual(results, [1650, 2025, 2500]);
});

test('the account imports each character once, keeping stronger progress and solved IDs', () => {
	const root = process.env.POLESTAR_ADDON_DIR || path.join(__dirname, '../addon');
	const toc = fs.readFileSync(path.join(root, 'BrotherstarChess/BrotherstarChess.toc'), 'utf8');
	assert.match(toc, /^## SavedVariables: BrotherstarChessAccount$/m);
	assert.match(toc, /^## SavedVariablesPerCharacter: BrotherstarChessDB$/m);
	const results = run(`
		BrotherstarChessDB = { rating = 425, index = "02ZRF", ordered = true, solved = { ["07Wub"] = true } }
		A.Open("chess")
		local db = BrotherstarChessAccount
		emit({ db.rating, db.index, frame().Score:GetText(), BrotherstarChessDB == nil })
		A.PutAway()
		BrotherstarChessDB = { rating = 1850, solved = { [1] = true } }
		A.Open("chess")
		emit({ db.rating, db.index ~= "07Qdz", frame().Score:GetText(), BrotherstarChessDB == nil })
		A.PutAway()
		local index = db.index
		BrotherstarChessDB = { rating = 400 }
		A.Open("chess")
		emit({ db.rating, db.index == index, db.solved[1], db.solved["07Wub"] })
		A.PutAway()
		db.rating = 1150
		A.Open("chess")
		emit(db.rating)
	`);
	assert.deepEqual(results, [[1200, '07Qdz', '1 of 1088 solved', true],
		[1850, true, '2 of 1088 solved', true], [1850, true, true, true], 1150]);
});

test('moves and captures sound once on landing, never on selection, errors or restoring a position', () => {
	const root = process.env.POLESTAR_ADDON_DIR || path.join(__dirname, '../addon');
	for (const file of ['Move.ogg', 'Capture.ogg']) {
		assert.equal(fs.readFileSync(path.join(root, 'BrotherstarChess', file)).toString('ascii', 0, 4), 'OggS');
	}
	const results = run(`
		A.Open("chess")
		stub.sounds = {}
		stub.advance(.45)
		emit(#stub.sounds)
		stub.advance(.15)
		cell("e5"):Click()
		cell("g4"):Click()
		emit(#stub.sounds)
		cell("d3"):Click()
		A.PutAway()
		A.Open("chess")
		stub.advance(.6)
		emit(stub.sounds)
	`);
	const dir = 'Interface\\AddOns\\BrotherstarChess\\';
	assert.deepEqual(results, [0, 1, [dir + 'Capture.ogg', dir + 'Move.ogg']]);
});

test('wrong guesses cost 12.5 only on completion, across restarts, skips, hints and reopens', () => {
	const results = run(`
		BrotherstarChessAccount = { rating = 400, index = "07Wub", ordered = true }
		Polestar.RunCommand("chess")
		local f, db = frame(), BrotherstarChessAccount
		stub.advance(.6)
		cell("e1"):Click()
		emit({ cell("e7").Target:IsShown(), cell("b8").Target:IsShown() })
		cell("e7"):Click()
		cell("e6"):Click()
		emit({ f.Status:GetText(), db.rating, cell("e1").Piece:IsShown() })
		f.Restart:Click()
		stub.advance(.6)
		f.Skip:Click()
		stub.advance(.6)
		emit({ db.rating, f.Cells[1].key, f.Turn:GetText() })
		A.PutAway()
		db.index = "07Wub"
		Polestar.RunCommand("chess")
		stub.advance(.6)
		f.Hint:Click()
		emit(f.Status:GetText())
		f.Hint:Click()
		emit(f.Status:GetText())
		cell("e8"):Click()
		emit({ db.rating, f.Status:GetText(), f.Turn:GetText() })
		f.Next:Click()
		emit({ db.rating, db.index })
	`);
	assert.deepEqual(results, [
		[true, false], ['Try another move.', 400, true], [400, 'h1', 'Black to move'],
		'Move the highlighted piece.', 'Move from e1 to e8.',
		[387.5, '', 'Checkmate!'], [387.5, '02ZRF'],
	]);
});

test('the opening pauses, slides over the captured piece, then lets the player move', () => {
	const results = run(`
		BrotherstarChessAccount = { rating = 400, index = "07Wub", ordered = true }
		Polestar.RunCommand("chess")
		local f = frame()
		stub.advance(.30)
		emit({ f.Turn:GetText(), cell("f6").Piece:IsShown(), f.Motion:IsShown(), f.Hint:IsShown() })
		cell("e1"):Click()
		cell("e8"):Click()
		stub.advance(.15)
		local _, _, _, x, y = f.Motion:GetPoint()
		emit({ f.Motion:IsShown(), cell("f6").Piece:IsShown(), cell("e8").Piece:IsShown(),
			math.floor(x + .5), math.floor(y + .5) })
		stub.advance(.15)
		emit({ f.Turn:GetText(), f.Motion:IsShown(), cell("f6").Piece:IsShown(), BrotherstarChessAccount.ply })
	`);
	assert.deepEqual(results, [['Black to move', true, false, false], [true, false, true, 228, -88],
		['White to move', false, false, 0]]);
});

test('castling moves both pieces and a pawn promotes when the slide ends', () => {
	const results = run(`
		BrotherstarChessAccount = { index = "05WPb", ordered = true }
		Polestar.RunCommand("chess")
		local f = frame()
		stub.advance(.45)
		emit({ f.Motion:IsShown(), f.Rook:IsShown(), cell("h1").Piece:IsShown() })
		stub.advance(.15)
		emit({ f.Rook:IsShown(), cell("g1").Piece:IsShown(), cell("f1").Piece:IsShown() })
		A.PutAway()
		BrotherstarChessAccount.index = "00b3n"
		Polestar.RunCommand("chess")
		stub.advance(.45)
		emit(f.Motion.texCoord[1])
		stub.advance(.15)
		emit(cell("b8").Piece.texCoord[1])
	`);
	assert.deepEqual(results, [[true, true, false], [false, true, true], 0, 0.5]);
});

test('a forced reply resumes after combat and gives no mate clue on either turn', () => {
	const results = run(`
		BrotherstarChessAccount = { index = 5, ordered = true }
		Polestar.RunCommand("chess")
		local f = frame()
		stub.advance(.6)
		emit({ f.Status:GetText() })
		cell("a6"):Click()
		cell("c8"):Click()
		stub.advance(.45)
		emit({ BrotherstarChessAccount.ply, f.Motion:IsShown(), f.Hint:IsShown() })
		stub.inCombat = true
		stub.fire("PLAYER_REGEN_DISABLED")
		stub.advance(1)
		emit({ A.IsOpen(), A.Open("chess"), BrotherstarChessAccount.ply })
		stub.inCombat = false
		Polestar.RunCommand("chess")
		stub.advance(.6)
		emit({ BrotherstarChessAccount.ply, f.Status:GetText(), cell("d8").Piece:IsShown(), cell("d3").Piece:IsShown() })
		cell("c8"):Click()
		cell("d8"):Click()
		emit({ f.Turn:GetText(), f.Score:GetText() })
	`);
	const prompt = 'Click a piece, then click the square it should move to.';
	assert.deepEqual(results, [[prompt], [1, true, false], [false, false, 1],
		[2, prompt, true, false], ['Checkmate!', '1 of 1088 solved']]);
});

test('a saved Lichess position survives migration and a miss on the second turn still counts', () => {
	const results = run(`
		BrotherstarChessDB = { index = "006HV", ordered = true, ply = 2, solved = { ["000rZ"] = true, [1] = true } }
		Polestar.RunCommand("chess")
		local f = frame()
		f.Hint:Click()
		f.Hint:Click()
		emit({ f.Status:GetText(), f.Score:GetText() })
		cell("c1"):Click()
		cell("a1"):Click()
		emit({ BrotherstarChessAccount.rating, f.Score:GetText() })
		f.Next:Click()
		emit(BrotherstarChessAccount.index)
	`);
	assert.deepEqual(results, [['Move from d1 to a1.', '2 of 1088 solved'],
		[1187.5, '3 of 1088 solved'], '078uD']);
});

test('all puzzles are playable through the board, then replays start near the current difficulty', () => {
	const [result] = run(`
		Polestar.RunCommand("chess")
		local f = frame()
		local seen, rated = {}, 0
		for n = 1, 1088 do
			local id = BrotherstarChessAccount.index
			assert(not seen[id])
			seen[id] = true
			if type(id) == "string" then rated = rated + 1 end
			for step = 1, 2 do
				local update = f.Overlay:GetScript("OnUpdate")
				update(f.Overlay, .45)
				assert(f.Motion:IsShown())
				update(f.Overlay, .15)
				f.Hint:Click()
				f.Hint:Click()
				local to = f.Status:GetText():match("to (%l%d)%.")
				for _, b in ipairs(f.Cells) do
					if b.key == to then
						assert(b.Target:IsShown())
						b:Click()
						break
					end
				end
				if f.Next:IsShown() then break end
			end
			assert(BrotherstarChessAccount.solved[id])
			f.Next:Click()
		end
		emit({ f.Score:GetText(), rated, BrotherstarChessAccount.index })
	`);
	assert.deepEqual(result, ['1088 of 1088 solved', 1024, '04LMD']);
});

test('flight settings list installed games and switching puts the previous game away', () => {
	const results = run(`
		stub.addons[#stub.addons + 1] = { name = "Polestar_Arcade", reason = "DEMAND_LOADED" }
		Polestar.UI.LoadOptions()
		local O = Polestar.UI.Options
		for _, group in ipairs(O.Search("chess")) do
			for _, c in ipairs(group.controls) do
				if rawget(c, "key") == "arcade.game" then
					local values = {}
					for _, ch in ipairs(O.Kit.choicesOf(c)) do values[#values + 1] = ch.value end
					emit(values)
				end
			end
		end
		flight()
		stub.frame("PolestarArcadeOffer").Ask.Games.chess:Click()
		emit({ A.MenuGame().id, A.Active(), C_AddOns.IsAddOnLoaded("Polestar_Arcade") })
		A.Open("tetris")
		emit({ A.Active(), frame():IsShown() })
		A.Open("chess")
		emit({ A.Active(), A.IsOpen("tetris") })
	`);
	assert.deepEqual(results, [['freedoom', 'skyjewels', 'tetris', 'chess', 'none'],
		['chess', 'chess', false], ['tetris', false], ['chess', false]]);
});

test('standalone Freedoom does not block chess, and a gamepad or disabled addon hides it', () => {
	const results = run(`
		local addon = stub.addons[#stub.addons]
		stub.addons[#stub.addons + 1] = { name = "FreedoomArcade", loaded = true }
		emit({ A.Available("chess"), A.Available("tetris") })
		Polestar.GamepadUI = function() return true end
		emit(A.Available("chess"))
		Polestar.GamepadUI = function() return false end
		addon.reason = "DISABLED"
		emit({ A.Available("chess"), A.Open("chess"), C_AddOns.IsAddOnLoaded("BrotherstarChess") })
	`);
	assert.deepEqual(results, [[true, false], false, [false, false, false]]);
});

test('loading a saved game reconstructs the position and a fight during a flight closes it once', () => {
	const results = run(`
		BrotherstarChessDB = { index = 5, ply = 2, solved = { true } }
		flight()
		A.Play("chess")
		local f = frame()
		emit({ f.Turn:GetText(), f.Score:GetText(), f.Cells[17].Piece:IsShown(), f.Cells[4].Piece:IsShown() })
		stub.inCombat = true
		stub.fire("PLAYER_REGEN_DISABLED")
		local count = 0
		for _, msg in ipairs(stub.messages) do
			if msg:find("/polestar chess", 1, true) then count = count + 1 end
		end
		emit({ A.IsOpen(), count })
	`);
	assert.deepEqual(results, [['White to move', '1 of 1088 solved', false, true], [false, 1]]);
});
