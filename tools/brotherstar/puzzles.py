"""Generate the offline pack from the December 2026 Lichess CC0 puzzle export.
https://database.lichess.org/lichess_db_puzzle.csv.zst
SHA256 5ca83388981ff2f480ebc2e18f532bef820ec89312ec0583cd5c19a9d52ef12a
With chess==2.0.0 and Lua 5.1 installed, run
zstdcat lichess_db_puzzle.csv.zst | python3 tools/brotherstar/puzzles.py
"""
import csv
import re
import shutil
import statistics
import subprocess
import sys
from pathlib import Path

import chess

ADDON = Path(__file__).resolve().parents[2] / "addon/BrotherstarChess"


def mates(board):
    for move in board.legal_moves:
        board.push(move)
        mate = board.is_checkmate()
        board.pop()
        if mate:
            yield move


def forces_mate(board, move):
    board.push(move)
    replies = list(board.legal_moves)
    forced = bool(replies)
    for reply in replies:
        board.push(reply)
        forced = next(mates(board), None) is not None
        board.pop()
        if not forced:
            break
    board.pop()
    return forced


def playable(board, line):
    # The UI can replay ordinary moves and one forced reply. It accepts a
    # single solution, so reject even alternative mates on the final move.
    targets = []
    for i, move in enumerate(line):
        if (move not in board.legal_moves or move.promotion or
                board.is_castling(move) or board.is_en_passant(move)):
            return
        if i % 2 == 0:
            targets.append(" ".join(sorted({m.uci()[:4] for m in board.legal_moves})))
        elif list(board.legal_moves) != [move]:
            return
        if i == len(line) - 1 and list(mates(board)) != [move]:
            return
        board.push(move)
    if len(line) == 3:
        for _ in line:
            board.pop()
        if any(mates(board)) or any(forces_mate(board, m) for m in board.legal_moves if m != line[0]):
            return
    return targets


def features(fen, first):
    board = chess.Board(fen)
    move = chess.Move.from_uci(first)
    major = board.piece_type_at(move.from_square) in (chess.ROOK, chess.QUEEN)
    return major, board.is_capture(move), sum(board.gives_check(m) for m in board.legal_moves)


def ordered(entries, samples):
    # Load the originals through their normal Lua entry point. Use the median of
    # similar rated puzzles to place each one, never as a published rating.
    lua = shutil.which("lua5.1") or "lua"
    originals = subprocess.check_output([lua, "-e", """
        local game = {}
        assert(loadfile("Puzzles.lua"))("BrotherstarChess", game)
        for id, p in ipairs(game.puzzles) do print(id, p.fen, #p.line, p.line[1]) end
    """], cwd=ADDON, text=True)
    for row in originals.splitlines():
        index, fen, length, first = row.split("\t")
        major, capture, checks = features(fen, first)
        peers = samples[int(length)]
        # Prefer the same kind of first move, then a similar number of checks.
        closest = sorted(peers, key=lambda p: (p[0] != major, p[1] != capture, abs(p[2] - checks)))
        placement = statistics.median(p[3] for p in closest[:21])
        entries.append((placement, f"\tgame.puzzles[{index}],\n"))
    return "".join(entry for _, entry in sorted(entries, key=lambda pair: pair[0]))


def generate(rows):
    # Preserve the same quota for each side and mate length before sorting.
    entries = []
    samples = {1: [], 3: []}
    groups = {(color, n): 0 for n in (1, 3) for color in (chess.BLACK, chess.WHITE)}
    seen = set()
    for row in rows:
        if int(row["Popularity"]) < 90 or int(row["NbPlays"]) < 500:
            continue
        if not {"mateIn1", "mateIn2"}.intersection(row["Themes"].split()):
            continue
        board = chess.Board(row["FEN"])
        moves = row["Moves"].split()
        group = (not board.turn, len(moves) - 1)
        if group not in groups or groups[group] == 256:
            continue
        # The first move in the export is the opponent's setup move.
        before = board.board_fen()
        setup = board.push_uci(moves[0]).uci()
        fen = board.fen()
        key = (board.board_fen(), board.turn)
        if key in seen or not board.is_valid():
            continue
        targets = playable(board, [chess.Move.from_uci(m) for m in moves[1:]])
        if not targets:
            continue
        puzzle_id = row["PuzzleId"]
        if not re.fullmatch(r"[A-Za-z0-9]{5}", puzzle_id):
            raise ValueError(puzzle_id)
        seen.add(key)
        line = '", "'.join(moves[1:])
        legal = '", "'.join(targets)
        groups[group] += 1
        rating = int(row["Rating"])
        samples[len(moves) - 1].append((*features(fen, moves[1]), rating))
        entry = (f'\t{{ id = "{puzzle_id}", rating = {rating}, before = "{before}", setup = "{setup}", '
                 f'fen = "{fen}", line = {{ "{line}" }},\n'
                 f'\t\tmoves = {{ "{legal}" }} }},\n')
        entries.append((rating, entry))
        if len(seen) == 1024:
            return ordered(entries, samples)
    raise ValueError("Not enough qualifying puzzles")


if __name__ == "__main__":
    entries = generate(csv.DictReader(sys.stdin))
    (ADDON / "Lichess.lua").write_text(
        "-- Generated by tools/brotherstar/puzzles.py from https://database.lichess.org/#puzzles (CC0).\n"
        "local _, game = ...\ngame.playlist = {\n" + entries + "}\n")
