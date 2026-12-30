class_name MatchScreen
extends TableScreen
## A match of heads or tails.

const COIN := Vector2(320, 150)
const RADIUS := 44.0

var _scores: Array[Label] = []
var _face: Label
var _heads: Button
var _tails: Button


func _init() -> void:
	super()
	for i in 2:
		_scores.append(_label(Rect2(20 + i * 400, 40, 200, 70), 54, HORIZONTAL_ALIGNMENT_CENTER, GOLD))
	_face = _label(Rect2(COIN - Vector2(50, 20), Vector2(100, 40)), 20, HORIZONTAL_ALIGNMENT_CENTER, NIGHT)
	_heads = _button("heads", Strings.HEADS, Rect2(170, 256, 140, 48), _pick.bind("heads"))
	_tails = _button("tails", Strings.TAILS, Rect2(330, 256, 140, 48), _pick.bind("tails"))


func _pick(side: String) -> void:
	_act({"type": "pick", "side": side})


func _is_busy() -> bool:
	return _table.is_flipping(_now)


func refresh(bar: Bar, now: int) -> void:
	super(bar, now)
	var me := _table.seat
	_scores[0].text = str(_table.score_of(me, now))
	_scores[1].text = str(_table.score_of(1 - me, now))
	for button: Button in [_heads, _tails]:
		button.visible = not _has_ended()
		button.disabled = _is_busy() or not _table.is_my_turn()
	_face.text = "" if _is_busy() or _table.flip.is_empty() else Strings.side(_table.flip["side"])


func _show_turn() -> void:
	_detail.text = Strings.FIRST_TO
	if not _table.flip.is_empty():
		var mine := int(_table.flip["seat"]) == _table.seat
		if _is_busy():
			var picked := Strings.side(_table.flip["picked"]).to_lower()
			_status.text = Strings.I_CALL % picked if mine else Strings.RIVAL_CALLS % [_table.rival, picked]
			_detail.text = ""
			return
		var side := Strings.side(_table.flip["side"]).to_lower()
		if mine:
			_detail.text = (Strings.I_HIT if _table.flip["hit"] else Strings.I_MISS) % side
		else:
			_detail.text = (Strings.RIVAL_HIT if _table.flip["hit"] else Strings.RIVAL_MISS) % [side, _table.rival]
	if _show_stopped():
		return
	var seconds := ceili(_table.ms_left(_now) / 1000.0)
	_status.text = Strings.YOUR_TURN % seconds if _table.is_my_turn() else Strings.RIVAL_TURN % [_table.rival, seconds]


func _draw() -> void:
	if not _table:
		return
	var width := RADIUS
	if _is_busy():
		width = maxf(3.0, absf(cos((_now - _table.flip_at) / 60.0)) * RADIUS)
	draw_set_transform(COIN, 0.0, Vector2(width / RADIUS, 1.0))
	draw_circle(Vector2.ZERO, RADIUS, GOLD.darkened(0.3))
	draw_circle(Vector2.ZERO, RADIUS - 5, GOLD)
	draw_set_transform(Vector2.ZERO)
