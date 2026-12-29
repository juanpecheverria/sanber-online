class_name Net
extends Node
## WebSocket connection with the server.

signal welcomed(data: Dictionary)
signal rtt_measured(ms: int)
signal failed(message: String)
signal closed

const HEARTBEAT_SECONDS := 5.0

var _socket := WebSocketPeer.new()
var _client_version := ""
var _seq := 0
var _greeted := false
var _open := false
var _done := false
var _until_heartbeat := 0.0


func start(url: String, client_version: String) -> void:
	_client_version = client_version
	if _socket.connect_to_url(url) != OK:
		_finish()


func _process(delta: float) -> void:
	if _done:
		return
	_socket.poll()
	var state := _socket.get_ready_state()
	if state == WebSocketPeer.STATE_OPEN and not _open:
		_open = true
		_send("HELLO", {"client": _client_version})
	while _socket.get_available_packet_count() > 0:
		_receive(Protocol.decode(_socket.get_packet().get_string_from_utf8()))
	if state == WebSocketPeer.STATE_CLOSED:
		_finish()
	elif _greeted:
		_until_heartbeat -= delta
		if _until_heartbeat <= 0.0:
			_until_heartbeat = HEARTBEAT_SECONDS
			_send("HEARTBEAT", {"client_time": Time.get_ticks_msec()})


func _receive(msg: Dictionary) -> void:
	match msg.get("t", ""):
		"WELCOME":
			_greeted = true
			welcomed.emit(msg["d"])
		"HEARTBEAT":
			rtt_measured.emit(Time.get_ticks_msec() - int(msg["d"]["client_time"]))
		"ERROR":
			failed.emit(msg["d"]["message"])


func _send(type: String, data: Dictionary) -> void:
	_seq += 1
	_socket.send_text(Protocol.encode(type, _seq, data))


func _finish() -> void:
	_done = true
	closed.emit()
