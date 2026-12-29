extends Node2D
## Walking skeleton: connects, greets and shows the round trip time.

const STAR_COUNT := 160
const GAME_SIZE := Vector2(640, 360)
## Sky drawn around the game area, for screens that are not 16:9.
const SKY_MARGIN := Vector2(200, 80)
const LOCAL_URL := "ws://127.0.0.1:8080"

var _stars: Array[Vector3] = []
var _error := ""
var _test_state := {"status": "connecting", "rtt": -1, "view": [0, 0]}

@onready var _net: Net = $Net
@onready var _status: Label = $Status
@onready var _build: Label = $Build


func _ready() -> void:
	if DisplayServer.is_touchscreen_available():
		_fill_screen()
	get_viewport().size_changed.connect(_center_game)
	_center_game()
	var rng := RandomNumberGenerator.new()
	rng.seed = 1970
	for i in STAR_COUNT:
		_stars.append(Vector3(
			rng.randi_range(-int(SKY_MARGIN.x), int(GAME_SIZE.x + SKY_MARGIN.x)),
			rng.randi_range(-int(SKY_MARGIN.y), int(GAME_SIZE.y + SKY_MARGIN.y)),
			rng.randf_range(0.35, 1.0)))
	_status.text = Strings.CONNECTING
	_net.welcomed.connect(_on_welcomed)
	_net.rtt_measured.connect(_on_rtt_measured)
	_net.failed.connect(func(message: String) -> void: _error = message)
	_net.closed.connect(_on_closed)
	_net.start(_server_url(), str(ProjectSettings.get_setting("application/config/version")))
	_publish()


## Phones: uneven pixels are better than a small picture with black bars.
func _fill_screen() -> void:
	var window := get_window()
	window.content_scale_stretch = Window.CONTENT_SCALE_STRETCH_FRACTIONAL
	window.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_EXPAND


func _center_game() -> void:
	var view := get_viewport_rect().size
	position = ((view - GAME_SIZE) / 2.0).floor()
	_test_state["view"] = [view.x, view.y]
	_publish()


func _draw() -> void:
	for star in _stars:
		draw_rect(Rect2(star.x, star.y, 1, 1), Color(1, 1, 1, star.z))


func _server_url() -> String:
	if not OS.has_feature("web"):
		return LOCAL_URL
	var origin := str(JavaScriptBridge.get_interface("location").origin)
	return origin.replace("http", "ws")


func _on_welcomed(data: Dictionary) -> void:
	_test_state["status"] = "welcome"
	if data["env"] == "development":
		_build.text = "DEV %s" % data["version"]
	_publish()


func _on_rtt_measured(ms: int) -> void:
	_status.text = Strings.CONNECTED % ms
	_test_state["rtt"] = ms
	_publish()


func _on_closed() -> void:
	_status.text = _error if _error else Strings.DISCONNECTED
	_test_state["status"] = "closed"
	_publish()


## Test hook. Debug builds only: release exports never expose it.
func _publish() -> void:
	if OS.is_debug_build() and OS.has_feature("web"):
		JavaScriptBridge.get_interface("window").__barTest = JSON.stringify(_test_state)
