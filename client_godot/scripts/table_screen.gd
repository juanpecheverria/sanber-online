class_name TableScreen
extends Screen
## What every game has around its table: the players, leaving, the end and the rematch.

## A rival that answers right away should not flash as missing.
const PATIENCE_MS := 1000
const SURE_MS := 3000

var _names: Array[Label] = []
var _status: Label
var _detail: Label
var _code: Label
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
	_status = _label(Rect2(20, 200, 600, 28), 19)
	_detail = _label(Rect2(20, 226, 600, 24), 14, HORIZONTAL_ALIGNMENT_CENTER, DIM)
	_code = _label(Rect2(440, 334, 192, 20), 12, HORIZONTAL_ALIGNMENT_RIGHT, DIM)
	_rematch = _button("rematch", Strings.REMATCH, Rect2(150, 256, 160, 48), _ask_rematch)
	_back = _button("back", Strings.TO_BAR, Rect2(330, 256, 160, 48), func() -> void: asked.emit("leave", {}), false)
	_leave = _button("leave", Strings.LEAVE, Rect2(265, 12, 110, 36), _ask_leave, false)


## Something is being shown that ends in the state we already have, so its result has to wait.
func _is_busy() -> bool:
	return false


## The texts while playing. `_show_stopped` has the ones for when nobody can play.
func _show_turn() -> void:
	pass


func _act(action: Dictionary) -> void:
	asked.emit("PLAYER_ACTION", {"match_id": _table.id, "action": action})


func _ask_rematch() -> void:
	asked.emit("REMATCH", {"match_id": _table.id, "accept": true})


## Leaving loses the match, so it takes two touches.
func _ask_leave() -> void:
	if _table.phase == "WAITING" or _now < _sure_until:
		_sure_until = 0
		asked.emit("leave", {})
	else:
		_sure_until = _now + SURE_MS


func _has_ended() -> bool:
	return not _table.over.is_empty() and not _is_busy()


func refresh(bar: Bar, now: int) -> void:
	if not _table or _table.id != bar.table.id:
		_sure_until = 0
	_table = bar.table
	_now = now
	var ended := _has_ended()
	_names[0].text = Strings.YOU % bar.user_name
	_names[1].text = Strings.BOT % _table.rival if _table.is_bot else Strings.RIVAL % [_table.rival, _table.rival_elo]
	_code.text = Strings.MATCH_CODE % _table.id.left(8)
	for button: Button in [_rematch, _back]:
		button.visible = ended
	_rematch.disabled = not _table.can_rematch or _table.accepted[_table.seat]
	_leave.visible = not ended
	_leave.text = Strings.LEAVE_WAITING if _table.phase == "WAITING" else Strings.LEAVE_SURE if now < _sure_until else Strings.LEAVE
	if ended:
		_show_end(_table.seat)
	else:
		_show_turn()
	queue_redraw()


## Says why nobody can play, if that is the case.
func _show_stopped() -> bool:
	match _table.phase:
		"WAITING":
			var late := _now - _table.found_at > PATIENCE_MS and _table.rival_status != "online"
			_status.text = Strings.WAITING_RIVAL % _table.rival if late else Strings.STARTING
		"PAUSED":
			var left := ceili(maxi(0, _table.grace_until - _now) / 1000.0)
			_status.text = Strings.RIVAL_CUT % [_table.rival, left] if _table.grace_until else Strings.PAUSED
		_:
			return false
	return true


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
