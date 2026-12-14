'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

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
			${script}`,
	}).emitted;
}

test('chess plays on a flight without loading Arcade and resumes after landing', () => {
	const results = run(`
		flight()
		local c = stub.frame("PolestarArcadeOffer")
		emit(A.Available("chess") and c and c.Ask.Games.chess:IsShown() or false)
		emit(C_AddOns.IsAddOnLoaded("BrotherstarChess"))
		if not c then return end
		c.Ask.Games.chess:Click()
		emit({ A.Active(), Polestar.Get("arcade.game"), C_AddOns.IsAddOnLoaded("Polestar_Arcade") })
		frame().Skip:Click()
		M.GetFlight = function() return true, 9 end
		A.Tick()
		emit(A.IsOpen())
		A.Landed()
		Polestar.RunCommand("chess")
		emit({ A.Active(), frame().Number:GetText() })
	`);
	assert.deepEqual(results, [true, false, ['chess', 'chess', false], false, ['chess', 'Puzzle 2 of 64']]);
});

test('the board rejects a wrong move, gives a two-stage hint and flips for Black', () => {
	const results = run(`
		Polestar.RunCommand("chess")
		local f = frame()
		local function cell(key)
			for _, b in ipairs(f.Cells) do if b.key == key then return b end end
		end
		emit({ f.Cells[1].key, f.Turn:GetText(), f.Goal:GetText() })
		cell("g7"):Click()
		emit({ cell("f7").Target:IsShown(), cell("b8").Target:IsShown() })
		cell("f7"):Click()
		emit({ f.Status:GetText(), cell("g7").Piece:IsShown(), cell("f7").Piece:IsShown() })
		f.Hint:Click()
		emit(f.Status:GetText())
		f.Hint:Click()
		emit(f.Status:GetText())
		cell("d7"):Click()
		emit({ f.Turn:GetText(), f.Score:GetText(), f.Next:IsShown(), f.Hint:IsShown() })
		f.Restart:Click()
		cell("g7"):Click()
		cell("d7"):Click()
		emit(f.Score:GetText())
		f.Next:Click()
		emit({ f.Cells[1].key, f.Turn:GetText() })
	`);
	assert.deepEqual(results, [
		['a8', 'White to move', 'Mate in one'], [true, false], ['Try another move.', true, false],
		'Move the highlighted piece.', 'Move from g7 to d7.', ['Checkmate!', '1 of 64 solved', true, false],
		'1 of 64 solved', ['h1', 'Black to move'],
	]);
});

test('a forced reply and a capture survive combat and a window reopen', () => {
	const results = run(`
		BrotherstarChessDB = { index = 5 }
		Polestar.RunCommand("chess")
		local f = frame()
		emit(f.Goal:GetText())
		f.Cells[17]:Click() -- Qa6
		f.Cells[3]:Click() -- Qxc8+ Qd8
		emit({ BrotherstarChessDB.ply, f.Goal:GetText(), f.Cells[4].Piece:IsShown(), f.Cells[44].Piece:IsShown() })
		stub.inCombat = true
		stub.fire("PLAYER_REGEN_DISABLED")
		emit({ A.IsOpen(), A.Open("chess") })
		stub.inCombat = false
		Polestar.RunCommand("chess")
		f.Cells[3]:Click()
		f.Cells[4]:Click()
		emit({ f.Turn:GetText(), f.Score:GetText() })
	`);
	assert.deepEqual(results, ['Mate in two', [2, 'Mate in one', true, false], [false, false], ['Checkmate!', '1 of 64 solved']]);
});

test('all puzzles are playable through the board, then the pack wraps to the first', () => {
	const [result] = run(`
		Polestar.RunCommand("chess")
		local f = frame()
		for n = 1, 64 do
			assert(BrotherstarChessDB.index == n)
			for step = 1, 2 do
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
			assert(BrotherstarChessDB.solved[n])
			f.Next:Click()
		end
		emit({ f.Number:GetText(), f.Score:GetText() })
	`);
	assert.deepEqual(result, ['Puzzle 1 of 64', '64 of 64 solved']);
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
		emit({ f.Goal:GetText(), f.Score:GetText(), f.Cells[17].Piece:IsShown(), f.Cells[4].Piece:IsShown() })
		stub.inCombat = true
		stub.fire("PLAYER_REGEN_DISABLED")
		local count = 0
		for _, msg in ipairs(stub.messages) do
			if msg:find("/polestar chess", 1, true) then count = count + 1 end
		end
		emit({ A.IsOpen(), count })
	`);
	assert.deepEqual(results, [['Mate in one', '1 of 64 solved', false, true], [false, 1]]);
});
