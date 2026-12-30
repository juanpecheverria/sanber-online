class_name MatchScreen
extends Screen
## A match of heads or tails, its end and the rematch.

const COIN := Vector2(320, 150)
const RADIUS := 44.0
## A rival that answers right away should not flash as missing.
const PATIENCE_MS := 1000
const SURE_MS := 3000

var _names: Array[Label] = []
var _scores: Array[Label] = []
var _face: Label
var _status: Label
var _detail: Label
var _code: Label
var _heads: Button
var _tails: Button
var _rematch: Button
var _back: Button
var _leave: Button
var _table: Bar.Table
var _now := 0
var _sure_until := 0


func _init() -> void:
	super()
	for i in 2:
		_names.append(_label(Rect2(20 + i * 400, 14, 200, 24), 16))
		_scores.append(_label(Rect2(20 + i * 400, 40, 200, 70), 54, HORIZONTAL_ALIGNMENT_CENTER, GOLD))
	_face = _label(Rect2(COIN - Vector2(50, 20), Vector2(100, 40)), 20, HORIZONTAL_ALIGNMENT_CENTER, NIGHT)
	_status = _label(Rect2(20, 200, 600, 28), 19)
	_detail = _label(Rect2(20, 226, 600, 24), 14, HORIZONTAL_ALIGNMENT_CENTER, DIM)
	_code = _label(Rect2(440, 334, 192, 20), 12, HORIZONTAL_ALIGNMENT_RIGHT, DIM)
	_heads = _button("heads", Strings.HEADS, Rect2(170, 256, 140, 48), _pick.bind("heads"))
	_tails = _button("tails", Strings.TAILS, Rect2(330, 256, 140, 48), _pick.bind("tails"))
	_rematch = _button("rematch", Strings.REMATCH, Rect2(150, 256, 160, 48), _ask_rematch)
	_back = _button("back", Strings.TO_BAR, Rect2(330, 256, 160, 48), func() -> void: asked.emit("leave", {}), false)
	_leave = _button("leave", Strings.LEAVE, Rect2(265, 12, 110, 36), _ask_leave, false)


func _pick(side: String) -> void:
	asked.emit("PLAYER_ACTION", {"match_id": _table.id, "action": {"type": "pick", "side": side}})


func _ask_rematch() -> void:
	asked.emit("REMATCH", {"match_id": _table.id, "accept": true})


## Leaving loses the match, so it takes two touches.
func _ask_leave() -> void:
	if _table.phase == "WAITING" or _now < _sure_until:
		_sure_until = 0
		asked.emit("leave", {})
	else:
		_sure_until = _now + SURE_MS


func refresh(bar: Bar, now: int) -> void:
	if not _table or _table.id != bar.table.id:
		_sure_until = 0
	_table = bar.table
	_now = now
	var me := _table.seat
	var flipping := _table.is_flipping(now)
	var ended := not _table.over.is_empty() and not flipping
	_names[0].text = Strings.YOU % bar.user_name
	_names[1].text = Strings.BOT % _table.rival if _table.is_bot else Strings.RIVAL % [_table.rival, _table.rival_elo]
	_scores[0].text = str(_table.score_of(me, now))
	_scores[1].text = str(_table.score_of(1 - me, now))
	_code.text = Strings.MATCH_CODE % _table.id.left(8)
	for button: Button in [_heads, _tails]:
		button.visible = not ended
		button.disabled = flipping or not _table.is_my_turn()
	for button: Button in [_rematch, _back]:
		button.visible = ended
	_rematch.disabled = not _table.can_rematch or _table.accepted[me]
	_leave.visible = not ended
	_leave.text = Strings.LEAVE_WAITING if _table.phase == "WAITING" else Strings.LEAVE_SURE if now < _sure_until else Strings.LEAVE
	if ended:
		_show_end(me)
	else:
		_show_turn(now, flipping)
	_face.text = "" if flipping or _table.flip.is_empty() else Strings.side(_table.flip["side"])
	queue_redraw()


func _show_turn(now: int, flipping: bool) -> void:
	_detail.text = Strings.FIRST_TO
	if not _table.flip.is_empty():
		var mine := int(_table.flip["seat"]) == _table.seat
		if flipping:
			var picked := Strings.side(_table.flip["picked"]).to_lower()
			_status.text = Strings.I_CALL % picked if mine else Strings.RIVAL_CALLS % [_table.rival, picked]
			_detail.text = ""
			return
		var side := Strings.side(_table.flip["side"]).to_lower()
		if mine:
			_detail.text = (Strings.I_HIT if _table.flip["hit"] else Strings.I_MISS) % side
		else:
			_detail.text = (Strings.RIVAL_HIT if _table.flip["hit"] else Strings.RIVAL_MISS) % [side, _table.rival]
	match _table.phase:
		"WAITING":
			var late := now - _table.found_at > PATIENCE_MS and _table.rival_status != "online"
			_status.text = Strings.WAITING_RIVAL % _table.rival if late else Strings.STARTING
		"PAUSED":
			var left := ceili(maxi(0, _table.grace_until - now) / 1000.0)
			_status.text = Strings.RIVAL_CUT % [_table.rival, left] if _table.grace_until else Strings.PAUSED
		_:
			var seconds := ceili(_table.ms_left(now) / 1000.0)
			_status.text = Strings.YOUR_TURN % seconds if _table.is_my_turn() else Strings.RIVAL_TURN % [_table.rival, seconds]


func _show_end(me: int) -> void:
	_status.text = ". ".join([Strings.outcome(_table.over, me), Strings.why(_table.over, me)].filter(func(s: String) -> bool: return s != ""))
	var lines: Array[String] = []
	if _table.over.has("elo"):
		lines.append(Strings.elo(_table.over))
	if not _table.can_rematch:
		lines.append(Strings.NO_REMATCH)
	elif _table.accepted[me]:
		lines.append(Strings.ASKED_REMATCH % _table.rival)
	elif _table.accepted[1 - me] and not _table.is_bot:
		lines.append(Strings.RIVAL_WANTS % _table.rival)
	_detail.text = "  ·  ".join(lines)


func _draw() -> void:
	if not _table:
		return
	var width := RADIUS
	if _table.is_flipping(_now):
		width = maxf(3.0, absf(cos((_now - _table.flip_at) / 60.0)) * RADIUS)
	draw_set_transform(COIN, 0.0, Vector2(width / RADIUS, 1.0))
	draw_circle(Vector2.ZERO, RADIUS, GOLD.darkened(0.3))
	draw_circle(Vector2.ZERO, RADIUS - 5, GOLD)
	draw_set_transform(Vector2.ZERO)
