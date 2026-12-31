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
	bar.apply("WELCOME", {"user": {"id": "u", "name": "Ana"}, "server_time": START, "place": "hub", "wins": []}, now)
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
	assert_almost_eq(shots[0]["power"], 0.354, 0.001, "half the way is a soft shot")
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


func _shot_with_spin(spin: Vector2) -> void:
	var at := _cue() + Vector2(200, 0)
	_mouse(at)
	_mouse(at, true)
	_mouse(at - Vector2(80, 0))
	_mouse(at - Vector2(80, 0), false)
	var shots := _actions("shot")
	assert_eq(shots.size(), 1)
	assert_almost_eq(Vector2(shots[0]["spin"]["x"], shots[0]["spin"]["y"]), spin, Vector2(0.001, 0.001))


func test_the_right_button_chooses_the_spin_without_moving_the_aim() -> void:
	_update("pool_before")
	var at := _cue() + Vector2(200, 100)
	_mouse(at)
	_mouse(at, true, MOUSE_BUTTON_RIGHT)
	_mouse(at + Vector2(0.2, 0.3) * PoolScreen.BIG_BALL_SIZE)
	_mouse(at + Vector2(0.2, 0.3) * PoolScreen.BIG_BALL_SIZE, false, MOUSE_BUTTON_RIGHT)
	_mouse(at + Vector2(0.2, 0.3) * PoolScreen.BIG_BALL_SIZE + Vector2(3, 0))
	assert_almost_eq(screen._angle, Vector2(200, 100).angle(), 0.0001, "the aim stays")
	# Down on the screen is below the centre: negative.
	_shot_with_spin(Vector2(0.2, -0.3))
	assert_almost_eq(_actions("shot")[0]["angle"], 0.0, 0.0001, "and moves again with the mouse")


func test_the_spin_never_leaves_what_the_server_allows() -> void:
	_update("pool_before")
	for i in 40:
		var way := Vector2.from_angle(i * 0.7) * 500
		_mouse(Vector2(300, 180), true, MOUSE_BUTTON_RIGHT)
		_mouse(Vector2(300, 180) + way)
		_mouse(Vector2(300, 180) + way, false, MOUSE_BUTTON_RIGHT)
		assert_between(sqrt(float(screen._spin.x) ** 2 + float(screen._spin.y) ** 2), 0.499, 0.5 + 0.000001)


func test_with_a_finger_the_spin_is_chosen_from_the_button() -> void:
	_update("pool_before")
	_finger(PoolScreen.SPIN_BUTTON, true)
	_finger(PoolScreen.SPIN_BUTTON, false)
	assert_true(screen._is_choosing)
	var up := PoolScreen.BIG_BALL + Vector2(0, -0.4 * PoolScreen.BIG_BALL_SIZE)
	_finger(PoolScreen.BIG_BALL, true)
	_finger(up)
	_finger(up, false)
	assert_almost_eq(screen._spin, Vector2(0, 0.4), Vector2(0.001, 0.001))
	assert_true(screen._is_choosing, "it can be corrected")
	var angle := screen._angle
	_finger(Vector2(500, 250), true)
	_finger(Vector2(500, 250), false)
	assert_false(screen._is_choosing, "touching outside closes it")
	assert_eq(screen._angle, angle, "and does not aim")
	assert_eq(asked, [])
	_shot_with_spin(Vector2(0, 0.4))


func test_the_spin_goes_back_to_the_centre_on_each_turn_but_not_before() -> void:
	_update("pool_before", {"ball_in_hand": true})
	screen._spin = Vector2(0.3, 0.1)
	_update("pool_before", {"ball_in_hand": true})
	assert_eq(screen._spin, Vector2(0.3, 0.1), "placing the cue ball is the same turn")
	_update("pool_shot", {"turn": 0})
	_wait(_duration())
	assert_eq(screen._spin, Vector2.ZERO, "even when the same player goes on")


func test_the_spin_cannot_be_chosen_out_of_turn() -> void:
	_update("pool_before", {"turn": 1})
	_mouse(PoolScreen.SPIN_BUTTON, true)
	_mouse(PoolScreen.SPIN_BUTTON, false)
	assert_false(screen._is_choosing)
	_mouse(Vector2(300, 180), true, MOUSE_BUTTON_RIGHT)
	assert_eq(screen._grab, PoolScreen.Grab.NONE)


func test_balls_turn_the_way_they_go() -> void:
	_update("pool_before")
	_update("pool_shot")
	for i in 5:
		_wait(16)
	var top := screen._turned[0] * Vector3.BACK
	var fresh := Basis(PoolTable.turning([[0.0, 0.0, 0.0, 0.0, 10.0, 0.0]], 0).normalized(), 0.3) * Vector3.BACK
	assert_ne(screen._turned[0], Basis.IDENTITY)
	assert_almost_eq(top.length(), 1.0, 0.001)
	assert_gt(fresh.x, 0.0, "going right, what is on top goes right")
	assert_eq(screen._turned[1], Basis.IDENTITY, "nobody touched it yet")


func test_with_and_without_animations_the_balls_are_in_the_same_place() -> void:
	var seen := []
	for calm: bool in [false, true]:
		now = START
		_sit()
		bar.table.id = "calm %s" % calm
		bar.table.updated_at = now
		screen.is_calm = calm
		for step: String in ["pool_before", "pool_shot"]:
			var data: Dictionary = {"match_id": bar.table.id, "phase": "ACTIVE", "server_time": now}.merged(fixture[step])
			bar.apply("STATE_UPDATE", data, now)
			screen.refresh(bar, now)
		var places := []
		while screen._is_busy():
			_wait(50)
			places.append(screen._balls)
		seen.append(places)
		assert_eq(screen._turned.all(func(b: Basis) -> bool: return b == Basis.IDENTITY), calm)
	assert_gt(seen[0].size(), 50)
	assert_eq(seen[0], seen[1])


func test_a_pocketed_ball_shrinks_into_its_pocket() -> void:
	var shot := {"keyframes": [[], [[0.0, 0.1, 0.1, 0, 0, 0], [100.0, 0.04, 0.04, 0, 0, 0]]], "events": [{"type": "pocket", "ball": 1.0, "at": 100.0, "pocket": 0.0}]}
	assert_eq(PoolTable.falling(shot, 99, 200), [])
	assert_almost_eq(PoolTable.falling(shot, 100, 200)[0]["at"], Vector2(0.04, 0.04), Vector2(0.001, 0.001))
	var half := PoolTable.falling(shot, 200, 200)[0]
	assert_almost_eq(half["at"], Vector2(0.02, 0.02), Vector2(0.001, 0.001))
	assert_almost_eq(half["left"], 0.5, 0.001)
	assert_eq(PoolTable.falling(shot, 300, 200), [])
	assert_eq(PoolTable.falling({}, 0, 200), [], "before the first shot")


func test_what_is_painted_on_a_ball_can_always_be_drawn_and_stays_inside() -> void:
	var random := RandomNumberGenerator.new()
	random.seed = 1
	var shown := 0
	for i in 5000:
		var axis := Vector3(random.randfn(), random.randfn(), random.randfn() * (0.05 if i % 2 else 1.0)).normalized()
		var points := PoolTable.patch(axis, [PoolScreen.SPOT, PoolScreen.DOT, PoolScreen.STRIPE_CAP][i % 3])
		if points.is_empty():
			continue
		shown += 1
		if Geometry2D.triangulate_polygon(points).is_empty():
			fail_test("cannot be drawn: %s" % axis)
			return
		for point in points:
			if point.length() > 1.001:
				fail_test("outside the ball: %s" % axis)
				return
	assert_gt(shown, 2000)
	assert_eq(PoolTable.patch(Vector3.FORWARD, PoolScreen.SPOT).size(), 0, "behind the ball")


func test_a_banner_tells_the_new_turn_and_the_foul_once_the_balls_stop() -> void:
	_update("pool_before")
	assert_eq(screen._banner.text, Strings.BANNER_MINE)
	assert_true(screen._banner.visible)
	_wait(PoolScreen.BANNER_MS)
	assert_false(screen._banner.visible)
	fixture["pool_shot"]["events"].append({"type": "foul", "seat": 0, "reason": "scratch"})
	_update("pool_shot")
	_wait(_duration() - 1)
	assert_false(screen._banner.visible, "not while they roll")
	_wait(1)
	assert_true(screen._banner.visible)
	assert_eq(screen._banner.text, Strings.BANNER_FOUL % (Strings.BANNER_RIVAL % "Beto"))
	_wait(PoolScreen.BANNER_MS)
	_update("pool_shot", {"turn": 1})
	assert_false(screen._banner.visible, "only once")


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
	assert_eq(_actions("shot")[0]["power"], 1.0, "all the way is still full power")


func test_with_a_finger_you_can_pull_the_cue_itself() -> void:
	_update("pool_before")
	var stick := _cue() - Vector2(60, 0)
	# Fingers are not precise, and nobody pulls perfectly straight.
	_finger(stick + Vector2(0, 14), true)
	_finger(stick + Vector2(-30, 20))
	assert_gt(screen._power, 0.0)
	assert_eq(screen._angle, 0.0, "the aim does not move while pulling")
	_finger(stick + Vector2(0, 14))
	_finger(stick + Vector2(0, 14), false)
	assert_eq(asked, [], "back to where it started cancels")
	_finger(stick, true)
	_finger(Vector2(6, stick.y))
	assert_eq(screen._power, 1.0, "full power fits before the edge of the screen")
	_finger(Vector2(6, stick.y), false)
	assert_eq(_actions("shot").size(), 1)


func test_a_tap_on_the_cue_aims_there() -> void:
	_update("pool_before")
	var stick := _cue() - Vector2(60, 0)
	_finger(stick, true)
	_finger(stick, false)
	assert_almost_eq(absf(screen._angle), PI, 0.0001)
	assert_eq(asked, [])


func test_a_finger_whose_end_was_lost_does_not_block_the_next_one() -> void:
	_update("pool_before")
	_finger(_cue() + Vector2(0, 100), true)
	_finger(_cue() + Vector2(100, 50), true)
	_finger(_cue() + Vector2(100, 50), false)
	assert_almost_eq(screen._angle, Vector2(100, 50).angle(), 0.0001)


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
	assert_false(PoolTable.is_free(screen._balls, Vector2(0.03, 0.03), "house"), "nor over a pocket")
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


func test_the_spin_stops_at_the_limit_of_the_own_cue() -> void:
	_update("pool_before", {"cues": ["breaker", "master"]})
	_mouse(Vector2(300, 180), true, MOUSE_BUTTON_RIGHT)
	_mouse(Vector2(300, 80))
	_mouse(Vector2(300, 80), false, MOUSE_BUTTON_RIGHT)
	assert_almost_eq(screen._spin, Vector2(0, 0.2), Vector2(0.001, 0.001))


func test_each_player_sees_the_table_and_both_cues() -> void:
	_update("pool_before", {"table": "worn"})
	assert_eq(screen._where.text, "Paño gastado")
	assert_eq([screen._cues[0].text, screen._cues[1].text], ["Palo: De autor", "Palo: Liviano"])


func test_on_a_harder_table_the_cue_ball_fits_closer_to_the_pocket() -> void:
	var balls := [Vector2(1, 0.5)]
	assert_true(PoolTable.is_free(balls, Vector2(0.041, 0.041), "tournament"))
	assert_false(PoolTable.is_free(balls, Vector2(0.041, 0.041), "back"))


func test_a_win_tells_what_it_opened_once_the_balls_stop() -> void:
	bar.pool_wins = 2
	_update("pool_before")
	_update("pool_shot")
	var over := {"match_id": "m1", "winner": 0, "reason": "eight", "wins": 3}
	bar.apply("GAME_OVER", over, now)
	_wait(1)
	assert_false(screen._opened.visible)
	_wait(_duration())
	assert_true(screen._opened.visible)
	assert_eq(screen._opened.text, "¡Abriste: Rompedor!")
	# After a cut the server repeats it.
	_sit()
	bar.apply("GAME_OVER", over, now)
	assert_eq(bar.table.opened, ["Rompedor"] as Array[String])
	bar.table.id = "m2"
	bar.table.opened = []
	bar.apply("GAME_OVER", {"match_id": "m2", "winner": 1, "reason": "eight", "wins": 3}, now)
	_wait(1)
	assert_false(screen._opened.visible, "losing opens nothing")


func test_every_table_and_cue_has_its_texts_and_colours() -> void:
	assert_eq(Strings.TABLES.keys(), PoolTable.TABLES.keys())
	assert_eq(Strings.CUES.keys(), PoolTable.CUES.keys())
	assert_eq(PoolScreen.CLOTHS.keys(), PoolTable.TABLES.keys())
	assert_eq(PoolScreen.STICKS.keys(), PoolTable.CUES.keys())


func test_an_old_foul_is_not_shown_after_missing_the_next_shot() -> void:
	_update("pool_before", {"turn_starts_at": 1000})
	var data := {"match_id": "m1", "phase": "ACTIVE", "server_time": now, "match_time": 1000, "state": bar.table.state, "events": [{"type": "foul", "seat": 0, "reason": "scratch"}]}
	bar.apply("STATE_UPDATE", data, now)
	assert_eq(bar.table.foul["reason"], "scratch")
	# Back in the same turn, it still counts.
	_sit()
	data["events"] = []
	bar.apply("STATE_UPDATE", data, now)
	assert_eq(bar.table.foul["reason"], "scratch")
	# The rival shot during a cut: what happened never arrives, only the new turn.
	_sit()
	data["state"] = data["state"].merged({"turn_starts_at": 9000}, true)
	bar.apply("STATE_UPDATE", data, now)
	assert_eq(bar.table.foul, {})


func test_a_win_during_a_cut_still_tells_what_it_opened() -> void:
	_update("pool_before")
	bar.apply("WELCOME", {"user": {"id": "u", "name": "Ana"}, "server_time": now, "place": "match", "wins": [{"game": "pool", "wins": 1}]}, now)
	_sit()
	bar.apply("GAME_OVER", {"match_id": "m1", "winner": 0, "reason": "eight", "wins": 1}, now)
	assert_eq(bar.table.opened, ["Liviano"] as Array[String])
	assert_eq(bar.pool_wins, 1)
