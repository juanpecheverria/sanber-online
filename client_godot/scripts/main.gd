extends Node2D
## Joins the connection, what we know (Bar) and the screens.

const STAR_COUNT := 160
## Sky drawn around the game area, for screens that are not 16:9.
const SKY_MARGIN := Vector2(200, 80)
const LOCAL_URL := "ws://127.0.0.1:8080"
const NAME_LENGTH := 16
const CODE_LENGTH := 5

var bar := Bar.new()
var clock := func() -> int: return Time.get_ticks_msec()

var _page := Page.new()
var _screens := {}
var _stars: Array[Vector3] = []
var _online := false
var _stopped := ""
var _dev_version := ""
var _published := ""
var _test_state := {"status": "connecting", "rtt": -1, "view": [0, 0]}

@onready var _net: Net = $Net
@onready var _notice: Label = $Notice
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
			rng.randi_range(-int(SKY_MARGIN.x), int(Screen.SIZE.x + SKY_MARGIN.x)),
			rng.randi_range(-int(SKY_MARGIN.y), int(Screen.SIZE.y + SKY_MARGIN.y)),
			rng.randf_range(0.35, 1.0)))
	var waiting := WaitScreen.new()
	_screens = {"hub": HubScreen.new(), "match": MatchScreen.new(), "connecting": waiting, "joining": waiting, "room": waiting, "queue": waiting}
	for screen: Screen in [_screens["hub"], _screens["match"], waiting]:
		screen.asked.connect(_on_asked)
		add_child(screen)
		move_child(screen, 0)
	bar.invite = _page.invite()
	_net.welcomed.connect(_on_welcomed)
	_net.received.connect(_on_received)
	_net.rtt_measured.connect(func(ms: int) -> void: _test_state["rtt"] = ms)
	_net.lost.connect(_on_lost)
	_net.stopped.connect(_on_stopped)
	_net.start(_server_url(), str(ProjectSettings.get_setting("application/config/version")))


## Phones: uneven pixels are better than a small picture with black bars.
func _fill_screen() -> void:
	var window := get_window()
	window.content_scale_stretch = Window.CONTENT_SCALE_STRETCH_FRACTIONAL
	window.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_EXPAND


func _center_game() -> void:
	var view := get_viewport_rect().size
	position = ((view - Screen.SIZE) / 2.0).floor()
	_test_state["view"] = [view.x, view.y]


func _draw() -> void:
	for star in _stars:
		draw_rect(Rect2(star.x, star.y, 1, 1), Color(1, 1, 1, star.z))


func _process(_delta: float) -> void:
	var now: int = clock.call()
	var current: Screen = _screens[bar.screen()]
	for screen: Screen in _screens.values():
		screen.visible = screen == current
	current.refresh(bar, now)
	_notice.text = _notice_text(now)
	if _dev_version:
		_build.text = Strings.DEV % [_dev_version, _test_state["rtt"]]
	if bar.screen() == "room" and _online:
		_page.share(bar.room["code"], _on_page(Rect2(position + WaitScreen.SHARE_RECT.position, WaitScreen.SHARE_RECT.size)))
	else:
		_page.share("")
	_publish()


func _notice_text(now: int) -> String:
	if _stopped:
		return _stopped
	if not _online and bar.user_id:
		return Strings.RECONNECTING
	return bar.notice if now < bar.notice_until else ""


## From game coordinates to CSS pixels.
func _on_page(rect: Rect2) -> Rect2:
	var on_window := get_viewport().get_screen_transform() * rect
	var ratio := _page.pixel_ratio()
	return Rect2(on_window.position / ratio, on_window.size / ratio)


func _server_url() -> String:
	if not OS.has_feature("web"):
		return LOCAL_URL
	var origin := str(JavaScriptBridge.get_interface("location").origin)
	return origin.replace("http", "ws")


func _on_welcomed(data: Dictionary) -> void:
	_online = true
	_test_state["status"] = "welcome"
	if data["env"] == "development":
		_dev_version = data["version"]
	_on_received("WELCOME", data)


func _on_received(type: String, data: Dictionary) -> void:
	var had_invite := bar.invite != ""
	for answer: Array in bar.apply(type, data, clock.call()):
		_net.send(answer[0], answer[1])
	# The link keeps the code until it is of no use, in case the page is opened in another browser.
	if had_invite and not bar.invite and not bar.table:
		_page.clear_invite()


func _on_lost() -> void:
	_online = false
	_test_state["status"] = "lost"


func _on_stopped(message: String) -> void:
	_online = false
	_stopped = message
	_test_state["status"] = "stopped"
	_page.stop(message)


func _on_asked(type: String, data: Dictionary) -> void:
	match type:
		"ask_name":
			_page.ask(Strings.ASK_NAME, bar.user_name, NAME_LENGTH, func(text: String) -> void: _net.send("SET_NAME", {"name": text}))
		"ask_code":
			_page.ask(Strings.ASK_CODE, "", CODE_LENGTH, _join)
		"leave":
			_leave()
		_:
			_net.send(type, data)


func _join(text: String) -> void:
	if not _online:
		return
	bar.invite = text.strip_edges().to_upper()
	if bar.invite:
		_net.send("JOIN_ROOM", {"code": bar.invite})


func _leave() -> void:
	# Without a connection the server would not find out, and we would come back to the same place.
	if not _online:
		return
	if bar.table:
		_net.send("LEAVE_MATCH", {"match_id": bar.table.id})
	elif bar.room:
		_net.send("LEAVE_ROOM")
	elif bar.queue:
		_net.send("LEAVE_QUEUE")
	bar.leave()
	_page.clear_invite()


## Test hook. Debug builds only: release exports never expose it.
func _publish() -> void:
	if not OS.is_debug_build() or not OS.has_feature("web"):
		return
	var buttons := {}
	for button: Button in _screens[bar.screen()].find_children("*", "Button", true, false):
		if button.visible and not button.disabled:
			var center := _on_page(button.get_global_rect()).get_center()
			buttons[button.name] = [center.x, center.y]
	_test_state.merge({
		"user": bar.user_id, "name": bar.user_name, "screen": bar.screen(), "notice": _notice.text, "buttons": buttons,
		"code": bar.room.get("code", ""), "match": bar.table.id if bar.table else "",
		"over": bar.table.over if bar.table else {}, "phase": bar.table.phase if bar.table else "",
	}, true)
	var text := JSON.stringify(_test_state)
	if text != _published:
		_published = text
		JavaScriptBridge.get_interface("window").__barTest = text
