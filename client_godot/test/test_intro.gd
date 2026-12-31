extends GutTest
## The way in: what a touch does, how long it takes and what goes on behind.

const MAIN := preload("res://scenes/main.tscn")

var intro: IntroScreen
var now := 0


class FakeSocket:
	var sent: Array[Dictionary] = []
	func connect_to_url(_url: String) -> int: return OK
	func send_text(raw: String) -> void: sent.append(JSON.parse_string(raw))


func before_each() -> void:
	now = 0
	intro = autofree(IntroScreen.new())


func test_the_first_touch_enters_and_it_ends_on_its_own() -> void:
	watch_signals(intro)
	intro.refresh(null, 60_000)
	assert_true(intro.is_waiting(), "it waits for as long as needed")
	intro.touch(60_000)
	assert_signal_emit_count(intro, "entered", 1)
	intro.refresh(null, 60_000 + IntroScreen.FULL_MS - 1)
	assert_true(intro.is_opening())
	assert_false(intro.is_done())
	intro.refresh(null, 60_000 + IntroScreen.FULL_MS)
	assert_true(intro.is_done())
	assert_lte(IntroScreen.FULL_MS, 8000)


func test_the_second_touch_skips_it() -> void:
	watch_signals(intro)
	intro.touch(0)
	intro.touch(10)
	assert_true(intro.is_done())
	assert_signal_emit_count(intro, "entered", 1)


func test_without_motion_it_goes_straight_in() -> void:
	intro.duration = 0
	intro.touch(0)
	assert_true(intro.is_done())


func _game(invite := "") -> Array:
	var game: Node = MAIN.instantiate()
	var socket := FakeSocket.new()
	var net: Net = game.get_node("Net")
	game.clock = func() -> int: return now
	net.clock = game.clock
	net.open_socket = func() -> Object: return socket
	add_child_autofree(game)
	net.set_process(false)
	game.bar.invite = invite
	return [game, socket, net]


func _welcome(net: Net, place := "hub") -> void:
	net._receive({"t": "WELCOME", "d": {"user": {"id": "u", "name": "Ana"}, "server_time": 1.0, "env": "test", "version": "1", "place": place, "wins": []}})


func _types(socket: FakeSocket) -> Array:
	return socket.sent.map(func(m: Dictionary) -> String: return m["t"])


func test_an_invitation_waits_for_the_touch_so_no_turn_runs_unseen() -> void:
	var parts := _game("ABCDE")
	_welcome(parts[2])
	_welcome(parts[2])
	assert_does_not_have(_types(parts[1]), "JOIN_ROOM")
	parts[0]._intro.touch(0)
	assert_eq(_types(parts[1]).count("JOIN_ROOM"), 1)


func test_touching_before_the_connection_joins_once_when_it_arrives() -> void:
	var parts := _game("ABCDE")
	parts[0]._intro.touch(0)
	assert_does_not_have(_types(parts[1]), "JOIN_ROOM")
	_welcome(parts[2])
	assert_eq(_types(parts[1]).count("JOIN_ROOM"), 1)


func test_reloading_in_a_match_goes_straight_to_it() -> void:
	var parts := _game()
	_welcome(parts[2], "match")
	assert_true(parts[0]._intro.is_done())


func test_a_double_touch_is_sent_once() -> void:
	var parts := _game()
	_welcome(parts[2])
	for i in 2:
		parts[0]._on_asked("JOIN_QUEUE", {"game": "coin"})
	assert_eq(_types(parts[1]).count("JOIN_QUEUE"), 1)
	now += 2000
	parts[0]._on_asked("JOIN_QUEUE", {"game": "coin"})
	assert_eq(_types(parts[1]).count("JOIN_QUEUE"), 2)


func _push(event: InputEvent) -> void:
	get_viewport().push_input(event)


func test_only_a_real_touch_or_key_enters() -> void:
	var parts := _game("ABCDE")
	_welcome(parts[2])
	for code: Key in [KEY_CTRL, KEY_SHIFT, KEY_ALT, KEY_META, KEY_F11]:
		var key := InputEventKey.new()
		key.keycode = code
		key.pressed = true
		_push(key)
	for button: MouseButton in [MOUSE_BUTTON_WHEEL_DOWN, MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_RIGHT]:
		var click := InputEventMouseButton.new()
		click.button_index = button
		click.pressed = true
		_push(click)
	assert_true(parts[0]._intro.is_waiting())
	assert_does_not_have(_types(parts[1]), "JOIN_ROOM")
	var space := InputEventKey.new()
	space.keycode = KEY_SPACE
	space.unicode = 32
	space.pressed = true
	_push(space)
	assert_false(parts[0]._intro.is_waiting())


func test_the_sky_covers_every_window_drawn_at_its_real_size() -> void:
	for view: Vector2 in [Vector2(1279, 719), Vector2(1366, 650), Vector2(960, 950)]:
		var seen := Rect2(((Screen.SIZE - view) / 2.0).floor(), view)
		assert_true(Rect2(StarrySky.AREA).encloses(seen), str(view))
