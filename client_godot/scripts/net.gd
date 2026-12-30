class_name Net
extends Node
## Connection with the server. Comes back on its own, unless the server says not to.

signal welcomed(data: Dictionary)
signal rtt_measured(ms: int)
## Every message but WELCOME, warnings (an ERROR that is not fatal) included.
signal received(type: String, data: Dictionary)
## The connection dropped. It is already trying again.
signal lost
## There will be no more tries: the player has to reload.
signal stopped(message: String)

enum State { IDLE, CONNECTING, ONLINE, WAITING, STOPPED }

const HEARTBEAT_MS := 5000
## From opening the socket to being greeted.
const CONNECT_TIMEOUT_MS := 10_000
## A phone that changes network can take minutes to notice. An unanswered heartbeat tells sooner.
const ANSWER_TIMEOUT_MS := 6000
const RETRY_MS: Array[int] = [500, 1000, 2000, 4000, 5000]
## So everybody does not come back at once when the server restarts.
const RETRY_JITTER := 0.2
## A connection that lasted this long was good: the next cut starts from the shortest wait.
const STABLE_MS := 10_000
## With the tab hidden there are no frames, so a long gap between two means it was.
const HIDDEN_GAP_MS := 3000
const MAX_EVENTS := 50
const NO_RETRY: Array[String] = ["REPLACED", "UNSUPPORTED_VERSION"]

## Replaced by the tests.
var open_socket := func() -> Object: return WebSocketPeer.new()
var clock := func() -> int: return Time.get_ticks_msec()
var tokens := TokenStore.new()

var _state := State.IDLE
var _socket: Object
var _url := ""
var _client_version := ""
var _seq := 0
var _said_hello := false
var _tries := 0
## When the current state started.
var _since := 0
var _retry_at := 0
var _heartbeat_at := 0
## When the oldest unanswered heartbeat was sent, or -1.
var _asked_at := -1
var _last_frame := -1
## What happened in the network, to send it after a cut: {at, event, code?}.
var _events: Array[Dictionary] = []
var _had_cut := false


func start(url: String, client_version: String) -> void:
	_url = url
	_client_version = client_version
	_connect(clock.call())


## Dropped if there is no connection: an old action must not arrive late.
func send(type: String, data: Dictionary = {}) -> void:
	if _state == State.ONLINE:
		_send(type, data)


func _process(_delta: float) -> void:
	if _state == State.IDLE or _state == State.STOPPED:
		return
	var now: int = clock.call()
	if _last_frame >= 0 and now - _last_frame >= HIDDEN_GAP_MS:
		_wake(now)
	_last_frame = now
	if _state == State.WAITING:
		if now >= _retry_at:
			_connect(now)
		return
	_poll(now)


func _connect(now: int) -> void:
	_set_state(State.CONNECTING, now)
	_said_hello = false
	_asked_at = -1
	_socket = open_socket.call()
	if _socket.connect_to_url(_url) != OK:
		_record("error", now)
		_lose(now)


func _poll(now: int) -> void:
	_socket.poll()
	var ready_state: int = _socket.get_ready_state()
	if ready_state == WebSocketPeer.STATE_OPEN and not _said_hello:
		_said_hello = true
		_record("open", now)
		var hello := {"client": _client_version}
		var token := tokens.read()
		if token:
			hello["token"] = token
		_send("HELLO", hello)
	while _state != State.STOPPED and _socket.get_available_packet_count() > 0:
		_asked_at = -1
		_receive(Protocol.decode(_socket.get_packet().get_string_from_utf8()))
	if _state == State.STOPPED:
		_socket.close()
	elif ready_state == WebSocketPeer.STATE_CLOSED:
		_record("closed", now, _socket.get_close_code())
		_lose(now)
	elif _state == State.CONNECTING:
		if now - _since >= CONNECT_TIMEOUT_MS:
			_give_up(now)
	elif _asked_at >= 0 and now - _asked_at >= ANSWER_TIMEOUT_MS:
		_give_up(now)
	else:
		if now - _since >= STABLE_MS:
			_tries = 0
		if now >= _heartbeat_at:
			_beat(now)


func _receive(msg: Dictionary) -> void:
	if msg.is_empty():
		return
	var data: Dictionary = msg["d"]
	var now: int = clock.call()
	match msg["t"]:
		"WELCOME":
			if data.has("token"):
				tokens.save(data["token"])
			_set_state(State.ONLINE, now)
			_heartbeat_at = now
			_record("welcome", now)
			_send_events(now)
			welcomed.emit(data)
		"HEARTBEAT":
			rtt_measured.emit(now - int(data["client_time"]))
			received.emit("HEARTBEAT", data)
		"ERROR" when data["fatal"]:
			# The others end in a close, and that is what retries.
			if data["code"] in NO_RETRY:
				_set_state(State.STOPPED, now)
				stopped.emit(data["message"])
		var type:
			# The match does not start until the server knows that somebody is looking.
			if type == "MATCH_FOUND" and _state == State.ONLINE:
				_beat(now)
			received.emit(type, data)


## Back from a hidden tab. Nothing could be answered meanwhile, so every wait starts again.
func _wake(now: int) -> void:
	_record("hidden", _last_frame)
	_record("visible", now)
	_asked_at = -1
	_heartbeat_at = now
	_retry_at = now
	if _state == State.CONNECTING:
		_since = now


func _beat(now: int) -> void:
	_heartbeat_at = now + HEARTBEAT_MS
	if _asked_at < 0:
		_asked_at = now
	_send("HEARTBEAT", {"client_time": now})


func _give_up(now: int) -> void:
	_record("error", now)
	_socket.close()
	_lose(now)


func _lose(now: int) -> void:
	_had_cut = true
	var wait := RETRY_MS[mini(_tries, RETRY_MS.size() - 1)]
	_tries += 1
	_retry_at = now + roundi(wait * randf_range(1.0 - RETRY_JITTER, 1.0 + RETRY_JITTER))
	_set_state(State.WAITING, now)
	_record("retry", now, _tries)
	lost.emit()


func _set_state(state: State, now: int) -> void:
	_state = state
	_since = now


func _record(event: String, at: int, code: Variant = null) -> void:
	var entry := {"at": at, "event": event}
	if code != null:
		entry["code"] = code
	_events.append(entry)
	if _events.size() > MAX_EVENTS:
		_events.pop_front()


## Only after a cut: a normal visit has nothing to explain.
func _send_events(now: int) -> void:
	if not _had_cut:
		return
	var events := []
	for entry in _events:
		var event := {"ago": maxi(0, now - int(entry["at"])), "event": entry["event"]}
		if entry.has("code"):
			event["code"] = entry["code"]
		events.append(event)
	_send("CLIENT_LOG", {"events": events})
	_events.clear()
	_had_cut = false


func _send(type: String, data: Dictionary) -> void:
	_seq += 1
	_socket.send_text(Protocol.encode(type, _seq, data))
