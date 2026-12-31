extends GutTest
## The connection, with a fake socket and a clock moved by hand.

const FRAME := 100

var _now := 0
var _sockets: Array[FakeSocket] = []
var _net: Net


class FakeSocket:
	var state := WebSocketPeer.STATE_CONNECTING
	var inbox: Array[String] = []
	var sent: Array[Dictionary] = []
	var close_code := 1006
	var closed_by_us := false

	func connect_to_url(_url: String) -> int: return OK
	func poll() -> void: pass
	func get_ready_state() -> int: return state
	func get_available_packet_count() -> int: return inbox.size()
	func get_packet() -> PackedByteArray: return (inbox.pop_front() as String).to_utf8_buffer()
	func get_close_code() -> int: return close_code
	func close() -> void: closed_by_us = true
	func send_text(raw: String) -> void: sent.append(JSON.parse_string(raw))

	func says(type: String, data: Dictionary) -> void:
		inbox.append(Protocol.encode(type, 1, data))

	func of(type: String) -> Array:
		return sent.filter(func(m: Dictionary) -> bool: return m["t"] == type)


class MemoryTokens extends TokenStore:
	func read() -> String: return _token
	func save(token: String) -> void: _token = token


func before_each() -> void:
	_now = 1000
	_sockets = []
	_net = Net.new()
	_net.clock = func() -> int: return _now
	_net.tokens = MemoryTokens.new()
	_net.open_socket = func() -> Object:
		_sockets.append(FakeSocket.new())
		return _sockets[-1]
	add_child_autofree(_net)
	_net.set_process(false)
	watch_signals(_net)
	_net.start("ws://test", "1.0")


## Frames go by, as in a visible tab.
func _advance(ms: int) -> void:
	for i in ms / FRAME:
		_now += FRAME
		_net._process(0.0)


func _greet(token := "") -> FakeSocket:
	var socket := _sockets[-1]
	socket.state = WebSocketPeer.STATE_OPEN
	var welcome := {"user": {"id": "u", "name": "Ana"}, "server_time": 1, "env": "development", "version": "1", "place": "hub", "wins": []}
	if token:
		welcome["token"] = token
	socket.says("WELCOME", welcome)
	_advance(FRAME)
	return socket


func _cut(socket: FakeSocket) -> void:
	socket.state = WebSocketPeer.STATE_CLOSED
	_advance(FRAME)


## The same, but with the server answering every heartbeat.
func _pass_answering(socket: FakeSocket, ms: int) -> void:
	for i in ms / FRAME:
		socket.says("HEARTBEAT", {"client_time": _now, "server_time": 1})
		_advance(FRAME)


func _error(code: String, fatal: bool) -> Dictionary:
	return {"code": code, "message": "Aviso", "fatal": fatal}


func test_first_visit_has_no_token_and_the_next_one_uses_it() -> void:
	var first := _greet("secreto")
	assert_false(first.of("HELLO")[0]["d"].has("token"))
	_cut(first)
	_advance(1000)
	var second := _greet()
	assert_eq(second.of("HELLO")[0]["d"]["token"], "secreto")
	assert_eq(_net.tokens.read(), "secreto", "a WELCOME without token keeps the old one")
	assert_signal_emit_count(_net, "welcomed", 2)


func test_waits_longer_after_each_failure() -> void:
	for wait: int in [500, 1000, 2000, 4000, 5000, 5000]:
		var before := _sockets.size()
		_cut(_sockets[-1])
		_advance(int(wait * 0.8) - FRAME)
		assert_eq(_sockets.size(), before, "too soon for %d" % wait)
		_advance(int(wait * 0.4) + 2 * FRAME)
		assert_eq(_sockets.size(), before + 1, "too late for %d" % wait)


func test_a_good_connection_resets_the_wait() -> void:
	for i in 4:
		_cut(_sockets[-1])
		_advance(6000)
	var socket := _greet()
	_pass_answering(socket, 11_000)
	var before := _sockets.size()
	_cut(socket)
	_advance(700)
	assert_eq(_sockets.size(), before + 1)


func test_a_server_that_greets_and_cuts_is_not_hammered() -> void:
	for i in 30:
		if _net._state == Net.State.CONNECTING:
			_cut(_greet())
		_advance(1000)
	assert_lt(_sockets.size(), 12)


func test_an_unanswered_heartbeat_reconnects() -> void:
	var socket := _greet()
	_advance(5900)
	assert_signal_not_emitted(_net, "lost")
	_advance(300)
	assert_signal_emitted(_net, "lost")
	assert_true(socket.closed_by_us)
	_advance(700)
	assert_eq(_sockets.size(), 2)


func test_a_socket_that_never_opens_is_abandoned() -> void:
	_advance(11_000)
	assert_eq(_sockets.size(), 2)


func test_replaced_and_old_version_do_not_come_back() -> void:
	for code: String in ["REPLACED", "UNSUPPORTED_VERSION"]:
		before_each()
		var socket := _greet()
		socket.says("ERROR", _error(code, true))
		# The error and the close can arrive in the same frame.
		_cut(socket)
		_advance(60_000)
		assert_eq(_sockets.size(), 1, code)
		assert_signal_emitted_with_parameters(_net, "stopped", ["Aviso"])
		assert_signal_not_emitted(_net, "lost")


func test_other_fatal_errors_reconnect() -> void:
	var socket := _greet()
	socket.says("ERROR", _error("SERVER_RESTARTING", true))
	_cut(socket)
	_advance(700)
	assert_eq(_sockets.size(), 2)
	assert_signal_not_emitted(_net, "stopped")


func test_a_warning_is_not_a_cut() -> void:
	var socket := _greet()
	socket.says("ERROR", _error("NOT_YOUR_TURN", false))
	_advance(FRAME)
	assert_signal_emitted_with_parameters(_net, "received", ["ERROR", _error("NOT_YOUR_TURN", false)])
	assert_signal_not_emitted(_net, "lost")
	assert_signal_not_emitted(_net, "stopped")


func test_match_found_is_answered_at_once() -> void:
	var socket := _greet()
	var before := socket.of("HEARTBEAT").size()
	socket.says("MATCH_FOUND", {"match_id": "m", "game": "coin", "seat": 0, "opponent": {}})
	_advance(FRAME)
	assert_eq(socket.of("HEARTBEAT").size(), before + 1)
	assert_signal_emitted(_net, "received")


func test_coming_back_from_a_hidden_tab_asks_before_giving_up() -> void:
	var socket := _greet()
	var before := socket.of("HEARTBEAT").size()
	_now += 60_000
	_net._process(0.0)
	assert_signal_not_emitted(_net, "lost")
	assert_eq(socket.of("HEARTBEAT").size(), before + 1)
	_advance(6100)
	assert_signal_emitted(_net, "lost", "nobody answered")


func test_coming_back_while_waiting_retries_at_once() -> void:
	for i in 5:
		_cut(_sockets[-1])
		if i < 4:
			_advance(6000)
	var before := _sockets.size()
	_now += 3000
	_net._process(0.0)
	assert_eq(_sockets.size(), before + 1)


func test_tells_what_happened_only_after_a_cut() -> void:
	var first := _greet()
	assert_eq(first.of("CLIENT_LOG").size(), 0)
	_now += 20_000
	_net._process(0.0)
	_cut(first)
	_advance(700)
	var second := _greet()
	var events: Array = second.of("CLIENT_LOG")[0]["d"]["events"]
	assert_eq(events.map(func(e: Dictionary) -> String: return e["event"]),
		["open", "welcome", "hidden", "visible", "closed", "retry", "open", "welcome"])
	assert_eq(int(events[4]["code"]), 1006)
	assert_eq(int(events[2]["ago"]) - int(events[3]["ago"]), 20_000)
	_cut(second)
	# The second wait is longer.
	_advance(1300)
	assert_eq(_greet().of("CLIENT_LOG")[0]["d"]["events"].size(), 4, "nothing is told twice")


func test_the_log_fits_in_one_message() -> void:
	for i in 40:
		_cut(_sockets[-1])
		_advance(6000)
	var log_message: Dictionary = _greet().of("CLIENT_LOG")[0]
	assert_eq(log_message["d"]["events"].size(), 50)
	assert_lt(JSON.stringify(log_message).length(), 4096)


func test_nothing_is_sent_without_a_connection() -> void:
	var socket := _greet()
	_cut(socket)
	var before := socket.sent.size()
	_net.send("CREATE_ROOM", {"game": "coin"})
	assert_eq(socket.sent.size(), before)
