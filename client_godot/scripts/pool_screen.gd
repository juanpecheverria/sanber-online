class_name PoolScreen
extends TableScreen
## A match of pool: draws the table, plays the shots back and lets you aim.

## What is being dragged: the cue, the power bar, the cue ball, or the aim (only with a finger).
enum Grab { NONE, PULL, BAR, CUE_BALL, TURN }

const PIXELS_PER_METRE := 272.0
const ORIGIN := Vector2(80, 47)
const BALL := PoolTable.RADIUS * PIXELS_PER_METRE
const FIELD := Rect2(ORIGIN, Vector2(PoolTable.LENGTH, PoolTable.WIDTH) * PIXELS_PER_METRE)
const POWER_BAR := Rect2(14, 60, 36, 240)
const END_PANEL := Rect2(149, 110, 400, 140)
## Above this there are only names and buttons.
const TOP := 32.0
## How far to pull for full power, and how much is still zero.
const PULL := 120.0
const DEAD := 5.0
const MOUSE_REACH := 12.0
const FINGER_REACH := 26.0
## A finger that moves less than this is a tap.
const TAP := 5.0
## The server answers sooner. Past this, the shot was lost and can be tried again.
const ANSWER_MS := 1500

const CLOTH := Color("2f7d4f")
const CUSHION := Color("245f3d")
const HOLE := Color("0c0a10")
const STICK := Color("d9a866")
const BAD := Color("d9483b")
const COLORS: Array[Color] = [
	Color("f2c230"), Color("2d5fd0"), Color("d9362e"), Color("7a3fa8"), Color("ef7d22"), Color("1fa36a"), Color("8a2a2a"), Color("17151c"),
]
const EIGHT := 8

var _groups: Array[Label] = []
## As they are seen now, in metres, or null.
var _balls: Array = []
var _can_play := false
var _grab := Grab.NONE
var _from := Vector2.ZERO
var _finger := -1
## The mouse, or null while playing with a finger.
var _mouse: Variant = null
var _angle := 0.0
var _turned_from := 0.0
var _moved := false
var _power := 0.0
## The cue ball where the player just left it, until the server answers.
var _cue_ball := Vector2.ZERO
var _placed_on := {}
var _placed_at := -ANSWER_MS
var _shot_on := {}
var _shot_at := -ANSWER_MS


func _init() -> void:
	super()
	for i in 2:
		var align := HORIZONTAL_ALIGNMENT_RIGHT if i else HORIZONTAL_ALIGNMENT_LEFT
		_move(_names[i], Rect2(8 + i * 374, 1, 250, 17), 13)
		_names[i].horizontal_alignment = align
		_groups.append(_label(Rect2(8 + i * 374, 17, 250, 14), 10, align, DIM))
	_move(_code, Rect2(6, 344, 104, 15), 10)
	_code.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT
	_leave.position = Vector2(267, 2)
	_leave.size = Vector2(106, 28)
	_rematch.position = Vector2(183, 190)
	_back.position = Vector2(355, 190)


func _align(align: HorizontalAlignment) -> void:
	_status.horizontal_alignment = align
	_detail.horizontal_alignment = align


func _move(label: Label, rect: Rect2, font_size: int) -> void:
	label.add_theme_font_size_override("font_size", font_size)
	label.position = rect.position
	label.size = rect.size


func _is_busy() -> bool:
	return _table.is_rolling(_now)


func refresh(bar: Bar, now: int) -> void:
	if not _table or _table.id != bar.table.id:
		_angle = 0.0
	super(bar, now)
	var shown := _table.shown(now)
	var on_table: Array = shown.get("balls", [])
	_balls = PoolTable.during(_table.shot, on_table, now - _table.shot_at) if _is_busy() else PoolTable.points(on_table)
	_can_play = _table.can_play(now) and not _is_waiting(_shot_on, _shot_at) and not _balls.is_empty() and _balls[0] != null
	if not _can_play:
		_grab = Grab.NONE
		_power = 0.0
	else:
		if _grab == Grab.CUE_BALL or _is_waiting(_placed_on, _placed_at):
			_balls[0] = _cue_ball
		if _grab == Grab.NONE and _mouse != null and _is_on_table(_mouse):
			_aim_at(_mouse)
	var open: bool = shown.get("groups") == null
	for label in _groups:
		label.text = Strings.OPEN_TABLE if open and not _balls.is_empty() else ""
	for i in 2:
		var is_turn: bool = not _has_ended() and int(shown.get("turn", -1)) == (_table.seat if i == 0 else 1 - _table.seat)
		_names[i].add_theme_color_override("font_color", GOLD if is_turn else CREAM)


## Nothing new came since we sent something.
func _is_waiting(state: Dictionary, at: int) -> bool:
	return is_same(state, _table.state) and _now - at < ANSWER_MS


func _show_end(me: int) -> void:
	super(me)
	_align(HORIZONTAL_ALIGNMENT_CENTER)
	_move(_status, Rect2(END_PANEL.position + Vector2(8, 14), Vector2(384, 28)), 16)
	_move(_detail, Rect2(END_PANEL.position + Vector2(8, 44), Vector2(384, 24)), 12)


## On the left, because the middle pocket gets in the way.
func _show_turn() -> void:
	_align(HORIZONTAL_ALIGNMENT_LEFT)
	_move(_status, Rect2(116, 329, 516, 16), 13)
	_move(_detail, Rect2(116, 344, 516, 15), 11)
	_detail.text = "" if _is_busy() else _hint()
	if _show_stopped():
		return
	var seconds := ceili(_table.ms_left(_now) / 1000.0)
	if _is_busy():
		_status.text = Strings.MY_SHOT if int(_table.shot["seat"]) == _table.seat else Strings.RIVAL_SHOT % _table.rival
	elif not _table.has_turn_started(_now):
		_status.text = Strings.BALLS_ROLLING
	else:
		_status.text = Strings.POOL_TURN % seconds if _table.is_my_turn() else Strings.RIVAL_TURN % [_table.rival, seconds]


func _hint() -> String:
	var parts: Array[String] = []
	if not _table.foul.is_empty():
		var texts := Strings.MY_FOUL if int(_table.foul["seat"]) == _table.seat else Strings.RIVAL_FOUL
		parts.append(texts.get(_table.foul["reason"], ""))
	if _table.is_my_turn():
		if _table.state["ball_in_hand"]:
			parts.append(Strings.BALL_IN_HAND)
		elif parts.is_empty():
			parts.append(Strings.HOW_TO_TOUCH if DisplayServer.is_touchscreen_available() else Strings.HOW_TO_MOUSE)
	return ". ".join(parts)


# Controls

func _input(event: InputEvent) -> void:
	# Buttons need the mouse that Godot makes up from a finger. Aiming does not.
	if not _table or not is_visible_in_tree() or event.device == InputEvent.DEVICE_ID_EMULATION:
		return
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		var at: Vector2 = make_input_local(event).position
		_mouse = at
		if event.pressed:
			_press(at, false)
		else:
			_release(at)
	elif event is InputEventMouseMotion:
		_mouse = make_input_local(event).position
		_drag(_mouse)
	elif event is InputEventScreenTouch:
		var at: Vector2 = make_input_local(event).position
		if event.pressed and _finger < 0:
			_finger = event.index
			_mouse = null
			_press(at, true)
		elif not event.pressed and event.index == _finger:
			_finger = -1
			if event.canceled:
				_grab = Grab.NONE
				_power = 0.0
			else:
				_release(at)
	elif event is InputEventScreenDrag and event.index == _finger:
		_drag(make_input_local(event).position)


func _is_on_table(at: Vector2) -> bool:
	return FIELD.grow(13).has_point(at)


func _press(at: Vector2, with_finger: bool) -> void:
	if not _can_play or at.y < TOP:
		return
	_from = at
	_power = 0.0
	_moved = false
	if POWER_BAR.grow(8).has_point(at):
		_grab = Grab.BAR
	elif _table.state["ball_in_hand"] and at.distance_to(_on_screen(_balls[0])) < (FINGER_REACH if with_finger else MOUSE_REACH):
		_grab = Grab.CUE_BALL
		_cue_ball = _balls[0]
	elif with_finger:
		_grab = Grab.TURN
		_turned_from = _angle
	else:
		if _is_on_table(at):
			_aim_at(at)
		_grab = Grab.PULL


func _drag(at: Vector2) -> void:
	match _grab:
		Grab.PULL:
			_power = _power_of((_from - at).dot(Vector2.from_angle(_angle)), PULL)
		Grab.BAR:
			# Pressing low leaves less room, but full power has to be there.
			_power = _power_of(at.y - _from.y, clampf(POWER_BAR.end.y - _from.y, 40.0, PULL))
		Grab.CUE_BALL:
			_cue_ball = PoolTable.inside(_on_cloth(at))
		Grab.TURN:
			_moved = _moved or at.distance_to(_from) > TAP
			if _moved:
				# It turns as much as the finger does, so far from the ball it is finer, and nothing jumps.
				var cue := _on_screen(_balls[0])
				_angle = wrapf(_turned_from + angle_difference((_from - cue).angle(), (at - cue).angle()), -PI, PI)


func _release(at: Vector2) -> void:
	_drag(at)
	var grab := _grab
	_grab = Grab.NONE
	match grab:
		Grab.PULL, Grab.BAR:
			if _power > 0:
				_shot_on = _table.state
				_shot_at = _now
				_can_play = false
				_act({"type": "shot", "angle": _angle, "power": _power, "spin": {"x": 0, "y": 0}})
			_power = 0.0
		Grab.CUE_BALL:
			if PoolTable.is_free(_balls, _cue_ball):
				_placed_on = _table.state
				_placed_at = _now
				_act({"type": "place_cue", "x": _cue_ball.x, "y": _cue_ball.y})
		Grab.TURN:
			if not _moved:
				_aim_at(at)


## Back to zero cancels, so close to it is zero too.
func _power_of(pulled: float, reach: float) -> float:
	return clampf((pulled - DEAD) / (reach - DEAD), 0.0, 1.0)


func _aim_at(at: Vector2) -> void:
	var to := at - _on_screen(_balls[0])
	if to.length() > BALL:
		_angle = to.angle()


func _on_screen(at: Vector2) -> Vector2:
	return ORIGIN + at * PIXELS_PER_METRE


func _on_cloth(at: Vector2) -> Vector2:
	return (at - ORIGIN) / PIXELS_PER_METRE


## For the browser tests: what is seen, and where to touch.
func report(on_page: Callable) -> Dictionary:
	if not _table or _balls.is_empty():
		return {}
	var field: Rect2 = on_page.call(Rect2(global_position + FIELD.position, FIELD.size))
	var bar: Rect2 = on_page.call(Rect2(global_position + POWER_BAR.position, POWER_BAR.size))
	return {
		"balls": _balls.map(func(b: Variant) -> Variant: return [b.x, b.y] if b != null else null),
		"rolling": _is_busy(), "can_play": _can_play, "in_hand": _table.state["ball_in_hand"], "angle": _angle, "power": _power,
		"field": [field.position.x, field.position.y, field.size.x, field.size.y], "bar": [bar.position.x, bar.position.y, bar.size.x, bar.size.y],
	}


# Drawing. Placeholders until the final art.

func _draw() -> void:
	if not _table:
		return
	draw_rect(FIELD.grow(13), WOOD)
	draw_rect(FIELD.grow(6), CUSHION)
	draw_rect(FIELD, CLOTH)
	for pocket in PoolTable.pockets():
		draw_circle(_on_screen(Vector2(pocket.x, pocket.y)), pocket.z * PIXELS_PER_METRE, HOLE)
	_draw_power()
	_draw_left()
	if _can_play and _grab != Grab.CUE_BALL:
		_draw_aim()
	for id in _balls.size():
		if _balls[id] != null:
			_draw_ball(_on_screen(_balls[id]), id, BALL)
	if _can_play:
		if _grab == Grab.CUE_BALL and not PoolTable.is_free(_balls, _cue_ball):
			draw_arc(_on_screen(_balls[0]), BALL + 3, 0, TAU, 24, BAD, 2)
		elif _table.state["ball_in_hand"]:
			draw_arc(_on_screen(_balls[0]), BALL + 3, 0, TAU, 24, GOLD, 1)
	if _has_ended():
		draw_rect(END_PANEL, NIGHT)
		draw_rect(END_PANEL, GOLD, false, 2)


func _draw_ball(at: Vector2, id: int, radius: float) -> void:
	if id == 0:
		draw_circle(at, radius, CREAM)
		return
	var color := COLORS[(id - 1) % COLORS.size()]
	if id < EIGHT:
		draw_circle(at, radius, color)
	elif id == EIGHT:
		draw_circle(at, radius, color)
		draw_circle(at, radius * 0.45, CREAM)
	else:
		draw_circle(at, radius, CREAM)
		draw_rect(Rect2(at - Vector2(radius * 0.92, radius * 0.45), Vector2(radius * 1.84, radius * 0.9)), color)


func _draw_aim() -> void:
	var direction := Vector2.from_angle(_angle)
	var cue := _on_screen(_balls[0])
	var contact := _on_screen(PoolTable.first_contact(_balls, direction))
	draw_line(cue, contact, Color(CREAM, 0.6), 1)
	draw_arc(contact, BALL, 0, TAU, 24, Color(CREAM, 0.8), 1)
	var tip := cue - direction * (BALL + 4 + _power * 50)
	draw_line(tip, tip - direction * 130, STICK, 4)
	draw_line(tip, tip - direction * 4, CREAM, 4)


func _draw_power() -> void:
	draw_rect(POWER_BAR, NIGHT)
	draw_rect(Rect2(POWER_BAR.position, Vector2(POWER_BAR.size.x, POWER_BAR.size.y * _power)), GOLD.lerp(BAD, _power))
	draw_rect(POWER_BAR, GOLD if _can_play else WOOD, false, 2)


## The balls each player still has to pocket.
func _draw_left() -> void:
	var groups: Variant = _table.shown(_now).get("groups")
	if groups == null:
		return
	for i in 2:
		var first: int = 1 if groups[_table.seat if i == 0 else 1 - _table.seat] == "solids" else 9
		var left := range(first, first + 7).filter(func(id: int) -> bool: return _balls[id] != null)
		if left.is_empty():
			left = [EIGHT]
		for place in left.size():
			_draw_ball(Vector2(14 + place * 12 if i == 0 else 626 - place * 12, 24), left[place], 5)
