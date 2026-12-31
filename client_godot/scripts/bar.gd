class_name Bar
## What the client knows, built only from the server's messages. It has no nodes, and `now` is always given.

const NOTICE_MS := 7000
const FLIP_MS := 900
## A slower answer was waiting in a hidden tab, and says nothing about the clock.
const MAX_RTT_MS := 3000
## A shot read this late was waiting in a hidden tab, and is not played from the start.
const LATE_MS := 1000


class Table:
	var id := ""
	var game := ""
	var seat := 0
	var rival := ""
	var rival_elo := 0
	var is_bot := false
	var found_at := 0
	var phase := "WAITING"
	var state := {}
	## Match time in the last update, and when it arrived.
	var match_time := 0
	var updated_at := 0
	var rival_status := "online"
	## Local time, or 0.
	var grace_until := 0
	var flip := {}
	var flip_at := -FLIP_MS
	## Pool: the last shot, when it started and the state it came from. The new state already has its result.
	var shot := {}
	var shot_at := 0
	var before := {}
	## The last foul, until the next shot.
	var foul := {}
	## The turn it gave, by when it starts.
	var foul_turn := 0
	## The GAME_OVER data, or empty.
	var over := {}
	var accepted: Array = [false, false]
	var can_rematch := false
	## Names of the tables and cues that this match opened.
	var opened: Array[String] = []

	func is_flipping(now: int) -> bool:
		return now - flip_at < FLIP_MS

	func is_rolling(now: int) -> bool:
		return not shot.is_empty() and now - shot_at < int(shot["duration_ms"])

	## What the player may see: the state, once the balls stop.
	func shown(now: int) -> Dictionary:
		return before if is_rolling(now) else state

	func match_now(now: int) -> int:
		return match_time + (now - updated_at if phase == "ACTIVE" else 0)

	## In pool the turn starts when the balls stop.
	func has_turn_started(now: int) -> bool:
		return match_now(now) >= int(state.get("turn_starts_at", 0))

	func can_play(now: int) -> bool:
		return is_my_turn() and over.is_empty() and not is_rolling(now) and has_turn_started(now)

	func is_my_turn() -> bool:
		return phase == "ACTIVE" and int(state.get("turn", -1)) == seat

	## Of the turn. The clock stops when the match does.
	func ms_left(now: int) -> int:
		return maxi(0, int(state.get("turn_ends_at", 0)) - match_now(now))

	## While the coin is in the air, the score does not give away the result.
	func score_of(who: int, now: int) -> int:
		var score := int(state.get("score", [0, 0])[who])
		if is_flipping(now) and flip["hit"] and int(flip["seat"]) == who:
			score -= 1
		return score


var user_id := ""
var user_name := ""
## Of pool, that open tables and cues.
var pool_wins := 0
## What the player chose. It may be closed for them: `open_gear` is what counts.
var gear := {"table": PoolTable.FIRST_TABLE, "tool": PoolTable.FIRST_CUE}
var is_choosing_gear := false
## By game: {playing, queued}.
var counts := {}
## The game and when the bot comes, or empty.
var queue := {}
## The code and the game, or empty.
var room := {}
var table: Table
## A code we asked to enter, until the server answers.
var invite := ""
## The player left, and a match that was already on its way has to be left too.
var leaving := false
var notice := ""
var notice_until := 0
## Server time minus local time.
var _offset := 0
## The match we were in before, because its end can arrive later.
var _last_id := ""
var _last_seat := -1


func screen() -> String:
	if not user_id:
		return "connecting"
	if invite:
		return "joining"
	if table:
		return "match"
	if room:
		return "room"
	if queue:
		return "queue"
	return "gear" if is_choosing_gear else "hub"


## The chosen table and cue, or the first ones if they are closed: the browser may remember somebody else's.
func open_gear() -> Dictionary:
	return {
		"table": _open(gear.get("table"), PoolTable.TABLES, PoolTable.FIRST_TABLE),
		"tool": _open(gear.get("tool"), PoolTable.CUES, PoolTable.FIRST_CUE),
	}


func _open(id: Variant, all: Dictionary, first: String) -> String:
	return id if all.has(id) and pool_wins >= all[id]["wins"] else first


## The server only looks at the choice in games that have one.
func with_gear(data: Dictionary) -> Dictionary:
	return data.merged({"gear": open_gear()})


## Returns what has to be answered, as [type, data] pairs.
func apply(type: String, data: Dictionary, now: int) -> Array:
	match type:
		"WELCOME":
			return _enter(data, now)
		"HEARTBEAT":
			if now - int(data["client_time"]) <= MAX_RTT_MS:
				_offset = int(data["server_time"]) - (int(data["client_time"]) + now) / 2
		"NAME_SET":
			user_name = data["name"]
		"LOBBY_STATE":
			for count: Dictionary in data["tables"]:
				counts[count["game"]] = count
		"QUEUE_STATUS":
			queue = {}
			if data["state"] == "waiting":
				_leave_all()
				queue = {"game": data["game"], "bot_at": int(data.get("bot_at", 0)) - _offset}
		"ROOM_STATE":
			_leave_all()
			room = {"code": data["code"], "game": data["game"]}
			if invite == data["code"]:
				invite = ""
		"MATCH_FOUND" when leaving:
			return [["LEAVE_MATCH", {"match_id": data["match_id"]}]]
		"MATCH_FOUND":
			_sit(data, now)
		"STATE_UPDATE" when _is_mine(data):
			_update(data, now)
		"PLAYER_STATUS" when _is_mine(data):
			if int(data["seat"]) != table.seat:
				table.rival_status = data["status"]
				table.grace_until = int(data["grace_until"]) - _offset if data.has("grace_until") else 0
		"GAME_OVER":
			_finish(data, now)
		"REMATCH_STATUS" when _is_mine(data):
			table.accepted = data["accepted"]
			table.can_rematch = data["open"]
		"ERROR":
			tell(data["message"], now)
			# An answer to the invitation, or our own room that expired.
			if invite:
				invite = ""
			elif data["code"] == "ROOM_NOT_FOUND":
				room = {}
	return []


## Goes back to the hub without waiting for the server.
func leave() -> void:
	_leave_all()
	invite = ""
	leaving = true


func tell(text: String, now: int) -> void:
	notice = text
	notice_until = now + NOTICE_MS


func _enter(data: Dictionary, now: int) -> Array:
	user_id = data["user"]["id"]
	user_name = data["user"]["name"]
	_offset = int(data["server_time"]) - now
	var place: String = data["place"]
	# Back at the table, GAME_OVER brings them: it also tells what they opened.
	if place != "match" or not table:
		for count: Dictionary in data["wins"]:
			if count["game"] == "pool":
				pool_wins = int(count["wins"])
	var answers := []
	leaving = false
	if invite:
		answers.append(["JOIN_ROOM", with_gear({"code": invite})])
	elif queue and place == "hub":
		# A cut takes you out of the queue, but the player did not ask to leave.
		answers.append(["JOIN_QUEUE", with_gear({"game": queue["game"]})])
		return answers
	queue = {}
	if place != "room":
		if room and place == "hub" and not invite:
			tell(Strings.ROOM_GONE, now)
		room = {}
	if place != "match" and table:
		# If the server knows how it ended, that arrives next and replaces this.
		if table.over.is_empty():
			tell(Strings.MATCH_GONE, now)
		elif table.over["reason"] == "restart":
			tell(Strings.result(table.over, table.seat), now)
		_stand_up()
	return answers


func _sit(data: Dictionary, now: int) -> void:
	var known := table if _is_mine(data) else null
	_leave_all()
	invite = ""
	notice_until = 0
	table = Table.new()
	table.id = data["match_id"]
	table.game = data["game"]
	table.seat = int(data["seat"])
	table.rival = data["opponent"]["name"]
	table.rival_elo = int(data["opponent"]["elo"])
	table.is_bot = data["opponent"]["is_bot"]
	table.found_at = now
	if known:
		table.flip = known.flip
		table.flip_at = known.flip_at
		table.shot = known.shot
		table.shot_at = known.shot_at
		table.before = known.before
		table.foul = known.foul
		table.foul_turn = known.foul_turn
		table.opened = known.opened


func _update(data: Dictionary, now: int) -> void:
	table.phase = data["phase"]
	var old := table.state
	table.state = data["state"]
	table.match_time = int(data["match_time"])
	# A hidden tab reads it late, but the turn was already running.
	table.updated_at = mini(now, int(data["server_time"]) - _offset)
	for event: Dictionary in data["events"]:
		if event.get("type") == "flip":
			table.flip = event
			table.flip_at = now
		elif event.get("type") == "shot":
			table.shot = event
			table.shot_at = now if now - table.updated_at < LATE_MS else table.updated_at
			table.before = old
			table.foul = {}
		elif event.get("type") == "foul":
			table.foul = event
			table.foul_turn = int(table.state.get("turn_starts_at", 0))
		elif event.get("type") == "timeout":
			table.flip = {}
			table.flip_at = now - FLIP_MS
	# Another turn without its shot: it was lost in a cut, and the foul is old.
	if table.foul_turn != int(table.state.get("turn_starts_at", 0)):
		table.foul = {}


func _finish(data: Dictionary, now: int) -> void:
	if _is_mine(data):
		table.over = data
		table.can_rematch = data["reason"] not in ["restart", "seat_taken"]
		# A bot always wants another one.
		table.accepted = [table.is_bot, table.is_bot]
		table.accepted[table.seat] = false
		if data.has("wins"):
			_count_wins(int(data["wins"]))
	elif data.has("winner") or data["reason"] != "left":
		# It ended while we were away, or because we left.
		tell(Strings.missed_result(data, _last_seat if _last_id == data["match_id"] else -1), now)


func _count_wins(wins: int) -> void:
	for list: Array in [[PoolTable.TABLES, Strings.TABLES], [PoolTable.CUES, Strings.CUES]]:
		for id: String in list[0]:
			var needed: int = list[0][id]["wins"]
			if pool_wins < needed and needed <= wins:
				table.opened.append(list[1][id][0])
	pool_wins = wins


func _is_mine(data: Dictionary) -> bool:
	return table != null and table.id == data["match_id"]


func _leave_all() -> void:
	is_choosing_gear = false
	queue = {}
	room = {}
	_stand_up()


func _stand_up() -> void:
	if table:
		_last_id = table.id
		_last_seat = table.seat
	table = null
