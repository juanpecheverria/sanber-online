extends GutTest
## Pool on the client: playing a shot back, waiting for its result, and aiming.

const START := 10_000

var screen: PoolScreen
var bar: Bar
var fixture: Dictionary
var asked := []
var now := START



func before_each() -> void:
	now = START
	asked = []
	fixture = JSON.parse_string(FileAccess.get_file_as_string("res://test/pool_shot.json"))
	bar = Bar.new()
	bar.apply("WELCOME", {"user": {"id": "u", "name": "Ana"}, "server_time": START, "place": "hub"}, now)
	_sit()
	screen = PoolScreen.new()
	add_child_autofree(screen)
	screen.asked.connect(func(type: String, data: Dictionary) -> void: asked.append([type, data]))


func _sit() -> void:
	bar.apply("MATCH_FOUND", {"match_id": "m1", "game": "pool", "seat": 0, "opponent": {"name": "Beto", "elo": 1200, "is_bot": false}}, now)


func _update(step: String, changes := {}) -> void:
	var data: Dictionary = {"match_id": "m1", "phase": "ACTIVE", "server_time": now}.merged(fixture[step])
	data["state"].merge(changes, true)
	bar.apply("STATE_UPDATE", data, now)
	screen.refresh(bar, now)


func _wait(ms: int) -> void:
	now += ms
	screen.refresh(bar, now)


func _duration() -> int:
	return int(fixture["pool_shot"]["events"][0]["duration_ms"])


func _mouse(at: Vector2, pressed: Variant = null, button := MOUSE_BUTTON_LEFT) -> void:
	var event: InputEventMouse
	if pressed == null:
		event = InputEventMouseMotion.new()
	else:
		event = InputEventMouseButton.new()
		event.button_index = button
		event.pressed = pressed
	event.position = at
	screen._input(event)
	screen.refresh(bar, now)


func _finger(at: Vector2, pressed: Variant = null, index := 0) -> void:
	var event: InputEvent
	if pressed == null:
		event = InputEventScreenDrag.new()
	else:
		event = InputEventScreenTouch.new()
		event.pressed = pressed
	event.index = index
	event.position = at
	screen._input(event)
	screen.refresh(bar, now)


func _cue() -> Vector2:
	return screen._on_screen(screen._balls[0])


func _actions(type: String) -> Array:
	return asked.filter(func(a: Array) -> bool: return a[0] == "PLAYER_ACTION" and a[1]["action"]["type"] == type).map(func(a: Array) -> Dictionary: return a[1]["action"])


func test_a_shot_starts_where_the_balls_were_and_ends_where_the_server_says() -> void:
	_update("pool_before")
	var before := screen._balls
	_update("pool_shot")
	for id in 16:
		assert_almost_eq(screen._balls[id], before[id], Vector2(0.0001, 0.0001), "ball %d at the start" % id)
	_wait(_duration() - 1)
	assert_true(screen._is_busy())
	var last := screen._balls
	_wait(1)
	assert_false(screen._is_busy())
	for id in 16:
		assert_almost_eq(last[id], screen._balls[id], Vector2(0.0002, 0.0002), "ball %d at the end" % id)


func test_between_two_points_a_ball_goes_straight() -> void:
	var path := [[100.0, 0.0, 0.0], [200.0, 1.0, 0.5]]
	assert_eq(PoolTable.along(path, 0), Vector2.ZERO)
	assert_almost_eq(PoolTable.along(path, 150), Vector2(0.5, 0.25), Vector2(0.001, 0.001))
	assert_eq(PoolTable.along(path, 900), Vector2(1, 0.5))


func test_a_pocketed_ball_goes_away_when_it_falls_and_not_before() -> void:
	var shot := {"keyframes": [[], [[0.0, 0.1, 0.1], [100.0, 0.0, 0.0]]], "events": [{"type": "pocket", "ball": 1.0, "at": 100.0, "pocket": 0.0}]}
	var balls := [{"x": 1.0, "y": 0.5}, {"x": 0.1, "y": 0.1}]
	assert_not_null(PoolTable.during(shot, balls, 99)[1])
	assert_null(PoolTable.during(shot, balls, 100)[1])


func test_the_result_waits_for_the_balls_to_stop() -> void:
	_update("pool_before")
	_update("pool_shot")
	bar.apply("GAME_OVER", {"match_id": "m1", "winner": 0, "reason": "eight"}, now)
	_wait(_duration() - 1)
	assert_false(screen._rematch.visible)
	assert_eq(screen._status.text, Strings.MY_SHOT)
	assert_eq(screen._groups[0].text, Strings.OPEN_TABLE, "the group is not told yet")
	_wait(1)
	assert_true(screen._rematch.visible)
	assert_string_contains(screen._status.text, Strings.WON)


func test_coming_back_in_the_middle_of_a_shot() -> void:
	_update("pool_before")
	_update("pool_shot")
	_wait(1000)
	var duration := _duration()
	# Back in the same page: it goes on. In a new one there is no shot to play, and the balls are already still.
	fixture["pool_shot"]["events"] = []
	fixture["pool_shot"]["match_time"] = 2000
	_sit()
	_update("pool_shot", {"turn": 0})
	assert_true(screen._is_busy())
	bar.table.shot = {}
	screen.refresh(bar, now)
	assert_false(screen._is_busy())
	assert_false(screen._can_play, "the server still sees them rolling")
	assert_eq(screen._status.text, Strings.BALLS_ROLLING)
	_wait(duration - 1000)
	assert_true(screen._can_play)


func test_with_the_mouse_you_aim_pull_back_and_let_go() -> void:
	_update("pool_before")
	var at := _cue() + Vector2(200, 100)
	_mouse(at)
	assert_almost_eq(screen._angle, Vector2(200, 100).angle(), 0.0001)
	_mouse(at, true)
	# Nobody pulls perfectly straight.
	var way := Vector2(200, 100).normalized()
	var back := at - way * (PoolScreen.DEAD + PoolScreen.PULL) / 2.0 + way.orthogonal() * 30
	_mouse(back)
	assert_almost_eq(screen._power, 0.5, 0.001)
	assert_almost_eq(screen._angle, Vector2(200, 100).angle(), 0.0001, "the aim does not move while pulling")
	_mouse(back, false)
	var shots := _actions("shot")
	assert_eq(shots.size(), 1)
	assert_almost_eq(shots[0]["power"], 0.5, 0.001)
	assert_almost_eq(shots[0]["angle"], Vector2(200, 100).angle(), 0.0001)
	assert_false(screen._can_play, "not twice while the server answers")
	_wait(PoolScreen.ANSWER_MS)
	assert_true(screen._can_play, "but it can be tried again if it was lost")


func test_back_to_zero_cancels_and_the_right_button_does_not_shoot() -> void:
	_update("pool_before")
	var at := _cue() + Vector2(200, 0)
	_mouse(at, true)
	_mouse(at - Vector2(80, 0))
	assert_gt(screen._power, 0.0)
	_mouse(at, false)
	_mouse(at, true, MOUSE_BUTTON_RIGHT)
	_mouse(at - Vector2(80, 0), false, MOUSE_BUTTON_RIGHT)
	assert_eq(asked, [])
	assert_true(screen._can_play)


func test_losing_the_turn_while_pulling_does_not_shoot() -> void:
	_update("pool_before")
	var at := _cue() + Vector2(200, 0)
	_mouse(at, true)
	_mouse(at - Vector2(80, 0))
	_update("pool_before", {"turn": 1})
	_mouse(at - Vector2(80, 0), false)
	assert_eq(asked, [])


func test_with_a_finger_you_turn_the_aim_and_pull_the_bar() -> void:
	_update("pool_before")
	var cue := _cue()
	_finger(cue + Vector2(0, 100), true)
	assert_eq(screen._angle, 0.0, "nothing jumps when touching")
	_finger(cue + Vector2(100, 100))
	_finger(cue + Vector2(100, 100), false)
	assert_almost_eq(screen._angle, -PI / 4, 0.0001)
	_finger(cue + Vector2(100, 50), true)
	_finger(cue + Vector2(100, 50), false)
	assert_almost_eq(screen._angle, Vector2(100, 50).angle(), 0.0001, "a tap aims there")
	assert_eq(asked, [])
	var low := Vector2(PoolScreen.POWER_BAR.get_center().x, PoolScreen.POWER_BAR.end.y - 60)
	_finger(low, true)
	_finger(low + Vector2(0, 60), null, 1)
	assert_eq(screen._power, 0.0, "another finger does nothing")
	_finger(low + Vector2(0, 60))
	assert_eq(screen._power, 1.0, "full power even when pressing low")
	_finger(low, false)
	assert_eq(asked, [], "back to zero cancels")
	_finger(low, true)
	_finger(low + Vector2(0, 60))
	_finger(low + Vector2(0, 60), false)
	assert_eq(_actions("shot").size(), 1)


func test_the_mouse_made_up_from_a_finger_is_ignored() -> void:
	_update("pool_before")
	var event := InputEventMouseMotion.new()
	event.device = InputEvent.DEVICE_ID_EMULATION
	event.position = _cue() + Vector2(0, 100)
	screen._input(event)
	screen.refresh(bar, now)
	assert_eq(screen._angle, 0.0)


func test_the_cue_ball_in_hand_goes_only_where_it_fits() -> void:
	_update("pool_before", {"ball_in_hand": true})
	var free := _cue() + Vector2(60, 60)
	_mouse(_cue(), true)
	_mouse(free)
	_mouse(free, false)
	assert_almost_eq(_cue(), free, Vector2(0.01, 0.01), "it stays there while the server answers")
	assert_eq(_actions("place_cue").size(), 1)
	var taken := screen._on_screen(screen._balls[1])
	_mouse(_cue(), true)
	_mouse(taken)
	_mouse(taken, false)
	assert_eq(_actions("place_cue").size(), 1, "not over another ball")
	assert_false(PoolTable.is_free(screen._balls, Vector2(0.03, 0.03)), "nor over a pocket")
	assert_eq(PoolTable.inside(Vector2(-5, 5)), Vector2(PoolTable.RADIUS, PoolTable.WIDTH - PoolTable.RADIUS))


func test_without_ball_in_hand_the_cue_ball_does_not_move() -> void:
	_update("pool_before")
	_mouse(_cue(), true)
	_mouse(_cue() + Vector2(0, 60))
	_mouse(_cue() + Vector2(0, 60), false)
	assert_eq(_actions("place_cue"), [])


func test_the_aim_line_ends_on_the_first_thing_it_meets() -> void:
	var balls := [Vector2(0.5, 0.5), Vector2(1.0, 0.5), Vector2(1.5, 0.5), null]
	assert_almost_eq(PoolTable.first_contact(balls, Vector2.RIGHT), Vector2(1.0 - 2 * PoolTable.RADIUS, 0.5), Vector2(0.0001, 0.0001))
	assert_almost_eq(PoolTable.first_contact(balls, Vector2.LEFT), Vector2(PoolTable.RADIUS, 0.5), Vector2(0.0001, 0.0001))
	assert_almost_eq(PoolTable.first_contact(balls, Vector2.DOWN), Vector2(0.5, PoolTable.WIDTH - PoolTable.RADIUS), Vector2(0.0001, 0.0001))


func test_a_shot_read_late_in_a_hidden_tab_is_not_played_from_the_start() -> void:
	_update("pool_before")
	var data: Dictionary = {"match_id": "m1", "phase": "ACTIVE", "server_time": now}.merged(fixture["pool_shot"])
	now += 20_000
	bar.apply("STATE_UPDATE", data, now)
	screen.refresh(bar, now)
	assert_false(screen._is_busy())


func test_every_foul_has_a_text() -> void:
	for reason: String in ["scratch", "no_hit", "wrong_ball", "timeout"]:
		assert_has(Strings.MY_FOUL, reason)
		assert_has(Strings.RIVAL_FOUL, reason)
