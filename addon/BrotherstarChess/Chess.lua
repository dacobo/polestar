-- The flight card and /polestar chess share the same window. Only the puzzle
-- ID, progress through its forced line and solved set need to survive logout.
local addon, game = ...
local ns = Polestar
local W, L = ns.Widgets, ns.L
local Chess = {}
local frame, state, puzzle, board, white, solved
local selected, hint, feedback
local CELL, LEFT, TOP, SIDE = 44, 30, 44, 402
-- Cburnett diagram symbols, packed by tools/media/chess.js.
local atlas = "Interface\\AddOns\\" .. addon .. "\\Pieces"
local files = "abcdefgh"

-- Keep the original numeric save keys. New puzzles use their permanent
-- Lichess IDs so a change in play order never moves a save to another board.
local puzzles, byID = game.playlist, {}
for i, original in ipairs(game.puzzles) do original.id = i end
for i, p in ipairs(puzzles) do
	p.number = i
	byID[p.id] = p
end

local function nextPuzzle(after)
	-- Once the whole pack is solved, allow playing through it again.
	for offset = 0, #puzzles - 1 do
		local id = puzzles[(after + offset) % #puzzles + 1].id
		if solved == #puzzles or not state.solved[id] then return id end
	end
end

local function square(i)
	local file = (i - 1) % 8 + 1
	return files:sub(file, file) .. (8 - math.floor((i - 1) / 8))
end

local function apply(move)
	local from, to = move:sub(1, 2), move:sub(3)
	board[to], board[from] = board[from], nil
end

local function restore()
	puzzle = byID[state.index]
	board = {}
	local i = 1
	for token in puzzle.fen:match("^%S+"):gmatch("[^/]") do
		if tonumber(token) then
			i = i + tonumber(token)
		else
			board[square(i)] = token
			i = i + 1
		end
	end
	white = puzzle.fen:match(" (%a) ") == "w"
	-- We never save between the player's first move and the forced reply.
	if state.ply ~= #puzzle.line and not (state.ply == 2 and #puzzle.line == 3) then state.ply = 0 end
	for n = 1, state.ply do apply(puzzle.line[n]) end
	selected, hint, feedback = nil, 0, nil
end

local function render()
	local move = puzzle.line[state.ply + 1]
	local last = puzzle.line[state.ply]
	local moves = puzzle.moves[state.ply / 2 + 1]
	frame.Number:SetText(L["Puzzle %d of %d"]:format(puzzle.number, #puzzles))
	frame.Rating:SetText(puzzle.rating and L["Lichess rating %d"]:format(puzzle.rating) or L["Unrated"])
	frame.Score:SetText(L["%d of %d solved"]:format(solved, #puzzles))
	frame.Turn:SetText(move and (white and L["White to move"] or L["Black to move"]) or L["Checkmate!"])
	frame.Goal:SetText(move and (#puzzle.line - state.ply == 3 and L["Mate in two"] or L["Mate in one"]) or "")
	frame.Status:SetText(feedback or (move and (state.ply == 2 and L["Find the checkmate."] or L["Click a piece, then click the square it should move to."]) or ""))
	frame.Hint:SetShown(move ~= nil)
	frame.Skip:SetShown(move ~= nil)
	frame.Next:SetShown(move == nil)

	for i, cell in ipairs(frame.Cells) do
		local key = square(white and i or 65 - i)
		cell.key = key
		if rawget(cell, "Rank") then cell.Rank:SetText(key:sub(2)) end
		if rawget(cell, "File") then cell.File:SetText(key:sub(1, 1)) end
		local piece = board[key]
		if key == selected then
			cell.Base:SetColorTexture(1, 0.78, 0.28, 1)
		elseif hint == 2 and key == move:sub(3) then
			cell.Base:SetColorTexture(0.41, 0.95, 0.67, 1)
		elseif last and (key == last:sub(1, 2) or key == last:sub(3)) then
			cell.Base:SetColorTexture(0.60, 0.81, 0.52, 1)
		elseif cell.light then
			cell.Base:SetColorTexture(0.91, 0.87, 0.76, 1)
		else
			cell.Base:SetColorTexture(0.36, 0.55, 0.57, 1)
		end
		if piece then
			local x = (("PNBRQK"):find(piece:upper(), 1, true) - 1) / 8
			local y = piece == piece:upper() and 0 or 0.5
			cell.Piece:SetTexCoord(x, x + 0.125, y, y + 0.5)
		end
		cell.Piece:SetShown(piece ~= nil)
		local legal = selected and moves and moves:find(selected .. key, 1, true)
		cell.Target:SetShown(legal ~= nil)
		if legal then
			cell.Target:ClearAllPoints()
			if piece then
				cell.Target:SetPoint("TOPRIGHT", cell, "TOPRIGHT", -1, -1)
			else
				cell.Target:SetPoint("CENTER")
			end
		end
	end
end

local function click(cell)
	local move = puzzle.line[state.ply + 1]
	if not move then return end
	local key = cell.key
	local piece = board[key]
	local hinted = hint > 0
	hint, feedback = 0, nil
	if selected == key and not hinted then
		selected = nil
	elseif piece and (piece == piece:upper()) == white then
		selected = key
	elseif selected then
		if selected .. key == move then
			apply(move)
			state.ply = state.ply + 1
			if puzzle.line[state.ply + 1] then
				apply(puzzle.line[state.ply + 1])
				state.ply = state.ply + 1
			elseif not state.solved[state.index] then
				state.solved[state.index] = true
				solved = solved + 1
			end
			selected = nil
		else
			feedback = L["Try another move."]
		end
	end
	render()
end

local function showHint()
	local move = puzzle.line[state.ply + 1]
	if not move then return end
	selected = move:sub(1, 2)
	hint = math.min(2, hint + 1)
	feedback = hint == 1 and L["Move the highlighted piece."] or L["Move from %s to %s."]:format(selected, move:sub(3))
	render()
end

local function restart()
	state.ply = 0
	restore()
	render()
end

local function advance()
	state.index = nextPuzzle(state.ordered and puzzle.number or 0)
	state.ordered = true
	restart()
end

local function onCombat()
	if Chess.Close() then ns.Print(L["Your puzzle is saved. Type %s after combat to resume."]:format("/polestar chess")) end
end

local function build()
	local f = CreateFrame("Frame", "BrotherstarChessFrame", ns.UIParent)
	f:SetSize(566, 424)
	f:SetPoint("CENTER", UIParent, "CENTER", 0, 30)
	f:SetFrameStrata("DIALOG")
	f:SetToplevel(true)
	f:SetMovable(true)
	f:SetClampedToScreen(true)
	f:EnableMouse(true)
	f:Hide()
	f.psBgAlpha = 1
	ns.Theme.Skin(f, "window")
	ns.CloseOnEscape("BrotherstarChessFrame")
	f:SetScript("OnHide", function() ns.UnregisterEvent("PLAYER_REGEN_DISABLED", onCombat) end)
	f:SetScript("OnShow", function() ns.RegisterEvent("PLAYER_REGEN_DISABLED", onCombat) end)

	local header = CreateFrame("Frame", nil, f)
	header:SetPoint("TOPLEFT", f, "TOPLEFT", 3, -3)
	header:SetPoint("TOPRIGHT", f, "TOPRIGHT", -72, -3)
	header:SetHeight(36)
	ns.DragWindow(header, f)
	local title = W.Text(header, "title", "title")
	title:SetPoint("LEFT", header, "LEFT", 13, 0)
	title:SetText(L["Chess puzzles"])
	local close = W.IconButton(f, "close", 26, L["Close"], Chess.Close)
	close:SetPoint("TOPRIGHT", f, "TOPRIGHT", -10, -8)
	f.Restart = W.IconButton(f, "reset", 26, L["Restart puzzle"], restart)
	f.Restart:SetPoint("RIGHT", close, "LEFT", -4, 0)

	f.Cells = {}
	for i = 1, 64 do
		local row, col = math.floor((i - 1) / 8), (i - 1) % 8
		local cell = CreateFrame("Button", nil, f)
		f.Cells[i] = cell
		cell:SetSize(CELL, CELL)
		cell:SetPoint("TOPLEFT", f, "TOPLEFT", LEFT + col * CELL, -TOP - row * CELL)
		cell.light = (row + col) % 2 == 0
		cell.Base = cell:CreateTexture(nil, "BACKGROUND")
		cell.Base:SetAllPoints()
		cell.Piece = cell:CreateTexture(nil, "ARTWORK")
		cell.Piece:SetAllPoints()
		cell.Piece:SetTexture(atlas)
		cell.Target = cell:CreateTexture(nil, "OVERLAY")
		cell.Target:SetSize(10, 10)
		cell.Target:SetTexture(ns.Theme.Media("circle"))
		cell.Target:SetVertexColor(0.06, 0.18, 0.23, 0.75)
		local hover = cell:CreateTexture(nil, "HIGHLIGHT")
		hover:SetAllPoints()
		hover:SetColorTexture(1, 1, 1, 0.2)
		if col == 0 then
			cell.Rank = W.Text(cell, "note", "textDim")
			cell.Rank:SetPoint("RIGHT", cell, "LEFT", -7, 0)
		end
		if row == 7 then
			cell.File = W.Text(cell, "note", "textDim")
			cell.File:SetPoint("TOP", cell, "BOTTOM", 0, -4)
		end
		cell:SetScript("OnClick", click)
	end

	local function label(y, role, color)
		local t = W.Text(f, role, color)
		t:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE, -y)
		t:SetWidth(144)
		t:SetJustifyH("LEFT")
		t:SetWordWrap(true)
		return t
	end
	f.Number = label(48, "note", "textDim")
	f.Turn = label(79, "label", "title")
	f.Goal = label(102, "body", "text")
	f.Rating = label(125, "note", "textDim")
	f.Status = label(160, "body", "text")
	f.Score = label(376, "note", "textDim")
	f.Hint = W.Button(f, L["Hint"], showHint, { width = 144, height = 32 })
	f.Hint:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE, -246)
	f.Skip = W.IconButton(f, "skip", 30, L["Skip puzzle"], advance)
	f.Skip:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE + 57, -286)
	f.Next = W.Button(f, L["Next puzzle"], advance, { width = 144, height = 32, primary = true })
	f.Next:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE, -246)
	return f
end

function Chess.IsOpen() return frame and frame:IsShown() or false end

function Chess.Open()
	if ns.Compat.InCombat() then return false end
	if Chess.IsOpen() then return true end
	if not frame then frame = build() end
	if type(BrotherstarChessDB) ~= "table" then BrotherstarChessDB = {} end
	state = BrotherstarChessDB
	if type(state.solved) ~= "table" then state.solved = {} end
	solved = 0
	for id, done in pairs(state.solved) do
		if done and byID[id] then solved = solved + 1 end
	end
	-- On upgrade, finish a partially solved mate in two before starting
	-- the new order. Old puzzle numbers otherwise jump far into the pack.
	local saved = byID[state.index]
	local inProgress = saved and state.ply == 2 and #saved.line == 3
	if not saved or (not state.ordered and not inProgress) then
		state.index, state.ply, state.ordered = nextPuzzle(0), 0, true
	end
	restore()
	render()
	frame:Show()
	return true
end

function Chess.Close()
	if not Chess.IsOpen() then return false end
	frame:Hide()
	return true
end

ns.Arcade.Register("chess", Chess)
