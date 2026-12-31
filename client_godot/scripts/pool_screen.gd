class_name PoolScreen
extends TableScreen
## A match of pool: draws the table, plays the shots back and lets you aim.

## What is being dragged: the cue, the power bar, the cue ball, the aim (only with a finger), the point the tip hits,
## or that same point from anywhere (with the right button).
enum Grab { NONE, PULL, BAR, CUE_BALL, TURN, TIP, FAR_TIP }

const PIXELS_PER_METRE := 272.0
const ORIGIN := Vector2(80, 47)
const BALL := PoolTable.RADIUS * PIXELS_PER_METRE
const FIELD := Rect2(ORIGIN, Vector2(PoolTable.LENGTH, PoolTable.WIDTH) * PIXELS_PER_METRE)
const POWER_BAR := Rect2(14, 104, 36, 196)
## The cue ball that opens the selector, and the big one inside it.
const SPIN_BUTTON := Vector2(32, 72)
const SPIN_BUTTON_SIZE := 20.0
const BIG_BALL := Vector2(172, 183)
const BIG_BALL_SIZE := 70.0
## After choosing the spin the mouse is somewhere else. Until it moves this much, the aim stays.
const KEEP_AIM := 10.0
const END_PANEL := Rect2(149, 110, 400, 140)
## Above this there are only names and buttons.
const TOP := 32.0
## How far to pull for full power, and how much is still zero.
const PULL := 120.0
const DEAD := 5.0
## However little room there is behind the cue, full power has to fit.
const SHORTEST_PULL := 40.0
const STICK_LENGTH := 130.0
## How far from the cue a finger still grabs it.
const STICK_REACH := 22.0
## Most shots are soft, so the first half of the way is for them: half of it is about a third of the power.
const POWER_CURVE := 1.5
const MOUSE_REACH := 12.0
const FINGER_REACH := 26.0
## A finger that moves less than this is a tap.
const TAP := 5.0
## The server answers sooner. Past this, the shot was lost and can be tried again.
const ANSWER_MS := 1500
const FALL_MS := 260.0
const BANNER_MS := 1500
const BANNER_FADE_MS := 250.0
## Between two frames. After a hidden tab there is nothing to catch up with.
const MAX_FRAME_MS := 50
## Radians per second. Faster than this, a ball seems to flicker instead of turning.
const MAX_TURNING := 60.0
## Half the angle of what is painted on each ball. From any side, stripes show much more white than solids.
const SPOT := 0.38
const DOT := 0.25
const STRIPE_CAP := 1.0

const CLOTHS := {"back": Color("2a7a74"), "house": Color("2f7d4f"), "worn": Color("7a7550"), "tournament": Color("4a5f8a")}
const SHADOW := Color(0, 0, 0, 0.3)
const HOLE := Color("0c0a10")
## The shaft and the handle of each cue.
const STICKS := {
	"bar": [Color("d9a866"), Color("8a5a34")], "light": [Color("f0dfb0"), Color("c9a86a")],
	"breaker": [Color("8a5a3c"), Color("2e2320")], "master": [Color("e8c890"), Color("8a2436")],
}
## This one shows where it aims only up to here.
const SHORT_LINE := {"master": 70.0}
const BAD := Color("d9483b")
const MARK := Color("d98a7a")
const COLORS: Array[Color] = [
	Color("f2c230"), Color("2d5fd0"), Color("d9362e"), Color("7a3fa8"), Color("ef7d22"), Color("1fa36a"), Color("8a2a2a"), Color("17151c"),
]
const EIGHT := 8

var _groups: Array[Label] = []
var _cues: Array[Label] = []
var _where: Label
var _opened: Label
var _on := PoolTable.FIRST_TABLE
var _cue_id := PoolTable.FIRST_CUE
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
var _pull := PULL
## How far it was pulled, from 0 to 1.
var _power := 0.0
## The cue ball where the player just left it, until the server answers.
var _cue_ball := Vector2.ZERO
var _placed_on := {}
var _placed_at := -ANSWER_MS
var _shot_on := {}
var _shot_at := -ANSWER_MS
## Where the tip hits, in radii: x to the right of the shooter, y up.
var _spin := Vector2.ZERO
var _spin_from := Vector2.ZERO
var _is_choosing := false
## The turn it was chosen for.
var _spin_turn := -1
var _kept_at: Variant = null
## How each ball is turned. Only for the eyes: with "reduce motion" they stay still.
var _turned: Array[Basis] = []
var _drawn_at := 0
var is_calm := false
var _banner: Label
var _banner_at := -BANNER_MS
var _told_turn := -1


func _init() -> void:
	super()
	for i in 2:
		var align := HORIZONTAL_ALIGNMENT_RIGHT if i else HORIZONTAL_ALIGNMENT_LEFT
		_move(_names[i], Rect2(8 + i * 374, 1, 250, 17), 13)
		_names[i].horizontal_alignment = align
		_groups.append(_label(Rect2(8 + i * 374, 17, 250, 14), 10, align, DIM))
		_cues.append(_label(Rect2(108 + i * 274, 17, 150, 14), 10, HORIZONTAL_ALIGNMENT_LEFT if i else HORIZONTAL_ALIGNMENT_RIGHT, DIM))
	_where = _label(Rect2(462, 329, 170, 16), 11, HORIZONTAL_ALIGNMENT_RIGHT, DIM)
	_opened = _label(Rect2(END_PANEL.position + Vector2(8, 57), Vector2(384, 18)), 12, HORIZONTAL_ALIGNMENT_CENTER, GOLD)
	_move(_code, Rect2(6, 344, 104, 15), 10)
	_code.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT
	_leave.position = Vector2(267, 2)
	_leave.size = Vector2(106, 28)
	_rematch.position = Vector2(183, 190)
	_back.position = Vector2(355, 190)
	_label(Rect2(0, 302, 64, 14), 10, HORIZONTAL_ALIGNMENT_CENTER, DIM).text = Strings.POWER
	_banner = _label(Rect2(199, 96, 300, 34), 18)
	var box := StyleBoxFlat.new()
	box.bg_color = Color(NIGHT, 0.85)
	_banner.add_theme_stylebox_override("normal", box)
	_banner.visible = false
	_reset_balls()


func _reset_balls() -> void:
	_turned.clear()
	for id in 16:
		_turned.append(Basis.IDENTITY)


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
		_spin_turn = -1
		_told_turn = -1
		_banner_at = now - BANNER_MS
		_reset_balls()
	super(bar, now)
	_show_gear()
	_turn_balls()
	_start_turn()
	var shown := _table.shown(now)
	var on_table: Array = shown.get("balls", [])
	_balls = PoolTable.during(_table.shot, on_table, now - _table.shot_at) if _is_busy() else PoolTable.points(on_table)
	_can_play = _table.can_play(now) and not _is_waiting(_shot_on, _shot_at) and not _balls.is_empty() and _balls[0] != null
	if not _can_play:
		_grab = Grab.NONE
		_power = 0.0
		_is_choosing = false
	else:
		if _grab == Grab.CUE_BALL or _is_waiting(_placed_on, _placed_at):
			_balls[0] = _cue_ball
		if _kept_at != null and (_mouse == null or _mouse.distance_to(_kept_at) > KEEP_AIM):
			_kept_at = null
		if _grab == Grab.NONE and not _is_choosing and _mouse != null and _is_on_table(_mouse):
			_aim_at(_mouse)
	_show_banner()
	var open: bool = shown.get("groups") == null
	for label in _groups:
		label.text = Strings.OPEN_TABLE if open and not _balls.is_empty() else ""
	for i in 2:
		var is_turn: bool = not _has_ended() and int(shown.get("turn", -1)) == (_table.seat if i == 0 else 1 - _table.seat)
		_names[i].add_theme_color_override("font_color", GOLD if is_turn else CREAM)


func _show_gear() -> void:
	_on = _table.state.get("table", PoolTable.FIRST_TABLE)
	var cues: Array = _table.state.get("cues", [PoolTable.FIRST_CUE, PoolTable.FIRST_CUE])
	_cue_id = cues[_table.seat]
	_where.text = Strings.TABLES[_on][0]
	for i in 2:
		_cues[i].text = Strings.CUE % Strings.CUES[cues[_table.seat if i == 0 else 1 - _table.seat]][0]
	_opened.visible = _has_ended() and not _table.opened.is_empty()
	_opened.text = Strings.OPENED % ", ".join(_table.opened)


## The spin is for one shot only. Moving the cue ball or a pause do not start another turn.
func _start_turn() -> void:
	var start := int(_table.state.get("turn_starts_at", -1))
	if start != _spin_turn:
		_spin_turn = start
		_spin = Vector2.ZERO
		_is_choosing = false


func _turn_balls() -> void:
	var elapsed := clampi(_now - _drawn_at, 0, MAX_FRAME_MS) / 1000.0
	_drawn_at = _now
	if is_calm or not _is_busy():
		return
	for id in _turned.size():
		var turning := PoolTable.turning(_table.shot["keyframes"][id], _now - _table.shot_at)
		if turning:
			_turned[id] = (Basis(turning.normalized(), minf(turning.length(), MAX_TURNING) * elapsed) * _turned[id]).orthonormalized()


## Tells whose turn it is when it changes, without getting in the way.
func _show_banner() -> void:
	if not _is_busy() and _table.phase == "ACTIVE" and _table.over.is_empty():
		var turn := int(_table.state["turn"])
		if turn != _told_turn:
			_told_turn = turn
			_banner_at = _now
			var text := Strings.BANNER_MINE if turn == _table.seat else Strings.BANNER_RIVAL % _table.rival
			_banner.text = text if _table.foul.is_empty() else Strings.BANNER_FOUL % text
			_banner.add_theme_color_override("font_color", CREAM if _table.foul.is_empty() else Color("ff8a70"))
	var shown := _now - _banner_at
	_banner.visible = shown < BANNER_MS and _grab == Grab.NONE and not _is_choosing and not _is_busy() and _table.over.is_empty()
	_banner.modulate.a = 1.0 if is_calm else clampf(minf(shown, BANNER_MS - shown) / BANNER_FADE_MS, 0.0, 1.0)


## Nothing new came since we sent something.
func _is_waiting(state: Dictionary, at: int) -> bool:
	return is_same(state, _table.state) and _now - at < ANSWER_MS


func _show_end(me: int) -> void:
	super(me)
	_align(HORIZONTAL_ALIGNMENT_CENTER)
	_move(_status, Rect2(END_PANEL.position + Vector2(8, 14), Vector2(384, 28)), 16)
	_move(_detail, Rect2(END_PANEL.position + Vector2(8, 40), Vector2(384, 20)), 12)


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
	if _is_choosing or _grab == Grab.FAR_TIP:
		return Strings.SPIN_HELP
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
	elif event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_RIGHT:
		var at: Vector2 = make_input_local(event).position
		_mouse = at
		if event.pressed and _can_play and _grab in [Grab.NONE, Grab.FAR_TIP]:
			_grab = Grab.FAR_TIP
			_from = at
			_spin_from = _spin
		elif not event.pressed and _grab == Grab.FAR_TIP:
			_drag(at)
			_grab = Grab.NONE
			_kept_at = at
	elif event is InputEventMouseMotion:
		_mouse = make_input_local(event).position
		_drag(_mouse)
	elif event is InputEventScreenTouch:
		var at: Vector2 = make_input_local(event).position
		if event.pressed and (_finger < 0 or event.index == _finger):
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
	if not _can_play or at.y < TOP or _grab == Grab.FAR_TIP:
		return
	_from = at
	_power = 0.0
	_moved = false
	if at.distance_to(SPIN_BUTTON) < SPIN_BUTTON_SIZE + 4:
		_is_choosing = not _is_choosing
	elif _is_choosing and at.distance_to(BIG_BALL) < BIG_BALL_SIZE + 6:
		_grab = Grab.TIP
		_drag(at)
	elif _is_choosing:
		# Touching anywhere else only closes it.
		_is_choosing = false
		_kept_at = null if with_finger else at
	elif POWER_BAR.grow(14 if with_finger else 8).has_point(at):
		_grab = Grab.BAR
	elif _table.state["ball_in_hand"] and at.distance_to(_on_screen(_balls[0])) < (FINGER_REACH if with_finger else MOUSE_REACH):
		_grab = Grab.CUE_BALL
		_cue_ball = _balls[0]
	elif with_finger and _is_on_stick(at):
		_grab = Grab.PULL
		_pull = clampf(_room_behind(at) - 8, SHORTEST_PULL, PULL)
	elif with_finger:
		_grab = Grab.TURN
		_turned_from = _angle
	else:
		if _is_on_table(at):
			_aim_at(at)
		_grab = Grab.PULL
		_pull = PULL


func _is_on_stick(at: Vector2) -> bool:
	var back := -Vector2.from_angle(_angle)
	var cue := _on_screen(_balls[0])
	var tip := cue + back * BALL * 2
	return at.distance_to(Geometry2D.get_closest_point_to_segment(at, tip, tip + back * STICK_LENGTH)) < STICK_REACH


## From there to the edge of the screen, going away from where it aims.
func _room_behind(at: Vector2) -> float:
	var back := -Vector2.from_angle(_angle)
	var room := INF
	for axis in 2:
		if back[axis]:
			room = minf(room, ((SIZE[axis] if back[axis] > 0 else 0.0) - at[axis]) / back[axis])
	return room


func _drag(at: Vector2) -> void:
	_moved = _moved or at.distance_to(_from) > TAP
	match _grab:
		Grab.PULL:
			_power = _power_of((_from - at).dot(Vector2.from_angle(_angle)), _pull)
		Grab.BAR:
			# Pressing low leaves less room, but full power has to be there.
			_power = _power_of(at.y - _from.y, clampf(POWER_BAR.end.y - _from.y, SHORTEST_PULL, PULL))
		Grab.CUE_BALL:
			_cue_ball = PoolTable.inside(_on_cloth(at))
		Grab.TURN:
			if _moved:
				# It turns as much as the finger does, so far from the ball it is finer, and nothing jumps.
				var cue := _on_screen(_balls[0])
				_angle = wrapf(_turned_from + angle_difference((_from - cue).angle(), (at - cue).angle()), -PI, PI)
		Grab.TIP:
			_spin = _tip_at(at - BIG_BALL)
		Grab.FAR_TIP:
			_spin = _tip_at(at - _from + _spin_from * Vector2(BIG_BALL_SIZE, -BIG_BALL_SIZE))


## On the screen y grows downwards, and hitting above the centre is positive.
func _tip_at(away: Vector2) -> Vector2:
	return (away * Vector2(1, -1) / BIG_BALL_SIZE).limit_length(PoolTable.CUES[_cue_id]["tip"])


func _release(at: Vector2) -> void:
	if _grab == Grab.FAR_TIP:
		return
	_drag(at)
	var grab := _grab
	_grab = Grab.NONE
	match grab:
		Grab.PULL, Grab.BAR:
			if _power > 0:
				_shot_on = _table.state
				_shot_at = _now
				_can_play = false
				_act({"type": "shot", "angle": _angle, "power": pow(_power, POWER_CURVE), "spin": {"x": _spin.x, "y": _spin.y}})
			elif grab == Grab.PULL and _mouse == null and not _moved:
				_aim_at(at)
			_power = 0.0
		Grab.CUE_BALL:
			if PoolTable.is_free(_balls, _cue_ball, _on):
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
	if _kept_at != null and at.distance_to(_kept_at) <= KEEP_AIM:
		return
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
	var button: Vector2 = on_page.call(Rect2(global_position + SPIN_BUTTON, Vector2.ZERO)).position
	var big: Rect2 = on_page.call(Rect2(global_position + BIG_BALL, Vector2(BIG_BALL_SIZE, 0)))
	return {
		"table": _on, "cues": _table.state["cues"],
		"spin": [_spin.x, _spin.y], "choosing": _is_choosing, "spin_button": [button.x, button.y], "big_ball": [big.position.x, big.position.y, big.size.x],
		"balls": _balls.map(func(b: Variant) -> Variant: return [b.x, b.y] if b != null else null),
		"rolling": _is_busy(), "can_play": _can_play, "in_hand": _table.state["ball_in_hand"], "angle": _angle, "power": _power,
		"field": [field.position.x, field.position.y, field.size.x, field.size.y], "bar": [bar.position.x, bar.position.y, bar.size.x, bar.size.y],
	}


# Drawing. Placeholders until the final art.

func _draw() -> void:
	if not _table:
		return
	draw_rect(FIELD.grow(13), WOOD)
	draw_rect(FIELD.grow(6), CLOTHS[_on].darkened(0.25))
	draw_rect(FIELD, CLOTHS[_on])
	for pocket in PoolTable.pockets(_on):
		draw_circle(_on_screen(Vector2(pocket.x, pocket.y)), pocket.z * PIXELS_PER_METRE, HOLE)
	if not is_calm:
		for fall in PoolTable.falling(_table.shot, _now - _table.shot_at, FALL_MS):
			_draw_ball(_on_screen(fall["at"]), fall["ball"], BALL * fall["left"], _turned[fall["ball"]])
	_draw_power()
	_draw_spin(SPIN_BUTTON, SPIN_BUTTON_SIZE, _can_play)
	_draw_left()
	if _can_play and _grab != Grab.CUE_BALL:
		_draw_aim()
	for ball: Variant in _balls:
		if ball != null:
			draw_circle(_on_screen(ball) + Vector2(2, 3), BALL, SHADOW)
	for id in _balls.size():
		if _balls[id] != null:
			_draw_ball(_on_screen(_balls[id]), id, BALL, _turned[id])
	if _can_play:
		if _grab == Grab.CUE_BALL and not PoolTable.is_free(_balls, _cue_ball, _on):
			draw_arc(_on_screen(_balls[0]), BALL + 3, 0, TAU, 24, BAD, 2)
		elif _table.state["ball_in_hand"]:
			draw_arc(_on_screen(_balls[0]), BALL + 3, 0, TAU, 24, GOLD, 1)
	if _is_choosing or _grab == Grab.FAR_TIP:
		draw_circle(BIG_BALL, BIG_BALL_SIZE + 8, Color(NIGHT, 0.9))
		_draw_spin(BIG_BALL, BIG_BALL_SIZE, true)
		draw_arc(BIG_BALL, BIG_BALL_SIZE * PoolTable.CUES[_cue_id]["tip"], 0, TAU, 48, Color(NIGHT, 0.35), 1)
	if _has_ended():
		draw_rect(END_PANEL, NIGHT)
		draw_rect(END_PANEL, GOLD, false, 2)


func _draw_ball(at: Vector2, id: int, radius: float, turned := Basis.IDENTITY) -> void:
	var color := CREAM if id == 0 else COLORS[(id - 1) % COLORS.size()]
	draw_circle(at, radius, color)
	if id == 0:
		# Without marks nobody would see it turn.
		for axis: Vector3 in [turned.x, turned.y, turned.z]:
			_draw_patch(at, radius, axis, DOT, MARK)
	elif id <= EIGHT:
		_draw_patch(at, radius, turned.z, SPOT, CREAM)
	else:
		_draw_patch(at, radius, turned.y, STRIPE_CAP, CREAM)


## The same on both ends of the axis.
func _draw_patch(at: Vector2, radius: float, axis: Vector3, reach: float, color: Color) -> void:
	for end: Vector3 in [axis, -axis]:
		var points := PoolTable.patch(end, reach)
		if points and radius > 1:
			draw_colored_polygon(Transform2D(0, Vector2(radius, radius), 0, at) * points, color)


## The cue ball as the shooter sees it, with the point where the tip hits.
func _draw_spin(at: Vector2, radius: float, is_on: bool) -> void:
	draw_circle(at, radius, CREAM if is_on else DIM.darkened(0.4))
	draw_circle(at + _spin * Vector2(radius, -radius), maxf(3.0, radius * 0.12), BAD if is_on else WOOD)


func _draw_aim() -> void:
	var direction := Vector2.from_angle(_angle)
	var cue := _on_screen(_balls[0])
	var contact := _on_screen(PoolTable.first_contact(_balls, direction))
	var line: float = SHORT_LINE.get(_cue_id, INF)
	draw_line(cue, cue + (contact - cue).limit_length(line), Color(CREAM, 0.6), 1)
	if cue.distance_to(contact) <= line:
		draw_arc(contact, BALL, 0, TAU, 24, Color(CREAM, 0.8), 1)
	var tip := cue - direction * (BALL + 4 + _power * 50)
	draw_stick(self, tip, tip - direction * STICK_LENGTH, _cue_id)


static func draw_stick(on: CanvasItem, tip: Vector2, end: Vector2, id: String, shade := 0.0) -> void:
	on.draw_line(tip, end, STICKS[id][0].darkened(shade), 4)
	on.draw_line(tip.lerp(end, 0.6), end, STICKS[id][1].darkened(shade), 5)
	on.draw_line(tip, tip.move_toward(end, 4), CREAM.darkened(shade), 4)


func _draw_power() -> void:
	draw_rect(POWER_BAR, NIGHT)
	draw_rect(Rect2(POWER_BAR.position, Vector2(POWER_BAR.size.x, POWER_BAR.size.y * _power)), GOLD.lerp(BAD, _power))
	draw_rect(POWER_BAR, GOLD if _can_play else WOOD, false, 2)
	if not _can_play:
		return
	# A handle, and which way it goes.
	var middle := POWER_BAR.get_center().x
	var top := POWER_BAR.position.y + _power * (POWER_BAR.size.y - 16)
	if _power == 0:
		for i in 3:
			var y := top + 40 + i * 16
			draw_polyline(PackedVector2Array([Vector2(middle - 8, y), Vector2(middle, y + 7), Vector2(middle + 8, y)]), Color(GOLD, 0.8 - i * 0.2), 2)
	draw_rect(Rect2(POWER_BAR.position.x - 3, top, POWER_BAR.size.x + 6, 16), CREAM)
	for y: float in [top + 5, top + 10]:
		draw_line(Vector2(middle - 9, y), Vector2(middle + 9, y), WOOD, 1)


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
