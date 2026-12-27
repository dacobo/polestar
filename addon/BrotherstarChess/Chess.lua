-- All characters share the same puzzle, rating and solve history.
local addon, game = ...
local ns = Polestar
local W, L = ns.Widgets, ns.L
local Chess = {}
local frame, state, puzzle, board, white, solved
local selected, hint, feedback, motion
local PAUSE, SLIDE = 0.35, 0.20
local START, LOSS = 1200, 12.5
local CELL, LEFT, TOP, SIDE = 44, 30, 44, 402
-- Cburnett diagram symbols, packed by tools/media/chess.js.
local atlas = "Interface\\AddOns\\" .. addon .. "\\Pieces"
local files = "abcdefgh"

-- Keep the original numeric save keys. New puzzles use their permanent
-- Lichess IDs so a change in play order never moves a save to another board.
local puzzles, byID = game.playlist, {}
for i, original in ipairs(game.puzzles) do original.id = i end
for i, p in ipairs(puzzles) do
	byID[p.id] = p
	-- The importer seats unrated originals among similarly rated puzzles.
	p.difficulty = p.rating or puzzles[i - 1].difficulty
end

local function nextPuzzle()
	local replay = solved == #puzzles
	local best, distance = nil, math.huge
	for _, p in ipairs(puzzles) do
		if (replay or not state.solved[p.id]) and not state.skipped[p.id] then
			local gap = math.abs(p.difficulty - state.rating)
			if gap < distance then best, distance = p.id, gap end
		end
	end
	if best then return best end
	-- Every remaining puzzle has been skipped. Offer them again.
	state.skipped = {}
	return nextPuzzle()
end

-- Import old per-character saves as each character first opens chess. The
-- starting boost only applies once, so losing points sticks across logins.
local function loadProgress()
	local old = type(BrotherstarChessDB) == "table" and BrotherstarChessDB or nil
	if type(BrotherstarChessAccount) ~= "table" then BrotherstarChessAccount = {} end
	state = BrotherstarChessAccount
	local first = type(state.rating) ~= "number"
	if first then state.rating = START end
	for _, key in ipairs({ "solved", "missed", "skipped" }) do
		if type(state[key]) ~= "table" then state[key] = {} end
		if old and type(old[key]) == "table" then
			for id, value in pairs(old[key]) do
				if value and byID[id] then state[key][id] = true end
			end
		end
	end
	if old then
		local saved = byID[old.index]
		local rating = tonumber(old.rating) or (old.ordered and saved and saved.difficulty) or 0
		local midGame = saved and #saved.line == 3 and (old.ply == 1 or old.ply == 2)
		if first and saved and not state.solved[old.index] and (midGame or (old.ordered and saved.difficulty >= START)) then
			state.index, state.ply = old.index, old.ply
		elseif rating > state.rating and state.ply == 0 then
			state.index = nil
		end
		state.rating = math.max(state.rating, rating)
		BrotherstarChessDB = nil
	end
	solved = 0
	for id, done in pairs(state.solved) do
		if done and byID[id] then solved = solved + 1 end
	end
	if not byID[state.index] or (old and state.solved[state.index] and state.ply == 0) then
		state.index, state.ply = nextPuzzle(), 0
	end
end

local function score()
	-- Take large steps while finding a match, then settle near the top of the pack.
	local gain = state.rating < 1600 and 100 or state.rating < 2000 and 50 or 25
	if state.missed[state.index] then
		state.rating = math.max(0, state.rating - LOSS)
	elseif state.rating < puzzles[#puzzles].difficulty then
		state.rating = math.min(puzzles[#puzzles].difficulty, state.rating + gain)
	end
	state.missed[state.index] = nil
	state.solved[state.index] = true
	state.skipped = {}
	solved = solved + 1
end

local function square(i)
	local file = (i - 1) % 8 + 1
	return files:sub(file, file) .. (8 - math.floor((i - 1) / 8))
end

-- Inspect the board before applying a live move. Restoring a saved board is silent.
local function sound(move)
	local from, to = move:sub(1, 2), move:sub(3, 4)
	local capture = board[to] or (board[from]:upper() == "P" and from:sub(1, 1) ~= to:sub(1, 1))
	local file = capture and "Capture.ogg" or "Move.ogg"
	ns.PlaySoundFile("Interface\\AddOns\\" .. addon .. "\\" .. file, "SFX")
end

local function apply(move)
	local from, to = move:sub(1, 2), move:sub(3)
	board[to], board[from] = board[from], nil
end

local function position(fen)
	board = {}
	local i = 1
	for token in fen:match("^%S+"):gmatch("[^/]") do
		if tonumber(token) then
			i = i + tonumber(token)
		else
			board[square(i)] = token
			i = i + 1
		end
	end
end

local function setPiece(texture, piece)
	local x = (("PNBRQK"):find(piece:upper(), 1, true) - 1) / 8
	local y = piece == piece:upper() and 0 or 0.5
	texture:SetTexCoord(x, x + 0.125, y, y + 0.5)
end

local function render()
	local done = state.ply == #puzzle.line
	local move = puzzle.line[state.ply + 1]
	local last = puzzle.line[state.ply] or (not motion and puzzle.setup)
	local moves = puzzle.moves[state.ply / 2 + 1]
	frame.Score:SetText(L["%d of %d solved"]:format(solved, #puzzles))
	local whiteTurn = white ~= (motion ~= nil)
	frame.Turn:SetText(done and L["Checkmate!"] or (whiteTurn and L["White to move"] or L["Black to move"]))
	local status = feedback or L["Click a piece, then click the square it should move to."]
	frame.Status:SetText((motion or done) and "" or status)
	frame.Hint:SetShown(not done and not motion)
	frame.Skip:SetShown(not done and not motion)
	frame.Next:SetShown(done)
	frame.Restart:SetShown(not motion)

	for i, cell in ipairs(frame.Cells) do
		local key = square(white and i or 65 - i)
		cell.key = key
		frame.Squares[key] = cell
		if rawget(cell, "Rank") then cell.Rank:SetText(key:sub(2)) end
		if rawget(cell, "File") then cell.File:SetText(key:sub(1, 1)) end
		local piece = board[key]
		if key == selected then
			cell.Base:SetColorTexture(1, 0.78, 0.28, 1)
		elseif hint == 2 and key == move:sub(3) then
			cell.Base:SetColorTexture(0.41, 0.95, 0.67, 1)
		elseif last and (key == last:sub(1, 2) or key == last:sub(3, 4)) then
			cell.Base:SetColorTexture(0.60, 0.81, 0.52, 1)
		elseif cell.light then
			cell.Base:SetColorTexture(0.91, 0.87, 0.76, 1)
		else
			cell.Base:SetColorTexture(0.36, 0.55, 0.57, 1)
		end
		if piece then setPiece(cell.Piece, piece) end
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

local function stopMotion()
	frame.Overlay:SetScript("OnUpdate", nil)
	frame.Motion:Hide()
	frame.Rook:Hide()
	motion = nil
end

local function slide(texture, move, t)
	local from, to = move:sub(1, 2), move:sub(3, 4)
	local src, dst = frame.Squares[from], frame.Squares[to]
	src.Piece:Hide()
	setPiece(texture, board[from])
	texture:SetPoint("TOPLEFT", frame, "TOPLEFT", LEFT + CELL * (src.col + (dst.col - src.col) * t),
		-TOP - CELL * (src.row + (dst.row - src.row) * t))
	texture:Show()
end

local function updateMotion(_, elapsed)
	motion.time = motion.time + elapsed
	local t = (motion.time - PAUSE) / SLIDE
	if t <= 0 then return end
	if t < 1 then
		t = t * t * (3 - 2 * t)
		slide(frame.Motion, motion.move, t)
		if motion.rook then slide(frame.Rook, motion.rook, t) end
		return
	end
	sound(motion.move)
	stopMotion()
	if state.ply == 0 then
		-- The supplied position includes captures, castling and promotions.
		position(puzzle.fen)
	else
		apply(puzzle.line[2])
		state.ply = 2
	end
	render()
end

local function animate(move)
	motion = { move = move, time = 0 }
	local piece = board[move:sub(1, 2)]
	if piece:upper() == "K" then
		local rank = move:sub(2, 2)
		if move == "e" .. rank .. "g" .. rank then motion.rook = "h" .. rank .. "f" .. rank end
		if move == "e" .. rank .. "c" .. rank then motion.rook = "a" .. rank .. "d" .. rank end
	end
	frame.Overlay:SetScript("OnUpdate", updateMotion)
end

local function restore()
	puzzle = byID[state.index]
	white = puzzle.fen:match(" (%a) ") == "w"
	selected, hint, feedback = nil, 0, nil
	if state.ply ~= #puzzle.line and not (#puzzle.line == 3 and (state.ply == 1 or state.ply == 2)) then state.ply = 0 end
	if state.ply == 0 then
		position(puzzle.before)
		animate(puzzle.setup)
	else
		position(puzzle.fen)
		for n = 1, state.ply do apply(puzzle.line[n]) end
		-- A close or logout during a reply leaves the player's move saved.
		if state.ply == 1 and #puzzle.line == 3 then animate(puzzle.line[2]) end
	end
	render()
end

local function click(cell)
	local move = puzzle.line[state.ply + 1]
	if motion or not move then return end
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
			sound(move)
			apply(move)
			state.ply = state.ply + 1
			if puzzle.line[state.ply + 1] then
				animate(puzzle.line[state.ply + 1])
			elseif not state.solved[state.index] then
				score()
			end
			selected = nil
		else
			if not state.solved[state.index] and puzzle.moves[state.ply / 2 + 1]:find(selected .. key, 1, true) then
				state.missed[state.index] = true
			end
			feedback = L["Try another move."]
		end
	end
	render()
end

local function showHint()
	local move = puzzle.line[state.ply + 1]
	if motion or not move then return end
	selected = move:sub(1, 2)
	hint = math.min(2, hint + 1)
	feedback = hint == 1 and L["Move the highlighted piece."] or L["Move from %s to %s."]:format(selected, move:sub(3))
	render()
end

local function restart()
	if motion then return end
	state.ply = 0
	restore()
end

local function advance()
	if motion then return end
	if solved == #puzzles or not state.solved[state.index] then state.skipped[state.index] = true end
	state.index = nextPuzzle()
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
	f:SetScript("OnHide", function()
		stopMotion()
		ns.UnregisterEvent("PLAYER_REGEN_DISABLED", onCombat)
	end)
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

	f.Cells, f.Squares = {}, {}
	for i = 1, 64 do
		local row, col = math.floor((i - 1) / 8), (i - 1) % 8
		local cell = CreateFrame("Button", nil, f)
		f.Cells[i] = cell
		cell:SetSize(CELL, CELL)
		cell:SetPoint("TOPLEFT", f, "TOPLEFT", LEFT + col * CELL, -TOP - row * CELL)
		cell.col, cell.row = col, row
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

	-- A separate frame keeps the sliding piece above every square.
	f.Overlay = CreateFrame("Frame", nil, f)
	f.Overlay:SetAllPoints(f)
	f.Overlay:SetFrameLevel(f:GetFrameLevel() + 2)
	local function movingPiece()
		local texture = f.Overlay:CreateTexture(nil, "ARTWORK")
		texture:SetSize(CELL, CELL)
		texture:SetTexture(atlas)
		texture:Hide()
		return texture
	end
	f.Motion, f.Rook = movingPiece(), movingPiece()

	local function label(y, role, color)
		local t = W.Text(f, role, color)
		t:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE, -y)
		t:SetWidth(144)
		t:SetJustifyH("LEFT")
		t:SetWordWrap(true)
		return t
	end
	f.Turn = label(48, "label", "text")
	f.Status = label(88, "body", "text")
	f.Score = label(376, "note", "textDim")
	f.Hint = W.Button(f, L["Hint"], showHint, { width = 144, height = 32 })
	f.Hint:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE, -201)
	f.Skip = W.IconButton(f, "skip", 30, L["Skip puzzle"], advance)
	f.Skip:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE + 57, -246)
	f.Next = W.Button(f, L["Next puzzle"], advance, { width = 144, height = 32, primary = true })
	f.Next:SetPoint("TOPLEFT", f, "TOPLEFT", SIDE, -201)
	return f
end

function Chess.IsOpen() return frame and frame:IsShown() or false end

function Chess.Open()
	if ns.Compat.InCombat() then return false end
	if Chess.IsOpen() then return true end
	if not frame then frame = build() end
	loadProgress()
	restore()
	frame:Show()
	return true
end

function Chess.Close()
	if not Chess.IsOpen() then return false end
	frame:Hide()
	return true
end

ns.Arcade.Register("chess", Chess)
