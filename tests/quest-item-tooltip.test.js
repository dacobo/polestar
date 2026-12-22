'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { runAddon } = require('./helpers/lua');

// Quest lines on tooltips name the quest with its level and difficulty colour:
// a mob's objective, a quest that handed an item over while it is in the log,
// and a leftover item's done quests.
test('quest tooltips name the quest with its level, difficulty colour and state', () => {
	const fixture = path.join(__dirname, 'fixtures', 'questdb', 'expected', 'Quests.lua');
	const out = runAddon({
		before: `state = { done = {}, log = {}, ready = {} }
			C_QuestLog = {
				IsOnQuest = function(id) return state.log[id] == true end,
				IsQuestFlaggedCompleted = function(id) return state.done[id] == true end,
				IsRepeatableQuest = function() return false end,
			}
			QuestDifficultyColors = {
				impossible = { r = 1, g = 0.1, b = 0.1 }, verydifficult = { r = 1, g = 0.5, b = 0.25 },
				difficult = { r = 1, g = 0.82, b = 0 }, standard = { r = 0.25, g = 0.75, b = 0.25 },
				trivial = { r = 0.5, g = 0.5, b = 0.5 },
			}`,
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Core/LuaChunks.lua', 'Core/BagSlots.lua', 'Quests/QuestDB.lua', 'Quests/Tooltips.lua', 'Quests/BagMarks.lua'] }],
		script: `
		local Q, s = Polestar.QuestDB, state
		dofile(${JSON.stringify(fixture.replace(/\\/g, '/'))})
		local fields = {}
		for i = 1, 20 do fields[i] = "" end
		fields[1], fields[2], fields[19] = "'Mail Run", "12", "902"
		Q.AddChunk("quests", 9001, 9001, string.char(10) .. "9001" .. string.char(9) .. table.concat(fields, ";") .. string.char(10))
		Q.SetMeta({})
		-- The item index is built over the next frames (Q.ITEM_SLICE quests each).
		Q.ItemQuests(0)
		stub.advance(0.5)
		Q.IsRunning = function() return true end
		Q.ObjectivesForItem = function() return nil end
		Q.Color = function(name) return { r = 0, g = 0, b = 0, name = name } end
		Polestar.Compat = {
			GetPlayerLevel = function() return 10 end,
			GetQuestLevel = function() return nil end,
			IsSecret = function() return false end,
			IsQuestTrivial = function(q, p) return q <= p - 6 end,
			IsOnQuest = function(id) return s.log[id] == true end,
			IsQuestCompleted = function(id) return s.done[id] == true end,
			IsQuestReadyForTurnIn = function(id) return s.ready[id] == true end,
		}
		Polestar.QoL = {
			Client = {
				CLASS_QUEST = 12,
				QUALITY_UNCOMMON = 2,
				ItemClass = function() return 12 end,
				ItemQuality = function() return 1 end,
				ItemSpell = function() return nil end,
				ItemSpellSupported = function() return true end,
				ItemInfoLoaded = function() return true end,
			},
			Kept = function() return nil end,
		}
		local lines
		local function round(x) return x and math.floor(x * 100 + 0.5) / 100 end
		Polestar.Hooks = {
			UnitLines = function() end,
			ItemLines = function(owner, fn) if owner == "quest-leftovers" then Polestar._leftover = fn end end,
			AddLine = function(_, l, r, cr, cg, cb) lines[#lines + 1] = { l, r or false, round(cr) or false, round(cg) or false, round(cb) or false } end,
		}
		local function hover(item)
			lines = {}
			Q.AddItemLines({}, item)
			if Polestar._leftover then Polestar._leftover({}, nil, item) end
			return lines
		end
		Polestar.Set("qol.questTooltips", true)
		Q.RedrawBagMarks()
		emit(#hover(902))
		s.log[9001] = true
		emit(hover(902))
		s.ready[9001] = true
		emit(hover(902))
		Polestar.Set("qol.questLevels", false)
		emit(hover(902))
		Polestar.Set("qol.questLevels", true)
		s.done[33] = true
		emit(hover(750))
		Q.ObjectivesForNpc = function(id)
			if id == 55 then return { { q = 9001, kind = 1, id = 55, name = "Kobold Vermin", cur = 3, max = 10, entry = { title = "Mail Run" } } } end
		end
		Q.ObjectivesForTalk = function() return nil end
		Q.ProgressText = function(o) return o.cur .. "/" .. o.max end
		Polestar.Set("qol.questTooltipsNpc", false)
		lines = {}
		Q.AddUnitLines({}, 55)
		emit(lines)
		-- The item index in, the item tooltip on show is drawn again.
		local refreshed = {}
		Polestar.Hooks.HoveredItem = function() return "link", 902 end
		Polestar.Hooks.RefreshItem = function(id) refreshed[#refreshed + 1] = id end
		Polestar.Fire("QUESTDB_ITEM_QUESTS")
		emit(refreshed)
	` }).emitted;
	assert.deepEqual(out, [
		0,
		[['[12] Mail Run:', false, 1, 0.82, 0], ['  In your quest log', false, 0, 0, 0]],
		[['[12] Mail Run:', false, 1, 0.82, 0], ['  Turn in', false, 0, 0, 0]],
		[['Mail Run:', false, 1, 0.82, 0], ['  Turn in', false, 0, 0, 0]],
		[
			['Related quests completed (likely safe to delete)', false, false, false, false],
			['[2] Wolves Across the Border:', false, 0.5, 0.5, 0.5],
			['  Done', false, 0, 0, 0],
		],
		[['[12] Mail Run:', false, 1, 0.82, 0], ['  Kill Kobold Vermin 3/10', false, 0, 0, 0]],
		[902],
	]);
});

// A mob's objective the quest has done with an item reads "Use <item> on <mob>", not "Kill <mob>" (#6232: A
// Serving of Strength feeds the Rog'mar Trainees with Hearty Stew). The quest log's own words still win, and a
// mob with no use item in the Codex stays "Kill".
test('a mob the quest has you use an item on reads as a use, not a kill (#6232)', () => {
	const out = runAddon({
		before: 'C_QuestLog = {}',
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Core/LuaChunks.lua', 'Core/BagSlots.lua', 'Quests/QuestDB.lua', 'Quests/Tooltips.lua'] }],
		script: `
		local Q = Polestar.QuestDB
		Q.IsRunning = function() return true end
		Q.Color = function(name) return { r = 0, g = 0, b = 0, name = name } end
		Q.ProgressText = function(o) return o.cur .. "/" .. o.max end
		Q.ObjectivesForTalk = function() return nil end
		Polestar.Set("qol.questTooltips", true)
		Polestar.Compat = {
			GetPlayerLevel = function() return 43 end, GetQuestLevel = function() return nil end,
			IsSecret = function() return false end, ObjectiveLabel = function(t) return (t:gsub(":%s*%d+/%d+$", "")) end,
		}
		Polestar.Codex = {
			Quest = function(id)
				if id == 94481 then return { objectives = { { id = 256749, useItem = 265066 } } } end
			end,
			Name = function(kind, id) if kind == "item" and id == 265066 then return "Hearty Stew" end end,
		}
		local lines
		Polestar.Hooks = { AddLine = function(_, l) lines[#lines + 1] = l end }
		local function hover(q, npc, name, logText)
			Q.ObjectivesForNpc = function() return { { q = q, kind = 1, id = npc, name = name, cur = 3, max = 8, logText = logText, entry = { title = "A Serving of Strength" } } } end
			lines = {}
			Q.AddUnitLines({}, npc)
			return lines[2]
		end
		emit(hover(94481, 256749, "Rog'mar Trainee", "Rog'mar Trainee fed: 3/8"))
		emit(hover(94481, 256749, "Rog'mar Trainee", "Trainees fed: 3/8"))
		emit(hover(9001, 55, "Kobold Vermin", nil))
	` }).emitted;
	assert.deepEqual(out, [
		"  Use Hearty Stew on Rog'mar Trainee 3/8",
		'  Trainees fed 3/8',
		'  Kill Kobold Vermin 3/8',
	]);
});

// With qol.questTooltipsReplace on, Blizzard's native rows for quests Polestar
// already lists are hidden solo and in a group when only the local player
// appears; when party members also appear on that quest, their rows stay while
// only the local player's duplicate rows are hidden.
test('questTooltipsReplace hides own native rows in a group while keeping party members', () => {
	const out = runAddon({
		before: `
			C_QuestLog = {}
			Enum = {
				TooltipDataType = { Item = 0, Spell = 1, Unit = 2, Corpse = 3, Object = 4 },
				TooltipDataLineType = { QuestObjective = 8, QuestTitle = 17, QuestPlayer = 18 },
			}
			local preCalls, postCalls = {}, {}
			TooltipDataProcessor = {
				AllTypes = "ALL",
				AddLinePreCall = function(lt, fn)
					preCalls[lt] = preCalls[lt] or {}
					preCalls[lt][#preCalls[lt] + 1] = fn
				end,
				AddTooltipPostCall = function(k, fn)
					postCalls[k] = postCalls[k] or {}
					postCalls[k][#postCalls[k] + 1] = fn
				end,
			}
			local secrets = setmetatable({}, { __mode = "k" })
			function issecretvalue(v) return v == "__SECRET__" or (type(v) == "table" and secrets[v] == true) end
			_G._markSecret = function(t) secrets[t] = true return t end
			_G._inGroup = false
			function IsInGroup() return _G._inGroup end
			function UnitGUID(u)
				if u == "player" then return "Player-1-0001" end
				if u == "mouseover" then return "Creature-0-1-0-0-1126-000001" end
			end
			function UnitName(u) if u == "player" then return "Dacobo Lightweaver" end end
			local clearHooks = {}
			GameTooltip = {
				lines = {},
				IsForbidden = function() return false end,
				HasScript = function(_, s) return s == "OnTooltipCleared" end,
				HookScript = function(_, s, fn) if s == "OnTooltipCleared" then clearHooks[#clearHooks + 1] = fn end end,
				GetUnit = function() return "Elder Wendigo", "mouseover" end,
				AddLine = function(self, text) self.lines[#self.lines + 1] = text end,
				AddDoubleLine = function(self, l, r) self.lines[#self.lines + 1] = l .. " | " .. r end,
				NumLines = function(self) return #self.lines end,
			}
			_G._hover = function(rows, skipClear)
				if not skipClear then
					for _, fn in ipairs(clearHooks) do fn(GameTooltip) end
				end
				GameTooltip.lines = { "Elder Wendigo" }
				local data = { type = Enum.TooltipDataType.Unit, guid = UnitGUID("mouseover"), lines = { { type = 0, leftText = "Elder Wendigo" } } }
				for _, r in ipairs(rows) do data.lines[#data.lines + 1] = r end
				GameTooltip.processingInfo = { tooltipData = data }
				for _, r in ipairs(rows) do
					local hidden = false
					for _, fn in ipairs(preCalls[r.type] or {}) do
						if fn(GameTooltip, r) == true then hidden = true end
					end
					if not hidden then GameTooltip:AddLine(r.leftText) end
				end
				for _, fn in ipairs(postCalls[Enum.TooltipDataType.Unit] or {}) do fn(GameTooltip, data) end
				GameTooltip.processingInfo = nil
				return GameTooltip.lines
			end
		`,
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Core/Compat.lua', 'Core/Hooks.lua', 'Core/LuaChunks.lua', 'Core/BagSlots.lua', 'Quests/QuestDB.lua', 'Quests/Tooltips.lua'] }],
		script: `
		local Q = Polestar.QuestDB
		local T = Enum.TooltipDataLineType
		Q.IsRunning = function() return true end
		Q.Color = function() return { r = 1, g = 1, b = 1 } end
		Q.ProgressText = function(o) return o.cur .. "/" .. o.max end
		Q.GetDropChance = function() return 16 end
		Q.ChanceText = function(c) return c .. "%" end
		Q.ObjectivesForTalk = function() return nil end
		Q.ObjectivesForNpc = function(id)
			if id == 1126 then
				return { { q = 313, kind = 2, id = 2886, name = "Wendigo Mane", cur = 6, max = 8, entry = { title = "The Grizzled Den" } } }
			end
		end
		Polestar.Compat.GetQuestLevel = function(q) if q == 313 then return 7 end end
		Polestar.Compat.GetPlayerLevel = function() return 8 end
		Polestar.Set("qol.questTooltips", true)
		Polestar.Set("qol.questDropChance", true)
		Polestar.Set("qol.questTooltipsReplace", true)
		Polestar.Fire("QUESTDB_STARTED")

		-- 1. Solo: Blizzard's native quest block is replaced by Polestar's.
		_G._inGroup = false
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
		}))

		-- 2. In a group, only local player listed (by GUID): entire native block hidden.
		_G._inGroup = true
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, guid = "Player-1-0001", leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
		}))

		-- 3. In a group, only local player listed (name fallback, no GUID): entire native block hidden.
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
		}))

		-- 4. In a group, local player first then party member: keep title + party member, hide self.
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, guid = "Player-1-0001", leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
			{ type = T.QuestPlayer, guid = "Player-1-0002", leftText = "Ellaria Milliebloom" },
			{ type = T.QuestObjective, leftText = " - 2/8 Wendigo Mane" },
		}))

		-- 5. In a group, party member -> self -> second party member + an unmatched party-only quest.
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, guid = "Player-1-0002", leftText = "Ellaria Milliebloom" },
			{ type = T.QuestObjective, leftText = " - 2/8 Wendigo Mane" },
			{ type = T.QuestPlayer, guid = "Player-1-0001", leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
			{ type = T.QuestPlayer, guid = "Player-1-0003", leftText = "Slickity Plitt" },
			{ type = T.QuestObjective, leftText = " - 4/8 Wendigo Mane" },
			{ type = T.QuestTitle, id = 999, leftText = "Party Only Quest" },
			{ type = T.QuestPlayer, guid = "Player-1-0002", leftText = "Ellaria Milliebloom" },
			{ type = T.QuestObjective, leftText = " - 1/5 Something" },
		}))

		-- 6. Secret QuestPlayer GUID fails safe (keeps Blizzard rows, does not error).
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, guid = "__SECRET__", leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
		}))

		-- 7. Replace switch off: Blizzard rows all stay.
		Polestar.Set("qol.questTooltipsReplace", false)
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, guid = "Player-1-0001", leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
		}))

		-- 8. Polestar hidden (solo): Blizzard rows stay untouched, Polestar adds nothing.
		Polestar.Set("qol.questTooltipsReplace", true)
		Polestar.SetHidden(true)
		_G._inGroup = false
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
		}))

		-- 9. Polestar hidden (group): both self and party member rows stay untouched.
		_G._inGroup = true
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, guid = "Player-1-0001", leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
			{ type = T.QuestPlayer, guid = "Player-1-0002", leftText = "Ellaria Milliebloom" },
			{ type = T.QuestObjective, leftText = " - 2/8 Wendigo Mane" },
		}))

		-- 10. Rebuilt group tooltip without OnTooltipCleared (before >= last.lines):
		-- hiding self rows invalidates the decoration cache so Polestar still appends self progress.
		Polestar.SetHidden(false)
		_G._inGroup = false
		_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
		})
		_G._inGroup = true
		emit(_G._hover({
			{ type = T.QuestTitle, id = 313, leftText = "The Grizzled Den" },
			{ type = T.QuestPlayer, guid = "Player-1-0001", leftText = "Dacobo Lightweaver" },
			{ type = T.QuestObjective, leftText = " - 6/8 Wendigo Mane" },
			{ type = T.QuestPlayer, guid = "Player-1-0002", leftText = "Ellaria Milliebloom" },
			{ type = T.QuestObjective, leftText = " - 2/8 Wendigo Mane" },
		}, true))
	` }).emitted;
	assert.deepEqual(out, [
		// 1. Solo
		['Elder Wendigo', '[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%'],
		// 2. Group, self only (GUID)
		['Elder Wendigo', '[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%'],
		// 3. Group, self only (name fallback)
		['Elder Wendigo', '[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%'],
		// 4. Group, self then party member
		['Elder Wendigo', 'The Grizzled Den', 'Ellaria Milliebloom', ' - 2/8 Wendigo Mane', '[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%'],
		// 5. Group, party -> self -> party + party-only quest
		[
			'Elder Wendigo',
			'The Grizzled Den',
			'Ellaria Milliebloom', ' - 2/8 Wendigo Mane',
			'Slickity Plitt', ' - 4/8 Wendigo Mane',
			'Party Only Quest',
			'Ellaria Milliebloom', ' - 1/5 Something',
			'[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%',
		],
		// 6. Secret GUID fail-safe
		['Elder Wendigo', 'The Grizzled Den', 'Dacobo Lightweaver', ' - 6/8 Wendigo Mane', '[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%'],
		// 7. Replace off
		['Elder Wendigo', 'The Grizzled Den', 'Dacobo Lightweaver', ' - 6/8 Wendigo Mane', '[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%'],
		// 8. Polestar hidden (solo)
		['Elder Wendigo', 'The Grizzled Den', ' - 6/8 Wendigo Mane'],
		// 9. Polestar hidden (group)
		['Elder Wendigo', 'The Grizzled Den', 'Dacobo Lightweaver', ' - 6/8 Wendigo Mane', 'Ellaria Milliebloom', ' - 2/8 Wendigo Mane'],
		// 10. Group rebuild without OnTooltipCleared
		['Elder Wendigo', 'The Grizzled Den', 'Ellaria Milliebloom', ' - 2/8 Wendigo Mane', '[7] The Grizzled Den:', '  Wendigo Mane 6/8  16%'],
	]);
});
