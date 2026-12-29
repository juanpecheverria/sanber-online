extends Node2D
## Disposable prototype: does hitting the ball with the mouse feel good?

enum Phase { WAIT_SERVE, TOSS, RALLY, POINT }

const CAMERA := Vector3(0.0, 0.85, -1.1)
const PITCH := 0.297
const FOCAL := 380.0
const CENTER := Vector2(320, 180)
const PADDLE_RADIUS := 34.0
const BALL_RADIUS := 0.03
const SWING_THRESHOLD := 0.55
const SWING_WINDOW := 0.05
const HIT_NEAR := -0.36
const HIT_FAR := 0.26
## A slow ball can die on the table, so I may reach forward for it.
const REACH_FAR := 0.95
const SLOW_BALL := 2.0
const GRIP := deg_to_rad(68.0)
const BLOCK_Z := -0.12
const RIVAL_Z := Physics.LENGTH + 0.12
const TOUCH_OFFSET := Vector2(0, -46)

const KNOBS := {
	"pace": ["Ritmo (más alto, más lento)", 0.7, 1.5, 0.05, 1.0],
	"assist": ["Ayuda de golpe", 0.0, 1.0, 0.1, 0.6],
	"sens": ["Sensibilidad del gesto", 0.4, 2.5, 0.1, 1.0],
	"level": ["Nivel del rival", 1.0, 5.0, 1.0, 2.0],
	"lag": ["Demora de red simulada (ms)", 0.0, 250.0, 10.0, 0.0],
}

var _knob := {}
var _phase := Phase.WAIT_SERVE
var _my_serve := true
var _score := [0, 0]
var _rally := 0
var _best_rally := 0
var _timer := 0.0
var _clock := 0.0
var _budget := 0.0

var _ball := Physics.Ball.new()
var _mine := true
var _bounces := 0
var _in_net := false
var _ghost: Physics.Ball = null
var _ghost_time := 0.0
var _trail: Array[Vector3] = []

var _paddle := Vector2(320, 260)
var _history: Array[Dictionary] = []
var _tilt := 0.0
var _push := 0
var _side := 1.0
var _grip := GRIP
var _touching := false
var _rival_x := 0.0
var _rival_z := RIVAL_Z
var _rival_swing := 0.0
var _flash := 0.0
var _flash_at := Vector2.ZERO

var _panel: PanelContainer
var _message: Label
var _hint: Label
var _score_label: Label
var _last_hit: Label
var _sounds := {}
var _rng := RandomNumberGenerator.new()


func _ready() -> void:
	_rng.randomize()
	for key: String in KNOBS:
		_knob[key] = KNOBS[key][4]
	_build_ui()
	Input.mouse_mode = Input.MOUSE_MODE_HIDDEN
	for sound: Array in [["paddle", 950.0, 0.05, 0.6], ["table", 620.0, 0.04, 0.45], ["net", 140.0, 0.12, 0.5], ["point", 440.0, 0.22, 0.35]]:
		_sounds[sound[0]] = _tone(sound[1], sound[2], sound[3])
	_prepare_serve()


func _input(event: InputEvent) -> void:
	if event is InputEventScreenTouch or event is InputEventScreenDrag:
		_touching = true
	if event is InputEventKey and event.pressed and not event.echo and event.physical_keycode == KEY_TAB:
		_toggle_panel()
		get_viewport().set_input_as_handled()


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouse:
		_paddle = event.position + (TOUCH_OFFSET if _touching else Vector2.ZERO)
		_history.append({"at": _clock_now(), "pos": _paddle})
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		if _phase == Phase.WAIT_SERVE and _my_serve:
			_toss()
			return
	if event is InputEventMouseButton and event.button_index in [MOUSE_BUTTON_LEFT, MOUSE_BUTTON_RIGHT] and not _touching:
		_push = 0 if not event.pressed else (1 if event.button_index == MOUSE_BUTTON_LEFT else -1)


func _clock_now() -> float:
	return Time.get_ticks_usec() / 1e6


func _process(delta: float) -> void:
	_clock += delta
	var now := _clock_now()
	while _history.size() > 2 and now - float(_history[0]["at"]) > 0.12:
		_history.pop_front()
	var swing := _swing(now)
	_tilt = lerpf(_tilt, clampf(swing.x * 0.35, -0.9, 0.9), minf(1.0, delta * 18.0))
	# Forehand on the right, backhand on the left, with a gap so it does not flicker.
	if _paddle.x > 350.0:
		_side = 1.0
	elif _paddle.x < 290.0:
		_side = -1.0
	_grip = lerpf(_grip, _side * GRIP, minf(1.0, delta * 14.0))
	_flash = maxf(0.0, _flash - delta * 5.0)
	_rival_swing = maxf(0.0, _rival_swing - delta * 4.0)
	# After a long pause (hidden tab) the game continues instead of jumping ahead.
	_budget += minf(delta, 0.1)
	while _budget >= Physics.STEP:
		_budget -= Physics.STEP
		_simulate(swing)
	queue_redraw()
	_publish()


## Average paddle speed over the last moments, in screen widths per second, y up.
func _swing(now: float) -> Vector2:
	var newest := _paddle
	var oldest := _paddle
	for sample in _history:
		if now - float(sample["at"]) <= SWING_WINDOW:
			oldest = sample["pos"]
			break
	var v: Vector2 = (newest - oldest) / 640.0 / SWING_WINDOW * float(_knob["sens"])
	return Vector2(v.x, -v.y)


func _simulate(swing: Vector2) -> void:
	_move_rival()
	match _phase:
		Phase.WAIT_SERVE:
			_timer -= Physics.STEP
			if _my_serve:
				_ball.pos = Vector3(clampf(_unproject_x(_paddle.x, 0.0), -0.6, 0.6), 0.2, 0.0)
			elif _timer <= 0.0:
				_rival_serve()
		Phase.TOSS:
			Physics.advance(_ball)
			if swing.length() > SWING_THRESHOLD and _paddle_reaches():
				_hit(swing)
			elif _ball.pos.y < 0.05:
				_say("Casi. Probá de nuevo")
				_prepare_serve()
		Phase.RALLY:
			_simulate_rally(swing)
		Phase.POINT:
			Physics.advance(_ball)
			_timer -= Physics.STEP
			if _timer <= 0.0:
				_prepare_serve()
	if _ghost:
		Physics.advance(_ghost)
		_ghost_time += Physics.STEP
		if _ghost_time > _lag() + 0.14:
			_ghost = null


func _simulate_rally(swing: Vector2) -> void:
	var event := Physics.advance(_ball)
	_trail.append(_ball.pos)
	if _trail.size() > 40:
		_trail.pop_front()
	match event:
		"net":
			_in_net = true
			_play("net", 0.0)
		"bounce":
			_play("table", _ball.pos.z)
			_bounces += 1
			var far_side := _ball.pos.z > Physics.NET_Z
			if _in_net:
				return _point(not _mine, "En la red")
			if _bounces == 1 and far_side != _mine:
				return _point(not _mine, "Picó del lado equivocado")
			if _bounces == 2:
				return _point(_mine, "Dos piques")
		"floor":
			if _in_net:
				return _point(not _mine, "En la red")
			return _point(_mine if _bounces > 0 else not _mine, "No llegó" if _bounces > 0 else "Afuera")
	if _in_net or _bounces != 1:
		return
	if _mine:
		if _ball.pos.z >= RIVAL_Z or (_ball.vel.y < 0.0 and _ball.pos.y < 0.12):
			_rival_hit()
	elif _ball.pos.z < (REACH_FAR if _ball.vel.z > -SLOW_BALL else HIT_FAR) and _ball.pos.z > HIT_NEAR and _paddle_reaches():
		# A moving paddle hits at once. A still one waits and blocks.
		if swing.length() > SWING_THRESHOLD:
			_hit(swing)
		elif _ball.pos.z < BLOCK_Z or (_ball.vel.y < 0.0 and _ball.pos.y < 0.12):
			_hit(Vector2.ZERO)


## Checks the path since the last sample, so a fast swing cannot jump over the ball.
func _paddle_reaches() -> bool:
	var at := _project(_ball.pos)
	var from: Vector2 = _history[-2]["pos"] if _history.size() > 1 else _paddle
	var closest := Geometry2D.get_closest_point_to_segment(at, from, _paddle)
	return closest.distance_to(at) < PADDLE_RADIUS + 4.0 + 14.0 * float(_knob["assist"])


func _hit(swing: Vector2) -> void:
	var at := _project(_ball.pos)
	var offset := clampf((at.x - _paddle.x) / PADDLE_RADIUS, -1.0, 1.0)
	var shot := Physics.shot(_ball.pos, swing, offset, _current_pace(), _knob["assist"], _push)
	_launch(true, shot["vel"], shot["spin"])
	_flash = 1.0
	_flash_at = at
	_play("paddle", 0.0, 0.8 if shot["short"] else 1.0 + 0.35 * float(shot["power"]) + (0.25 if shot["drive"] else 0.0))
	_last_hit.text = _describe(shot)


func _launch(mine: bool, vel: Vector3, spin: Vector2) -> void:
	_phase = Phase.RALLY
	_mine = mine
	_bounces = 0
	_in_net = false
	_ball.vel = vel
	_ball.spin = spin
	_trail.clear()
	_rally += 1
	_best_rally = maxi(_best_rally, _rally)
	_message.text = ""


## The rally speeds up slowly, with a limit.
func _current_pace() -> float:
	return float(_knob["pace"]) * maxf(0.78, 1.0 - 0.015 * _rally)


func _lag() -> float:
	return float(_knob["lag"]) / 1000.0


func _move_rival() -> void:
	var goal := 0.0
	if _phase == Phase.RALLY and _mine and not _in_net and _ball.vel.z > 0.1:
		goal = _ball.pos.x + _ball.vel.x * maxf(0.0, (RIVAL_Z - _ball.pos.z) / _ball.vel.z)
	# He only runs in once he sees the ball brake, so short shots work better against weak rivals.
	var goal_z := RIVAL_Z
	if _phase == Phase.RALLY and _mine and _bounces == 1 and _ball.vel.z < SLOW_BALL:
		goal_z = minf(RIVAL_Z, _ball.pos.z + 0.25)
	_rival_z = move_toward(_rival_z, goal_z, (0.2 + 0.2 * float(_knob["level"])) * Physics.STEP)
	_rival_x = move_toward(_rival_x, clampf(goal, -1.0, 1.0), (0.9 + 0.45 * float(_knob["level"])) * Physics.STEP)


func _rival_hit() -> void:
	if _rival_z - _ball.pos.z > 0.18:
		_bounces = 1
		return
	if absf(_rival_x - _ball.pos.x) > 0.24 or _rng.randf() < 0.17 - 0.03 * float(_knob["level"]):
		_bounces = 1
		if absf(_rival_x - _ball.pos.x) <= 0.24:
			_rival_swing = 1.0
			_point(true, "La pifió")
		return
	_keep_ghost()
	_rival_shot()


func _rival_serve() -> void:
	_ball.pos = Vector3(_rival_x, 0.28, RIVAL_Z)
	_rival_shot()


func _rival_shot() -> void:
	var level: float = _knob["level"]
	var spread := 0.22 + 0.08 * level
	var spin := Vector2(_rng.randf_range(-0.12, 0.16), _rng.randf_range(-0.12, 0.12)) * level
	var target := Vector2(_rng.randf_range(-spread, spread), _rng.randf_range(0.55, 0.85))
	var from := _ball.pos
	from.y = maxf(from.y, 0.1)
	_ball.pos = from
	var time := _rng.randf_range(0.60, 0.70) * _current_pace()
	if level >= 3.0 and _rally > 1 and _rng.randf() < 0.05 * level:
		spin.x = -0.75
		target.y = Physics.LENGTH - 1.72
		time = 0.6 * _current_pace()
	var vel := Physics.launch(from, target, time, spin)
	while Physics.net_clearance(from, vel, spin) < 0.05:
		time += 0.03
		vel = Physics.launch(from, target, time, spin)
	_launch(false, vel, spin)
	_rival_swing = 1.0
	_play("paddle", from.z)


## With network delay I keep seeing the old path for a while, then it joins the real one.
func _keep_ghost() -> void:
	if _lag() <= 0.0:
		return
	_ghost = Physics.Ball.new()
	_ghost.pos = _ball.pos
	_ghost.vel = _ball.vel
	_ghost.spin = _ball.spin
	_ghost_time = 0.0


func _shown_ball() -> Vector3:
	if not _ghost:
		return _ball.pos
	return _ghost.pos.lerp(_ball.pos, clampf((_ghost_time - _lag()) / 0.14, 0.0, 1.0))


func _toss() -> void:
	_phase = Phase.TOSS
	_ball.vel = Vector3(0, 2.7, 0)
	_ball.spin = Vector2.ZERO
	_message.text = ""


func _prepare_serve() -> void:
	_phase = Phase.WAIT_SERVE
	_rally = 0
	_ghost = null
	_trail.clear()
	_in_net = false
	_timer = 1.1
	_ball.vel = Vector3.ZERO
	_ball.spin = Vector2.ZERO
	var total: int = _score[0] + _score[1]
	var each := 1 if _score[0] >= 10 and _score[1] >= 10 else 2
	_my_serve = (total / each) % 2 == 0 if each == 2 else total % 2 == 0
	_hint.text = "Clic para lanzar la pelota y mové la paleta para sacar\nMantené clic izquierdo: remate  ·  clic derecho: cortita" if _my_serve else ""
	if not _my_serve:
		_ball.pos = Vector3(0, 0.28, RIVAL_Z)


func _point(mine: bool, why: String) -> void:
	_score[0 if mine else 1] += 1
	_phase = Phase.POINT
	_timer = 1.2
	_play("point", 0.0, 1.3 if mine else 0.8)
	_say("%s\n%s" % ["Punto tuyo" if mine else "Punto del rival", why])
	if maxi(_score[0], _score[1]) >= 11 and absi(_score[0] - _score[1]) >= 2:
		_say("¡Ganaste!" if mine else "Ganó el rival")
		_timer = 3.0
		_score = [0, 0]


func _describe(shot: Dictionary) -> String:
	var spin: Vector2 = shot["spin"]
	var parts: Array[String] = []
	if shot["short"]:
		parts.append("Cortita")
	elif shot["drive"]:
		parts.append("Remate")
	elif shot["power"] <= 0.0:
		return "Bloqueo"
	if absf(spin.x) > 0.2 and not shot["short"]:
		parts.append("%s %d%%" % ["Topspin" if spin.x > 0.0 else "Cortada", absf(spin.x) * 100.0])
	if absf(spin.y) > 0.15:
		parts.append("Curva %s %d%%" % ["derecha" if spin.y > 0.0 else "izquierda", absf(spin.y) * 100.0])
	if not shot["short"]:
		parts.append("Fuerza %d%%" % (float(shot["power"]) * 100.0))
	return "  ·  ".join(parts)


# --- Drawing ---

func _project(p: Vector3) -> Vector2:
	var d := p - CAMERA
	var depth := maxf(0.05, d.z * cos(PITCH) - d.y * sin(PITCH))
	return CENTER + Vector2(d.x, -(d.y * cos(PITCH) + d.z * sin(PITCH))) * FOCAL / depth


func _scale_at(p: Vector3) -> float:
	var d := p - CAMERA
	return FOCAL / maxf(0.05, d.z * cos(PITCH) - d.y * sin(PITCH))


func _unproject_x(screen_x: float, z: float) -> float:
	return (screen_x - CENTER.x) / _scale_at(Vector3(0, 0.2, z))


func _quad(points: Array[Vector3], color: Color) -> void:
	var flat := PackedVector2Array()
	for p in points:
		flat.append(_project(p))
	draw_colored_polygon(flat, color)


func _draw() -> void:
	draw_rect(Rect2(0, 0, 640, 360), Color("2a1f2b"))
	draw_rect(Rect2(0, 0, 640, 96), Color("3a2630"))
	draw_rect(Rect2(0, 96, 640, 3), Color("5b3a34"))
	_draw_rival()
	_draw_table()
	var at := _shown_ball()
	if at.z > Physics.NET_Z:
		_draw_ball(at)
	_draw_net()
	if at.z <= Physics.NET_Z:
		_draw_ball(at)
	_draw_paddle()


func _draw_table() -> void:
	var w := Physics.HALF_WIDTH
	var l := Physics.LENGTH
	_quad([Vector3(-w, 0, 0), Vector3(w, 0, 0), Vector3(w, -0.05, 0), Vector3(-w, -0.05, 0)], Color("123a35"))
	_quad([Vector3(-w, 0, 0), Vector3(-w, 0, l), Vector3(w, 0, l), Vector3(w, 0, 0)], Color("1f6f5c"))
	var line := Color("e8e0c8")
	for edge: Array in [[-w, 0.0, -w + 0.025, l], [w - 0.025, 0.0, w, l], [-0.006, 0.0, 0.006, l], [-w, 0.0, w, 0.03], [-w, l - 0.04, w, l]]:
		_quad([Vector3(edge[0], 0, edge[1]), Vector3(edge[0], 0, edge[3]), Vector3(edge[2], 0, edge[3]), Vector3(edge[2], 0, edge[1])], line)


func _draw_net() -> void:
	var w := Physics.HALF_WIDTH + 0.1
	var z := Physics.NET_Z
	var h := Physics.NET_HEIGHT
	_quad([Vector3(-w, 0, z), Vector3(w, 0, z), Vector3(w, h, z), Vector3(-w, h, z)], Color(0.85, 0.85, 0.9, 0.28))
	_quad([Vector3(-w, h - 0.015, z), Vector3(w, h - 0.015, z), Vector3(w, h, z), Vector3(-w, h, z)], Color("e8e0c8"))


func _draw_rival() -> void:
	var at := _project(Vector3(_rival_x, 0.12, _rival_z + 0.1))
	draw_rect(Rect2(at + Vector2(-17, -30), Vector2(34, 44)), Color("7a3b46"))
	draw_rect(Rect2(at + Vector2(-9, -50), Vector2(18, 18)), Color("d9a679"))
	draw_rect(Rect2(at + Vector2(-10, -53), Vector2(20, 7)), Color("35231f"))
	var hand := at + Vector2(12.0 - 10.0 * _rival_swing, -8.0 - 6.0 * _rival_swing)
	draw_circle(hand, 8.0, Color("b8342f"))


func _draw_ball(at: Vector3) -> void:
	if _phase == Phase.RALLY and not _ghost:
		var tint := Color("f4ecd8")
		if absf(_ball.spin.x) >= absf(_ball.spin.y) and absf(_ball.spin.x) > 0.12:
			tint = Color("ff9a3c") if _ball.spin.x > 0.0 else Color("5cc8ff")
		elif absf(_ball.spin.y) > 0.12:
			tint = Color("8be36b")
		for i in range(0, _trail.size(), 3):
			var age := float(i) / _trail.size()
			draw_circle(_project(_trail[i]), BALL_RADIUS * _scale_at(_trail[i]) * (0.3 + 0.5 * age), Color(tint, 0.35 * age))
	var ground := Vector3(at.x, 0.0, at.z)
	if Physics.on_table(ground) and at.y >= 0.0:
		var r := BALL_RADIUS * _scale_at(ground) * (1.0 + at.y * 0.6)
		draw_set_transform(_project(ground), 0.0, Vector2(1.0, 0.42))
		draw_circle(Vector2.ZERO, r, Color(0, 0, 0, 0.55))
		draw_set_transform(Vector2.ZERO)
	var radius := maxf(2.5, BALL_RADIUS * _scale_at(at))
	draw_circle(_project(at), radius + 1.0, Color("3b2a1c"))
	draw_circle(_project(at), radius, Color("fff6dc"))


func _draw_paddle() -> void:
	# Held sideways: the handle points to my body and the blade is seen at an angle.
	var face := Color(0.78, 0.22, 0.2, 0.62)
	if _push != 0:
		face = Color(1.0, 0.55, 0.15, 0.7) if _push > 0 else Color(0.3, 0.65, 0.95, 0.7)
	draw_set_transform(_paddle, _grip + _tilt * 0.5, Vector2(0.84, 1.06))
	draw_rect(Rect2(-6, PADDLE_RADIUS - 6.0, 12, 32), Color(0.62, 0.42, 0.24, 0.95))
	draw_circle(Vector2(3, 2), PADDLE_RADIUS, Color(0.1, 0.06, 0.06, 0.85))
	draw_circle(Vector2.ZERO, PADDLE_RADIUS, Color(0.55, 0.36, 0.2, 0.85))
	draw_circle(Vector2.ZERO, PADDLE_RADIUS - 3.0, face)
	draw_set_transform(Vector2.ZERO)
	if _flash > 0.0:
		draw_arc(_flash_at, 12.0 + 22.0 * (1.0 - _flash), 0.0, TAU, 24, Color(1, 0.95, 0.75, _flash), 3.0)


# --- Interface and sound ---

func _build_ui() -> void:
	var layer := CanvasLayer.new()
	add_child(layer)
	_score_label = _label(layer, Rect2(240, 6, 160, 26), 18)
	_message = _label(layer, Rect2(120, 104, 400, 60), 20)
	_hint = _label(layer, Rect2(80, 324, 480, 34), 11)
	_last_hit = _label(layer, Rect2(120, 34, 400, 20), 12)
	var button := Button.new()
	button.text = "Ajustes (Tab)"
	button.position = Vector2(8, 8)
	button.focus_mode = Control.FOCUS_NONE
	button.add_theme_font_size_override("font_size", 11)
	button.pressed.connect(_toggle_panel)
	layer.add_child(button)
	_panel = PanelContainer.new()
	_panel.position = Vector2(8, 40)
	_panel.visible = false
	layer.add_child(_panel)
	var box := VBoxContainer.new()
	_panel.add_child(box)
	for key: String in KNOBS:
		var info: Array = KNOBS[key]
		var label := Label.new()
		label.add_theme_font_size_override("font_size", 11)
		var slider := HSlider.new()
		slider.custom_minimum_size = Vector2(210, 16)
		slider.min_value = info[1]
		slider.max_value = info[2]
		slider.step = info[3]
		slider.focus_mode = Control.FOCUS_NONE
		var show_value := func(value: float) -> void:
			_knob[key] = value
			label.text = "%s: %s" % [info[0], String.num(value, 2)]
		slider.value_changed.connect(show_value)
		slider.value = info[4]
		show_value.call(info[4])
		box.add_child(label)
		box.add_child(slider)


func _label(parent: Node, rect: Rect2, font_size: int) -> Label:
	var label := Label.new()
	label.position = rect.position
	label.size = rect.size
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	label.add_theme_font_size_override("font_size", font_size)
	label.add_theme_color_override("font_outline_color", Color("1a1218"))
	label.add_theme_constant_override("outline_size", 5)
	parent.add_child(label)
	return label


func _toggle_panel() -> void:
	_panel.visible = not _panel.visible
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE if _panel.visible else Input.MOUSE_MODE_HIDDEN


func _say(text: String) -> void:
	_message.text = text


## Short decaying tone, so no audio files are needed.
func _tone(frequency: float, seconds: float, volume: float) -> AudioStreamPlayer:
	const RATE := 22050
	var data := PackedByteArray()
	var count := int(RATE * seconds)
	data.resize(count * 2)
	for i in count:
		var fade := pow(1.0 - float(i) / count, 2.0)
		var wave := sin(TAU * frequency * i / RATE) + 0.35 * sin(TAU * frequency * 2.7 * i / RATE)
		data.encode_s16(i * 2, int(clampf(wave * fade * volume, -1.0, 1.0) * 32000.0))
	var stream := AudioStreamWAV.new()
	stream.format = AudioStreamWAV.FORMAT_16_BITS
	stream.mix_rate = RATE
	stream.data = data
	var player := AudioStreamPlayer.new()
	player.stream = stream
	add_child(player)
	return player


func _play(sound: String, distance: float, pitch := 1.0) -> void:
	var player: AudioStreamPlayer = _sounds[sound]
	player.volume_db = -5.0 * maxf(0.0, distance)
	player.pitch_scale = pitch
	player.play()


## State for the automatic check in the browser.
func _publish() -> void:
	_score_label.text = "%d - %d" % _score
	if _phase == Phase.RALLY:
		_hint.text = "Peloteo: %d   Mejor: %d" % [_rally, _best_rally]
	if not OS.has_feature("web"):
		return
	var at := _project(_ball.pos)
	JavaScriptBridge.get_interface("window").__spike = JSON.stringify({
		"phase": Phase.keys()[_phase], "mine": _mine, "myServe": _my_serve, "bounces": _bounces,
		"ball": [at.x, at.y], "z": _ball.pos.z, "vy": _ball.vel.y, "rally": _rally, "best": _best_rally,
		"score": _score, "hit": _last_hit.text, "push": _push, "message": _message.text,
	})
