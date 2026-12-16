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
		emit({ A.Active(), frame().Rating:GetText(), frame().Turn:GetText() })
	`);
	assert.deepEqual(results, [true, false, ['chess', 'chess', false], false, ['chess', 'Lichess rating 400', 'White to move']]);
});

test('a clean solve adds 25 once and selects the nearest unsolved puzzle, then a skip leaves the rating alone', () => {
	const results = run(`
		Polestar.RunCommand("chess")
		local f, db = frame(), BrotherstarChessDB
		stub.advance(.6)
		emit({ f.PlayerRating:GetText(), f.Turn:GetText(), f.Status:GetText() })
		cell("e1"):Click()
		cell("e8"):Click()
		emit({ db.rating, f.Score:GetText(), f.Status:GetText() })
		f.Restart:Click()
		stub.advance(.6)
		cell("e1"):Click()
		cell("e8"):Click()
		f.Next:Click()
		stub.advance(.6)
		emit({ db.rating, f.Rating:GetText(), f.Score:GetText() })
		f.Skip:Click()
		stub.advance(.6)
		emit({ db.rating, f.Rating:GetText() })
	`);
	assert.deepEqual(results, [
		['Your rating 400', 'White to move', 'Click a piece, then click the square it should move to.'],
		[425, '1 of 1088 solved', '+25 points'], [425, 'Lichess rating 424', '1 of 1088 solved'],
		[425, 'Lichess rating 422'],
	]);
});

test('wrong guesses cost 12.5 only on completion, across restarts, skips, hints and reopens', () => {
	const results = run(`
		Polestar.RunCommand("chess")
		local f, db = frame(), BrotherstarChessDB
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
		emit({ db.rating, f.PlayerRating:GetText(), f.Status:GetText(), f.Turn:GetText() })
		f.Next:Click()
		emit({ db.rating, f.Rating:GetText() })
	`);
	assert.deepEqual(results, [
		[true, false], ['Try another move.', 400, true], [400, 'h1', 'Black to move'],
		'Move the highlighted piece.', 'Move from e1 to e8.',
		[387.5, 'Your rating 387.5', '-12.5 points', 'Checkmate!'], [387.5, 'Lichess rating 403'],
	]);
});

test('the opening pauses, slides over the captured piece, then lets the player move', () => {
	const results = run(`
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
		emit({ f.Turn:GetText(), f.Motion:IsShown(), cell("f6").Piece:IsShown(), BrotherstarChessDB.ply })
	`);
	assert.deepEqual(results, [['Black to move', true, false, false], [true, false, true, 228, -88],
		['White to move', false, false, 0]]);
});

test('castling moves both pieces and a pawn promotes when the slide ends', () => {
	const results = run(`
		BrotherstarChessDB = { index = "05WPb", ordered = true }
		Polestar.RunCommand("chess")
		local f = frame()
		stub.advance(.45)
		emit({ f.Motion:IsShown(), f.Rook:IsShown(), cell("h1").Piece:IsShown() })
		stub.advance(.15)
		emit({ f.Rook:IsShown(), cell("g1").Piece:IsShown(), cell("f1").Piece:IsShown() })
		A.PutAway()
		BrotherstarChessDB.index = "00b3n"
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
		BrotherstarChessDB = { index = 5, ordered = true }
		Polestar.RunCommand("chess")
		local f = frame()
		stub.advance(.6)
		emit({ f.Rating:GetText(), f.Status:GetText() })
		cell("a6"):Click()
		cell("c8"):Click()
		stub.advance(.45)
		emit({ BrotherstarChessDB.ply, f.Motion:IsShown(), f.Hint:IsShown() })
		stub.inCombat = true
		stub.fire("PLAYER_REGEN_DISABLED")
		stub.advance(1)
		emit({ A.IsOpen(), A.Open("chess"), BrotherstarChessDB.ply })
		stub.inCombat = false
		Polestar.RunCommand("chess")
		stub.advance(.6)
		emit({ BrotherstarChessDB.ply, f.Status:GetText(), cell("d8").Piece:IsShown(), cell("d3").Piece:IsShown() })
		cell("c8"):Click()
		cell("d8"):Click()
		emit({ f.Turn:GetText(), f.Score:GetText() })
	`);
	const prompt = 'Click a piece, then click the square it should move to.';
	assert.deepEqual(results, [['Unrated', prompt], [1, true, false], [false, false, 1],
		[2, prompt, true, false], ['Checkmate!', '1 of 1088 solved']]);
});

test('a saved Lichess position keeps its difficulty and a miss on the second turn still counts', () => {
	const results = run(`
		BrotherstarChessDB = { index = "006HV", ordered = true, ply = 2, solved = { ["000rZ"] = true, [1] = true } }
		Polestar.RunCommand("chess")
		local f = frame()
		f.Hint:Click()
		f.Hint:Click()
		emit({ f.PlayerRating:GetText(), f.Status:GetText(), f.Score:GetText() })
		cell("c1"):Click()
		cell("a1"):Click()
		emit({ BrotherstarChessDB.rating, f.Score:GetText() })
		f.Next:Click()
		emit(f.Rating:GetText())
	`);
	assert.deepEqual(results, [['Your rating 1132', 'Move from d1 to a1.', '2 of 1088 solved'],
		[1119.5, '3 of 1088 solved'], 'Lichess rating 1119']);
});

test('all puzzles are playable through the board, then the pack wraps to the first', () => {
	const [result] = run(`
		Polestar.RunCommand("chess")
		local f = frame()
		local seen, rated = {}, 0
		for n = 1, 1088 do
			local id = BrotherstarChessDB.index
			assert(not seen[id])
			seen[id] = true
			if type(id) == "string" then
				local nextRating = tonumber(f.Rating:GetText():match("^Lichess rating (%d+)$"))
				assert(nextRating >= 400)
				rated = rated + 1
			else
				assert(f.Rating:GetText() == "Unrated")
			end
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
			assert(BrotherstarChessDB.solved[id])
			f.Next:Click()
		end
		emit({ f.Score:GetText(), rated, BrotherstarChessDB.index })
	`);
	assert.deepEqual(result, ['1088 of 1088 solved', 1024, '07Wub']);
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
